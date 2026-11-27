// Moving chairs on the chairlifts and the people on them. Positions and riders come from lift-loop.js
// (pure, tested); this draws them as instanced meshes, updated every frame. Resort-agnostic.
//
// createChairs({ loops, look, chairGeo, chairMat }) -> { object3d, update(time, camera), stats }
//   loops: createLiftLoop(...) per chairlift; time: seconds (any clock: the lifts never stop)
// People: simple seated figures (helmet, jacket, pants, boots) with skis or a board hanging from
// their feet, each in its own colours and build; heads turn now and then; skiers hold their poles
// across their lap. Chairs swing a little (lift-loop.js) and the safety bar is down while people ride.
// Seen mostly from 20 m and more; a closer, detailed layer can come later (your own characters).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SEATS } from './lift-loop.js';

// palettes (indices from lift-loop.js riders(); sizes in its COLOURS)
export const PALETTE = {
  jacket: ['#c0392b', '#e0782a', '#1f3a68', '#128a8a', '#e3bd3a', '#1d1f22', '#e8e8e6', '#6b3fa0', '#2f7d4a', '#4a90c8'],
  pants: ['#1c1d20', '#3a3d42', '#222c44', '#8f8466', '#d9d8d2', '#4c5238'],
  helmet: ['#1a1a1a', '#e6e6e6', '#7a7d82', '#a8322a'],
  gear: ['#d8d8d8', '#1e1e1e', '#c0392b', '#2a6db0', '#e0a030', '#3a8a5a'],
};
const SEAT_X = [-0.6, 0, 0.6];
const BENCH_Y = -2.15; // top of the bench below the grip (markers.js chair: drop 2.2, bench 0.1 thick)

// seated figure in the seat's frame: +z = the way the chair faces, origin on the bench at the seat's centre.
// Rounded pieces (capsules) so it reads as a person, not a stack of boxes; few triangles each.
// capsule of radius r from point a to point b ([x, y, z]), squashed by sx/sz across (wider bodies)
export function limb(r, a, b, { sx = 1, sz = 1 } = {}) {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), L = d.length();
  const g = new THREE.CapsuleGeometry(r, Math.max(0.001, L), 1, 6).scale(sx, 1, sz);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
  return g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
}
const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
function figureParts() {
  const legs = (f) => [-0.1, 0.1].map(f);
  const jacket = mergeGeometries([
    limb(0.15, [0, 0.2, -0.02], [0, 0.55, -0.07], { sx: 1.25, sz: 0.85 }),        // torso, leaning back a little
    ...[-1, 1].map((s) => limb(0.05, [0.22 * s, 0.57, -0.05], [0.25 * s, 0.32, 0.0])), // upper arms
    ...[-1, 1].map((s) => limb(0.045, [0.25 * s, 0.3, 0.02], [0.22 * s, 0.25, 0.3])),  // forearms on the thighs
  ]);
  const pants = mergeGeometries([
    limb(0.13, [-0.08, 0.1, 0.0], [0.08, 0.1, 0.0], { sz: 1.1 }),                  // seat
    ...legs((x) => limb(0.068, [x, 0.08, 0.04], [x, 0.08, 0.44])),                 // thighs
    ...legs((x) => limb(0.06, [x, 0.07, 0.46], [x, -0.32, 0.5])),                  // shins
  ]);
  const dark = mergeGeometries([
    ...legs((x) => box(0.12, 0.12, 0.27, x, -0.4, 0.54)),                          // boots
    ...[-1, 1].map((s) => new THREE.SphereGeometry(0.05, 6, 4).translate(0.22 * s, 0.25, 0.33)), // gloves
  ]);
  // head: helmet (instance colour) with dark goggles (vertex colour, so they stay dark), turned as one
  const tint = (g, hex) => {
    const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[3 * i] = c.r; a[3 * i + 1] = c.g; a[3 * i + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g;
  };
  const helmet = mergeGeometries([
    tint(new THREE.SphereGeometry(0.125, 10, 7).scale(1, 1.05, 1.1).translate(0, 0.76, 0).toNonIndexed(), '#ffffff'),
    tint(box(0.17, 0.06, 0.05, 0, 0.75, 0.115).toNonIndexed(), '#1d1e20'),
  ]);
  // ski poles across the lap, in the hands: two, crossing a little
  const poles = mergeGeometries([
    limb(0.009, [-0.58, 0.25, 0.31], [0.62, 0.28, 0.36]),
    limb(0.009, [-0.6, 0.28, 0.37], [0.6, 0.24, 0.32]),
  ]);
  // skis: a pair under the boots, tips forward and dropping a little; board: across, hanging off one foot
  const skis = mergeGeometries(legs((x) => new THREE.BoxGeometry(0.075, 0.025, 1.7).rotateX(0.22).translate(x, -0.48, 0.6)));
  const board = new THREE.BoxGeometry(1.5, 0.025, 0.27).rotateZ(-0.32).translate(0.32, -0.62, 0.54);
  // far away (a few pixels tall): one block for the body and one for the legs, in the jacket colour
  const far = mergeGeometries([box(0.36, 0.78, 0.28, 0, 0.42, -0.02), box(0.3, 0.14, 0.45, 0, 0.08, 0.24), box(0.26, 0.42, 0.13, 0, -0.14, 0.47)]);
  return { jacket, pants, dark, helmet, poles, skis, board, far };
}

const NEAR = 250, FAR = 700; // m: full figures up to NEAR, simple blocks to FAR, nothing beyond (sub-pixel)
const HEAD_Y = 0.76;

// safety bar in the chair's frame, down (in front of the riders); it pivots at the top of the backrest
const BAR_PIVOT = new THREE.Vector3(0, -1.55, -0.12), BAR_UP = -1.75; // rad about x: raised over the heads
function barGeometry() {
  const parts = [limb(0.022, [-0.97, -1.8, 0.5], [0.97, -1.8, 0.5])];
  for (const x of [-0.97, 0.97]) parts.push(limb(0.02, [x, BAR_PIVOT.y, BAR_PIVOT.z], [x, -1.8, 0.5]));
  return mergeGeometries(parts);
}

export function createChairs({ loops, look, chairGeo, chairMat }) {
  const group = new THREE.Group();
  group.name = 'chairs';
  const total = loops.reduce((n, l) => n + l.count, 0);
  const inst = (geo, mat, n, name) => {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
    m.name = name;
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false; // spread over the whole resort; instance bounds would need recomputing
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(m);
    return m;
  };
  const chairs = inst(chairGeo, chairMat, total, 'lift-chairs');
  chairs.count = total;
  const bars = inst(barGeometry(), chairMat, total, 'lift-bars');
  bars.count = total;

  // people: one instanced mesh per part, coloured per instance (white material x instance colour)
  const mat = (roughness, opts = {}) => {
    const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness, ...opts });
    return look?.applyAtmosphere ? look.applyAtmosphere(m) : m;
  };
  const G = figureParts(), maxP = total * SEATS;
  const P = {
    jacket: inst(G.jacket, mat(0.7), maxP, 'lift-people-jackets'),
    pants: inst(G.pants, mat(0.85), maxP, 'lift-people-pants'),
    dark: inst(G.dark, mat(0.6), maxP, 'lift-people-boots'),
    helmet: inst(G.helmet, mat(0.35, { vertexColors: true }), maxP, 'lift-people-helmets'),
    poles: inst(G.poles, mat(0.35, { color: 0x5d6166, metalness: 0.5 }), maxP, 'lift-people-poles'),
    skis: inst(G.skis, mat(0.4), maxP, 'lift-people-skis'),
    board: inst(G.board, mat(0.4), maxP, 'lift-people-boards'),
    far: inst(G.far, mat(0.75), maxP, 'lift-people-far'),
  };
  P.far.castShadow = false; // too far for its shadow to show
  const colours = Object.fromEntries(Object.entries(PALETTE).map(([k, list]) => [k, list.map((h) => new THREE.Color(h))]));
  const black = new THREE.Color('#202124');
  // instance colours exist once set: give every slot one so the buffers are created
  for (const [k, m] of Object.entries(P)) if (k !== 'poles') for (let i = 0; i < maxP; i++) m.setColorAt(i, k === 'dark' ? black : colours.jacket[0]);

  const m = new THREE.Matrix4(), seatM = new THREE.Matrix4(), headM = new THREE.Matrix4(), barM = new THREE.Matrix4();
  const tmpM = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1), c = {};
  const stats = { chairs: total, people: 0 };

  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), sphere = new THREE.Sphere(new THREE.Vector3(), 2.5);

  // camera (optional): people outside its view aren't drawn; far ones as blocks (NEAR, FAR)
  function update(time, camera) {
    let k = 0;
    const n = { jacket: 0, pants: 0, dark: 0, helmet: 0, poles: 0, skis: 0, board: 0, far: 0 };
    let nBars = 0;
    if (camera) {
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    }
    const cp = camera?.position;
    const put = (part, colour, M = seatM) => {
      const mesh = P[part], i = n[part]++;
      mesh.setMatrixAt(i, M);
      if (colour) mesh.setColorAt(i, colour);
    };
    for (const loop of loops) {
      for (let i = 0; i < loop.count; i++, k++) {
        loop.chair(i, time, c, false);
        // near and in view: swinging, safety bar, full figures; far: a still chair, blocks; out of range: chair only
        let near = !camera, show = !camera;
        if (camera) {
          const d = Math.hypot(c.x - cp.x, c.y - cp.y, c.z - cp.z);
          show = d <= FAR && frustum.intersectsSphere(sphere.set(sphere.center.set(c.x, c.y - 1.8, c.z), 2.5));
          near = show && d <= NEAR;
        }
        if (near) loop.swing(c, i, time);
        // hanging from the grip: heading, then the swing (roll sideways, pitch fore and aft)
        m.compose(p.set(c.x, c.y, c.z), q.setFromEuler(e.set(c.pitch, c.yaw, c.roll, 'YZX')), one);
        chairs.setMatrixAt(k, m);
        if (!show) continue;
        const riders = loop.riders(i, c.lap, c.s);
        if (near) {
          // the bar: down while people ride, raised over the heads otherwise (too thin to see far off)
          const ang = BAR_UP * (1 - loop.bar(c.s, riders.length > 0));
          barM.makeTranslation(BAR_PIVOT.x, BAR_PIVOT.y, BAR_PIVOT.z)
            .multiply(tmpM.makeRotationX(ang)).multiply(tmpM.makeTranslation(-BAR_PIVOT.x, -BAR_PIVOT.y, -BAR_PIVOT.z)).premultiply(m);
          bars.setMatrixAt(nBars++, barM);
        }
        if (!riders.length) continue;
        for (const r of riders) {
          // each their own build: a little taller or shorter, broader or slimmer
          seatM.makeScale(r.w, r.h, r.w).premultiply(tmpM.makeTranslation(SEAT_X[r.seat], BENCH_Y, 0)).premultiply(m);
          if (!near) { put('far', colours.jacket[r.jacket]); continue; }
          put('jacket', colours.jacket[r.jacket]);
          put('pants', colours.pants[r.pants]);
          put('dark', null);
          // the head wanders: ahead, to the side, down at the snow, slowly (each person in their own time)
          const ph = r.look * 6.283;
          const yaw = Math.max(-1, Math.min(1, 0.7 * Math.sin(time * 0.31 + ph) + 0.35 * Math.sin(time * 0.83 + 2 * ph)));
          const pitch = 0.18 + 0.15 * Math.sin(time * 0.23 + 1.5 * ph);
          headM.makeTranslation(0, HEAD_Y, 0).multiply(tmpM.makeRotationFromEuler(e.set(pitch, yaw, 0, 'YXZ')))
            .multiply(tmpM.makeTranslation(0, -HEAD_Y, 0)).premultiply(seatM);
          put('helmet', colours.helmet[r.helmet], headM);
          if (r.kind === 'ski') put('poles', null);
          put(r.kind === 'ski' ? 'skis' : 'board', colours.gear[r.gear]);
        }
      }
    }
    chairs.instanceMatrix.needsUpdate = true;
    bars.count = nBars;
    bars.instanceMatrix.needsUpdate = true;
    for (const [part, mesh] of Object.entries(P)) {
      mesh.count = n[part];
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    stats.people = n.jacket; stats.farPeople = n.far;
  }
  update(0);

  return { object3d: group, update, stats };
}
