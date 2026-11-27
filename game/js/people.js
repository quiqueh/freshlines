// People skiing and boarding the pistes: draws the crowd from piste-people.js as instanced meshes, posed
// every frame (people-pose.js: legs, upper body, arms, pole plants). Simple rounded figures: a shaped
// jacket with a collar, jointed arms and legs, a face under a helmet or a beanie, goggles, some with a
// backpack. Skiers hold their poles and plant them as each turn starts (beginners snowplough); boarders
// stand sideways, shoulders turned down the hill, arms out for balance. Resort-agnostic.
//
// createPeople({ pistes, terrain, look, seed }) -> { object3d, update(dt, rider, camera), setEnabled(on), enabled, stats }
//   rider: the board state ({ position, velocity }) or null; camera: the view (new people appear out of it)
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { createPistePeople } from './piste-people.js';
import { createPoser, armIK, SHOULDER, UPPER, FORE } from './people-pose.js';
import { PALETTE } from './chairs.js';

const NEAR = 300, FAR = 900; // m: full figures up to NEAR (a few pixels tall there: the switch hardly shows), a block to FAR, nothing beyond
const SHIN = 0.44, THIGH = 0.44, ANKLE = 0.11, HIP_X = 0.085;
const SKIN = ['#f1c9a8', '#e2ad86', '#c68b63', '#94603f', '#5e3b27'];
const LENS = ['#ff8a2a', '#3d7bd9', '#d9b34a', '#2a2b30', '#c23a8a', '#4fc2b4'];
const BEANIE = ['#c0392b', '#1d1f22', '#e3bd3a', '#e8e8e6', '#1f3a68', '#2f7d4a', '#e0782a', '#6b3fa0'];
const PACK = ['#2b2d31', '#4a4f57', '#7d2e2a', '#2c4a6e', '#d8d8d2'];
const HAIR = ['#2a1d15', '#151414', '#5a3a22', '#b08a52', '#7a3b1f', '#8f8f8c'];
// a person's look beyond piste-people's colours, from their id (stable, no extra random draws there)
const hash = (id, salt) => { let h = Math.imul(id ^ salt, 2654435761) >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13; return (h >>> 0) / 4294967296; };

// capsule of radius r along +y from 0 to len (smooth: 8 sides)
const cap = (r, len, { sx = 1, sz = 1, seg = 8 } = {}) => new THREE.CapsuleGeometry(r, Math.max(0.001, len - 2 * r), 2, seg).translate(0, len / 2, 0).scale(sx, 1, sz);

// parts, each in its own pivot's frame (+y up the limb, +z forward / where the body faces, +x its left)
function parts() {
  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const tint = (g, hex) => {
    g = g.index ? g.toNonIndexed() : g;
    const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[3 * i] = c.r; a[3 * i + 1] = c.g; a[3 * i + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g;
  };
  // ski / board: a flat plank with turned-up ends (a ski only at the front)
  const tipUp = (w, z, dir) => new THREE.BoxGeometry(w, 0.02, 0.16).rotateX(-0.5 * dir).translate(0, 0.046, z + 0.066 * dir);
  const ski = mergeGeometries([box(0.075, 0.022, 1.5, 0, 0.011, 0), tipUp(0.075, 0.75, 1)]).translate(0, 0, 0.05);
  const board = mergeGeometries([box(0.27, 0.022, 1.25, 0, 0.011, 0), tipUp(0.27, 0.625, 1), tipUp(0.27, -0.625, -1)]);
  const boot = mergeGeometries([box(0.12, 0.13, 0.28, 0, 0.065, 0.03), box(0.115, 0.08, 0.18, 0, 0.16, -0.01)]);
  const shin = cap(0.06, SHIN + 0.04).translate(0, -0.02, 0);   // ankle -> knee (overlaps a little at the joints)
  const thigh = cap(0.072, THIGH + 0.04).translate(0, -0.02, 0); // knee -> hip
  // above the hips (frame at the hip joint between the legs): pelvis, then the jacket: hem a little wider
  // than the waist, chest, round shoulders, a standing collar
  const hips = cap(0.13, 0.42, { sz: 0.85 }).rotateZ(Math.PI / 2).translate(0.21, 0.03, 0);
  const prof = [[0.001, 0.06], [0.15, 0.065], [0.165, 0.1], [0.158, 0.16], [0.15, 0.22], [0.16, 0.32], [0.17, 0.42],
    [0.165, 0.48], [0.14, 0.535], [0.09, 0.575], [0.068, 0.59], [0.066, 0.65], [0.05, 0.655], [0.001, 0.655]];
  const torso = new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 12).scale(1.3, 1, 0.85);
  const upperArm = cap(0.052, UPPER + 0.03).translate(0, -0.015, 0);
  const forearm = cap(0.046, FORE + 0.02).translate(0, -0.01, 0);
  const glove = new THREE.SphereGeometry(0.05, 8, 6).scale(1, 1.3, 0.8).translate(0, 0.045, 0);
  // head (torso frame: drawn with the head's own turn about the neck)
  const face = new THREE.SphereGeometry(0.094, 12, 9).scale(0.95, 1.12, 1).translate(0, 0.725, 0.012);
  // hair: the back of the head below the helmet or beanie
  const hair = new THREE.SphereGeometry(0.099, 12, 6, Math.PI, Math.PI, Math.PI * 0.28, Math.PI * 0.42).scale(0.97, 1.12, 1.03).translate(0, 0.725, 0.008);
  const helmet = new THREE.SphereGeometry(0.119, 14, 9, 0, Math.PI * 2, 0, Math.PI * 0.56).scale(1, 1, 1.08).translate(0, 0.735, -0.004);
  const beanie = mergeGeometries([
    new THREE.SphereGeometry(0.111, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5).scale(1.02, 1.12, 1.08).translate(0, 0.745, 0),
    new THREE.CylinderGeometry(0.117, 0.117, 0.05, 14, 1, true).scale(1, 1, 1.08).translate(0, 0.75, 0),
    new THREE.SphereGeometry(0.034, 8, 6).translate(0, 0.875, -0.01),
  ].map((g) => g.toNonIndexed()));
  const band = (r, h, a0, a1) => new THREE.CylinderGeometry(r, r, h, 16, 1, true, a0, a1 - a0).scale(1, 1, 1.08).translate(0, 0.728, 0.006);
  const goggles = mergeGeometries([tint(band(0.121, 0.062, -0.95, 0.95), '#18191c'), tint(band(0.1205, 0.026, 0.9, 2 * Math.PI - 0.9), '#2a2b2f')]);
  const lens = band(0.124, 0.046, -0.82, 0.82);
  const pack = cap(0.1, 0.32, { sx: 1.3, sz: 0.55 }).translate(0, 0.17, -0.168);
  // a pole: 1 m from its tip (y = 0) up, with a basket; set from the fist to the tip every frame
  const poles = mergeGeometries([new THREE.CylinderGeometry(0.009, 0.007, 1, 5).translate(0, 0.5, 0), new THREE.CylinderGeometry(0.04, 0.04, 0.006, 8).translate(0, 0.07, 0)]);
  // far away: one block standing (a few pixels tall)
  const far = mergeGeometries([box(0.4, 0.75, 0.3, 0, 1.15, 0), box(0.3, 0.8, 0.25, 0, 0.4, 0)]);
  return { ski, board, boot, shin, thigh, hips, torso, upperArm, forearm, glove, face, hair, helmet, beanie, goggles, lens, pack, poles, far };
}

export function createPeople({ pistes, terrain, look, seed = 7 }) {
  const group = new THREE.Group();
  group.name = 'piste-people';
  const crowd = createPistePeople({ pistes, heightAt: terrain.heightAt, seed });
  const poser = createPoser();
  const MAX = 64; // people at once (piste-people caps at 48, friends may add a few)

  const mat = (roughness, opts = {}) => {
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness, ...opts });
    return look?.applyAtmosphere ? look.applyAtmosphere(m) : m;
  };
  const G = parts();
  const per = { ski: 2, boot: 2, shin: 2, thigh: 2, upperArm: 2, forearm: 2, glove: 2, poles: 2 }; // instances per person
  const mats = {
    gear: mat(0.4), dark: mat(0.6), pants: mat(0.85), jacket: mat(0.7), skin: mat(0.65), knit: mat(0.95),
    helmet: mat(0.35), goggles: mat(0.5, { vertexColors: true }), lens: mat(0.15, { metalness: 0.6 }),
    poles: mat(0.35, { color: 0x5d6166, metalness: 0.5 }), far: mat(0.75),
  };
  const P = {};
  const add = (name, geo, m, shadow = true) => {
    const mesh = new THREE.InstancedMesh(geo, mats[m], MAX * (per[name] || 1));
    mesh.name = 'people-' + name;
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false; // spread over the resort: the visible list is rebuilt every frame
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0;
    group.add(mesh);
    P[name] = mesh;
  };
  add('ski', G.ski, 'gear'); add('board', G.board, 'gear'); add('boot', G.boot, 'dark');
  add('shin', G.shin, 'pants'); add('thigh', G.thigh, 'pants'); add('hips', G.hips, 'pants');
  add('torso', G.torso, 'jacket'); add('upperArm', G.upperArm, 'jacket'); add('forearm', G.forearm, 'jacket');
  add('glove', G.glove, 'dark', false); add('face', G.face, 'skin'); add('hair', G.hair, 'knit', false); add('helmet', G.helmet, 'helmet');
  add('beanie', G.beanie, 'knit'); add('goggles', G.goggles, 'goggles', false); add('lens', G.lens, 'lens', false);
  add('pack', G.pack, 'jacket'); add('poles', G.poles, 'poles'); add('far', G.far, 'far', false);
  const pal = (list) => list.map((h) => new THREE.Color(h));
  const colours = Object.fromEntries(Object.entries(PALETTE).map(([k, list]) => [k, pal(list)]));
  colours.skin = pal(SKIN); colours.hair = pal(HAIR); colours.lens = pal(LENS); colours.beanie = pal(BEANIE); colours.pack = pal(PACK);
  const black = new THREE.Color('#202124');
  // give every instance a colour once, so parts drawn with a fixed colour still have the attribute
  for (const [k, m] of Object.entries(P)) if (!['poles', 'goggles'].includes(k)) for (let i = 0; i < MAX * (per[k] || 1); i++) m.setColorAt(i, black);

  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), sphere = new THREE.Sphere(new THREE.Vector3(), 1.6);
  const camPos = new THREE.Vector3();
  // could the camera see someone standing there? in the view and not behind the ground
  function seen(x, y, z) {
    if (!frustum.intersectsSphere(sphere.set(sphere.center.set(x, y + 1, z), 1.6))) return false;
    const dx = x - camPos.x, dy = y + 1.2 - camPos.y, dz = z - camPos.z;
    for (let i = 1; i < 12; i++) {
      const t = i / 12;
      if (terrain.heightAt(camPos.x + dx * t, camPos.z + dz * t) > camPos.y + dy * t + 0.5) return false;
    }
    return true;
  }

  const root = new THREE.Matrix4(), foot = new THREE.Matrix4(), body = new THREE.Matrix4(), M = new THREE.Matrix4();
  const torsoM = new THREE.Matrix4(), headM = new THREE.Matrix4(), T = new THREE.Matrix4(), L = new THREE.Matrix4();
  const q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const grip = new THREE.Vector3(), tip = new THREE.Vector3(), dir = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const pa = new THREE.Vector3(), pb = new THREE.Vector3();
  const n = {};
  const stats = { people: 0, drawn: 0, far: 0 };
  const put = (part, matrix, colour) => {
    const mesh = P[part], i = n[part]++;
    mesh.setMatrixAt(i, matrix);
    if (colour) mesh.setColorAt(i, colour);
  };
  // a limb piece from a to b ([x, y, z] in `frame`'s space): its +y along a -> b
  const bone = (part, frame, a, b, colour) => {
    pa.set(a[0], a[1], a[2]); pb.set(b[0], b[1], b[2]);
    q.setFromUnitVectors(up, dir.subVectors(pb, pa).normalize());
    put(part, M.multiplyMatrices(frame, L.compose(pa, q, one)), colour);
  };
  const alive = new Set();
  let sinceForget = 0;

  function update(dt, rider, camera) {
    camera.updateMatrixWorld();
    camPos.setFromMatrixPosition(camera.matrixWorld);
    frustum.setFromProjectionMatrix(pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const you = rider ? { x: rider.position.x, z: rider.position.z, vx: rider.velocity.x, vz: rider.velocity.z } : null;
    const step = Math.min(dt, 0.1);
    crowd.update(step, { cam: { x: camPos.x, y: camPos.y, z: camPos.z }, you, seen });
    for (const k in P) n[k] = 0;
    for (const p of crowd.people) {
      // everyone's pose moves on (pole plants keep their timing even out of view)
      const pose = poser.pose(p, step);
      const d = Math.hypot(p.x - camPos.x, p.y - camPos.y, p.z - camPos.z);
      if (d > FAR || !frustum.intersectsSphere(sphere.set(sphere.center.set(p.x, p.y + 1, p.z), 1.6))) continue;
      const g = p.grow;
      // root: on the snow, facing the way they go, leaning into the turn; their build
      root.compose(v.set(p.x, p.y, p.z), q.setFromEuler(e.set(0, Math.PI - p.heading, p.lean, 'YZX')), s.set(p.w * g, p.h * g, p.w * g));
      const jacket = colours.jacket[p.jacket], pants = colours.pants[p.pants];
      if (d > NEAR) { put('far', root, jacket); continue; }
      // the slope under them (nose down), then the body: skiers face ahead, boarders sideways
      foot.copy(root).multiply(T.makeRotationX(p.pitch));
      const board = p.kind === 'board';
      const yaw = board ? -p.stance * Math.PI / 2 : 0;
      body.copy(foot).multiply(T.makeRotationY(yaw));
      const c = p.crouch, a = board ? 0.3 + 0.4 * c : 0.3 + 0.55 * c, b = a * 1.1, lean = 0.28 + 0.35 * c;
      const spread = board ? 0.24 : p.plough ? 0.2 : 0.11;
      // hips over the feet, as low as they crouch
      const hipH = ANKLE + SHIN * Math.cos(a) + THIGH * Math.cos(b);
      const hipZ = SHIN * Math.sin(a) - THIGH * Math.sin(b);
      for (const side of [1, -1]) {
        const lead = pose.lead[side === 1 ? 0 : 1];
        // ski / boot, then the leg solved from hip to ankle, knee bending forward
        if (!board) {
          const toe = p.plough ? -side * 0.17 : 0; // snowplough: tips in (not crossing), tails out
          M.copy(foot).multiply(T.makeTranslation(side * spread, 0, lead)).multiply(T.makeRotationY(toe));
          put('ski', M, colours.gear[p.gear]);
        }
        M.copy(body).multiply(T.makeTranslation(side * spread, board ? 0.022 : 0.02, lead));
        put('boot', M, null);
        const ankle = [side * spread, (board ? 0.022 : 0.02) + ANKLE, lead];
        const leg = armIK([side * HIP_X, hipH, hipZ], ankle, [0, 0, 1], THIGH, SHIN);
        bone('shin', body, leg.hand, leg.elbow, pants);
        bone('thigh', body, leg.elbow, [side * HIP_X, hipH, hipZ], pants);
      }
      if (board) put('board', foot, colours.gear[p.gear]);
      // hips and up: the upper body leaning forward; skiers' chest kept down the hill (twist) and more
      // upright than the legs (roll); boarders' shoulders turned down the hill
      const twist = (board ? p.stance * 0.4 : 0) + pose.twist;
      torsoM.copy(body).multiply(T.makeTranslation(0, hipH, hipZ)).multiply(T.makeRotationY(twist))
        .multiply(T.makeRotationZ(pose.roll)).multiply(T.makeRotationX(lean));
      put('hips', torsoM, pants);
      put('torso', torsoM, jacket);
      if (hash(p.id, 77) < 0.22) put('pack', torsoM, colours.pack[Math.floor(hash(p.id, 78) * PACK.length)]);
      // arms: shoulder -> elbow -> fist, elbows out and back
      for (const side of [1, -1]) {
        const i = side === 1 ? 0 : 1, S = [side * SHOULDER[0], SHOULDER[1], SHOULDER[2]];
        const arm = armIK(S, pose.hands[i], board ? [side * 0.3, -0.4, -0.85] : [side * 0.7, -0.2, -0.6]); // elbows out and back (boarders: relaxed, down)
        bone('upperArm', torsoM, S, arm.elbow, jacket);
        bone('forearm', torsoM, arm.elbow, arm.hand, jacket);
        bone('glove', torsoM, arm.hand, [2 * arm.hand[0] - arm.elbow[0], 2 * arm.hand[1] - arm.elbow[1], 2 * arm.hand[2] - arm.elbow[2]], null);
        if (!board) {
          // the pole from the fist down to its tip (behind the boot, or planted by it)
          grip.set(arm.hand[0], arm.hand[1], arm.hand[2]).applyMatrix4(torsoM);
          const t = pose.tips[i];
          tip.set(t[0], t[1], t[2]).applyMatrix4(body);
          dir.subVectors(grip, tip);
          const len = dir.length() / (p.h * g) + 0.1;          // the build's scale is in the matrices
          q.setFromUnitVectors(up, dir.normalize());
          M.compose(tip, q, s.set(p.w * g, len * p.h * g, p.w * g));
          put('poles', M, null);
        }
      }
      // head up, looking where they go (against the body's lean forward)
      headM.copy(torsoM).multiply(T.makeTranslation(0, 0.63, 0)).multiply(T.makeRotationZ(-pose.roll * 0.6))
        .multiply(T.makeRotationX(-lean * 0.8)).multiply(T.makeRotationY((board ? p.stance * 0.6 : 0) - pose.twist * 0.7))
        .multiply(T.makeTranslation(0, -0.63, 0));
      put('face', headM, colours.skin[Math.floor(hash(p.id, 11) * SKIN.length)]);
      put('hair', headM, colours.hair[Math.floor(hash(p.id, 13) * HAIR.length)]);
      if (hash(p.id, 23) < 0.25) put('beanie', headM, colours.beanie[Math.floor(hash(p.id, 24) * BEANIE.length)]);
      else put('helmet', headM, colours.helmet[p.helmet]);
      put('goggles', headM, null);
      put('lens', headM, colours.lens[Math.floor(hash(p.id, 31) * LENS.length)]);
    }
    for (const [k, mesh] of Object.entries(P)) {
      mesh.count = n[k];
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    if ((sinceForget += step) > 5) { // drop pose state of people who have gone
      sinceForget = 0; alive.clear();
      for (const p of crowd.people) alive.add(p.id);
      poser.forget(alive);
    }
    stats.people = crowd.people.length; stats.drawn = n.hips + n.far; stats.far = n.far;
  }

  function setEnabled(on) { crowd.setEnabled(on); group.visible = !!on; }

  return { object3d: group, update, setEnabled, get enabled() { return crowd.enabled; }, stats, crowd, poser };
}
