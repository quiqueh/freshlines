// The skier: the rigged mesh (skier-skinned.js) posed by skier-pose.js, on code-built skis with poles.
// The same interface as the snowboarder (rider.js createRider), so the cameras and app work with either.
// Resort-agnostic.
//
// createSkier(look, { onProgress, gravity, powder, carve, ground }) -> { object3d, place(state, dt, snap), eyePosition(out, forward), clearOfBody(p), setFirstPerson(on), ready }
// (onProgress(0..1): how much of the skier mesh has arrived; ready: settled once it's on, or failed; gravity: the ride's, if not
// the real one; powder(x, z): m of loose powder he skis down in, as rider.js; carve: he turns like the carving video's skier, figure-ski.js)
// Frame: origin on the snow between the boots, -z = ski tips, +x = right, +y = up, rolled onto the edge.
import * as THREE from 'three';
import { createSkierPoser, SKI_BODY } from './skier-pose.js';
import { loadSkinnedSkier } from './skier-skinned.js';
import { loadFigure } from './figure.js';
import { createSkiRide, createPoles, fistOf, POLE, ANKLE } from './figure-ski.js';
import { createFallBody, mixGoals, aimOf } from './fall-body.js';
import { boardDown } from './dig-place.js';
import { keepClear } from './view-stabilizer.js';
import { createTrickView } from './trick-view.js';
import { FEATURES } from './features.js';

const SKIER_GLB = new URL('../assets/skier.glb', import.meta.url).href;

// ---- skis: a slalom ski in your reference's colours (no brand): pink tail fading through purple into
// blue with pink flames, a black binding zone with blue toe and heel pieces, pink flames on navy, then
// royal blue to a white tip edge; a silver tail cap. Slalom shape (tip : waist : tail ~ 1.7 : 1 : 1.45),
// widest near the ends, a rounded shovel turned up, a lower flatter tail. The boot sits a little
// behind the middle, as on a real ski.
const SKI = { length: 1.72, waist: 0.068, tip: 0.116, tail: 0.099, thick: 0.016, mount: -0.06 };
const SKI_MAXW = 0.12; // the top sheet texture spans this width (wider than the widest point)
// width along the ski, t = 0 at the tail .. 1 at the tip: a sidecut arc between the tail's and the
// tip's widest points, the waist under the boot, rounded off beyond
// The nose is a broad round cap (a superellipse: blunt, not pointed), the tail a squarer rounded end.
const NOSE = 0.07, TAILCAP = 0.025; // m of length the rounded nose and tail take
function skiWidth(t) {
  const tw = 0.5 - SKI.mount / SKI.length, tTail = TAILCAP / SKI.length, tTip = 1 - NOSE / SKI.length;
  const cap = (u, e) => Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, u), e)), 1 / e);
  if (t < tTail) return SKI.tail * Math.max(0.02, cap((tTail - t) / tTail, 3.5));
  if (t > tTip) return SKI.tip * Math.max(0.02, cap((t - tTip) / (1 - tTip), 2.4));
  const end = t < tw ? SKI.tail : SKI.tip, s = (t - tw) / ((t < tw ? tTail : tTip) - tw);
  return SKI.waist + (end - SKI.waist) * s * s;
}

// the top sheet, painted once: canvas row 0 = tail, last row = tip (see the uv note in skiGeometry)
let topSheet = null;
function topSheetTexture() {
  if (topSheet) return topSheet;
  const W = 96, H = 1024, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const Y = (f) => f * H; // f: 0 = tail .. 1 = tip
  const base = g.createLinearGradient(0, 0, 0, H);
  for (const [f, col] of [[0, '#d4567f'], [0.07, '#d45580'], [0.12, '#8a4274'], [0.16, '#4b3a7a'], [0.2, '#3239b0'],
    [0.27, '#2c32a0'], [0.6, '#14176c'], [0.68, '#131a86'], [0.73, '#1b20bb'], [0.97, '#1b21b9'], [1, '#151cae']]) base.addColorStop(f, col);
  g.fillStyle = base;
  g.fillRect(0, 0, W, H);
  // flames: tapering pink tongues, wavy, licking towards the tip (seeded: the same every load)
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const flames = (f0, f1, n, cols) => {
    for (let i = 0; i < n; i++) {
      const x = (i + 0.1 + 0.8 * rnd()) * (W / n), wdt = W / n * (0.7 + 0.9 * rnd());
      const y0 = Y(f0 + 0.03 * rnd()), y1 = Y(f1 - (f1 - f0) * 0.6 * rnd()), bend = (rnd() - 0.5) * W * 0.5;
      const grad = g.createLinearGradient(0, y0, 0, y1);
      const col = cols[i % cols.length];
      grad.addColorStop(0, col); grad.addColorStop(0.7, col + 'dd'); grad.addColorStop(1, col + '00');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(x - wdt / 2, y0);
      g.bezierCurveTo(x - wdt / 2 + bend, (y0 * 2 + y1) / 3, x + bend * 0.5, (y0 + y1 * 2) / 3, x + bend * 0.3, y1);
      g.bezierCurveTo(x + bend * 0.5 + wdt * 0.1, (y0 + y1 * 2) / 3, x + wdt / 2 + bend, (y0 * 2 + y1) / 3, x + wdt / 2, y0);
      g.closePath();
      g.fill();
    }
  };
  flames(0.1, 0.27, 9, ['#d4567f', '#b8406f', '#c84b7a']);     // the tail's pink running into the blue
  flames(0.6, 0.79, 11, ['#d8326f', '#c22a63', '#e2477f']);     // in front of the bindings, on navy
  // the binding zone: black, a thin grey rail line each side
  g.fillStyle = '#1d1d20';
  g.fillRect(0, Y(0.275), W, Y(0.615) - Y(0.275));
  g.fillStyle = '#3a3b40';
  g.fillRect(W * 0.18, Y(0.29), W * 0.03, Y(0.59) - Y(0.29));
  g.fillRect(W * 0.79, Y(0.29), W * 0.03, Y(0.59) - Y(0.29));
  // a few thin pale marks ahead of the bindings (the reference's small graphics, no lettering)
  g.fillStyle = '#c9c6dd';
  for (const [f, w] of [[0.655, 0.16], [0.668, 0.1]]) g.fillRect(W * (0.5 - w / 2), Y(f), W * w, 3);
  // tail cap (silver) and tip protector (white)
  g.fillStyle = '#c9cbd0'; g.fillRect(0, 0, W, Y(0.012));
  g.fillStyle = '#f2f3f5'; g.fillRect(0, Y(0.988), W, H - Y(0.988));
  topSheet = new THREE.CanvasTexture(c);
  topSheet.colorSpace = THREE.SRGBColorSpace;
  topSheet.anisotropy = 4;
  // the caps' uvs are the outline's own coordinates (x across, y along: + = tail): map them to 0..1
  topSheet.repeat.set(1 / SKI_MAXW, 1 / SKI.length);
  topSheet.offset.set(0.5, 0.5);
  return topSheet;
}

function skiGeometry() {
  const L = SKI.length, half = L / 2, T = SKI.thick;
  // stations along the ski (t: 0 tail .. 1 tip), fine round the rounded ends
  const ts = [];
  for (let i = 0; i <= 24; i++) ts.push((TAILCAP / L) * (1 - Math.cos((i / 24) * Math.PI / 2)));
  for (let i = 1; i < 60; i++) ts.push(TAILCAP / L + (1 - (NOSE + TAILCAP) / L) * (i / 60));
  for (let i = 0; i <= 32; i++) ts.push(1 - (NOSE / L) * (1 - Math.sin((i / 32) * Math.PI / 2)));
  // the bend: tip turned up (a long rocker), the tail a little
  const bend = (z) => {
    const tipT = Math.max(0, (-z - (half - 0.24)) / 0.24), tailT = Math.max(0, (z - (half - 0.1)) / 0.1);
    return 0.065 * tipT * tipT + 0.02 * tailT * tailT;
  };
  // four surfaces, each its own vertices (smooth within, sharp edges between): top, base, left, right
  // a strip across the ski at every station, so the top follows the bend (no long triangles)
  const P = [], UV = [], C = [], I = [], groups = [];
  const strip = (verts, flip) => {          // verts(i) -> [a, b] two [x, y, z, colour] for station i
    const start = P.length / 3, n = ts.length;
    for (let i = 0; i < n; i++) {
      for (const [x, y, z, c] of verts(i)) { P.push(x, y, z); UV.push(x, z); C.push(c, c, c); }
    }
    for (let i = 0; i < n - 1; i++) {
      const a = start + 2 * i, b = a + 1, c = a + 2, d = a + 3;
      if (flip) I.push(a, c, b, b, c, d); else I.push(a, b, c, b, d, c);
    }
  };
  // thinner towards the tip and the tail, as a real ski (so the turned-up ends aren't blunt slabs)
  const thick = (t) => T * (1 - 0.65 * THREE.MathUtils.smoothstep(t, 0.86, 1) - 0.4 * (1 - THREE.MathUtils.smoothstep(t, 0, 0.06)));
  const at = (i) => { const t = ts[i], z = half - t * L; return { z, hw: skiWidth(t) / 2, y: bend(z), T: thick(t) }; };
  const g0 = I.length;
  strip((i) => { const s = at(i); return [[-s.hw, s.y + s.T, s.z, 1], [s.hw, s.y + s.T, s.z, 1]]; }, false); // top
  strip((i) => { const s = at(i); return [[-s.hw, s.y, s.z, 0.05], [s.hw, s.y, s.z, 0.05]]; }, true);   // base
  const g1 = I.length;
  strip((i) => { const s = at(i); return [[-s.hw, s.y + s.T, s.z, 0.2], [-s.hw, s.y, s.z, 0.2]]; }, true);  // left wall
  strip((i) => { const s = at(i); return [[s.hw, s.y + s.T, s.z, 0.2], [s.hw, s.y, s.z, 0.2]]; }, false);   // right wall
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  geo.setIndex(I);
  geo.addGroup(g0, g1 - g0, 0);
  geo.addGroup(g1, I.length - g1, 1);
  geo.computeVertexNormals();
  geo.translate(0, 0, SKI.mount);
  return geo;
}

function buildSki(mats, bindingMat, bindingBlue) {
  const g = new THREE.Group();
  const ski = new THREE.Mesh(skiGeometry(), mats); // groups: 0 = top and base, 1 = the sidewalls
  ski.castShadow = true;
  // binding: a long black plate under the boot, blue toe and heel pieces (the boot is the mesh's own)
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.026, 0.5), bindingMat);
  plate.position.set(0, SKI.thick + 0.013, 0.02);
  const toe = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.05, 0.08), bindingBlue);
  toe.position.set(0, SKI.thick + 0.035, -0.18);
  const toeBase = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.022, 0.06), bindingMat);
  toeBase.position.set(0, SKI.thick + 0.036, -0.235);
  const heel = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.065, 0.1), bindingBlue);
  heel.position.set(0, SKI.thick + 0.045, 0.2);
  const heelLever = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.016, 0.1), bindingMat);
  heelLever.position.set(0, SKI.thick + 0.07, 0.27);
  heelLever.rotation.x = -0.35;
  for (const m of [plate, toe, toeBase, heel, heelLever]) m.castShadow = true;
  g.add(ski, plate, toe, toeBase, heel, heelLever);
  return g;
}

// a pole's shaft is thinner than a texel of the sharp shadow map (look.js nearShadow, 2.4 cm): drawn wider there,
// or only its basket cast, a stray smudge on the snow
const shaftDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
shaftDepth.onBeforeCompile = (shader) => { shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed.xz *= 3.0;'); };

function buildPole(mat, gripMat) {
  const g = new THREE.Group();                                 // origin at the grip, pole along -y
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.0075, 0.006, 1, 6), mat);
  shaft.position.y = -0.5;
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.014, 0.15, 8), gripMat); // the handle the fist closes on
  grip.position.y = -0.065;
  const basket = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.006, 10), gripMat);
  for (const m of [shaft, grip, basket]) m.castShadow = true;
  shaft.customDepthMaterial = shaftDepth;
  g.add(shaft, grip, basket); g.name = 'pole';
  return { group: g, shaft, basket };
}

// fresh: the new skier (figure.js, moved by figure-ski.js) in place of today's (tasks/plan-rider.md)
export function createSkier(look, { onProgress, fresh = FEATURES.newRider, gravity, powder, carve, ground } = {}) {
  const group = new THREE.Group();
  const poser = createSkierPoser(undefined, { jump: FEATURES.jump });
  const tricks = createTrickView(), ride = fresh ? createSkiRide({ gravity, carve, ground }) : null, swing = createPoles();
  const mat = new THREE.MeshStandardMaterial({ map: topSheetTexture(), vertexColors: true, roughness: 0.32, metalness: 0.12 });
  const sideMat = new THREE.MeshStandardMaterial({ color: 0x2a2a2e, roughness: 0.5, metalness: 0.2 });
  const bindingMat = new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.5, metalness: 0.3 });
  const bindingBlue = new THREE.MeshStandardMaterial({ color: 0x2a2ea6, roughness: 0.4, metalness: 0.3 });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x22252a, roughness: 0.35, metalness: 0.6 });
  const gripMat = new THREE.MeshStandardMaterial({ color: 0x111213, roughness: 0.8 });
  for (const m of [mat, sideMat, bindingMat, bindingBlue, poleMat, gripMat]) look?.applyAtmosphere?.(m);
  const skis = [buildSki([mat, sideMat], bindingMat, bindingBlue), buildSki([mat, sideMat], bindingMat, bindingBlue)];
  const poles = [buildPole(poleMat, gripMat), buildPole(poleMat, gripMat)];
  for (const s of skis) group.add(s);
  for (const p of poles) { group.add(p.group); p.group.visible = false; }

  let skinned = null, headVisible = true;
  const ready = (fresh ? loadFigure('skis', look, onProgress) : loadSkinnedSkier(SKIER_GLB, look, onProgress)).then((r) => {
    skinned = r;
    r.setHeadVisible(headVisible);
    group.add(r.object3d);
    for (const p of poles) p.group.visible = true;
  }).catch((err) => { onProgress?.(1); console.warn('skier: no skier mesh:', err.message); });

  const riderUp = new THREE.Vector3(0, 1, 0);
  const basis = new THREE.Matrix4(), roll = new THREE.Quaternion(), zAxis = new THREE.Vector3(0, 0, 1), yAxis = new THREE.Vector3(0, 1, 0), xAxis = new THREE.Vector3(1, 0, 0);
  const n = new THREE.Vector3(), nose = new THREE.Vector3(), right = new THREE.Vector3(), back = new THREE.Vector3();
  const grip = new THREE.Vector3(), tip = new THREE.Vector3();
  const GRIP_TOP = 0.06; // m of pole above the fist
  const down = new THREE.Vector3(0, -1, 0);
  // a flip turns the whole skier about the middle (PIVOT m above the snow), not about the boots
  const PIVOT = 0.8;
  const flipQ = new THREE.Quaternion(), flipInv = new THREE.Quaternion(), flipAxis = new THREE.Vector3();
  const pivot = new THREE.Vector3(), off = new THREE.Vector3();

  // a fall, as place() last made it: turned by -angle about `axis`, its middle moved from `o` to `p` (for the eyes)
  const fall = { o: new THREE.Vector3(), p: new THREE.Vector3(), axis: new THREE.Vector3(), angle: 0, down: 0 };
  const tipQ = new THREE.Quaternion(), bodyUp = new THREE.Vector3();
  let firstPerson = false;
  const HEAD_OVER = fresh ? 0.3 : 0.15; // m: the head is this much further from the middle than the board is (the new skier falls straighter)
  const EYES_DROP = 0.85; // m
  let sink = 0;
  const LIE = 0.16; // m: lying flat after a fall, the figure's middle over the snow
  // a fall with weight (fall-body.js), as the snowboarder's (rider.js): his body, and his skis and poles on him or lying about
  let thrown = null, left = null, held = null;
  const BACK = 0.34; // s
  /** gives him a body that falls. world: { ground(x, z), normal(x, z), rocks(x, z), seed }. -> { body, from } for crag-ride.js, or null before he is there */
  function weigh(world) {
    if (!skinned?.joints || !fresh) return null;
    thrown = createFallBody({ joints: skinned.joints, skis: { ankle: ANKLE, pole: POLE }, gravity, ...world });
    return { body: thrown, from: () => ({ p: group.position.toArray(), q: off4.copy(group.quaternion).multiply(quarter).toArray(), skis: held.skis, poles: held.poles }) };
  }
  function lie(s, dt) {
    const F = thrown.frame, goal = thrown.goal();
    group.quaternion.fromArray(F.q).multiply(back4); group.position.fromArray(F.p);
    sink = 0; riderUp.set(s.normal.x, s.normal.y, s.normal.z); fall.angle = 0; fall.down = 1; group.visible = true;
    poser.update(s, dt); ride.update(s, dt); skinned.apply(goal, dt); placeSkis(goal);
    poles.forEach((p, k) => { const g = goal.poles[k]; swing.from(k, g.dir); setPole(p, g.held ? fistOf(skinned.joints, k).at : g.at, g.dir); });
    left = { t: 0, goal: { ...goal, skis: goal.skis.map((k) => ({ ...k })), hands: goal.hands.map((h, i) => ({ ...h, aim: aimOf(skinned.joints, i) })) }, q: group.quaternion.clone(), p: group.position.clone() };
  }
  const SINK = 0.35; // m at walking pace in knee-deep snow (skis sink a little less than a board floats... about the same)
  function place(s, dt, snap = false) {
    // put there (a restart, another run): nothing left of the air or the turn before, and already at rest
    if (snap) { tricks.reset(); poser.settle(s); left = null; }
    if (thrown?.on && !snap) { tricks.update(s, dt); lie(s, dt); return; }
    const view = tricks.update(s, snap ? 0 : dt);
    const deep = s.surface?.deep || 0;
    const lay = powder ? boardDown(s.surface?.soft ?? 1, powder(s.position.x, s.position.z)) * (1 - 0.55 * Math.abs(Math.sin(s.edgeAngle || 0))) : 0; // (as the snowboarder's: rider.js)
    const sinkTo = s.airborne ? 0 : SINK * deep * (1 - 0.45 * THREE.MathUtils.smoothstep(s.speed, 3, 12)) + lay;
    sink = snap ? sinkTo : sink + (sinkTo - sink) * (1 - Math.exp(-dt * (sinkTo > sink ? 5 : powder && !s.airborne ? 40 : 9)));
    n.set(s.normal.x, s.normal.y, s.normal.z);
    if (snap) riderUp.copy(n);
    else riderUp.lerp(n, 1 - Math.exp(-dt * (s.airborne ? 3 : 18))).normalize();
    nose.set(Math.sin(s.heading), 0, -Math.cos(s.heading));
    nose.addScaledVector(riderUp, -nose.dot(riderUp)).normalize();
    right.crossVectors(nose, riderUp).normalize();
    basis.makeBasis(right, riderUp, back.copy(nose).negate());
    group.quaternion.setFromRotationMatrix(basis);
    const pose = poser.update(s, snap ? 0 : dt);
    if (!fresh) group.quaternion.multiply(roll.setFromAxisAngle(zAxis, -s.edgeAngle)); // the skier leans into the turn with the skis (the new one by itself: figure-ski.js)
    // 2 cm up: the skis lie on a plane through the boots, the snow under their ends curves (a ski would
    // flex); without this a ski's front half could dip just under the snow on a concave slope
    group.position.set(s.position.x, s.position.y - sink + 0.02, s.position.z);
    // a fall: the whole figure, stiff as it stands, goes over about its middle with the skis as the axle: flat on
    // the snow at a quarter turn, on over the head and round again when it fell at speed (board.js fallRoll),
    // its middle down on the snow when flat and up again as it stands on end. Getting up: the quarter turn back.
    // No pose for it: a posed sit or sprawl did not look like a person (your call)
    const over = s.fallen ? (s.fallRoll ?? pose.downSide * Math.PI / 2) : pose.downSide * (Math.PI / 2) * pose.down;
    fall.angle = over; fall.down = pose.down; fall.axis.copy(back);
    // (through the eyes the tumbling body would go through the camera: not drawn while it is down)
    group.visible = !(firstPerson && pose.down > 0.25 && !thrown);
    if (over !== 0) {
      const c = Math.cos(over), end = c >= 0 ? PIVOT : PIVOT + HEAD_OVER; // (on its head: the helmet on the snow, not in it)
      bodyUp.set(0, 1, 0).applyQuaternion(group.quaternion);
      fall.o.copy(group.position).addScaledVector(bodyUp, PIVOT);                          // its middle, standing
      // ...and now, over the same spot: still standing, where it stands (along the body as it leans on its edge:
      // straight up from the board instead, the figure was lifted and pushed aside in every carve after a
      // fall); flat, LIE over the snow; on its head, a body's half length over it
      if (c > 0) fall.p.copy(group.position).addScaledVector(bodyUp, PIVOT * c).addScaledVector(riderUp, LIE * (1 - c));
      else fall.p.copy(group.position).addScaledVector(riderUp, LIE + (end - LIE) * -c);
      tipQ.setFromAxisAngle(back, -over);
      group.quaternion.premultiply(tipQ);
      group.position.copy(fall.p).add(off.copy(bodyUp).multiplyScalar(-PIVOT).applyQuaternion(tipQ));
    }
    // a flip: the whole skier turned about the middle
    flipQ.setFromAxisAngle(flipAxis.set(view.flipAxis.x, view.flipAxis.y, view.flipAxis.z), view.flip);
    flipInv.copy(flipQ).invert();
    pivot.copy(group.position).addScaledVector(riderUp, PIVOT);
    group.quaternion.premultiply(flipQ);
    group.position.copy(pivot).add(off.copy(riderUp).multiplyScalar(-PIVOT).applyQuaternion(flipQ));

    // sunk in deep snow, the tips plane up: each ski pitched about the boot so its nose (~0.9 m ahead,
    // 6.5 cm of rocker) stays ~6 cm over the snow (it shows a little in first person, also where the
    // ground ahead rises a bit); the tail goes deeper instead
    const noseUp = Math.asin(THREE.MathUtils.clamp((sink - 0.065 + 0.06) / 0.9, 0, 0.45));
    if (fresh) {
      let goal = ride.update(s, snap ? 0 : dt), nose = noseUp * (1 - ride.now.on); bend(ride.now.on, ride.now.onEnd); // (on the tips or the tails, that end lies on the snow)
      if (left) { // just up: the skis from where they were to where they run, he with them
        left.t += dt; const u = Math.min(1, left.t / BACK), k = u * u * (3 - 2 * u);
        if (left.at) left.p.add(off.set(s.position.x, s.position.y, s.position.z).sub(left.at)); left.at = (left.at || new THREE.Vector3()).set(s.position.x, s.position.y, s.position.z);
        group.position.lerpVectors(left.p, group.position, k); group.quaternion.slerp(left.q, 1 - k); nose *= k;
        goal = mixGoals(left.goal, goal, k); if (u >= 1) left = null;
      }
      if (thrown) { if (skinned) skinned.apply(goal, snap ? 0 : dt); placeSkis(goal, nose); } else { placeSkis(goal, nose); if (skinned) skinned.apply(goal, snap ? 0 : dt); }
      if (skinned) holdPoles(goal, snap ? 0 : dt); held = { skis: goal.skis, poles: heldPoles }; return;
    }
    // skis under the boots
    skis.forEach((ski, k) => {
      const f = pose.feet[k];
      ski.position.set(f.x, f.y - SKI_BODY.ankleY, f.z);
      ski.quaternion.setFromAxisAngle(yAxis, pose.skiYaw[k]).multiply(roll.setFromAxisAngle(zAxis, pose.skiRoll[k]))
        .multiply(roll.setFromAxisAngle(xAxis, noseUp));
    });
    if (!skinned) return;
    // poles: each points from the fist towards where the pose puts its basket; the hands turn to hold them
    const ca = Math.cos(s.edgeAngle), sa = Math.sin(s.edgeAngle);
    const dirs = [new THREE.Vector3(), new THREE.Vector3()];
    skinned.apply(pose, (k, from) => {
      const t = pose.poleTips[k];
      tip.set(t.x, t.y, t.z);
      // a basket on the snow closer than a pole's length (a low hand, leaning into a turn): plant it
      // further ahead instead of shortening the pole
      if (pose.poleAhead && tip.y * ca - tip.x * sa < 0.02) {
        const dx = tip.x - from.x, dy = tip.y - from.y, rest2 = SKI_BODY.pole * SKI_BODY.pole - dx * dx - dy * dy;
        if (rest2 > 0) tip.z = Math.min(tip.z, from.z - Math.sqrt(rest2));
      }
      return dirs[k].subVectors(tip, from).normalize();
    });
    poles.forEach((p, k) => {
      const dir = dirs[k];
      // the pole's top a few cm above the fist, the shaft through it
      grip.copy(skinned.grips[k]).addScaledVector(dir, -GRIP_TOP);
      // full length along that line, unless it would go through the snow (height over it is linear along the pole)
      const hGrip = grip.y * ca - grip.x * sa, hDir = dir.y * ca - dir.x * sa;
      const len = hDir < -1e-3 ? Math.min(SKI_BODY.pole + GRIP_TOP, hGrip / -hDir + 0.03) : SKI_BODY.pole + GRIP_TOP;
      p.group.position.copy(grip);
      p.group.quaternion.setFromUnitVectors(down, dir);
      p.shaft.scale.y = len; p.shaft.position.y = -len / 2;
      p.basket.position.y = -len + 0.08;
    });
  }

  // the new skier: the skis and poles where its movement puts them. Its frame has +x ahead (figure-ski.js), this one -z
  const quarter = new THREE.Quaternion().setFromAxisAngle(yAxis, Math.PI / 2), back4 = quarter.clone().invert(), dir4 = new THREE.Vector3(), off4 = new THREE.Quaternion(), heldPoles = [{ dir: [0, -1, 0] }, { dir: [0, -1, 0] }];
  const bend = (on, end) => { for (const s of skis) { const by = s.getObjectByName('ski')?.morphTargetInfluences; if (by?.length) { by[0] = end > 0 ? on : 0; by[1] = end < 0 ? on : 0; } } }; // (carena-gear.js: the end he is on, bent back)
  function placeSkis(goal, noseUp = 0) {
    skis.forEach((ski, k) => { const g = goal.skis[k]; ski.position.fromArray(g.p).applyQuaternion(quarter); ski.quaternion.fromArray(g.q).premultiply(quarter).multiply(back4).multiply(roll.setFromAxisAngle(xAxis, noseUp)); });
  }
  function holdPoles(goal, dt = 0) {
    poles.forEach((p, k) => {
      const f = fistOf(skinned.joints, k), dir = heldPoles[k].dir = swing(k, f.at, f.down, goal.poles[k], dt); setPole(p, f.at, dir);
    });
  }
  function setPole(p, at, dir) { // through a fist at `at`, or lying there
    const len = POLE + GRIP_TOP; dir4.fromArray(dir).applyQuaternion(quarter);
    p.group.position.fromArray(at).applyQuaternion(quarter).addScaledVector(dir4, -GRIP_TOP); p.group.quaternion.setFromUnitVectors(down, dir4);
    p.shaft.scale.y = len; p.shaft.position.y = -len / 2; p.basket.position.y = -len + 0.08;
  }

  function eyePosition(out, forward) {
    group.updateMatrixWorld(true);
    if (skinned) skinned.head.getWorldPosition(out);
    else out.set(0, 1.6, 0).applyMatrix4(group.matrixWorld);
    out.sub(pivot).applyQuaternion(flipInv).add(pivot); // where the head would be without the flip (flipView turns the view after)
    // down after a fall, the eyes don't lie in the snow with the head (they went under it where the ground rose):
    // where they would be standing, EYES_DROP lower, so the view sinks and stays level, over the snow
    if (fall.angle !== 0) out.sub(fall.p).applyAxisAngle(fall.axis, fall.angle).add(fall.o);
    if (fall.down > 0) out.addScaledVector(riderUp, -EYES_DROP * fall.down);
    out.y += 0.1;
    if (forward) out.addScaledVector(forward, fresh ? 0.08 : 0.2); // (the new skier stands further forward: less, or the skis are out of sight)
    return out;
  }
  function clearOfBody(p) { return skinned && group.visible ? keepClear(p, skinned.bodyCapsules()) : p; } // (not drawn: nothing to keep clear of)
  function setFirstPerson(on) { firstPerson = !!on; headVisible = !on; ride?.throughEyes(on); skinned?.setHeadVisible(headVisible); }

  // first person: the view turns with a flip as the body does, about the same middle (p a point, dirs directions; in place)
  function flipView(p, ...dirs) {
    p.sub(pivot).applyQuaternion(flipQ).add(pivot);
    for (const d of dirs) d.applyQuaternion(flipQ);
    return p;
  }

  // Carena's eyes (eyes.js): where the head's joint is, without the flip
  function headAt(out) { group.updateMatrixWorld(true); return out.setFromMatrixPosition(skinned.head.matrixWorld).sub(pivot).applyQuaternion(flipInv).add(pivot); }
  return { object3d: group, place, weigh, headAt, get thrown() { return !!thrown?.on; }, eyePosition, flipView, clearOfBody, setFirstPerson, view: tricks.view, ready, get figure() { return fresh ? skinned : null; }, ride, fresh, placeSkis, holdPoles };
}
