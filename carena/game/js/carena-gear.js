// Carena's skis and snowboard, from real measurements (tasks/plan-gear.md): the outline, the curve seen from the side, and the layers a real
// one shows at its edge: a painted top sheet with a rounded rim, a line of wood, a black sidewall, a steel edge, a black base.
//
// skiMesh(k, look, map)     -> the ski, k: 0 left, 1 right (each has its half of the picture). Origin: on the snow under the boot, -z = tip
// wearBoard(rider, look)    -> the snowboarder's board becomes the mountain's, with its bindings and boots; a promise, once all of it is there (what won't come stays plain, as it was)
// gear(name, look)          -> a binding or a boot (assets/carena-gear/, modelled in pipeline/gear), a promise: one mesh, x across, y up, -z = toes
// The pictures: assets/carena-skier/ski-top.webp and assets/carena-board.webp, u across, v from the tail to the tip.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FEET } from './figure-poses.js';
import { PRESS, bent, bentBy } from './nose-turn.js';

// m, from the tip. waist .. tail: how wide; at: where the waist is; nose, end: [how long the round end is, how blunt]
// mid, thin, back: how thick under the feet, at the tip, at the tail; flat: from the middle of the feet, as thick as that; up, kick: [how high the end stands, over how long, how late it bends]
export const SKI = { length: 1.72, waist: 0.080, at: 0.96, tip: 0.1285, tail: 0.1190, nose: [0.145, 2.25], end: [0.108, 2.7], foot: 0.92, flat: 0.33, mid: 0.017, thin: 0.0065, back: 0.008, up: [0.062, 0.31, 2.3], kick: [0.024, 0.17, 2.2], picture: 0.128 };
export const BOARD = { length: 1.56, waist: 0.2510, at: 0.78, tip: 0.3108, tail: 0.3140, nose: [0.2205, 2.54], end: [0.2300, 2.40], foot: 0.78, flat: 0.36, mid: 0.012, thin: 0.0065, back: 0.0065, up: [0.075, 0.27, 1.9], kick: [0.068, 0.26, 1.9], picture: 0.30 };
const LAYERS = { slope: 0.0022, round: 0.0011, wood: 0.0018, steel: 0.0022, under: 0.0020 }; // m: the sidewall leans in by so much; the rim's rounding; how high the line of wood and the steel are; how far the steel reaches under

const clamp = (x) => Math.min(1, Math.max(0, x)), smooth = (x) => { const t = clamp(x); return t * t * (3 - 2 * t); };
// how wide it is, s m from the tip: the sidecut's curve, closed by a round cap at each end
export function width(S, s) {
  const x = s < S.at ? (S.at - s) / S.at : (s - S.at) / (S.length - S.at), cap = (d, [a, e]) => (d < a ? Math.pow(Math.max(0, 1 - Math.pow(1 - Math.max(0, d) / a, e)), 1 / e) : 1);
  return (S.waist + ((s < S.at ? S.tip : S.tail) - S.waist) * x * x * (1.25 - 0.25 * x * x)) * Math.min(cap(s, S.nose), cap(S.length - s, S.end));
}
// how high its base stands over flat snow, and how thick it is
export const lift = (S, s) => { const [h, a, e] = S.up, [k, b, f] = S.kick; return h * Math.pow(clamp(1 - s / a), e) + k * Math.pow(clamp(1 - (S.length - s) / b), f); };
export const thick = (S, s) => { const d = S.foot - s, end = d > 0 ? S.foot : S.length - S.foot; return S.mid - (S.mid - (d > 0 ? S.thin : S.back)) * smooth((Math.abs(d) - S.flat) / (end * 0.92 - S.flat)); };

// places along it, from tip to tail: close together where the outline turns
function places(S) {
  const fine = 6000, out = [0]; let gone = 0, x = 0;
  for (let i = 1; i <= fine; i++) {
    const s = (i / fine) * S.length, w = width(S, s) / 2, d = Math.min(s, S.length - s), step = 0.004 + 0.022 * smooth((d - 0.06) / 0.16);
    gone += Math.hypot(S.length / fine, w - x); x = w;
    if (gone >= step) { out.push(s); gone = 0; }
  }
  out[out.length - 1] = S.length;
  return out;
}

const WOOD = [0.262, 0.105, 0.068], WALL = [0.0085, 0.0088, 0.0095], BASE = [0.0062, 0.0064, 0.0070]; // (light as three counts it, not a picture's colours)
function shape(S, across) { // across(x): the picture's u, x m to the right of its middle
  const half = S.length / 2, e = 1e-4, ring = places(S).map((s) => {
    const a = Math.max(0, s - e), b = Math.min(S.length, s + e), dx = (width(S, b) - width(S, a)) / 2, l = Math.hypot(dx, b - a), slope = (f) => (f(b) - f(a)) / (b - a);
    const end = s === 0 ? -1 : s === S.length ? 1 : 0; // (the very tip and tail look straight ahead and back)
    return { s, w: width(S, s) / 2, n: end ? [0, end] : [(b - a) / l, -dx / l], y: lift(S, s), h: thick(S, s), low: slope((q) => lift(S, q)), high: slope((q) => lift(S, q) + thick(S, q)) };
  });
  const P = [], N = [], UV = [], C = [], I = [], groups = [];
  // one strip along it, from one place on the cross-section to another, or over several with the light running smoothly round
  // at(r): [m in from the outline, m up from its base, facing outwards, facing up], for the right side; the left is its mirror
  const push = (r, side, [inn, up, out, top], colour) => {
    const x = Math.max(0, r.w - inn * r.n[0]), z = r.s - (r.w - inn * r.n[0] < 0 ? 0 : inn * r.n[1]), m = top > 0 ? r.high : r.low, q = Math.hypot(1, m);
    P.push(side * x, r.y + up, z - half); UV.push(across(side * x), 1 - clamp(z / S.length)); C.push(...colour);
    N.push(side * out * r.n[0], top / q + (out * r.n[1] * m) / q, (out * r.n[1]) / q - (top * m) / q);
    return P.length / 3 - 1;
  };
  const quads = (rows, flip) => { for (let i = 0; i + 1 < rows.length; i++) for (let k = 0; k + 1 < rows[i].length; k++) { const [a, b, c, d] = [rows[i][k], rows[i][k + 1], rows[i + 1][k], rows[i + 1][k + 1]]; if (flip) I.push(a, b, c, b, d, c); else I.push(a, c, b, b, c, d); } };
  const wrap = (points, colour) => { for (const side of [1, -1]) quads(ring.map((r) => points(r).map((p) => push(r, side, p, colour))), side < 0); };
  const flat = (point, colour, down) => quads(ring.map((r) => [push(r, -1, point(r), colour), push(r, 1, point(r), colour)]), down);
  const group = (material, make) => { const from = I.length; make(); groups.push([from, I.length - from, material]); };
  const L = LAYERS, white = [1, 1, 1], lean = Math.atan2(L.slope, S.mid), out = Math.cos(lean), up = Math.sin(lean), R = L.round;
  const steel = (r) => Math.min(L.steel, r.h * 0.3), wood = (r) => Math.min(L.wood, r.h * 0.24), inn = (r, y) => L.slope * clamp((y - steel(r)) / (S.mid - steel(r))); // how far in the sidewall is, y m up
  group(0, () => { // the painted sheet, over the rim
    flat((r) => [inn(r, r.h) + R, r.h, 0, 1], white, false);
    wrap((r) => [0, 0.25, 0.5, 0.75, 1].map((f) => { const a = f * Math.PI / 2; return [inn(r, r.h) + R * (1 - Math.sin(a)), r.h - R * (1 - Math.cos(a)), Math.sin(a), Math.cos(a)]; }), white);
  });
  group(1, () => {
    wrap((r) => [r.h - R, r.h - R - wood(r)].map((y) => [inn(r, y), y, out, up]), WOOD);
    wrap((r) => [r.h - R - wood(r), steel(r)].map((y) => [inn(r, y), y, out, up]), WALL);
    flat((r) => [L.under, 0, 0, -1], BASE, true);
  });
  group(2, () => { // (it stands out from the sidewall by a hair)
    wrap((r) => [[0.0004, steel(r), 0, 1], [-0.0003, steel(r), 0, 1]], white);
    wrap((r) => [[-0.0003, steel(r), 1, 0], [-0.0003, 0, 1, 0]], white);
    wrap((r) => [[-0.0003, 0, 0, -1], [L.under, 0, 0, -1]], white);
  });
  const g = new THREE.BufferGeometry();
  for (const [name, list, size] of [['position', P, 3], ['normal', N, 3], ['uv', UV, 2], ['color', C, 3]]) g.setAttribute(name, new THREE.Float32BufferAttribute(list, size));
  g.setIndex(I); for (const [from, many, material] of groups) g.addGroup(from, many, material);
  return g;
}

function materials(look, map) {
  const M = [
    new THREE.MeshStandardMaterial({ map, roughness: 0.76, metalness: 0, envMapIntensity: 0.45 }),          // lacquer, satin: glossier, a low sun washes the picture out
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.46, metalness: 0 }),                  // wood, sidewall, waxed base
    new THREE.MeshStandardMaterial({ color: 0xc3c7cc, roughness: 0.34, metalness: 0.92 }),                  // steel
  ];
  for (const m of M) look?.applyAtmosphere?.(m);
  return M;
}
// its shadow is thrown from 6 cm behind it, along the light: so thin a thing would otherwise shade itself in stripes. On the snow it falls in the same place
const shade = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
shade.onBeforeCompile = (shader) => { const at = 'vHighPrecisionZW = gl_Position.zw;'; if (!shader.vertexShader.includes(at)) throw new Error('carena-gear.js: three changed'); shader.vertexShader = shader.vertexShader.replace(at, 'gl_Position.z -= 0.06 * projectionMatrix[2][2];\n' + at); };
shade.customProgramCacheKey = () => 'carena-gear-shade';

let skis = null; // (both share what they are painted with)
export function skiMesh(k, look, map) {
  if (skis?.map !== map) skis = { map, M: materials(look, map) };
  const g = shape(SKI, (x) => (x / SKI.picture + 0.5 + k) / 2); g.translate(0, 0, SKI.length / 2 - SKI.foot); bends(g);
  return Object.assign(new THREE.Mesh(g, skis.M), { name: 'ski', castShadow: true, receiveShadow: true, customDepthMaterial: shade });
}

// ---------- the bindings and the boots ----------
export async function gear(name, look) {
  const file = await new GLTFLoader().loadAsync(new URL(`../assets/carena-gear/${name}.glb`, import.meta.url).href); let mesh = null;
  file.scene.traverse((o) => { if (o.isMesh) mesh = o; });
  const m = mesh.material; m.side = THREE.FrontSide; m.envMapIntensity = 0.7; for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) t.anisotropy = 4;
  look?.applyAtmosphere?.(m); mesh.name = name; mesh.castShadow = mesh.receiveShadow = true; mesh.removeFromParent();
  return mesh;
}
// the other foot's: its mirror image (made so, not scaled by -1: the light on its small shapes would come out upside down)
function mirrored(mesh) {
  const g = mesh.geometry.clone(), T = g.attributes.tangent, I = g.index;
  for (const a of [g.attributes.position, g.attributes.normal, T]) for (let i = 0; i < a.count; i++) a.setX(i, -a.getX(i));
  for (let i = 0; i < T.count; i++) T.setW(i, -T.getW(i));
  for (let i = 0; i < I.count; i += 3) { const b = I.getX(i + 1); I.setX(i + 1, I.getX(i + 2)); I.setX(i + 2, b); }
  g.computeBoundingBox(); g.computeBoundingSphere();
  return Object.assign(new THREE.Mesh(g, mesh.material), { name: mesh.name, castShadow: true, receiveShadow: true });
}
const ANKLE = [-0.044, 0.128]; // m, in the binding: his ankle, along it (+ to the toes) and up from the board
const BOOT = [0.018, 0.128];   // m, in the binding: the boot's sole over the board, its heel behind the binding's middle
const LOOSE = [0.02, 0.06];    // m from there: his foot is out of the binding (he pushes along on the flat), and the boot goes with the foot
const BACK = { hinge: [0.108, 0.105], from: 0.105, over: 0.05, most: 0.25, lean: [0.07, -0.16], rest: 0.15 }; // the binding's back gives as his calf leans on it. m: behind its middle and up, where it bends; from where on, over how much; rad: how far at most; how his shin leans when it begins to and when it has; rest: how much of it always, or a fold of his trousers comes through its edge
function gives(mesh) {
  const g = mesh.geometry, P = g.attributes.position, D = new Float32Array(P.count * 3);
  for (let i = 0; i < P.count; i++) {
    const y = P.getY(i), z = P.getZ(i), k = smooth((y - BACK.from) / BACK.over) * smooth((z - 0.07) / 0.02), u = y - BACK.hinge[1], b = z - BACK.hinge[0], c = Math.cos(BACK.most), s = Math.sin(BACK.most);
    D[i * 3 + 1] = k * (u * c - b * s - u); D[i * 3 + 2] = k * (b * c + u * s - b);
  }
  g.morphAttributes.position = [new THREE.BufferAttribute(D, 3)]; g.morphTargetsRelative = true; mesh.updateMorphTargets(); return mesh;
}
function strapIn(rider, look, binding, boot) {
  const F = rider.figure, deck = rider.object3d.getObjectByName('board').parent, turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);
  const holders = deck.children.filter((o) => o.isGroup).sort((a, b) => a.position.z - b.position.z), boots = [mirrored(boot), boot]; // (front, rear; modelled: the binding for the left foot, the boot for the right one)
  holders.forEach((holder, k) => { // exactly where his feet are
    const { p, q } = FEET.board[k], set = holder.position.x; holder.clear(); holder.quaternion.set(...q);
    holder.position.set(-ANKLE[0], 0, 0).applyQuaternion(holder.quaternion).add(new THREE.Vector3(p[0] + set, BOARD.mid, p[2]));
    const on = gives(k ? mirrored(binding) : binding), foot = new THREE.Group(); on.quaternion.copy(turn);
    boots[k].quaternion.copy(turn); boots[k].position.set(-BOOT[1], BOOT[0], 0); foot.add(boots[k]); holder.add(on, foot);
  });
  // the boots sewn into his body go
  const body = []; F.object3d.traverse((o) => { if (o.isSkinnedMesh) body.push(o); });
  const { geometry: g, skeleton } = body[0], old = g.index.array, his = skeleton.bones.map((b) => /^(shin|foot|toe)/.test(b.name)), { skinIndex: J, skinWeight: W, color: C } = g.attributes;
  const inBoot = (i) => { let w = 0; if (C.getX(i) > 0.05) return false; // (the boots are black; without the sewn clothes his trousers are in here too)
    for (let j = 0; j < 4; j++) if (his[J.getComponent(i, j)]) w += W.getComponent(i, j); return w > 0.5; };
  const keep = []; for (const part of g.groups) { const from = keep.length; for (let i = part.start; i < part.start + part.count; i += 3) if (!inBoot(old[i])) keep.push(old[i], old[i + 1], old[i + 2]); part.start = from; part.count = keep.length - from; }
  g.setIndex(keep); rider.over = over([binding, boots[0]], holders, deck);
  const apply = F.apply, inv = new THREE.Quaternion(), shin = new THREE.Vector3(), q = new THREE.Quaternion(), at = new THREE.Vector3(), O = new THREE.Vector3(), none = new THREE.Quaternion();
  F.apply = (goal, dt) => {
    apply(goal, dt);
    holders.forEach((holder, k) => {
      const bone = F.bone('foot' + 'LR'[k]), foot = holder.children[1]; inv.copy(deck.quaternion).multiply(holder.quaternion).invert();
      q.copy(inv).multiply(bone.quaternion); at.copy(holder.position).applyQuaternion(deck.quaternion).negate().add(bone.position).applyQuaternion(inv).add(O.set(-ANKLE[0], -ANKLE[1], 0).applyQuaternion(q));
      const out = smooth((at.length() - LOOSE[0]) / (LOOSE[1] - LOOSE[0])); foot.position.copy(at).multiplyScalar(out); foot.quaternion.copy(none).slerp(q, out);
      shin.subVectors(F.bone('shin' + 'LR'[k]).position, bone.position).applyQuaternion(inv); holder.children[0].morphTargetInfluences[0] = (1 - out) * Math.max(BACK.rest, clamp((Math.atan2(shin.x, shin.y) - BACK.lean[0]) / (BACK.lean[1] - BACK.lean[0])));
    });
    rider.over.follow();
  };
}

// ---------- trousers over the boots ----------
// The sculpted snowboarder comes with boots of his own and his trouser legs shaped to them. over(...) -> (geometry, material, kind, { names, P, q }): takes his boots off
// (kind 4; 1: trousers), evens the hem they leave, and keeps the cloth outside the new boot and its strap however he bends.
const AXIS = -0.03, UP = [0.04, 0.2], ROUND = 48, HIGH = 16, GAP = 0.004; // m: the line up through the boot the cloth is pushed away from (along the boot), between which heights; how finely its outline is kept, round and upwards; the air between them
function over([binding, boot], holders, deck) {
  // how far boot and strap reach from that line, each way and at each height (not the binding's back: the cloth is in front of it)
  const far = new Float32Array(ROUND * HIGH);
  for (const mesh of [binding, boot]) { const P = mesh.geometry.attributes.position, up = mesh === boot ? BOOT[0] : 0, along = mesh === boot ? -BOOT[1] : 0;
    for (let i = 0; i < P.count; i++) { const a = along - P.getZ(i), j = Math.floor((up + P.getY(i) - UP[0]) / (UP[1] - UP[0]) * HIGH), x = P.getX(i); if (j < 0 || j >= HIGH || (mesh === binding && a < -0.06)) continue; const k = j * ROUND + Math.floor((Math.atan2(x, a - AXIS) / (2 * Math.PI) + 1) % 1 * ROUND); far[k] = Math.max(far[k], Math.hypot(x, a - AXIS)); } }
  const at = (F, i, j) => (j < 0 || j >= HIGH ? 0 : F[j * ROUND + (i + ROUND) % ROUND]), each = (fn) => Float32Array.from(far, (_, k) => fn(k % ROUND, Math.floor(k / ROUND)));
  const wide = each((i, j) => Math.max(...[-1, 0, 1].flatMap((di) => [-1, 0, 1].map((dj) => at(far, i + di, j + dj))))), soft = Uint16Array.from(each((i, j) => (at(wide, i - 1, j) + 2 * at(wide, i, j) + at(wide, i + 1, j)) / 4), (r) => THREE.DataUtils.toHalfFloat(r));
  const shape = new THREE.DataTexture(soft, ROUND, HIGH, THREE.RedFormat, THREE.HalfFloatType); shape.wrapS = THREE.RepeatWrapping; shape.minFilter = shape.magFilter = THREE.LinearFilter; shape.needsUpdate = true;
  const feet = { value: [new THREE.Matrix4(), new THREE.Matrix4()] }, m = new THREE.Matrix4();
  const follow = () => { deck.updateMatrix(); holders.forEach((holder, k) => { holder.updateMatrix(); const foot = holder.children[1]; foot.updateMatrix(); feet.value[k].multiplyMatrices(m.multiplyMatrices(deck.matrix, holder.matrix), foot.matrix).invert(); }); };
  function push(material) {
    const before = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      before?.call(material, shader, renderer); shader.uniforms.uBootShape = { value: shape }; shader.uniforms.uFeet = feet;
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform sampler2D uBootShape; uniform mat4 uFeet[2];').replace('#include <project_vertex>', `for ( int k = 0; k < 2; k ++ ) {
  vec3 d = ( uFeet[k] * vec4( transformed, 1.0 ) ).xyz - vec3( ${AXIS.toFixed(3)}, 0.0, 0.0 ); float r = length( d.xz ), h = ( d.y - ${UP[0].toFixed(3)} ) / ${(UP[1] - UP[0]).toFixed(3)};
  if ( r < 0.2 && h > 0.0 && h < 1.0 ) { float into = texture2D( uBootShape, vec2( atan( k == 0 ? d.z : -d.z, d.x ) / 6.2831853, h ) ).r + ${GAP.toFixed(3)} - r; // (the other foot's is its mirror image)
    if ( into > 0.0 ) transformed += transpose( mat3( uFeet[k] ) ) * vec3( d.x, 0.0, d.z ) / max( r, 1e-4 ) * into * ( 1.0 - smoothstep( 0.03, 0.05, into ) ) * ( 1.0 - smoothstep( 0.85, 1.0, h ) ); } } // (what is deep in the boot stays in it)
#include <project_vertex>`);
    };
    material.customProgramCacheKey = () => key + '|over-boots-2'; material.needsUpdate = true;
  }
  const undress = (g, kind, { names, P, q }) => {
    const pos = g.attributes.position, I = g.index.array, own = (i) => kind[i] === 4, keep = [], rim = new Set(), id = (i) => `${pos.getX(i)},${pos.getY(i)},${pos.getZ(i)}`;
    for (let i = 0; i < I.length; i += 3) { const t = [I[i], I[i + 1], I[i + 2]]; if (!t.some(own)) keep.push(...t); else for (const k of t) if (!own(k)) rim.add(id(k)); }
    const low = []; for (let i = 0; i < pos.count; i++) if (kind[i] === 1 && pos.getY(i) < 0.3) low.push(i);
    ['L', 'R'].forEach((k) => {
      const n = names.indexOf('foot' + k), turn = new THREE.Quaternion(...q[n]), back = turn.clone().invert(), ankle = new THREE.Vector3(...P[n]), mine = low.filter((i) => (pos.getZ(i) < 0) === (k === 'L')).map((i) => { const p = new THREE.Vector3().fromBufferAttribute(pos, i).sub(ankle).applyQuaternion(back); return { i, p, w: Math.atan2(p.z, p.x), rim: rim.has(id(i)) }; });
      // its height all round, as a smooth line: the mean of what is near
      const edge = mine.filter((c) => c.rim).map(({ w, p }) => ({ w, y: p.y })), line = (w) => { let s = 0, m = 0; for (const c of edge) { const d = Math.atan2(Math.sin(c.w - w), Math.cos(c.w - w)), f = Math.exp(-d * d / 0.08); s += f * c.y; m += f; } return m > 1e-6 ? s / m : null; };
      for (const c of mine) { const h = line(c.w); if (h === null) continue; if (c.rim) c.p.y = h; else if (c.p.y < h + 0.003) c.p.y = h + 0.003; else continue; const p = c.p.applyQuaternion(turn).add(ankle); pos.setXYZ(c.i, p.x, p.y, p.z); }
    });
    g.setIndex(keep);
  };
  return Object.assign((g, material, kind, info) => { undress(g, kind, info); push(material); }, { follow, shape });
}

// the board bent back at the nose, and at the tail, and the skis: how far each of its points goes for a whole turn on that end (nose-turn.js)
function bends(g) {
  const { position: P, normal: N } = g.attributes; g.morphAttributes.position = []; g.morphAttributes.normal = []; g.morphTargetsRelative = true;
  for (const end of [1, -1]) {
    const p = new Float32Array(P.count * 3), n = new Float32Array(P.count * 3);
    for (let i = 0; i < P.count; i++) { const d = -end * P.getZ(i); if (d <= PRESS.bend[0]) continue; const a = PRESS.pitch * bentBy(d); p[i * 3 + 1] = PRESS.pitch * bent(d); n[i * 3 + 1] = -a * end * N.getZ(i); n[i * 3 + 2] = a * end * N.getY(i); }
    g.morphAttributes.position.push(new THREE.BufferAttribute(p, 3)); g.morphAttributes.normal.push(new THREE.BufferAttribute(n, 3));
  }
}

const BOARD_TOP = new URL('../assets/carena-board.webp', import.meta.url).href;
export function wearBoard(rider, look) {
  const board = rider.object3d.getObjectByName('board'); // (rider-model.js: its origin is on the top sheet, between the feet)
  if (!board) return Promise.reject(new Error('carena-gear.js: no board to change'));
  const g = shape(BOARD, (x) => x / BOARD.picture + 0.5); g.translate(0, -BOARD.mid, BOARD.length / 2 - BOARD.foot);
  bends(g); board.geometry.dispose(); board.geometry = g; board.updateMorphTargets(); board.customDepthMaterial = shade;
  const painted = new Promise((done) => {
    const map = new THREE.TextureLoader().load(BOARD_TOP, () => done(true), undefined, () => { const m = board.material[0]; m.map = null; m.color.set(0x24262c); m.needsUpdate = true; console.warn('carena-gear.js: no picture for the board'); done(false); });
    map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
    board.material = materials(look, map);
  });
  const strapped = Promise.all([gear('board-binding', look), gear('boot', look), rider.ready]).then(([binding, boot]) => { if (rider.figure) strapIn(rider, look, binding, boot); })
    .catch((err) => console.warn('carena-gear.js: the plain bindings and boots stay:', err.message));
  return Promise.all([painted, strapped]);
}
