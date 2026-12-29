// The View row's Eyes (Carena, mountain.js): the mountain through the rider's eyes, snowboarder or skier. tasks/plan-menu-rows.md, step 6.
//
//   riding   it looks along the way you go, and into the turn from the moment the edge bites; more down the steeper it is, so the board or the skis stay
//            at the bottom of the picture; bumps are steadied, and the world tips a share of what the body does
//   the air  the view goes round with a spin and right over with a flip: the world turns with you
//   a fall   it is his head: it goes where the fall throws it (fall-body.js), a little steadied, and comes up with him as he gets up
// Of him you see his arms, moving just as they do from behind, his poles, his boots and what he rides on; no jacket, no legs. His shadow is whole.
// An arm always comes in from the edge of the picture: the eyes go as far ahead as it takes to keep the shoulder, where it ends, out of it. Riding backwards on skis,
// where he looks over his shoulder, his arms are behind him: neither they nor the poles are drawn.
//
// createEyes(camera, { heightAt, calm, snow, rush }) -> { update(state, dt, rider, snap), on(rider, yes) }
//   rider: rider.js / carena-skier.js; snow: how the board goes through it (eyes-snow.js); calm: people who ask their system for less motion: level in the air and in a fall, no tipping, no widening; rush: false: at full speed no wider than at 100 km/h
import * as THREE from 'three';
import { createStabilizer, keepClear } from './view-stabilizer.js';

export const EYES = {
  fov: 84, fovFast: 90, slow: 6, fast: 28, // degrees from top to bottom; m/s from where it widens, till where
  rush: { from: 21, full: 35, fov: 97 }, // and on, for who rides faster (chase-hand.js RUSH)
  near: 0.04,                   // m: what is nearer than this isn't drawn (his shoulder in a turn, his arms in a fall come that close, and mustn't be cut open)
  board: [0.06, 0.33, -0.7], skis: [-0.12, 0.35, -0.68], // m from the head's joint: ahead, up (a little over and behind his eyes, so his hands show where they are; the skier leans
                                // over his skis: from further back); rad: how far down it looks on the flat
  quick: 3.5,                   // rad/s: it never turns faster than this by itself (nearly standing, the way he goes can be another from one moment to the next)
  round: 7,                     // 1/s: landed backwards, how soon it looks down the mountain again: on round, the way he was turning
  slope: 0.45,                  // and further down by this share of how steeply you go down (or up)
  lookIn: 0.35, lookInMax: 0.22, // s of the turn looked ahead; rad
  tip: 0.15,                    // share of the lean
  end: [0.15, 0.14, 0.155],     // where a sleeve ends: this share of the way from shoulder to elbow; m round it that stay out of the picture: the skier's, the snowboarder's
  ahead: [0.45, 24, 5],         // m the eyes go further ahead for that, at most; 1/s: how soon, and how soon back
  past: 0.75,                   // m ahead they go over his shoulder while he holds a ski: the skis come up to him, and he'd look into his boots from behind
  behind: [95, 108, 0.15],      // degrees from where his chest looks to where he does: his arms are drawn again, aren't any more; s seen ahead as it swings round, landed backwards
  swings: [40, 52],             // the same while he turns on his tips or tails: gone before they'd sweep across the picture, there again once they have
  wide: { board: 1.4, ski: 1.25 }, // times: how wide the snowboard and the skis are drawn. A wide lens draws what lies at your feet long and thin; so it looks as it does to him
  goes: 11,                     // 1/s: how quickly an arm goes and comes
  above: 0.055,                 // 1/m: snow no higher than this times the distance squared (12 cm at 1.5 m) doesn't cover him, or the walls of his own trench stick up through the nose of the board
  thrown: 0.12, back: 0.5,      // s: into the fall, and out of it
  fallen: [0.13, 0.12],         // m from the joint in a fall: ahead of his face, up
  held: 0.4,                    // m: folded down to hold the board, the eyes don't go all the way down with him (or he looks into his own empty boot)
  lag: 0.07,                    // m: the steadied height is never further from the head's than this
  steady: 9,                    // 1/s: how closely it follows the head in a fall
  room: 0.75,                    // of the room kept round his arms and body (figure.js), in a fall: what comes nearer pushes the eyes aside
  shove: [50, 10],              // 1/s: how quickly, out of the way and back
  over: 0.16, lying: 0.07,      // m: never nearer the snow; in a fall
};
const G = 9.81;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const part = (x) => x * x * (3 - 2 * x), wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a)), ease = (rate, dt) => 1 - Math.exp(-rate * dt);

export function createEyes(camera, { heightAt, calm = false, snow = null, rush = true } = {}) {
  const stab = createStabilizer({ rollShare: calm ? 0 : EYES.tip, rollOmega: 9, follow: 12 });
  const Y = new THREE.Vector3(0, 1, 0), eye = new THREE.Vector3(), pos = new THREE.Vector3(), before = new THREE.Vector3(), free = new THREE.Vector3(), shove = new THREE.Vector3(), look = new THREE.Vector3(), up = new THREE.Vector3(), m = new THREE.Matrix4(), O = new THREE.Vector3();
  const ride = new THREE.Quaternion(), head = new THREE.Quaternion(), held = new THREE.Quaternion(), fix = new THREE.Quaternion().setFromAxisAngle(Y, -Math.PI / 2); // (the head's joint looks along +x, a camera along -z)
  const ahead = new THREE.Vector3(), level = new THREE.Vector3(), local = new THREE.Vector3(), out = new THREE.Quaternion(), ends = [new THREE.Vector3(), new THREE.Vector3()]; let reach = 0, away = false, aside = 0;
  let yaw = 0, pitch = 0, turn = 0, wide = EYES.fov, down = 0, was = false, falling = false, tipped = 0, spun = 0, rest = 0, restV = 0;

  function update(s, dt, rider, snap = false) {
    const v = s.velocity, vh = Math.hypot(v.x, v.z), t = Math.min(1, vh / 3), hx = Math.sin(s.heading), hz = -Math.cos(s.heading);
    const thrown = rider.thrown, bone = rider.figure?.head, at = rider.placeSkis ? EYES.skis : EYES.board;
    hide(rider); if (raised !== !thrown) raise(rider, !thrown); // (lying in the snow he is in it)
    if (snap) snow?.reset(); snow?.update(s, dt, rider, raised ? EYES.above * EYES.near : 0);
    // the way it looks
    const way = Math.atan2(hx * (1 - t) + (vh > 1e-6 ? v.x / vh : 0) * t, -(hz * (1 - t) + (vh > 1e-6 ? v.z / vh : 0) * t));
    const along = Math.sign(hx * v.x + hz * v.z) || 1, onSnow = !s.airborne && !s.fallen;
    const bend = onSnow && vh > 2.5 ? clamp(along * Math.tan(clamp(s.edgeAngle || 0, -1.1, 1.1)) * G / Math.max(vh, 6), -1, 1) : 0;
    const climbs = vh > 1.5 ? Math.atan2(v.y, vh) : -Math.atan2(s.normal.x * Math.sin(way) - s.normal.z * Math.cos(way), s.normal.y);
    const to = at[2] + EYES.slope * clamp(climbs, -1, 0.5);
    if (snap) { yaw = way; pitch = to; turn = 0; down = 0; was = false; }
    if (thrown) { if (down >= 1) { yaw = way; pitch = to; } } // (a hit throws his speed about: it doesn't look there)
    else { yaw += clamp(wrap(way - yaw) * ease(14, dt), -EYES.quick * dt, EYES.quick * dt); pitch += (to - pitch) * ease(s.airborne ? 3 : 5, dt); }
    turn += (bend - turn) * ease(6, dt);
    // the world turns with him; landed backwards, it goes on round from there till it looks down the mountain again, also if he hops meanwhile
    const spin = s.airborne ? s.trick?.spin || 0 : 0;
    if (snap || s.fallen) rest = restV = 0;
    else if (spun && !s.airborne) { rest += spun; if (Math.abs(rest) > Math.PI / 2) rest -= Math.sign(rest) * 2 * Math.PI * Math.ceil(Math.abs(rest) / (2 * Math.PI) - 0.25); }
    spun = spin; restV -= (EYES.round * EYES.round * rest + 2 * EYES.round * restV) * dt; rest += restV * dt;
    const a = yaw + clamp(turn * EYES.lookIn, -EYES.lookInMax, EYES.lookInMax) + (calm ? 0 : spin + rest);
    look.set(Math.sin(a), 0, -Math.cos(a));
    // where from: the head, without the flip; its height steadied
    rider.headAt(eye); eye.addScaledVector(look, at[0]); eye.y += at[1] + EYES.held * (rider.ride?.now.hug || rider.ride?.now.fold || 0) * (rider.ride?.now.view ?? 1);
    if (snap || thrown || was) stab.reset(eye);
    const st = stab.update(eye, along * (onSnow ? s.edgeAngle || 0 : 0), snap ? 0 : dt);
    pos.set(st.x, st.y, st.z); pos.y = eye.y + EYES.lag * Math.tanh((pos.y - eye.y) / EYES.lag);
    tipped = thrown || was ? tipped * (1 - ease(6, dt)) : st.roll; // (hit on the edge: it levels out, not at once)
    up.copy(Y).applyAxisAngle(look, tipped);
    level.copy(ahead.copy(look)); look.multiplyScalar(Math.cos(pitch)).y = Math.sin(pitch);
    if (!calm) rider.flipView(pos, look, up, ahead);
    ride.setFromRotationMatrix(m.lookAt(O, look, up));
    if (rider.figure) sleeves(rider, thrown, snap, dt);
    // thrown about: his head
    if (thrown && bone) {
      head.setFromRotationMatrix(m.extractRotation(bone.matrixWorld)).multiply(fix);
      if (snap) { held.copy(head); down = 1; } else if (!was) held.copy(ride); // (looked in on in the middle of a fall: there at once)
      held.slerp(head, ease(EYES.steady, dt)); down = Math.min(1, down + dt / EYES.thrown);
    } else if (down > 0) { // up again: from where he looked to down the mountain, always on from where it is (the two can be opposite ways round)
      const k = part(down); down = Math.max(0, down - dt / EYES.back); held.slerp(ride, 1 - part(down) / k);
    }
    was = !!thrown;
    if (down > 0 && bone) {
      const k = part(down);
      if (!calm) ride.copy(held);
      eye.setFromMatrixPosition(bone.matrixWorld).add(look.set(0, EYES.fallen[1], -EYES.fallen[0]).applyQuaternion(held)); pos.lerp(eye, k);
    }
    const offSnow = () => { pos.y = Math.max(pos.y, heightAt(pos.x, pos.z) + (down > 0 ? EYES.lying : EYES.over)); };
    offSnow();
    if (down > 0 && bone) { // (face down there's snow on one side and his arms on the other: a few times over, till it's clear of both)
      const parts = rider.figure.bodyCapsules().filter((c) => c.to.name !== 'chest2' && c.to.name !== 'head').map((c) => ({ a: c.a, b: c.to.name.startsWith('hand') ? c.b.clone().lerp(c.a, -0.6) : c.b, r: c.r * EYES.room })); // (a forearm's ends at the wrist: on to the fingertips)
      free.copy(pos); for (let i = 0; i < 6; i++) { before.copy(pos); keepClear(pos, parts); offSnow(); if (before.distanceToSquared(pos) < 1e-6) break; }
      pos.sub(free); shove.lerp(pos, falling ? ease(EYES.shove[pos.lengthSq() > shove.lengthSq() ? 0 : 1], dt) : 1); pos.copy(free).add(shove); offSnow();
    }
    falling = down > 0;
    camera.position.copy(pos); camera.quaternion.copy(ride);
    if (rider.figure) { arms(snap, dt); legs(rider, snap, dt); }
    wide += ((calm ? EYES.fov : EYES.fov + (EYES.fovFast - EYES.fov) * smooth(EYES.slow, EYES.fast, s.speed) + (rush ? (EYES.rush.fov - EYES.fovFast) * smooth(EYES.rush.from, EYES.rush.full, s.speed) : 0)) - wide) * (snap ? 1 : ease(1.5, dt));
    if (Math.abs(camera.fov - wide) > 1e-3 || camera.near !== EYES.near) { camera.fov = wide; camera.near = EYES.near; camera.updateProjectionMatrix(); }
  }

  // ---------- his arms: where they end is never in the picture ----------
  // m from the picture's nearest edge to p, seen from `from`: more than 0, it is outside. (A narrow window counts as a wide one: it is the middle of the same picture, so what isn't seen there isn't seen in it)
  function outside(p, from, q) {
    local.subVectors(p, from).applyQuaternion(out.copy(q).invert()); const k = Math.tan(wide * Math.PI / 360), j = k * Math.max(camera.aspect, 2), z = -local.z;
    return Math.max((Math.abs(local.y) - z * k) / Math.hypot(1, k), (Math.abs(local.x) - z * j) / Math.hypot(1, j), -z);
  }
  // the eyes go ahead till both shoulders are out of it (the picture's lower edge looks nearly straight down: that is straight away from it); is he looking over his shoulder?
  function sleeves(rider, thrown, snap, dt) {
    const F = rider.figure; ends.forEach((e, i) => { e.setFromMatrixPosition(F.bone('upper' + 'LR'[i]).matrixWorld).lerp(before.setFromMatrixPosition(F.bone('fore' + 'LR'[i]).matrixWorld), EYES.end[0]); });
    before.subVectors(ends[1], ends[0]); const turned = Math.abs(wrap(Math.atan2(before.z, before.x) - Math.atan2(level.x, -level.z))) * 180 / Math.PI, swings = rider.ride?.now.swing > 0.3, faster = snap || dt <= 0 || (Math.abs(rest) < 0.15 && !swings) ? 0 : Math.max(0, turned - aside) / dt; aside = turned;
    away = !!rider.placeSkis && !thrown && turned + faster * EYES.behind[2] > (swings ? EYES.swings : EYES.behind)[away ? 0 : 1];
    let need = 0; if (!away && !thrown) for (const e of ends) need = Math.max(need, EYES.end[rider.placeSkis ? 1 : 2] - outside(e, pos, ride));
    need = away ? EYES.past * (rider.ride?.now.hug || 0) : Math.min(need, EYES.ahead[0]); reach += (need - reach) * (snap ? 1 : ease(EYES.ahead[need > reach ? 1 : 2], dt)); pos.addScaledVector(ahead, reach);
  }
  function arms(snap, dt) {
    const g = GONE.value; // (and where nothing keeps its end out, thrown about in a fall, an arm goes)
    ends.forEach((e, i) => { const k = 'xy'[i], to = away || outside(e, camera.position, camera.quaternion) < (g[k] > 0.5 ? 0.06 : 0) ? 1 : 0; g[k] = snap ? to : clamp(g[k] + Math.sign(to - g[k]) * EYES.goes * dt, 0, 1); });
  }

  // ---------- his body: only arms and boots are drawn, fading out above them; the shadow stays whole ----------
  const cut = new Map(), made = new WeakMap(), plugs = ['L', 'R'].map(() => new THREE.Mesh(new THREE.CircleGeometry(0.07, 14), PLUG)), Z = new THREE.Vector3(0, 0, 1), shin = new THREE.Vector3(); let dressed = null, raised = false, knees = false; // (mesh -> what it is from behind; shape -> its arms)
  const widen = (rider, yes) => rider.object3d.traverse((o) => { const k = EYES.wide[o.name]; if (k) o.scale.setX(yes ? k : 1); });
  function hide(rider) {
    const F = rider.figure, body = F?.head.parent; if (!body) return;
    if (plugs[0].parent !== body) { body.add(...plugs); PLUG.color.set(rider.placeSkis ? 0x101114 : 0x1c1812); }
    plugs.forEach((plug, i) => { const knee = F.bone('shin' + 'LR'[i]).position, foot = F.bone('foot' + 'LR'[i]).position; plug.position.lerpVectors(knee, foot, 0.72); plug.quaternion.setFromUnitVectors(Z, shin.subVectors(knee, foot).normalize()); });
    widen(rider, true);
    const now = `${body.id}:${body.children.length}`; if (now === dressed) return;
    dressed = now; raised = false;
    let side = 0; for (const pole of rider.object3d.children) if (pole.name === 'pole') { for (const o of pole.children) if (!cut.has(o)) { cut.set(o, { material: o.material }); o.material = gripped(o.material, side); } side++; }
    body.traverse((o) => {
      if (!o.isSkinnedMesh || cut.has(o)) return;
      const { geometry, material, renderOrder } = o, mats = [].concat(material); if (!made.has(geometry)) made.set(geometry, [armsOf(o, mats.length), armsOf(o, mats.length, true)]);
      cut.set(o, { geometry, material, renderOrder }); o.renderOrder = 2.6; // (after the shade of the powder and the marks in the snow: powder.js, tracks.js)
      o.geometry = made.get(geometry)[knees ? 1 : 0]; o.material = [...mats.map((x) => shown(x)[0]), GHOST, ...mats.flatMap((x) => shown(x).slice(1))];
    });
  }
  // his legs up to the thigh, while he holds the board so that he sees them
  function legs(rider, snap, dt) {
    const g = GONE.value, yes = (rider.ride?.now.legs || 0) > 0.5 && !away; g.z = snap ? +!yes : clamp(g.z + (yes ? -1 : 1) * EYES.goes * dt, 0, 1);
    if (knees !== g.z < 1) { knees = !knees; for (const [mesh, { geometry }] of cut) if (geometry) mesh.geometry = made.get(geometry)[knees ? 1 : 0]; }
  }
  // all of him and what he stands on, by the same: what of it is in front of what stays as it is
  function raise(rider, yes) {
    raised = yes; rider.object3d.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) { m.polygonOffset = yes; m.polygonOffsetUnits = yes ? -EYES.above * EYES.near * 2 ** 24 : 0; } });
  }
  function on(rider, yes) {
    dressed = null; if (rider.ride?.now) rider.ride.now.inside = yes; // (holding the board, his free arm stays low ahead: figure-ride.js)
    if (yes) { hide(rider); return; }
    raise(rider, false);
    widen(rider, false);
    for (const [mesh, was] of cut) Object.assign(mesh, was); cut.clear(); for (const plug of plugs) plug.removeFromParent();
  }
  return { update, on };
}

// (of the riders' own kind: whoever adds to their materials can add to it too)
const PLUG = new THREE.MeshStandardMaterial({ roughness: 1, envMapIntensity: 0.6 }); // a plug in each boot where the leg would be: or he looks down on the snow inside it. Dark, as in the shade of his trousers' leg
const GONE = { value: new THREE.Vector3(0, 0, 1) }; // his left arm and his right one, with the pole in it, and his knees (holding the board): 0 there, 1 gone; between the two it goes grain by grain
const going = (shader, limb) => {
  shader.uniforms.uGone = GONE; shader.vertexShader = shader.vertexShader.replace('void main() {', `${limb === 'limb' ? 'attribute float limb;\n' : ''}uniform vec3 uGone;\nvarying float vGone;\nvoid main() {\n\tvGone = ${limb} < 0.5 ? uGone.x : ${limb} < 1.5 ? uGone.y : ${limb} < 3.5 ? 0.0 : uGone.z;`);
  shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'varying float vGone;\nvoid main() {\n\tif ( vGone > 0.001 && fract( 52.9829189 * fract( dot( floor( gl_FragCoord.xy ), vec2( 0.06711056, 0.00583715 ) ) ) ) < vGone ) discard;');
};
const poles = [new WeakMap(), new WeakMap()];
function gripped(m, side) { // what a pole is made of, going with its arm
  if (!poles[side].has(m)) { const t = m.clone(); t.onBeforeCompile = (shader, renderer) => { m.onBeforeCompile(shader, renderer); going(shader, side.toFixed(1)); }; t.customProgramCacheKey = () => `${m.customProgramCacheKey()} held ${side}`; poles[side].set(m, t); }
  return poles[side].get(m);
}
const GHOST = new THREE.MeshStandardMaterial({ colorWrite: false, depthWrite: false }); // not drawn at all
// what is drawn, made from what he wears: as it is, and where he fades out first which side is in front, without its colour (or the inside shows through), then
// the colour. All three move in the wind as he does, and looking into a sleeve you see its end, not a hollow: the inside of the cloth is lit as if it closed it
const seen = new WeakMap(), CLOSED = 'if ( ! gl_FrontFacing ) normal = nonPerturbedNormal = normalize( vViewPosition );\n#include <emissivemap_fragment>';
function shown(m) {
  if (!seen.has(m)) seen.set(m, ['whole', 'front', 'fade'].map((pass) => {
    const t = m.clone(); t.defines = { ...t.defines, THROUGH_EYES: '' }; t.onBeforeCompile = (shader, renderer) => { m.onBeforeCompile(shader, renderer); shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', CLOSED); going(shader, 'limb'); }; t.customProgramCacheKey = () => m.customProgramCacheKey() + ' eyes';
    if (pass !== 'whole') { t.transparent = t.vertexColors = t.forceSinglePass = true; t.colorWrite = pass === 'fade'; if (pass === 'front') t.alphaTest = 0.4; } // (what hardly shows hides nothing behind it)
    return t;
  }));
  return seen.get(m);
}
// what stays of him: [its joints, from this one on, to this one, where on that way it begins to show and where all of it does]
const STAYS = [[/^(clav|upper|upTwist|elbow|fore|foreTwist|hand|thumb|index|middle|ring|little|own-)/, 'upper', 'fore', 0.05, 0.25], [/^(shin|shinTwist|foot|toe|cuff)/, 'knee', 'foot', 0.46, 0.62]]; // (the boots: or the bindings stand empty)
const KNEES = [/^(thigh|knee|shin|shinTwist|foot|toe|cuff)/, 'thigh', 'knee', 0.2, 0.27]; // (holding the board he has his knees in sight: legs that ended above the boots would show it)
const WING = [0.1, 0.125]; // m from the middle of the upper arm: further out it is no sleeve, but the cloth under his armpit
// which piece of cloth each point is of: points that touch, or lie on the same spot, are of one
function pieces({ attributes: { position: P }, index }) {
  const of = Int32Array.from({ length: P.count }, (_, i) => i), top = (i) => { while (of[i] !== i) i = of[i] = of[of[i]]; return i; }, spots = new Map();
  for (let i = 0; i < P.count; i++) { const spot = `${Math.round(P.getX(i) * 2e4)},${Math.round(P.getY(i) * 2e4)},${Math.round(P.getZ(i) * 2e4)}`; if (spots.has(spot)) of[top(i)] = top(spots.get(spot)); else spots.set(spot, i); }
  for (let i = 0; i < index.count; i += 3) for (const j of [1, 2]) of[top(index.getX(i + j))] = top(index.getX(i));
  return of.map((_, i) => top(i));
}
// the same shape in parts: arms and boots drawn as they were, fading out above them (two materials each, from n + 1 on), all the rest by nothing (n)
function armsOf(mesh, n, knees = false) { // knees: his legs too, from the middle of the thigh on. What of them the boots alone don't show is a limb of its own
  const g = mesh.geometry, { position: P, skinIndex, skinWeight, color } = g.attributes, { bones, boneInverses } = mesh.skeleton, at = (name) => new THREE.Vector3().setFromMatrixPosition(boneInverses[bones.findIndex((b) => b.name === name)].clone().invert());
  const STAY = knees ? [STAYS[0], KNEES] : STAYS, short = ['L', 'R'].map((k) => { const start = at(STAYS[1][1] + k), way = at(STAYS[1][2] + k).sub(start); return { start, way: way.divideScalar(way.lengthSq()) }; });
  const limbs = STAY.flatMap(([, from, to, a, b]) => ['L', 'R'].map((k) => { const start = at(from + k), way = at(to + k).sub(start); return { start, way: way.divideScalar(way.lengthSq()), a, b }; }));
  const limb = bones.map(({ name }) => { const i = STAY.findIndex(([names]) => names.test(name)); return i < 0 ? -1 : i * 2 + (/R\d*$/.test(name) ? 1 : 0); }), v = new THREE.Vector3(), rgba = new Float32Array(P.count * 4).fill(1), his = new Float32Array(P.count), which = new Float32Array(P.count); // (his: how much of a point goes with an arm or a boot; which: left arm, right arm, boots)
  for (let i = 0; i < P.count; i++) {
    const w = [0, 0, 0, 0]; for (let j = 0; j < 4; j++) { const k = limb[skinIndex.getComponent(i, j)]; if (k >= 0) w[k] += skinWeight.getComponent(i, j); }
    const most = Math.max(...w); which[i] = w.indexOf(most); const { start, way, a, b } = limbs[w.indexOf(most)]; if (color) for (let j = 0; j < 3; j++) rgba[i * 4 + j] = color.getComponent(i, j);
    his[i] = most; const along = v.fromBufferAttribute(P, i).sub(start).dot(way), off = v.addScaledVector(way, -along / way.lengthSq()).length();
    rgba[i * 4 + 3] = smooth(0.6, 0.85, most) * smooth(a, b, along) * (which[i] < 2 && along < 0.7 ? smooth(WING[1], WING[0], off) : 1);
    if (knees && which[i] > 1) { const b = short[which[i] - 2]; if (v.fromBufferAttribute(P, i).sub(b.start).dot(b.way) < (STAYS[1][3] + STAYS[1][4]) / 2) which[i] = 4; }
  }
  if (knees) { // (and over his thighs hangs the end of his jacket, the cloth his sleeves are of: that is not drawn)
    const piece = pieces(g), jacket = new Set(); for (let i = 0; i < P.count; i++) if (which[i] < 2 && his[i] > 0.6) jacket.add(piece[i]);
    for (let i = 0; i < P.count; i++) if (which[i] > 1 && jacket.has(piece[i])) rgba[i * 4 + 3] = 0;
  }
  const old = g.index.array, out = new THREE.BufferGeometry(), whole = [], fading = [], rest = [], groups = [];
  for (const { start, count, materialIndex } of g.groups.length ? g.groups : [{ start: 0, count: old.length, materialIndex: 0 }]) {
    const a = whole.length, b = fading.length;
    for (let i = start; i < start + count; i += 3) { const t = [old[i], old[i + 1], old[i + 2]], shows = t.map((k) => rgba[k * 4 + 3]); (Math.min(...shows) >= 1 ? whole : Math.max(...shows) > 0 && t.every((k) => his[k] > 0.6) ? fading : rest).push(...t); } // (nothing of the cloth stretched between sleeve and trunk)
    groups.push([a, whole.length - a, b, fading.length - b, materialIndex]);
  }
  for (const [a, count, , , m] of groups) if (count) out.addGroup(a, count, m);
  for (const [, , b, count, m] of groups) if (count) { for (const pass of [1, 2]) out.addGroup(whole.length + b, count, n + 2 * m + pass); }
  if (rest.length) out.addGroup(whole.length + fading.length, rest.length, n);
  const index = new Uint32Array(old.length); index.set(whole); index.set(fading, whole.length); index.set(rest, whole.length + fading.length); out.setIndex(new THREE.BufferAttribute(index, 1));
  for (const [name, a] of Object.entries(g.attributes)) out.setAttribute(name, a);
  out.setAttribute('color', new THREE.BufferAttribute(rgba, 4)); out.setAttribute('limb', new THREE.BufferAttribute(which, 1)); Object.assign(out.morphAttributes, g.morphAttributes); out.morphTargetsRelative = g.morphTargetsRelative;
  return out;
}
