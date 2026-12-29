// The rider (rider-model.js, posed by rider-pose.js from the board state) and the chase camera.
// Resort-agnostic.
import * as THREE from 'three';
import { createRiderModel } from './rider-model.js';
import { createPoser } from './rider-pose.js';
import { loadSkinnedRider } from './rider-skinned.js';
import { loadFigure } from './figure.js';
import { createRide } from './figure-ride.js';
import { CENTRED, FEET } from './figure-poses.js';
import { createFallBody, mixGoals } from './fall-body.js';
import { createStabilizer, keepClear } from './view-stabilizer.js';
import { createTrickView } from './trick-view.js';
import { createChaseHand, HAND, LATE } from './chase-hand.js';
import { FEATURES } from './features.js';
import { boardDown } from './dig-place.js';
import { PRESS, raised } from './nose-turn.js';

// The rigged rider mesh; if it's missing or fails to load, the code figure stays.
const RIDER_GLB = new URL('../assets/rider.glb', import.meta.url).href;

// Local frame: -z = nose, +x = toe side, +y = up.
// onProgress(0..1): how much of the rigged mesh has arrived; ready: a promise, settled once it's on (or failed)
// fresh: the new rider (figure.js, moved by figure-ride.js) in place of today's (tasks/plan-rider.md)
export function createRider(look, { onProgress, fresh = FEATURES.newRider, gravity, ground, clothes, powder } = {}) { // powder(x, z): m of loose powder he rides down in; gravity: the ride's, if not the real one; ground: the new rider moves the big way (figure-ride.js); clothes: the new rider in the sewn ones (figure.js)
  const group = new THREE.Group();
  const model = createRiderModel(look, { set: ground ? CENTRED : 0 });
  group.add(model.object3d);
  const poser = createPoser(undefined, { jump: FEATURES.jump, expr: FEATURES.expr, body: FEATURES.body, joints: FEATURES.joints });
  const tricks = createTrickView(), ride = fresh ? createRide({ gravity, ground }) : null;
  let skinned = null, headVisible = true;
  const ready = (fresh ? loadFigure('board', look, onProgress, { clothes }) : loadSkinnedRider(RIDER_GLB, look, onProgress, { belly: FEATURES.belly })).then((r) => {
    skinned = r;
    r.setHeadVisible(headVisible);
    model.object3d.add(r.object3d); // same frame as the board (rider-model.js root)
    model.setFigureVisible(false);
  }).catch((err) => { onProgress?.(1); console.warn('rider: using the code figure:', err.message); });

  const riderUp = new THREE.Vector3(0, 1, 0);
  const basis = new THREE.Matrix4(), roll = new THREE.Quaternion(), zAxis = new THREE.Vector3(0, 0, 1), xAxis = new THREE.Vector3(1, 0, 0);
  const n = new THREE.Vector3(), nose = new THREE.Vector3(), right = new THREE.Vector3(), back = new THREE.Vector3();
  // a flip turns the whole body about its middle (PIVOT m above the board), not about the feet
  const PIVOT = 0.75;
  const flipQ = new THREE.Quaternion(), flipInv = new THREE.Quaternion(), flipAxis = new THREE.Vector3();
  const pivot = new THREE.Vector3(), off = new THREE.Vector3(), up0 = new THREE.Vector3(0, PIVOT, 0);

  // knee-deep snow: the board rides under the surface, deeper when slow, planing up a little at speed;
  // out of it in the air (eased, so a landing sinks in)
  // a fall, as place() last made it: turned by -angle about `axis`, its middle moved from `o` to `p` (for the eyes)
  const fall = { o: new THREE.Vector3(), p: new THREE.Vector3(), axis: new THREE.Vector3(), angle: 0, down: 0 };
  const tipQ = new THREE.Quaternion(), bodyUp = new THREE.Vector3();
  let firstPerson = false;
  const HEAD_OVER = fresh ? 0.3 : 0.15; // m: the head is this much further from the middle than the board is (the new rider falls straighter)
  const EYES_DROP = 0.85; // m
  let sink = 0;
  const SINK = 0.4; // m at walking pace
  // a fall with weight (fall-body.js): while his body is thrown about, that says where the board is and how he lies; up again, out of its last moment into the ride's own
  let thrown = null, left = null;
  const BACK = 0.34, RAISED = 0.03; // s; m: the figure stands so much over the group's middle (rider-model.js)
  /** gives him a body that falls. world: { ground(x, z), normal(x, z), rocks(x, z), seed } as fall-body.js. -> { body, from } for crag-ride.js, or null before he is there */
  function weigh(world) {
    if (!skinned?.joints || !fresh) return null;
    const set = ground ? CENTRED : 0, body = createFallBody({ joints: skinned.joints, feet: FEET.board.map((b) => ({ ...b, p: [b.p[0] + set, b.p[1], b.p[2]] })), gravity, ...world }), at = new THREE.Vector3();
    thrown = body;
    return { body, from: () => ({ p: at.set(0, RAISED, 0).applyQuaternion(group.quaternion).add(group.position).toArray(), q: group.quaternion.toArray() }) };
  }
  function lie(s, dt) {
    const F = thrown.frame, goal = thrown.goal();
    group.quaternion.fromArray(F.q); group.position.set(0, -RAISED, 0).applyQuaternion(group.quaternion).add(off.fromArray(F.p));
    left = { t: 0, goal, q: group.quaternion.clone(), p: group.position.clone() };
    sink = 0; riderUp.set(s.normal.x, s.normal.y, s.normal.z); fall.angle = 0; fall.down = 1; group.visible = true;
    model.setNoseUp(0); model.apply(poser.update(s, dt)); ride.update(s, dt); skinned.apply(goal, dt);
  }
  const deck = model.object3d.getObjectByName('board'), bend = (on, end) => { const by = deck?.morphTargetInfluences; if (by?.length) { by[0] = end > 0 ? on : 0; by[1] = end < 0 ? on : 0; } }; // (carena-gear.js: the end he is on, bent back)
  const LIE = 0.13; // m: lying flat after a fall, the figure's middle over the snow (half the board's width)
  function place(s, dt, snap = false) {
    // put there (a restart, another run): nothing left of the air or the turn before, and already at rest
    if (snap) { tricks.reset(); poser.settle(s); left = null; }
    if (thrown?.on && !snap) { tricks.update(s, dt); lie(s, dt); return; }
    const view = tricks.update(s, snap ? 0 : dt);
    const deep = s.surface?.deep || 0;
    const lay = powder ? boardDown(s.surface?.soft ?? 1, powder(s.position.x, s.position.z)) * (1 - 0.55 * Math.abs(Math.sin(s.edgeAngle || 0))) : 0; // (on its edge the board is down in it already)
    const sinkTo = s.airborne ? 0 : SINK * deep * (1 - 0.45 * THREE.MathUtils.smoothstep(s.speed, 3, 12)) + lay;
    sink = snap ? sinkTo : sink + (sinkTo - sink) * (1 - Math.exp(-dt * (sinkTo > sink ? 5 : powder && !s.airborne ? 40 : 9))); // (where the powder ends, up as soon as the groove is)
    // up vector: surface normal when riding, eased so landings and bumps don't snap
    n.set(s.normal.x, s.normal.y, s.normal.z);
    if (snap) riderUp.copy(n);
    else riderUp.lerp(n, 1 - Math.exp(-dt * (s.airborne ? 3 : 18))).normalize();
    nose.set(Math.sin(s.heading), 0, -Math.cos(s.heading));
    nose.addScaledVector(riderUp, -nose.dot(riderUp)).normalize();
    right.crossVectors(nose, riderUp).normalize();
    basis.makeBasis(right, riderUp, back.copy(nose).negate());
    group.quaternion.setFromRotationMatrix(basis);
    const pose = poser.update(s, snap ? 0 : dt);
    // roll onto the edge: toeside (+) puts the toe side down, rider leans into the turn
    roll.setFromAxisAngle(zAxis, -s.edgeAngle);
    group.quaternion.multiply(roll);
    group.position.set(s.position.x, s.position.y - sink, s.position.z);
    // a fall: the whole figure, stiff as it stands, goes over about its middle with the board as the axle: flat on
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
    // a flip: the whole body turned about its middle
    flipQ.setFromAxisAngle(flipAxis.set(view.flipAxis.x, view.flipAxis.y, view.flipAxis.z), view.flip);
    flipInv.copy(flipQ).invert();
    pivot.copy(group.position).addScaledVector(riderUp, PIVOT);
    group.quaternion.premultiply(flipQ);
    group.position.copy(pivot).add(off.copy(riderUp).multiplyScalar(-PIVOT).applyQuaternion(flipQ));
    // sunk in deep snow, the board planes nose-up: pitched about its middle so the nose (0.78 m ahead,
    // 5 cm of rise, the model 3 cm up) stays ~6 cm over the snow; the tail goes deeper (boots are buried). Some cm of powder: half of that
    model.setNoseUp(Math.asin(THREE.MathUtils.clamp((sink - 0.03 - 0.05 + (deep > 0 ? 0.06 : 0.03)) / 0.78, 0, 0.56)) * (1 - (s.butter?.on || 0)));
    model.apply(pose);
    if (fresh) {
      let goal = ride.update(s, snap ? 0 : dt, powder ? sink * s.normal.y : 0);
      if (ride.now.raise > 0) group.position.addScaledVector(riderUp, ride.now.raise); // a grab: the board comes up to him, first the end that goes first, and less on its edge, about his middle
      const { on, onEnd, pitch } = ride.now; bend(on, onEnd);
      if (on > 0) { // on the nose or the tail: the board tips over that end, and swings round under him
        group.position.addScaledVector(riderUp, raised(pitch)).addScaledVector(nose, -onEnd * PRESS.over * on); group.quaternion.multiply(tipQ.setFromAxisAngle(xAxis, pitch));
      }
      if (ride.now.rear) {
        const w = ride.now, middle = (p) => off.set(p[0], p[1] - PIVOT, p[2]).multiplyScalar(w.fold).add(up0).applyQuaternion(group.quaternion);
        group.position.add(middle(w.flies)); group.quaternion.multiply(tipQ.setFromAxisAngle(zAxis, s.edgeAngle * w.flat)).multiply(tipQ.setFromAxisAngle(xAxis, w.rear)); if (w.behind) group.quaternion.multiply(tipQ.setFromAxisAngle(zAxis, w.behind)); group.position.sub(middle(w.middle));
      }
      if (left) { // just up: the board from where it was to where it rides, he with it
        left.t += dt; const u = Math.min(1, left.t / BACK), k = u * u * (3 - 2 * u);
        if (left.at) left.p.add(off.set(s.position.x, s.position.y, s.position.z).sub(left.at)); left.at = (left.at || new THREE.Vector3()).set(s.position.x, s.position.y, s.position.z);
        group.position.lerpVectors(left.p, group.position, k); group.quaternion.slerp(left.q, 1 - k);
        goal = mixGoals(left.goal, goal, k); if (u >= 1) left = null;
      }
      skinned?.apply(goal, snap ? 0 : dt);
    }
    else skinned?.apply(pose);
  }

  // eyes for the first-person view, in world space: a little above and in front of the head (forward =
  // look direction), so the board and front leg sit at the bottom of the view. Where the head would be
  // without the flip: the camera smooths that path, then flipView turns the view with the body
  function eyePosition(out, forward) {
    group.updateMatrixWorld(true);
    (skinned ? skinned.head : model.head).getWorldPosition(out);
    out.sub(pivot).applyQuaternion(flipInv).add(pivot);
    // down after a fall, the eyes don't lie in the snow with the head (they went under it where the ground rose):
    // where they would be standing, EYES_DROP lower, so the view sinks and stays level, over the snow
    if (fall.angle !== 0) out.sub(fall.p).applyAxisAngle(fall.axis, fall.angle).add(fall.o);
    if (fall.down > 0) out.addScaledVector(riderUp, -EYES_DROP * fall.down);
    out.y += skinned ? 0.1 : 0.12;
    if (forward) out.addScaledVector(forward, 0.2);
    return out;
  }
  // moves a camera position {x,y,z} out of the shoulders, arms and chest (a tight toeside turn
  // otherwise swings them through the camera: a flash of jacket)
  function clearOfBody(p) { return skinned && group.visible ? keepClear(p, skinned.bodyCapsules()) : p; } // (not drawn: nothing to keep clear of)
  // first person: no head (helmet, goggles) flashing at the edge of the view; its shadow stays
  function setFirstPerson(on) {
    firstPerson = !!on;
    headVisible = !on;
    ride?.throughEyes(on);
    model.setHeadVisible(headVisible);
    skinned?.setHeadVisible(headVisible);
  }

  // first person: the view turns with a flip as the body does, about the same middle (p a point, dirs directions; in place)
  function flipView(p, ...dirs) {
    p.sub(pivot).applyQuaternion(flipQ).add(pivot);
    for (const d of dirs) d.applyQuaternion(flipQ);
    return p;
  }

  // Carena's eyes (eyes.js): where the head's joint is, without the flip
  function headAt(out) { group.updateMatrixWorld(true); return out.setFromMatrixPosition(skinned.head.matrixWorld).sub(pivot).applyQuaternion(flipInv).add(pivot); }
  return { object3d: group, place, weigh, headAt, get thrown() { return !!thrown?.on; }, eyePosition, flipView, clearOfBody, setFirstPerson, view: tricks.view, ready, get figure() { return fresh ? skinned : null; }, ride, fresh };
}

// First-person camera: at the rider's eyes, looking down the line (the same nose/travel blend as the
// chase camera) and tilted down so the board, boots and knees sit in the lower part of the view.
// Height is stabilised and the horizon tilts only a share of the body's lean (view-stabilizer.js).
export function createFirstPersonCam(camera) {
  const stab = createStabilizer();
  const dir = new THREE.Vector3(), eye = new THREE.Vector3(), look = new THREE.Vector3(), up = new THREE.Vector3(), pos = new THREE.Vector3();
  const Y = new THREE.Vector3(0, 1, 0);
  // eyes down the slope: ~33° on the flat, more on steep ground (riders look down the fall line), so
  // the board's nose and the front boot stay at the bottom of the view
  const PITCH = -0.58, PITCH_SLOPE = 0.6;
  function update(s, dt, rider, snap = false) {
    const v = s.velocity, vh = Math.hypot(v.x, v.z);
    const hx = Math.sin(s.heading), hz = -Math.cos(s.heading);
    const t = Math.min(1, vh / 3);
    dir.set(hx * (1 - t) + (vh > 1e-6 ? v.x / vh : 0) * t, 0, hz * (1 - t) + (vh > 1e-6 ? v.z / vh : 0) * t).normalize();
    // the view turns with a spin (clockwise from above = heading grows), and back to the line after landing
    const yaw = rider.view?.viewYaw || 0;
    if (yaw) dir.applyAxisAngle(Y, -yaw);
    rider.eyePosition(eye, dir);
    if (snap) stab.reset(eye);
    const st = stab.update(eye, s.edgeAngle || 0, snap ? 0 : dt);
    pos.set(st.x, st.y, st.z);
    // (the new rider springs up faster than the smoothing follows: never further under the eyes than this, or the view is from inside the jacket)
    if (rider.fresh && eye.y > pos.y) pos.y = eye.y - 0.12 * Math.tanh((eye.y - pos.y) / 0.12);
    const n = s.normal, slope = Math.atan2(n.x * dir.x + n.z * dir.z, n.y); // + = downhill ahead (the normal leans downhill)
    const pitch = PITCH - PITCH_SLOPE * Math.max(0, slope);
    look.set(dir.x * Math.cos(pitch), Math.sin(pitch), dir.z * Math.cos(pitch));
    // horizon: roll about the view direction (+ lean = toeside = to the right of the nose)
    up.set(0, 1, 0).applyAxisAngle(dir, st.roll);
    // a flip: the whole view goes round with the body (and eases back upright after the landing, as the body does)
    rider.flipView?.(pos, look, up);
    rider.clearOfBody(pos); // after the smoothing: its lag must not carry the eyes into the body
    camera.position.copy(pos);
    camera.up.copy(up);
    camera.lookAt(look.add(pos));
  }
  return { update };
}

// The Behind camera, held by a friend riding after you (chase-hand.js says where it is; this puts it there).
export function createHandCam(camera, heightAt, { fit = false, ...own } = {}) { // own: settings of chase-hand.js to change; fit: nobody cut off in a narrow window
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const hand = createChaseHand({ heightAt, calm, params: { ...(FEATURES.late ? LATE : HAND), ...own } });
  const Y = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3();
  function update(s, dt, snap = false) {
    if (fit) hand.fit(camera.aspect);
    const c = hand.update(s, dt, snap), h = Math.cos(c.pitch);
    dir.set(Math.sin(c.yaw) * h, Math.sin(c.pitch), -Math.cos(c.yaw) * h);
    camera.position.set(c.x, c.y, c.z);
    camera.up.copy(Y).applyAxisAngle(dir, c.roll);
    camera.lookAt(dir.add(camera.position));
    if (Math.abs(camera.fov - c.fov) > 1e-3) { camera.fov = c.fov; camera.updateProjectionMatrix(); }
  }
  return { update };
}

// The old one (?cam=0). Chase camera: behind and above the rider, looking along the travel direction and
// partly down the fall line. Smoothed; never goes below the snow.
// A drone just behind (your call 2026-11-27: on the phone the rider was too small): 4 m back, 2 m up,
// looking a little down past the rider, who fills about a third of the view's height (was 7.5 m back,
// 3.2 m up, looking 6 m ahead: about a fifth). The trace shows in the snow between the camera and the rider.
export const CHASE = { back: 4, up: 2, ahead: 4, lookUp: 0.5, clear: 1.2 };
export function createChaseCam(camera, heightAt, o = CHASE) {
  const pos = new THREE.Vector3(), look = new THREE.Vector3();
  const tp = new THREE.Vector3(), tl = new THREE.Vector3(), d = new THREE.Vector3(), fl = new THREE.Vector3();

  function travelDir(s) {
    const v = s.velocity, vh = Math.hypot(v.x, v.z);
    const hx = Math.sin(s.heading), hz = -Math.cos(s.heading);
    const t = Math.min(1, vh / 3); // slow: follow the nose; moving: follow the travel direction
    d.set(hx * (1 - t) + (vh > 1e-6 ? v.x / vh : 0) * t, 0, hz * (1 - t) + (vh > 1e-6 ? v.z / vh : 0) * t);
    const n = s.normal, f = Math.hypot(n.x, n.z);
    if (f > 0.02) d.add(fl.set(n.x / f, 0, n.z / f).multiplyScalar(0.5));
    return d.normalize();
  }
  function target(s) {
    const p = s.position, dir = travelDir(s);
    tp.set(p.x - dir.x * o.back, p.y + o.up, p.z - dir.z * o.back);
    tp.y = Math.max(tp.y, heightAt(tp.x, tp.z) + o.clear + 0.3);
    tl.set(p.x + dir.x * o.ahead, p.y + o.lookUp, p.z + dir.z * o.ahead);
  }
  function update(s, dt, snap = false) {
    target(s);
    if (snap) { pos.copy(tp); look.copy(tl); }
    else {
      pos.lerp(tp, 1 - Math.exp(-dt * 4));
      look.lerp(tl, 1 - Math.exp(-dt * 8));
    }
    pos.y = Math.max(pos.y, heightAt(pos.x, pos.z) + o.clear);
    camera.position.copy(pos);
    camera.up.set(0, 1, 0);
    camera.lookAt(look);
  }
  return { update };
}
