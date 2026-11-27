// The snowboarder: board, bindings and a jointed figure, posed every frame from rider-pose.js.
// Look from the reference: orange hooded jacket, khaki pants, black gloves, boots and helmet,
// orange mirrored goggles. Board: grey-green ink-marbled top sheet with dark blots and orange
// tip/tail corners (drawn here; no brand marks). Resort-agnostic.
//
// createRiderModel(look) -> { object3d, apply(pose) }
// Frame (rider.js): -z = nose, +x = toe side, +y = up; origin on the board's top surface.
import * as THREE from 'three';
import { BODY, solveLeg } from './rider-pose.js';

const BOARD = { half: 0.78, contact: 0.6, waist: 0.125, wide: 0.145, thick: 0.012, rise: 0.05 };
const BINDING_DEG = [15, -6]; // front, rear (duck stance)
const COL = {
  jacket: '#ef5a1c', pants: '#a6977a', black: '#171717', helmet: '#1d1d1f', lens: '#ff7a1e',
  skin: '#c68f74', base: '#1a1b1c', edge: '#2a2b2d', strap: '#1b1c1e', shell: '#2b2d30', plate: '#232426',
};

function mat(look, color, opts = {}) {
  const m = new THREE.MeshStandardMaterial({ color: new THREE.Color(color), roughness: 0.75, metalness: 0, ...opts });
  return look?.applyAtmosphere ? look.applyAtmosphere(m) : m;
}

// ---------- board ----------
function boardHalfWidth(z) {
  const a = Math.abs(z);
  if (a <= BOARD.contact) return BOARD.waist + (BOARD.wide - BOARD.waist) * Math.pow(a / BOARD.contact, 2);
  const t = Math.min(1, (a - BOARD.contact) / (BOARD.half - BOARD.contact));
  return BOARD.wide * Math.sqrt(Math.max(0, 1 - t * t));
}
function boardRise(z) {
  const t = Math.min(1, Math.max(0, (Math.abs(z) - 0.55) / (BOARD.half - 0.55)));
  return BOARD.rise * Math.pow(t * t * (3 - 2 * t), 1.5);
}
function boardGeometry() {
  const N = 72, pos = [], uv = [], idx = [];
  const rows = [];
  for (let i = 0; i <= N; i++) {
    const z = -BOARD.half + (2 * BOARD.half * i) / N, hw = Math.max(boardHalfWidth(z), 0.004), y = boardRise(z);
    rows.push({ z, hw, y });
  }
  // top surface (uv: u across 0..1, v from tail 0 to nose 1), then bottom, then the side wall
  const add = (x, y, z, u, v) => { pos.push(x, y, z); uv.push(u, v); return pos.length / 3 - 1; };
  const top = rows.map((r) => [add(-r.hw, r.y, r.z, 0.5 - r.hw / 0.3, 1 - (r.z + BOARD.half) / (2 * BOARD.half)),
                               add(r.hw, r.y, r.z, 0.5 + r.hw / 0.3, 1 - (r.z + BOARD.half) / (2 * BOARD.half))]);
  const bot = rows.map((r) => [add(-r.hw, r.y - BOARD.thick, r.z, 0, 0), add(r.hw, r.y - BOARD.thick, r.z, 0, 0)]);
  const topGroup = [], restGroup = [];
  for (let i = 0; i < N; i++) {
    const [a, b] = top[i], [c, d] = top[i + 1];
    topGroup.push(a, c, b, b, c, d);
    const [e, f] = bot[i], [g, h] = bot[i + 1];
    restGroup.push(e, f, g, f, h, g);
    restGroup.push(a, e, c, c, e, g); // left wall
    restGroup.push(b, d, f, f, d, h); // right wall
  }
  idx.push(...topGroup, ...restGroup);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.addGroup(0, topGroup.length, 0);
  geo.addGroup(topGroup.length, restGroup.length, 1);
  geo.computeVertexNormals();
  return geo;
}

// Top sheet: ink marbling in grey-green, two dark blots, orange corners at tip and tail.
function topSheet() {
  const W = 128, H = 512, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), img = g.createImageData(W, H), d = img.data;
  let seed = 7; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const G = 16, grid = Array.from({ length: (G + 1) * (G * 4 + 1) }, rnd);
  const vn = (x, y) => { // value noise on a G x 4G lattice over the sheet
    const fx = x * G, fy = y * G * 4, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const s = (t) => t * t * (3 - 2 * t), at = (i, j) => grid[Math.min(4 * G, j) * (G + 1) + Math.min(G, i)];
    const a = at(ix, iy), b = at(ix + 1, iy), c = at(ix, iy + 1), e = at(ix + 1, iy + 1);
    return a + (b - a) * s(tx) + (c - a) * s(ty) + (a - b - c + e) * s(tx) * s(ty);
  };
  const fbm = (x, y) => 0.5 * vn(x, y) + 0.25 * vn(x * 2.1 + 0.3, y * 2.1) + 0.125 * vn(x * 4.3, y * 4.3 + 0.7) + 0.0625 * vn(x * 8.7, y * 8.7);
  const light = [0x62, 0x70, 0x6b], mid = [0x36, 0x40, 0x3d], dark = [0x13, 0x15, 0x15];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = x / W, v = y / H; // v = 0 at the nose (canvas top)
    const n = fbm(u * 0.9, v * 0.9 + 0.1);
    const vein = Math.abs(Math.sin(n * 26)) < 0.08 ? 0.55 : 1; // thin darker ink edges
    let t = Math.min(1, Math.max(0, (n - 0.32) * 2.6));
    let c = mid.map((m0, k) => (m0 + (light[k] - m0) * t) * vein);
    // blots: a round one towards the nose, a large ragged cloud towards the tail
    const r1 = Math.hypot((u - 0.5) * 1, (v - 0.24) * 4) / 0.34;
    const r2 = Math.hypot((u - 0.5) * 1, (v - 0.80) * 3.2) / 0.55 + (fbm(u * 3, v * 3) - 0.45) * 0.6;
    const ink = Math.max(1 - Math.min(1, Math.max(0, (r1 - 0.92) * 12)), 1 - Math.min(1, Math.max(0, (r2 - 0.85) * 4)));
    c = c.map((c0, k) => c0 + (dark[k] - c0) * ink);
    const o = (y * W + x) * 4;
    d[o] = c[0]; d[o + 1] = c[1]; d[o + 2] = c[2]; d[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  // orange corner accents: nose on one edge, tail on the other
  g.fillStyle = '#d9773c';
  g.fillRect(W * 0.62, H * 0.015, W * 0.3, H * 0.018);
  g.fillRect(W * 0.08, H * 0.967, W * 0.3, H * 0.018);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// ---------- bindings ----------
// Binding frame: +x = toe side (boot toe), -x = heel, z across the boot (±), y up from the board's top.
// Measured on the rigged rider's boots: heel at x ≈ -0.10, toe ≈ 0.16..0.21, ±0.07 wide, ankle ≈ 0.15 high.
const BIND = {
  xc: -0.035, rx: 0.072, rz: 0.08,  // heel cup: half-ellipse round the heel, open towards the toe
  xf: 0.09,                         // side rails run forward to here
  y0: 0.018, hFront: 0.045, hSide: 0.095, hBack: 0.27, // rail at the front, cup sides, highback top
  lean: 0.22, widen: 0.18, t: 0.007, // forward lean (m per m), flare towards the top, shell thickness
};

// One piece: side rails, heel cup and highback, as a shell with thickness (outer, inner, top edge, ends).
function highbackGeometry() {
  const B = BIND, path = [];
  const NS = 6, NE = 28, R = 9;
  for (let i = 0; i <= NS; i++) { const x = B.xf + (B.xc - B.xf) * (i / NS); path.push({ x, z: -B.rz, nx: 0, nz: -1, h: B.hFront + (B.hSide - B.hFront) * (i / NS) }); }
  for (let i = 1; i < NE; i++) {
    const p = -Math.PI / 2 + Math.PI * (i / NE), c = Math.cos(p), sn = Math.sin(p);
    const nx = -c / B.rx, nz = sn / B.rz, nl = Math.hypot(nx, nz);
    path.push({ x: B.xc - B.rx * c, z: B.rz * sn, nx: nx / nl, nz: nz / nl, h: B.hSide + (B.hBack - B.hSide) * Math.pow(c, 1.4) });
  }
  for (let i = 0; i <= NS; i++) { const x = B.xc + (B.xf - B.xc) * (i / NS); path.push({ x, z: B.rz, nx: 0, nz: 1, h: B.hSide + (B.hFront - B.hSide) * (i / NS) }); }
  const pos = [], idx = [];
  const vert = (q, y, off) => {
    const f = 1 + B.widen * Math.max(0, y - 0.08) / 0.19;          // flares to follow the calf
    const lean = B.lean * Math.max(0, y - 0.04);                    // leans towards the toes
    pos.push(q.x + q.nx * off + lean, y, (q.z + q.nz * off) * f);
    return pos.length / 3 - 1;
  };
  const grid = (off, flip) => {
    const g = path.map((q) => Array.from({ length: R + 1 }, (_, j) => vert(q, B.y0 + (q.h - B.y0) * (j / R), off)));
    for (let i = 0; i < path.length - 1; i++) for (let j = 0; j < R; j++) {
      const a = g[i][j], b = g[i + 1][j], c = g[i][j + 1], d = g[i + 1][j + 1];
      if (flip) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
    }
  };
  grid(B.t / 2, false); grid(-B.t / 2, true);
  // top edge and the two front ends
  for (let i = 0; i < path.length - 1; i++) {
    const q0 = path[i], q1 = path[i + 1];
    const a = vert(q0, q0.h, B.t / 2), b = vert(q1, q1.h, B.t / 2), c = vert(q0, q0.h, -B.t / 2), d = vert(q1, q1.h, -B.t / 2);
    idx.push(a, c, b, b, c, d);
  }
  for (const [q, flip] of [[path[0], true], [path[path.length - 1], false]]) {
    const a = vert(q, B.y0, B.t / 2), b = vert(q, q.h, B.t / 2), c = vert(q, B.y0, -B.t / 2), d = vert(q, q.h, -B.t / 2);
    if (flip) idx.push(a, b, c, c, b, d); else idx.push(a, c, b, c, d, b);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// Baseplate: a rounded plate under the boot.
function baseplateGeometry() {
  const x0 = -0.11, x1 = 0.125, hw = 0.088, r = 0.045, sh = new THREE.Shape();
  sh.moveTo(x0 + r, -hw); sh.lineTo(x1 - r, -hw); sh.quadraticCurveTo(x1, -hw, x1, -hw + r);
  sh.lineTo(x1, hw - r); sh.quadraticCurveTo(x1, hw, x1 - r, hw); sh.lineTo(x0 + r, hw);
  sh.quadraticCurveTo(x0, hw, x0, hw - r); sh.lineTo(x0, -hw + r); sh.quadraticCurveTo(x0, -hw, x0 + r, -hw);
  const geo = new THREE.ExtrudeGeometry(sh, { depth: BIND.y0, bevelEnabled: false, curveSegments: 6 });
  geo.rotateX(-Math.PI / 2); // shape (x, -z) -> (x, z), extruded up
  return geo;
}

// Strap: a padded band arched over the boot from rail to rail, squarish so it clears the boot's sides.
// x0: where it meets the rails, lean: x shift per m of height, yb/yt: foot and top of the arch,
// hw: half-span across the boot, w: band width, t: thickness
function strapGeometry({ x0, lean, yb, yt, hw, w, t = 0.012 }) {
  const N = 24, pts = [];
  for (let i = 0; i <= N; i++) {
    const th = Math.PI * (i / N), c = Math.cos(th), sn = Math.sin(th);
    const y = yb + (yt - yb) * Math.pow(sn, 0.4);
    pts.push({ z: -hw * Math.sign(c) * Math.pow(Math.abs(c), 0.45), y, x: x0 + lean * (y - yb) });
  }
  const pos = [], idx = [];
  pts.forEach((p, i) => {
    // outward normal of the arch in its (z, y) plane
    const q0 = pts[Math.max(0, i - 1)], q1 = pts[Math.min(N, i + 1)];
    let nz = q1.y - q0.y, ny = -(q1.z - q0.z); const l = Math.hypot(nz, ny) || 1; nz /= l; ny /= l;
    for (const off of [t / 2, -t / 2]) for (const dx of [-w / 2, w / 2]) pos.push(p.x + dx, p.y + ny * off, p.z + nz * off);
  });
  // per point: 0 outer-back, 1 outer-front, 2 inner-back, 3 inner-front
  for (let i = 0; i < N; i++) {
    const a = 4 * i, b = a + 4;
    idx.push(a, b, a + 1, a + 1, b, b + 1);             // outer
    idx.push(a + 2, a + 3, b + 2, a + 3, b + 3, b + 2); // inner
    idx.push(a, a + 2, b, b, a + 2, b + 2);             // back edge
    idx.push(a + 1, b + 1, a + 3, a + 3, b + 1, b + 3); // front edge
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

// ---------- body helpers ----------
// a limb segment: geometry along +y from 0 to 1, scaled to length, placed from a to b
function limb(rTop, rBot, material, segs = 10) {
  const g = new THREE.CylinderGeometry(rBot, rTop, 1, segs, 1);
  g.translate(0, 0.5, 0);
  const m = new THREE.Mesh(g, material);
  m.castShadow = m.receiveShadow = true;
  return m;
}
const _up = new THREE.Vector3(0, 1, 0), _d = new THREE.Vector3();
function setLimb(mesh, a, b) {
  _d.set(b.x - a.x, b.y - a.y, b.z - a.z);
  const L = _d.length();
  mesh.position.set(a.x, a.y, a.z);
  mesh.quaternion.setFromUnitVectors(_up, _d.multiplyScalar(1 / Math.max(L, 1e-6)));
  mesh.scale.set(1, L, 1);
}
const part = (geo, material) => { const m = new THREE.Mesh(geo, material); m.castShadow = m.receiveShadow = true; return m; };

export function createRiderModel(look) {
  const M = {
    jacket: mat(look, COL.jacket, { roughness: 0.68 }),
    pants: mat(look, COL.pants, { roughness: 0.9 }),
    black: mat(look, COL.black, { roughness: 0.8 }),
    helmet: mat(look, COL.helmet, { roughness: 0.35 }),
    lens: mat(look, COL.lens, { roughness: 0.12, metalness: 0.75 }),
    skin: mat(look, COL.skin, { roughness: 0.7 }),
    strap: mat(look, COL.strap, { roughness: 0.6, side: THREE.DoubleSide }),
    // bindings: a moulded plastic shell with a soft sheen, darker straps, a matt baseplate
    shell: mat(look, COL.shell, { roughness: 0.42, side: THREE.DoubleSide }),
    plate: mat(look, COL.plate, { roughness: 0.7 }),
    top: (() => { const m = new THREE.MeshStandardMaterial({ map: topSheet(), roughness: 0.6 }); return look?.applyAtmosphere ? look.applyAtmosphere(m) : m; })(),
    base: mat(look, COL.base, { roughness: 0.5 }),
  };
  const root = new THREE.Group();
  root.name = 'rider';
  // a few cm up: the drawn snow (triangles) and the physics ground (bilinear) differ by about
  // that much on curved slopes, and a rigid 1.56 m board would otherwise dip into the snow
  root.position.y = 0.03;

  // board (and its bindings) on a deck that can pitch about the board's middle: nose up in deep snow
  const deck = new THREE.Group();
  root.add(deck);
  const board = new THREE.Mesh(boardGeometry(), [M.top, M.base]);
  board.position.y = BOARD.thick;
  board.castShadow = board.receiveShadow = true;
  deck.add(board);

  // bindings + boots (fixed on the board) for the front foot; the rear boot moves when skating
  const feet = [];
  const bindGeo = {
    plate: baseplateGeometry(), high: highbackGeometry(),
    ankle: strapGeometry({ x0: -0.035, lean: 0.3, yb: 0.05, yt: 0.172, hw: 0.09, w: 0.055, t: 0.016 }),
    toe: strapGeometry({ x0: 0.1, lean: 0, yb: 0.025, yt: 0.1, hw: 0.084, w: 0.04, t: 0.012 }),
  };
  [-1, 1].forEach((side, k) => {
    const z = side * BODY.stance / 2, ang = BINDING_DEG[k] * Math.PI / 180;
    const binding = new THREE.Group();
    binding.position.set(0, BOARD.thick, z);
    binding.rotation.y = side < 0 ? ang : -ang;
    binding.add(part(bindGeo.plate, M.plate), part(bindGeo.high, M.shell), part(bindGeo.ankle, M.strap), part(bindGeo.toe, M.strap));
    deck.add(binding);
    const boot = new THREE.Group();
    const sole = part(new THREE.BoxGeometry(0.30, 0.05, 0.12), M.black); sole.position.set(0.02, 0.045, 0); boot.add(sole);
    const upper = part(new THREE.BoxGeometry(0.22, 0.10, 0.12), M.black); upper.position.set(0.0, 0.11, 0); boot.add(upper);
    boot.rotation.y = binding.rotation.y;
    root.add(boot);
    feet.push({ boot, binding, z, rotY: binding.rotation.y });
  });

  // legs (pants), knees rounded, cuffs over the boots
  const legs = [0, 1].map(() => {
    const thigh = limb(0.088, 0.078, M.pants), shin = limb(0.078, 0.085, M.pants);
    const knee = part(new THREE.SphereGeometry(0.08, 12, 8), M.pants);
    root.add(thigh, shin, knee);
    return { thigh, shin, knee };
  });
  // pelvis
  const pelvis = part(new THREE.CapsuleGeometry(0.11, 0.18, 4, 12), M.pants);
  pelvis.rotation.x = Math.PI / 2; // capsule axis along z (hip to hip)
  pelvis.scale.set(1, 1, 0.85);
  root.add(pelvis);

  // torso group: pivots at the pelvis; jacket, hood, head, arms hang off it
  const torso = new THREE.Group();
  root.add(torso);
  const jacket = part(new THREE.CapsuleGeometry(0.16, 0.36, 6, 16), M.jacket);
  jacket.scale.set(0.82, 1, 1.12); jacket.position.y = 0.32;
  torso.add(jacket);
  const hem = part(new THREE.CylinderGeometry(0.158, 0.165, 0.12, 16, 1), M.jacket);
  hem.scale.set(0.84, 1, 1.12); hem.position.y = 0.10;
  torso.add(hem);
  // the hood, down: a soft lump behind the neck
  const hood = part(new THREE.SphereGeometry(0.12, 16, 10), M.jacket);
  hood.position.set(-0.10, 0.62, 0); hood.scale.set(0.75, 0.62, 1.2);
  torso.add(hood);
  const collar = part(new THREE.CylinderGeometry(0.085, 0.10, 0.10, 14, 1), M.jacket);
  collar.position.y = 0.64;
  torso.add(collar);

  const head = new THREE.Group();
  head.position.y = 0.70;
  torso.add(head);
  // head frame: +x = where the face looks. Dark neck gaiter, a little face below the goggles,
  // helmet, goggle strap round the helmet's rim and the orange mirror lens at the front.
  const gaiter = part(new THREE.SphereGeometry(0.092, 14, 10), M.black); gaiter.position.set(0, 0.05, 0); gaiter.scale.set(0.95, 1.1, 0.9); head.add(gaiter);
  const face = part(new THREE.SphereGeometry(0.062, 12, 8), M.skin); face.position.set(0.05, 0.07, 0); face.scale.set(0.7, 0.9, 1.1); head.add(face);
  const helmet = part(new THREE.SphereGeometry(0.128, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.56), M.helmet);
  helmet.position.y = 0.10; helmet.scale.set(1.08, 1, 1); head.add(helmet);
  const band = part(new THREE.CylinderGeometry(0.133, 0.133, 0.045, 24, 1, true), M.black);
  band.position.y = 0.085; band.scale.set(1.08, 1, 1); head.add(band);
  // lens: an arc of the strap's cylinder centred on +x (cylinder theta 0 is +z, so +x is pi/2)
  const lens = part(new THREE.CylinderGeometry(0.137, 0.137, 0.058, 16, 1, true, Math.PI / 2 - 0.9, 1.8), M.lens);
  lens.position.y = 0.085; lens.scale.set(1.08, 1, 1); head.add(lens);

  const arms = [-1, 1].map((side) => {
    const upper = limb(0.06, 0.055, M.jacket), fore = limb(0.055, 0.05, M.jacket);
    const glove = part(new THREE.BoxGeometry(0.09, 0.12, 0.06), M.black);
    const shoulder = part(new THREE.SphereGeometry(0.068, 12, 8), M.jacket), elbowJ = part(new THREE.SphereGeometry(0.057, 10, 8), M.jacket);
    torso.add(upper, fore, glove, shoulder, elbowJ);
    return { side, upper, fore, glove, shoulder, elbowJ };
  });

  // ---------- pose ----------
  const pole = { x: 1, y: 0, z: 0 };
  const v3 = (x, y, z) => ({ x, y, z });
  function apply(pose) {
    const hip = pose.hip;
    // pelvis
    pelvis.position.set(hip.x, hip.y, hip.z);
    pelvis.rotation.set(Math.PI / 2, 0, 0);
    // legs: hip joints either side of the pelvis along the board, knees towards the toes
    pose.feet.forEach((f, k) => {
      const hj = v3(hip.x, hip.y - 0.03, hip.z + (k === 0 ? -0.1 : 0.1));
      const ankle = v3(f.x, f.y, f.z);
      const knee = solveLeg(hj, ankle, BODY.thigh, BODY.shin, pole);
      setLimb(legs[k].thigh, hj, knee);
      setLimb(legs[k].shin, knee, v3(ankle.x, ankle.y - 0.02, ankle.z));
      legs[k].knee.position.set(knee.x, knee.y, knee.z);
      const boot = feet[k].boot;
      boot.position.set(ankle.x, ankle.y - BODY.ankleY + BOARD.thick, ankle.z);
      if (k === 1) boot.rotation.y = feet[1].rotY + pose.rearFree * 0.6; // skating: toes point forward-ish
    });
    // torso: twist towards the nose, then bend forward towards the facing direction
    torso.position.set(hip.x, hip.y + 0.02, hip.z);
    torso.rotation.set(0, pose.torsoTwist, -pose.torsoPitch, 'YZX');
    // head: looks down the line (yaw relative to the torso), level-ish
    head.rotation.set(0, pose.headYaw - pose.torsoTwist, pose.torsoPitch * 0.6, 'YZX');
    // arms (torso frame: +x forward of the chest, z along the shoulders, -z = front side)
    for (const a of arms) {
      const sh = v3(0.0, 0.56, a.side * 0.2);
      // front arm (side -1, towards the nose) leads turns, the rear arm trails
      const s = pose.armSpread, fw = pose.armForward - a.side * (pose.armLead || 0);
      const dir = new THREE.Vector3(Math.sin(fw) * 0.6, -Math.cos(s), a.side * Math.sin(s)).normalize();
      const elbow = v3(sh.x + dir.x * 0.29, sh.y + dir.y * 0.29, sh.z + dir.z * 0.29);
      const fdir = dir.clone().lerp(new THREE.Vector3(1, 0, 0), 0.35).normalize();
      const hand = v3(elbow.x + fdir.x * 0.27, elbow.y + fdir.y * 0.27, elbow.z + fdir.z * 0.27);
      setLimb(a.upper, sh, elbow);
      a.shoulder.position.set(sh.x, sh.y, sh.z); a.elbowJ.position.set(elbow.x, elbow.y, elbow.z);
      setLimb(a.fore, elbow, hand);
      a.glove.position.set(hand.x + fdir.x * 0.05, hand.y + fdir.y * 0.05, hand.z + fdir.z * 0.05);
      a.glove.quaternion.copy(a.fore.quaternion);
    }
  }

  // everything but the board and bindings: hidden when a rigged mesh (rider-skinned.js) takes over
  const figure = [pelvis, torso, ...legs.flatMap((l) => [l.thigh, l.shin, l.knee]), ...feet.map((f) => f.boot)];
  return {
    object3d: root, apply,
    setFigureVisible(on) { for (const o of figure) o.visible = on; },
    setHeadVisible(on) { head.visible = on; },  // hidden in first person
    setNoseUp(rad) { deck.rotation.x = rad; },  // board and bindings pitched nose-up (rad) about the middle
    head,                                       // first-person view: eyes sit on it
  };
}
