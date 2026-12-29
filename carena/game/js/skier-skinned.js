// The rigged skier mesh (GLB, the same humanoid skeleton as the snowboarder) driven by skier-pose.js.
// Skis and poles are code (skier.js). The rig itself (loading, bones, rest pose, helpers) is shared:
// rider-skinned.js loadRig.
//
// loadSkinnedSkier(url, look) -> Promise<{ object3d, apply(pose, aimPole), grips, head, bodyCapsules(), setHeadVisible(on) }>
//   aimPole(k, grip) -> unit direction of pole k (0 left, 1 right) from a grip point (skier.js decides
//   where the basket goes); apply turns each hand so that pole runs through its fist, and leaves the fist's
//   centre in grips[k] (skier frame)
// Frame (skier.js): -z = ski tips, +x = right, +y = up. The mesh faces the tips.
//
// Fists: the mesh has no finger bones (an open glove), so each glove gets one at load: the part past the
// knuckles is moved onto a new 'knuckle' bone under the hand (weights blended over ~2.5 cm), which curls
// the fingers round the pole.
import * as THREE from 'three';
import { loadRig } from './rider-skinned.js';
import { solveLeg } from './rider-pose.js';
import { SKI_BODY } from './skier-pose.js';

export const SOLE_LIFT = 0.045; // ski + binding plate under the boot soles (skier.js builds them this thick)

export async function loadSkinnedSkier(url, look, onProgress) {
  const rig = await loadRig(url, look, { yaw: Math.PI, name: 'skier-skinned', onProgress }); // glTF faces +Z: turn to the tips
  const { holder, B, rest, spineChain, ankleY, aim, setWorldQuat, wp } = rig;
  const legScale = (rig.thigh + rig.shin) / (SKI_BODY.thigh + SKI_BODY.shin);
  const q = new THREE.Quaternion(), e = new THREE.Euler();
  const Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
  const lift = (y) => ankleY + SOLE_LIFT + (y - SKI_BODY.ankleY); // pose height -> this mesh
  const hands = [makeFist(rig, 'lHand', 'lForeArm'), makeFist(rig, 'rHand', 'rForeArm')];
  rebind(rig, hands);
  const grips = [new THREE.Vector3(), new THREE.Vector3()];
  const CURL = 1.65; // rad: fingers round the grip
  const WRIST = 0.6; // rad: how far a wrist bends off the forearm's line while pushing with the poles
  const LEGS = [['lUpLeg', 'lLeg', 'lFoot', 0], ['rUpLeg', 'rLeg', 'rFoot', 1]];
  const REACH = 0.995; // of a leg's length: as far as a boot may be from its hip (never dead straight)

  function apply(pose, aimPole = null) {
    rig.begin();

    // hips: placed (scaled to this mesh's legs), turned and rolled a little with the upper body
    const hipTarget = new THREE.Vector3(pose.hip.x * legScale, lift(pose.hip.y * legScale + SKI_BODY.ankleY * (1 - legScale)), pose.hip.z * legScale);
    // the hips moved by `delta` (in the skier frame), the whole body with them
    const moveHips = (delta) => {
      const parent = B.hips.parent;
      parent.updateWorldMatrix(true, false);
      const hw = B.hips.getWorldPosition(new THREE.Vector3()).add(delta.applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(holder.matrixWorld)));
      B.hips.position.copy(hw.applyMatrix4(new THREE.Matrix4().copy(parent.matrixWorld).invert()));
      B.hips.updateMatrixWorld(true);
    };
    moveHips(hipTarget.sub(wp(B.hips)));
    // a skier folds at the hips: the pelvis takes half the forward bend, the spine the rest
    // ...and half the angulation (shoulders back towards level)
    e.set(-0.5 * pose.torsoPitch, 0.3 * pose.torsoYaw, 0.5 * pose.torsoLean, 'YXZ');
    setWorldQuat(B.hips, q.setFromEuler(e).multiply(rest.hips.q.clone()));
    // both boots within their legs' reach. In the deepest carves the outside boot is further from its hip than
    // that leg is long (the boots stand as wide as the skis, this mesh's legs are a little short for that): the
    // leg went straight and the boot hung up to 7 cm over its ski. The hips go towards that boot by what is
    // missing, before anything else is posed on them (so the arms and the poles come along)
    for (let pass = 0; pass < 2; pass++) {
      for (const [up, lo, foot, k] of LEGS) {
        const f = pose.feet[k], hj = wp(B[up]);
        const to = new THREE.Vector3(f.x - hj.x, lift(f.y) - hj.y, f.z - hj.z), d = to.length();
        const reach = REACH * (rest[up].p.distanceTo(rest[lo].p) + rest[lo].p.distanceTo(rest[foot].p));
        if (d > reach) moveHips(to.multiplyScalar((d - reach) / d));
      }
    }

    // spine: bend towards the tips, counter-rotation and angulation spread over the chain
    const chain = spineChain.map((_, i) => 'spine' + i);
    chain.forEach((k, i) => {
      const f = (i + 1) / chain.length;
      e.set(-pose.torsoPitch * (0.5 + 0.5 * f), pose.torsoYaw * f, pose.torsoLean * (0.5 + 0.5 * f), 'YXZ');
      setWorldQuat(B[k], q.setFromEuler(e).multiply(rest[k].q.clone()));
    });
    // head: goes with the body (the same lean as the chest), lifted a little to look ahead, turned down the line
    for (const k of ['neck', 'head']) if (B[k]) {
      const full = k === 'head';
      e.set(-pose.torsoPitch * (full ? 0.35 : 0.7), full ? pose.headYaw : (pose.headYaw + pose.torsoYaw) / 2, pose.torsoLean, 'YXZ');
      setWorldQuat(B[k], q.setFromEuler(e).multiply(rest[k].q.clone()));
    }

    // arms: two-bone IK to the hands (given from the shoulder, in the chest frame), elbows out and back
    const chestRot = new THREE.Quaternion().setFromEuler(e.set(-pose.torsoPitch, pose.torsoYaw, pose.torsoLean, 'YXZ'));
    [['lUpArm', 'lForeArm', 'lHand', 0, -1], ['rUpArm', 'rForeArm', 'rHand', 1, 1]].forEach(([up, fore, hand, k, sd]) => {
      if (!B[hand]) return;
      const sh = wp(B[up]);
      const h = pose.hands[k];
      const target = new THREE.Vector3(h.x, h.y, h.z).applyQuaternion(chestRot).add(sh);
      const elbowPole = new THREE.Vector3(sd * 1, -0.2, 0.7).applyQuaternion(chestRot);
      const elbow = solveLeg(sh, target, rest[up].p.distanceTo(rest[fore].p), rest[fore].p.distanceTo(rest[hand].p), elbowPole);
      aim(up, fore, elbow);
      aim(fore, hand, target);
      // the fist round the pole: thumb side up the pole, the back of the hand continuing the forearm
      const H = hands[k];
      const wrist = wp(B[hand]), along = wrist.clone().sub(wp(B[fore])).normalize();
      const estimate = wrist.clone().addScaledVector(along, H.knuckle);
      const dir = aimPole ? aimPole(k, estimate) : new THREE.Vector3(0, -1, 0);
      const thumb = dir.clone().negate();
      const hb = along.clone().addScaledVector(thumb, -along.dot(thumb));
      if (hb.lengthSq() < 1e-6) hb.set(0, 0, -1).addScaledVector(thumb, thumb.z); // forearm along the pole: any
      hb.normalize();
      // pushing with the poles (pose.wristLoose): the wrist gives. A pole in line with the forearm (the end of
      // a push) would bend a fist that grips it square a full 90° at the wrist; the hand turns only WRIST rad
      // off the forearm's line and the pole swings in it for the rest, as it does in a skier's hand
      const loose = pose.wristLoose || 0;
      if (loose > 0) {
        const bend = Math.acos(THREE.MathUtils.clamp(along.dot(hb), -1, 1)), to = bend + (Math.min(bend, WRIST) - bend) * loose;
        if (to < bend - 1e-4) {
          const axis = new THREE.Vector3().crossVectors(along, hb);
          if (axis.lengthSq() > 1e-8) {
            hb.copy(along).applyAxisAngle(axis.normalize(), to);
            thumb.addScaledVector(hb, -thumb.dot(hb)).normalize();
          }
        }
      }
      const third = new THREE.Vector3().crossVectors(thumb, hb);   // right-handed, as the rest basis
      const palm = third.clone().multiplyScalar(H.hand);
      const to = new THREE.Matrix4().makeBasis(thumb, hb, third);
      const turn = new THREE.Quaternion().setFromRotationMatrix(to.multiply(H.restBasisT));
      setWorldQuat(B[hand], turn.multiply(rest[hand].q.clone()));
      H.bone.quaternion.setFromAxisAngle(H.curlAxis, CURL);
      H.bone.updateMatrixWorld(true);
      // the fist's centre: past the palm, towards the curled fingers
      grips[k].copy(wrist).addScaledVector(hb, 0.8 * H.knuckle).addScaledVector(palm, 0.025);
    });

    // legs: IK to the boots on the skis, knees forward (and in, in a snowplough); boots turned with the skis
    LEGS.forEach(([up, lo, foot, k]) => {
      const f = pose.feet[k];
      const ankle = { x: f.x, y: lift(f.y), z: f.z };
      const knee = solveLeg(wp(B[up]), ankle, rest[up].p.distanceTo(rest[lo].p), rest[lo].p.distanceTo(rest[foot].p), pose.knees[k]);
      aim(up, lo, knee);
      aim(lo, foot, ankle);
      q.setFromAxisAngle(Y, pose.skiYaw[k]).multiply(new THREE.Quaternion().setFromAxisAngle(Z, pose.skiRoll[k]));
      setWorldQuat(B[foot], q.clone().multiply(rest[foot].q.clone()));
    });
  }

  return {
    object3d: holder, apply,
    head: B.head,
    grips,
    bodyCapsules: rig.bodyCapsules,
    setHeadVisible: rig.setHeadVisible,
    info: { thigh: rig.thigh, shin: rig.shin, ankleY, legScale, height: rest.head.p.y },
  };
}

// ---- fists (see the top) ----
// At load, in the rest pose: find the glove (vertices mostly on the hand bone), the knuckle line across it
// and the palm side, and add the knuckle bone. Everything measured in the skier frame (the rig's holder).
function makeFist(rig, handKey, foreKey) {
  const { holder, model, B, rest } = rig;
  const hand = B[handKey];
  holder.updateMatrixWorld(true);
  const toHolder = new THREE.Matrix4().copy(holder.matrixWorld).invert();
  const wrist = rest[handKey].p.clone(), hdir = wrist.clone().sub(rest[foreKey].p).normalize();
  let mesh = null;
  model.traverse((o) => { if (!mesh && o.isSkinnedMesh && o.skeleton.bones.includes(hand)) mesh = o; });
  const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight, hi = mesh.skeleton.bones.indexOf(hand);
  const pts = [], v = new THREE.Vector3();
  const toH = new THREE.Matrix4().multiplyMatrices(toHolder, mesh.matrixWorld);
  for (let i = 0; i < si.count; i++) {
    let w = 0;
    for (let c = 0; c < 4; c++) if (si.getComponent(i, c) === hi) w += sw.getComponent(i, c);
    if (w <= 0) continue;
    mesh.getVertexPosition(i, v).applyMatrix4(toH);
    pts.push({ i, w, t: v.clone().sub(wrist).dot(hdir), p: v.clone() });
  }
  const tMax = Math.max(...pts.filter((q) => q.w > 0.5).map((q) => q.t));
  const knuckle = 0.47 * tMax;                       // palm ~ half the glove's length past the wrist
  // across the knuckles: the fingers' widest direction (2D PCA across the hand's axis)
  const a = new THREE.Vector3(0, 1, 0).cross(hdir); if (a.lengthSq() < 1e-6) a.set(1, 0, 0); a.normalize();
  const b = new THREE.Vector3().crossVectors(hdir, a);
  const fingers = pts.filter((q) => q.w > 0.5 && q.t > knuckle);
  const c0 = fingers.reduce((s, q) => s.add(q.p), new THREE.Vector3()).multiplyScalar(1 / fingers.length);
  let saa = 0, sbb = 0, sab = 0;
  for (const q of fingers) { const d = q.p.clone().sub(c0); const x = d.dot(a), y = d.dot(b); saa += x * x; sbb += y * y; sab += x * y; }
  const ang = 0.5 * Math.atan2(2 * sab, saa - sbb);
  const across = a.clone().multiplyScalar(Math.cos(ang)).addScaledVector(b, Math.sin(ang)).normalize();
  // the palm side: where the (relaxed, half-curled) fingertips hang off the hand's axis
  const tips = pts.filter((q) => q.w > 0.5 && q.t > 0.8 * tMax);
  const off = tips.reduce((s, q) => s.add(q.p.clone().sub(wrist).addScaledVector(hdir, -q.p.clone().sub(wrist).dot(hdir))), new THREE.Vector3());
  let palm = new THREE.Vector3().crossVectors(across, hdir).normalize();
  if (palm.dot(off) < 0) palm.negate();
  // the thumb side of 'across': forward at rest (the skier faces -z)
  let thumb = across.clone();
  if (thumb.z > 0) thumb.negate();
  const handed = Math.sign(new THREE.Vector3().crossVectors(thumb, hdir).dot(palm)) || 1;
  // the knuckle bone, under the hand
  const bone = new THREE.Bone();
  bone.name = handKey + 'Knuckle';
  hand.add(bone);
  hand.updateMatrixWorld(true);
  const knucklePt = wrist.clone().addScaledVector(hdir, knuckle).applyMatrix4(holder.matrixWorld);
  bone.position.copy(hand.worldToLocal(knucklePt));
  bone.updateMatrixWorld(true);
  // curl axis in the bone's (= the hand's, unrotated) local frame: fingers turn towards the palm
  const handQ = rest[handKey].q.clone().invert();
  const curlAxis = new THREE.Vector3().crossVectors(hdir, palm).normalize().applyQuaternion(handQ).normalize(); // (hdir x palm) x hdir = palm
  // the hand's rest basis (thumb, along, palm), transposed: to turn it onto a pole's
  const restBasisT = new THREE.Matrix4().makeBasis(thumb, hdir, palm.clone().multiplyScalar(handed)).transpose();
  return { bone, mesh, hi, pts, knuckle, curlAxis, restBasisT, hand: handed };
}

// give the knuckle bones their skin: the glove past the knuckles moves from the hand to its knuckle bone
function rebind(rig, fists) {
  const mesh = fists[0].mesh;
  const sk = mesh.skeleton;
  const bones = [...sk.bones, ...fists.map((f) => f.bone)];
  const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
  fists.forEach((f, n) => {
    const ki = sk.bones.length + n;
    for (const q of f.pts) {
      const share = THREE.MathUtils.smoothstep(q.t, f.knuckle - 0.01, f.knuckle + 0.015);
      if (share <= 0) continue;
      for (let c = 0; c < 4; c++) {
        if (si.getComponent(q.i, c) !== f.hi) continue;
        const w = sw.getComponent(q.i, c), moved = w * share;
        sw.setComponent(q.i, c, w - moved);
        // into an empty slot, else onto the smallest other weight's slot (that weight joins the hand's)
        let slot = -1;
        for (let d = 0; d < 4; d++) if (d !== c && sw.getComponent(q.i, d) === 0) { slot = d; break; }
        if (slot < 0) {
          let min = Infinity;
          for (let d = 0; d < 4; d++) if (d !== c && sw.getComponent(q.i, d) < min) { min = sw.getComponent(q.i, d); slot = d; }
          sw.setComponent(q.i, c, sw.getComponent(q.i, c) + min);
        }
        si.setComponent(q.i, slot, ki);
        sw.setComponent(q.i, slot, moved);
        break;
      }
    }
    f.pts = null;
  });
  si.needsUpdate = true; sw.needsUpdate = true;
  // bind again with the new bones, keeping the file's own bind matrices (recomputing them from the posed
  // scene breaks this model): a knuckle bone's is its hand's, moved by its offset from the wrist
  const inverses = [...sk.boneInverses, ...fists.map((f) =>
    new THREE.Matrix4().makeTranslation(f.bone.position.clone().negate()).multiply(sk.boneInverses[f.hi]))];
  mesh.bind(new THREE.Skeleton(bones, inverses), mesh.bindMatrix);
}
