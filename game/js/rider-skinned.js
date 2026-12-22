// A rigged rider mesh (GLB, humanoid skeleton) driven every frame by rider-pose.js.
// The board, bindings and highbacks stay the code ones (rider-model.js); this replaces the figure.
//
// loadSkinnedRider(url, look, onProgress, { belly }) -> Promise<{ object3d, apply(pose), info }> (onProgress(0..1) as the GLB arrives)
//   The GLB must be a humanoid in a rest A- or T-pose, Y up, metres, facing +Z (glTF convention).
//   Bones are found by name (Mixamo-style names and common variants); see BONES.
//
// How it is posed (no animation clips): each frame every bone goes back to its rest rotation,
// then, top-down, bones are re-aimed in the rider frame (-z nose, +x toes, +y up):
//   hips    placed at the pose's hip point (scaled to this mesh's leg length), turned a little, bent and tilted
//   spine   the torso twist (towards the nose), bend (towards the toes) and side lean spread over the chain, from the hips' own
//   neck/head  turned to look down the line, kept level
//   arms    shoulder, upper arm, forearm and hand aimed as rider-pose.js armAim says; its palm turned over by `roll`
//   legs    two-bone IK (rider-pose.js solveLeg) from the hip joints to ankles on the bindings,
//           knees towards the toes; feet turned to the binding angles and flat on the board
//   belly   the jacket's front filled out as far as the body folds at the hips (addBelly)
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { solveLeg, armAim, armOverSnow, bellyOut, BODY } from './rider-pose.js';

const BINDING_DEG = [15, -6]; // must match rider-model.js
const BONES = {
  hips: ['hips', 'pelvis', 'root_hips'],
  neck: ['neck'], head: ['head'],
  lUpArm: ['leftarm', 'l_upperarm', 'leftupperarm', 'upperarm_l'], lForeArm: ['leftforearm', 'l_forearm', 'leftlowerarm', 'forearm_l'], lHand: ['lefthand', 'l_hand', 'hand_l'],
  rUpArm: ['rightarm', 'r_upperarm', 'rightupperarm', 'upperarm_r'], rForeArm: ['rightforearm', 'r_forearm', 'rightlowerarm', 'forearm_r'], rHand: ['righthand', 'r_hand', 'hand_r'],
  lUpLeg: ['leftupleg', 'l_thigh', 'leftupperleg', 'thigh_l'], lLeg: ['leftleg', 'l_calf', 'leftlowerleg', 'calf_l', 'shin_l'], lFoot: ['leftfoot', 'l_foot', 'foot_l'],
  rUpLeg: ['rightupleg', 'r_thigh', 'rightupperleg', 'thigh_r'], rLeg: ['rightleg', 'r_calf', 'rightlowerleg', 'calf_r', 'shin_r'], rFoot: ['rightfoot', 'r_foot', 'foot_r'],
};
const norm = (s) => s.toLowerCase().replace(/^mixamorig[:_]?/, '').replace(/[^a-z0-9_]/g, '');

// The rig, shared with the skier (skier-skinned.js): loads the GLB into a holder (= the rider frame), finds
// the bones, measures the rest pose in that frame, and gives the helpers that pose bones in it.
//   yaw: the model's turn about Y in the holder (glTF faces +Z)
//   legTint: multiplies the colour of what's skinned to the legs (null: as the texture)
//   onProgress(0..1): how much of the GLB has arrived (for the loading screen)
export async function loadRig(url, look, { yaw = 0, legTint = null, name = 'rig', onProgress = null } = {}) {
  const gltf = await new GLTFLoader().loadAsync(url, onProgress && ((e) => { if (e.lengthComputable && e.total) onProgress(Math.min(0.99, e.loaded / e.total)); }));
  onProgress?.(1);
  const model = gltf.scene;
  const holder = new THREE.Group(); // = rider frame
  holder.name = name;
  holder.add(model);
  model.rotation.y = yaw;

  // ---- materials: keep the mesh's textures, add the shared haze, cast shadows ----
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = true;
    o.frustumCulled = false; // skinned bounds don't follow the pose
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) { if (m.isMeshStandardMaterial) { m.envMapIntensity = 0.7; look?.applyAtmosphere?.(m); } }
  });

  // ---- bones ----
  const all = {};
  model.traverse((o) => { if (o.isBone) all[norm(o.name)] = o; });
  const B = {};
  for (const [k, names] of Object.entries(BONES)) B[k] = names.map((n) => all[n]).find(Boolean) || null;
  const missing = Object.entries(B).filter(([k, v]) => !v && !['neck', 'lHand', 'rHand'].includes(k)).map(([k]) => k);
  if (missing.length) throw new Error(`rider GLB: bones not found: ${missing.join(', ')} (have: ${Object.keys(all).join(', ')})`);
  // spine: whatever bones sit between the hips and the neck (or head), bottom to top. Names vary
  // (Spine/Spine1/Spine2, or Spine02/Spine01/Spine bottom-up), the hierarchy doesn't.
  const spineChain = [];
  for (let b = (B.neck || B.head).parent; b && b !== B.hips; b = b.parent) spineChain.unshift(b);
  spineChain.forEach((b, i) => { B['spine' + i] = b; });

  // ---- first person: hide what's skinned to the head (helmet, goggles, face) ----
  // Per vertex, the share of its skin weight on the head or below it; the shader drops fragments over half.
  // (Shrinking the head bone would drag the hood's partly-weighted vertices into a blob.)
  const hideHead = { value: 0 };
  const headBones = new Set();
  B.head.traverse((o) => { if (o.isBone) headBones.add(o); });
  // pants tint (legTint), on what's skinned to the legs (not the boots)
  const legBones = new Set([B.lUpLeg, B.lLeg, B.rUpLeg, B.rLeg]);
  const KHAKI = legTint || new THREE.Vector3(1, 1, 1);
  model.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const g = o.geometry, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    if (!si || !sw) return;
    const isHead = o.skeleton.bones.map((b) => headBones.has(b)), isLeg = o.skeleton.bones.map((b) => legBones.has(b));
    const w = new Float32Array(si.count), pw = new Float32Array(si.count);
    for (let i = 0; i < si.count; i++) {
      for (let k = 0; k < 4; k++) {
        const b = si.getComponent(i, k), x = sw.getComponent(i, k);
        if (isHead[b]) w[i] += x;
        if (isLeg[b]) pw[i] += x;
      }
    }
    g.setAttribute('headWeight', new THREE.BufferAttribute(w, 1));
    g.setAttribute('pantsWeight', new THREE.BufferAttribute(pw, 1));
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (m.userData.hideHead) continue;
      m.userData.hideHead = true;
      const prev = m.onBeforeCompile;
      m.onBeforeCompile = (shader, r) => {
        prev?.call(m, shader, r);
        shader.uniforms.uHideHead = hideHead;
        shader.uniforms.uKhaki = { value: KHAKI };
        shader.vertexShader = 'attribute float headWeight;\nattribute float pantsWeight;\nvarying float vHeadW;\nvarying float vPants;\n' +
          shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vHeadW = headWeight;\n  vPants = pantsWeight;');
        shader.fragmentShader = 'uniform float uHideHead;\nuniform vec3 uKhaki;\nvarying float vHeadW;\nvarying float vPants;\n' +
          shader.fragmentShader.replace('#include <clipping_planes_fragment>',
            '#include <clipping_planes_fragment>\n  if (uHideHead > 0.5 && vHeadW > 0.5) discard;')
            .replace('#include <map_fragment>', '#include <map_fragment>\n  diffuseColor.rgb *= mix(vec3(1.0), uKhaki, smoothstep(0.3, 0.7, vPants));');
      };
      const key = m.customProgramCacheKey?.() ?? '';
      m.customProgramCacheKey = () => key + '|baqueira-hidehead-v2';
      m.needsUpdate = true;
    }
  });

  // ---- rest pose, measured in the rider frame ----
  holder.updateMatrixWorld(true);
  const inv = new THREE.Matrix4();
  const toHolder = (v) => v.applyMatrix4(inv.copy(holder.matrixWorld).invert());
  const restLocal = new Map();
  model.traverse((o) => { if (o.isBone) restLocal.set(o, { q: o.quaternion.clone(), p: o.position.clone() }); });
  const wp = (bone) => toHolder(bone.getWorldPosition(new THREE.Vector3()));
  const wq = (bone) => { const q = bone.getWorldQuaternion(new THREE.Quaternion()); return q.premultiply(new THREE.Quaternion().setFromRotationMatrix(holder.matrixWorld).invert()); };
  const rest = {};
  for (const [k, b] of Object.entries(B)) if (b) rest[k] = { p: wp(b), q: wq(b) };
  // measurements
  const L = (a, b) => rest[a].p.distanceTo(rest[b].p);
  const thigh = (L('lUpLeg', 'lLeg') + L('rUpLeg', 'rLeg')) / 2, shin = (L('lLeg', 'lFoot') + L('rLeg', 'rFoot')) / 2;
  const ankleY = (rest.lFoot.p.y + rest.rFoot.p.y) / 2;           // ankle above the soles in rest
  const legScale = (thigh + shin) / (BODY.thigh + BODY.shin);

  // ---- helpers (all in the rider frame) ----
  const q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), v = new THREE.Vector3(), v2 = new THREE.Vector3();
  const holderQInv = new THREE.Quaternion();
  function setWorldQuat(bone, worldQ) { // worldQ in the rider frame
    const parent = bone.parent;
    parent.updateWorldMatrix(true, false);
    const pq = parent.getWorldQuaternion(q2).premultiply(holderQInv);
    bone.quaternion.copy(pq.invert().multiply(worldQ));
    bone.updateMatrixWorld(true);
  }
  // rotate `bone` (from its rest world rotation) so that the direction to `childKey`'s rest point
  // now points at `target`
  function aim(boneKey, childKey, target, extra = null) {
    const bone = B[boneKey];
    const from = v.subVectors(rest[childKey].p, rest[boneKey].p).normalize();
    // current world rotation is rest (bones reset each frame) times whatever parents did:
    // aim from where the bone is now
    bone.updateWorldMatrix(true, false);
    const cur = wq(bone);
    const curFrom = from.clone().applyQuaternion(rest[boneKey].q.clone().invert()).applyQuaternion(cur);
    const at = wp(bone);
    const to = v2.set(target.x - at.x, target.y - at.y, target.z - at.z).normalize();
    const d = q.setFromUnitVectors(curFrom.normalize(), to);
    const wq2 = d.multiply(cur);
    if (extra) wq2.premultiply(extra);
    setWorldQuat(bone, wq2);
  }

  // every frame, before posing: all bones back to rest
  function begin() {
    // the holder's place in the world as the figure stands NOW: its parents first (rider.js has just moved the
    // figure, and nothing has drawn it yet). With only the holder's own matrix redone, its parents' were last
    // frame's, while every bone set after this is measured against this frame's: each was off by what the
    // figure had turned since the last frame, so the boots swam in the bindings whenever the board rolled from
    // edge to edge (up to 21 cm and 16 degrees, measured), and stood still when it did not
    holder.updateWorldMatrix(true, false);
    holderQInv.setFromRotationMatrix(holder.matrixWorld).invert();
    for (const [b, r] of restLocal) { b.quaternion.copy(r.q); b.position.copy(r.p); }
    model.updateMatrixWorld(true);
  }

  const wpw = (bone) => bone.getWorldPosition(new THREE.Vector3());
  const chestTop = (B.neck || B.head).parent;
  const caps = [
    [chestTop, B.hips, 0.22],
    [B.lUpArm.parent, B.lUpArm, 0.2], [B.lUpArm, B.lForeArm, 0.2], [B.lForeArm, B.lHand || B.lForeArm, 0.15],
    [B.rUpArm.parent, B.rUpArm, 0.2], [B.rUpArm, B.rForeArm, 0.2], [B.rForeArm, B.rHand || B.rForeArm, 0.15],
  ].map(([from, to, r]) => ({ from, to, r, a: new THREE.Vector3(), b: new THREE.Vector3() }));

  return {
    holder, model, B, rest, spineChain, thigh, shin, ankleY, legScale,
    begin, aim, setWorldQuat, wp, wq,
    // first person: the parts the camera must keep clear of, as capsules in world space { a, b, r }
    // (shoulders, arms, chest), so in a tight turn it slides around them instead of through the jacket
    bodyCapsules() {
      for (const c of caps) { c.a.copy(wpw(c.from)); c.b.copy(wpw(c.to)); }
      return caps;
    },
    setHeadVisible(on) { hideHead.value = on ? 0 : 1; }, // first person: no helmet at the edge of the view
  };
}

// The jacket keeps its belly. Its bottom front hangs mostly on the thighs, so raised knees dragged it into the body
// and he looked as if he held his breath (hem 19 cm out from the spine standing, 9-10 in a deep turn).
// One corrective shape, in the rest pose (model space: +z front, +y up): the front pushed out, and its lower half
// also down, so the hem slides along the thighs instead of lifting off them. Returns set(metres).
const HEM = [0.815, 0.833], MID = 0.98, CHEST = 1.27; // m, rest heights: the jacket's hem, the middle of the belly, where it ends
function addBelly(model) {
  const { smoothstep } = THREE.MathUtils, meshes = [];
  model.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const g = o.geometry, p = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    const isArm = o.skeleton.bones.map((b) => /arm|hand/i.test(b.name)), d = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) {
      let arm = 0;
      for (let k = 0; k < 4; k++) if (isArm[si.getComponent(i, k)]) arm += sw.getComponent(i, k);
      const y = p.getY(i), low = 1 - smoothstep(y, HEM[1], MID); // 1 at the hem, 0 from the middle of the belly up
      const out = smoothstep(y, ...HEM) * (1 - smoothstep(y, MID, CHEST)) * (1 - 0.5 * low) * smoothstep(p.getZ(i), 0, 0.15) * Math.max(0, 1 - 2 * arm);
      d[i * 3 + 2] = out;
      d[i * 3 + 1] = -1.4 * low * out;
    }
    g.morphAttributes.position = [new THREE.BufferAttribute(d, 3)];
    g.morphTargetsRelative = true;
    o.updateMorphTargets();
    meshes.push(o);
  });
  return (m) => { for (const o of meshes) o.morphTargetInfluences[0] = m; };
}

export async function loadSkinnedRider(url, look, onProgress, { belly = true } = {}) {
  // glTF faces +Z; the rider faces +X (toe side), left side to the nose. Pants: a bit more khaki than the
  // mesh's texture (your note)
  const rig = await loadRig(url, look, { yaw: Math.PI / 2, legTint: new THREE.Vector3(0.94, 0.9, 0.72), name: 'rider-skinned', onProgress });
  const { holder, B, rest, spineChain, ankleY, legScale, aim, setWorldQuat, wp, wq } = rig;
  const setBelly = belly ? addBelly(rig.model) : null;
  const chestTop = (B.neck || B.head).parent;
  const FINGERS = 0.17, TIP_OVER = 0.04; // m: wrist to fingertips; the least they keep over the snow
  const TIP = [0, -0.94, 0.35]; // where the fingers point in the rest pose (rider frame, z to the arm's own side; measured on the mesh)
  const soleLift = 0.012 + 0.02; // board thickness + binding baseplate (rider-model.js)
  const q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion(), e = new THREE.Euler(), v3 = new THREE.Vector3(), v4 = new THREE.Vector3();

  function apply(pose) {
    rig.begin();

    // hips: place, then turn a little towards the nose
    const hipTarget = new THREE.Vector3(pose.hip.x * legScale, ankleY + soleLift + (pose.hip.y - BODY.ankleY) * legScale, pose.hip.z * legScale);
    const hipsNow = wp(B.hips);
    const delta = hipTarget.sub(hipsNow);
    // move the hips bone by delta (expressed in its parent's space)
    const parent = B.hips.parent;
    parent.updateWorldMatrix(true, false);
    const pInv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
    const hw = B.hips.getWorldPosition(new THREE.Vector3()).add(delta.applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(holder.matrixWorld)));
    B.hips.position.copy(hw.applyMatrix4(pInv));
    B.hips.updateMatrixWorld(true);
    const hipYaw = pose.hipYaw ?? 0.3 * pose.torsoTwist, hipPitch = pose.hipPitch || 0, hipTilt = pose.hipTilt || 0, lean = pose.torsoLean || 0;
    setWorldQuat(B.hips, q.setFromEuler(e.set(-hipTilt, hipYaw, -hipPitch, 'YZX')).multiply(rest.hips.q.clone()));

    // spine: twist and bend spread over the chain (relative to rest, in the rider frame)
    const chain = spineChain.map((_, i) => 'spine' + i);
    chain.forEach((k, i) => {
      const f = (i + 1) / chain.length;
      e.set(-(hipTilt + (lean - hipTilt) * f), pose.torsoTwist * f, -(hipPitch + (pose.torsoPitch - hipPitch) * f), 'YZX');
      setWorldQuat(B[k], q.setFromEuler(e).multiply(rest[k].q.clone()));
    });
    // head: look down the line, level
    for (const k of ['neck', 'head']) if (B[k]) {
      e.set(0, k === 'head' ? pose.headYaw : (pose.headYaw + pose.torsoTwist) / 2, 0, 'YZX');
      q.setFromEuler(e);
      if (pose.headLean) q.premultiply(q2.setFromAxisAngle(v3.set(0, 0, 1), k === 'head' ? pose.headLean : pose.headLean / 2));
      setWorldQuat(B[k], q.multiply(rest[k].q.clone()));
    }

    // arms: directions in the torso frame (as rider-model.js), rotated with the chest
    const chestRot = q2.setFromEuler(e.set(-lean, pose.torsoTwist, -pose.torsoPitch, 'YZX')).clone();
    for (const [side, up, fore] of [[-1, 'lUpArm', 'lForeArm'], [1, 'rUpArm', 'rForeArm']]) {
      const A = armAim(pose, side < 0 ? 0 : 1), dir = new THREE.Vector3(...A.up).applyQuaternion(chestRot);
      const fdir = new THREE.Vector3(...A.fore).applyQuaternion(chestRot);
      if (A.shrug && B[up].parent !== chestTop) { // a raised arm lifts its shoulder with it
        setWorldQuat(B[up].parent, q.setFromAxisAngle(v3.set(1, 0, 0).applyQuaternion(chestRot), -side * A.shrug).multiply(wq(B[up].parent)));
      }
      const sh = wp(B[up]);
      const upLen = rest[up].p.distanceTo(rest[fore].p);
      const handKey = side < 0 ? 'lHand' : 'rHand', hdir = new THREE.Vector3(...A.hand).applyQuaternion(chestRot);
      const snow = pose.snow && B[handKey] ? pose.snow : null;
      if (snow) { // kept over the snow: the arm turned at the shoulder, whole
        const arm = dir.clone().multiplyScalar(upLen).addScaledVector(fdir, rest[fore].p.distanceTo(rest[handKey].p));
        q.setFromUnitVectors(v3.copy(arm).normalize(), v4.set(...armOverSnow(pose, side < 0 ? 0 : 1, sh, arm)));
        for (const d of [dir, fdir, hdir]) d.applyQuaternion(q);
        // ...and the wrist bent back as far as the fingertips need
        const wrist = arm.applyQuaternion(q).add(sh), up = v3.set(-Math.sin(snow.edge), Math.cos(snow.edge), 0);
        const least = Math.min(0.5, (TIP_OVER - wrist.dot(up)) / FINGERS), is = hdir.dot(up);
        if (is < least) hdir.lerp(hdir.clone().addScaledVector(up, -is).normalize().multiplyScalar(Math.sqrt(1 - least * least)).addScaledVector(up, least), snow.w).normalize();
      }
      let elbow = sh.clone().addScaledVector(dir, upLen);
      // a hand reaching for a point (pose.hands: a hand on the snow): two-bone IK to it, blended by w
      const reach = snow ? null : pose.hands?.[side < 0 ? 0 : 1];
      let wrist = null;
      if (reach && reach.w > 0 && B[handKey]) {
        const T = new THREE.Vector3(reach.x * legScale, ankleY + soleLift + (reach.y - BODY.ankleY), reach.z);
        const foreLen = rest[fore].p.distanceTo(rest[handKey].p);
        const ik = solveLeg(sh, T, upLen, foreLen, { x: -0.3, y: 0.2, z: side * 1 }); // elbow out and back
        elbow = elbow.lerp(new THREE.Vector3(ik.x, ik.y, ik.z), reach.w);
        wrist = T;
      }
      aim(up, fore, elbow);
      if (B[handKey]) {
        const free = wp(B[fore]).addScaledVector(fdir, 0.3);
        aim(fore, handKey, wrist ? free.lerp(wrist, reach.w) : free);
        // the hand: as much off the forearm's line as the pose has it (not the one reaching for the snow)
        q.setFromUnitVectors(fdir, hdir);
        if (wrist) q.slerp(q3.identity(), Math.min(1, reach.w));
        setWorldQuat(B[handKey], q.multiply(wq(B[handKey])));
        // ...and its palm turned over, the forearm taking half of it. The front hand about its own fingers: they stay where they
        // are, over the snow. The rear one (cocked back, that way) nearer the forearm's line: its wrist comes out straight
        if (A.roll) {
          const hq = wq(B[handKey]), axis = v4.set(TIP[0], TIP[1], side * TIP[2]).normalize().applyQuaternion(q.copy(hq).multiply(q3.copy(rest[handKey].q).invert()));
          if (side > 0) axis.lerp(hdir, 0.65).normalize();
          hq.premultiply(q3.setFromAxisAngle(axis, side * A.roll));
          setWorldQuat(B[fore], q.setFromAxisAngle(fdir, side * A.roll / 2).multiply(wq(B[fore])));
          setWorldQuat(B[handKey], hq);
        }
      }
    }

    // legs: IK to the bindings (front = left foot, towards the nose)
    const pole = { x: 1, y: 0, z: 0 };
    let thighs = 0; // how far they are raised to the front, both together
    [['lUpLeg', 'lLeg', 'lFoot', 0], ['rUpLeg', 'rLeg', 'rFoot', 1]].forEach(([up, lo, foot, k]) => {
      const f = pose.feet[k];
      const ankle = { x: f.x * legScale, y: ankleY + soleLift + (f.y - BODY.ankleY), z: f.z };
      const hj = wp(B[up]);
      const knee = solveLeg(hj, ankle, rest[up].p.distanceTo(rest[lo].p), rest[lo].p.distanceTo(rest[foot].p), pole);
      thighs += Math.atan2(knee.x - hj.x, hj.y - knee.y);
      aim(up, lo, knee);
      aim(lo, foot, ankle);
      // foot flat on the board, turned to the binding angle
      const ang = (k === 0 ? 1 : -1) * BINDING_DEG[k] * Math.PI / 180 + (k === 1 ? pose.rearFree * 0.6 : 0);
      setWorldQuat(B[foot], q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang).multiply(rest[foot].q.clone()));
    });
    setBelly?.(bellyOut(thighs / 2 + hipPitch));
  }

  return {
    object3d: holder, apply,
    head: B.head,
    bodyCapsules: rig.bodyCapsules,
    setHeadVisible: rig.setHeadVisible,
    info: { thigh: rig.thigh, shin: rig.shin, ankleY, legScale, height: rest.head.p.y, bones: Object.fromEntries(Object.entries(B).map(([k, b]) => [k, b?.name ?? null])) },
  };
}
