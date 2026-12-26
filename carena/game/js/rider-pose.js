// Rider posture from the board's physics state, and two-bone leg IK. Pure JS, no imports:
// runs in Node tests. Units: metres, radians.
//
// Rider frame (as rider.js): origin at the board centre on its top surface, -z = nose,
// +x = toe side, +y = up (the whole frame is already rolled onto the edge by rider.js).
// Regular stance: front (left) foot towards the nose. The rider faces the toe side (+x).
//
// createPoser(body, { jump, expr, body, joints }) -> { update(state, dt) -> pose, reset() }
//   update: dt = the frame's time. The pose advances in steps of 1/60 s (STEP), as the physics does, however
//   long the frames are: stepped once per frame, a landing's squat was deeper the slower the frames
//   reset(): the pose it is built with (nothing left of the carve or the air before it)
//   settle(state): reset, and already at rest in that state (a rider put at the start: seen standing, not
//   moving into place)
//   jump: the load shows (deeper, arms wind back) and the pop springs the legs open
//   expr: on deep, fast carves the front hand brushes the snow
//   body: the body moves in order (see ORDER): the board rolls under the rider, the hips go with it, the shoulders
//   follow the hips, the arms swing last, and the head turns without swinging past. Held carves look as without it
//   joints: (with body) the chest leans and the hips tilt on their own, and each arm has its own shoulder, elbow and
//   wrist (see JOINTS). Held poses stay as without it: the joints give while something moves
//   state: board.state (speed, edgeAngle, crouch, airborne, slip, pushing, velocity, normal, fallen)
//   a fall (state.fallen): no pose of its own. The rider stays as they stand, stiff, the arms out, and rider.js
//   tips the whole figure over flat on the snow (pose.down, pose.downSide), and back up
//   pose: {
//     hip: {x,y,z}          pelvis centre
//     torsoPitch            forward bend at the waist, towards the toes (+), radians
//     torsoTwist            upper body turned towards the nose (+), radians
//     headYaw               head turned towards the nose (+), radians
//     hipYaw                (opts.body) hips turned towards the nose (+), radians
//     headLean              (opts.body) head tilted from the board's upright towards the heels (+), radians
//     hipPitch, hipTilt     (opts.joints) the pelvis bent forward (+ = towards the toes) and its front side down (+)
//     torsoLean             (opts.joints) chest leaning sideways, towards the nose (+)
//     arms: [front, rear]   (opts.joints) { up, fore, hand: { spread, fwd }, bend, roll, shrug }: see armAim
//     snow                  (opts.joints) { edge, w }: the snow's slope in this frame, for armOverSnow; w: 0 in the air, 1 on it
//     armSpread             arms away from the body (0 = hanging, ~1.2 = horizontal)
//     armForward            arms reaching towards the toes (+)
//     armLead               front arm further towards the toes than the rear arm (+): leads turns
//     feet: [front, rear]   {x,y,z} ankle positions (rear may leave the board when pushing)
//     rearFree              0..1, rear foot out of its binding
//     hands: [front, rear]  (opts.expr) null, or { x, y, z, w }: a hand reaching for that point (the snow)
//     down                  0..1: down after a fall (1 = flat on the snow), easing back to 0 as they get up
//     downSide              -1 flat on the back (over the heel edge), +1 on the front (over the toe edge)
//   }
// solveLeg(hip, ankle, thigh, shin, pole) -> knee {x,y,z}
// armAim(pose, k) -> { up, fore, hand, roll, shrug }: where arm k (0 front, 1 rear) points, as unit [x,y,z] in the chest's
//   frame (+x ahead of the chest, +y up, -z the front shoulder); roll: its palm turned over; shrug: the shoulder lifted; radians
// bellyOut(fold) -> metres: the jacket's front pushed out (rider-skinned.js addBelly)
// armOverSnow(pose, k, shoulder, arm) -> unit [x,y,z]: where the whole arm points (shoulder to wrist) once it is kept
//   over the snow. arm: that vector as posed, metres; both in the rider frame

export const BODY = {
  stance: 0.52,       // m between binding centres
  ankleY: 0.11,       // ankle above the board top (boot + binding)
  thigh: 0.44,
  shin: 0.44,
  hipStand: 0.84,     // pelvis height, knees soft
  hipCrouch: 0.60,    // full crouch
  hipAir: 0.76,       // knees pulled up a little in the air
};

const LEGS_LOW = 0.36; // m: the hips never squat lower than about this over the board

const BOARD_HALF = 0.13; // m, half the board's width (the toe edge is at +x)

// down after a fall: as they stand, legs nearly straight, upright, the arms out (rider.js lays that flat)
export const FLAT = { hipY: 0.94, pitch: 0.04, twist: 0, head: 0.3, spread: 1.15, fwd: 0,
  down: 8, up: 3.5 }; // 1/s: over in a quarter of a second, back up in most of one

// how much the deepest edges hold back (see 'targets'): m of hip drop and drive, share of the arm lead
export const DEEP = { dropToe: 0.06, dropHeel: 0.12, driveToe: 0.32, driveHeel: 0.2, leadHeel: 0.9 };

// Who moves when (opts.body). The whole figure is drawn rolled onto the edge with the board, so without this hips,
// shoulders, head and hands all swung over together, 17 ms behind the edge, the head at up to 7.7 m/s. Each part has a
// lean of its own over the snow, a damped spring (rad/s, damping) that follows the part before it, not the board
export const ORDER = {
  hips: [13, 0.85], chest: [12, 0.72], arms: [8.5, 0.5], head: [11, 1],
  hipMost: 0.5, chestMost: 0.75, headMost: 0.8, // rad: how far each may stay behind the board
  arch: 0.15,                    // rad: the back never bends further backwards than this
  hang: 0.8,                     // the arms stay behind the chest, as they hang from it: a share of its lead over them
  trail: 0.7,                    // ...and when it turns
  float: 0.22,                   // rad per m/s: arms rise as the body drops, and sink as it comes up
  fold: 1.1,                     // rad per m of landing squat: the chest folds after the knees
  level: 0.3,                    // the head keeps this share of the lean out of the picture it sees
  reach: 0.84,                   // m, ankles to hips: legs never longer than they are
};

// Joints of their own (opts.joints). Without it the pelvis was always level, the chest only bent forward, both arms were
// each other's mirror, the elbows moved by 10 degrees in a whole turn and the wrists not at all. Springs: [rad/s, damping]
export const JOINTS = {
  // the weight along the board: over the front foot as the edge changes, back between the feet as the turn goes on
  shift: 0.07,                   // m: hips towards the nose
  tilt: 0.14, lean: 0.17,        // rad: the front hip goes down with it, and then the chest over it
  hipZ: [9, 0.8], hipTilt: [10, 0.7], torsoLean: [7, 0.65],
  pelvis: 0.45,                  // the pelvis takes this share of the bend forward, the back the rest
  // arms: the front one as before, the rear one a little behind it; each forearm follows its upper arm and each hand
  // its forearm, so a swing runs out along the arm. All hang the same as before once still
  rear: [15, 0.7], fore: [12, 0.55], hand: [14, 0.5],
  bend: [0.35, 0.42],            // elbows, front and rear: this share of the way to straight ahead of the chest
  bendTuck: 0.15, bendLand: 0.9, // ...more in a crouch, and as a landing is soaked up (per m of squat)
  loose: [1.3, 1.9],             // forearms and hands: how much of that trailing shows
  elbowMost: 0.35, wristMost: 0.5, // rad: the most of it
  shrug: 0.1,                    // rad per rad: an arm raised out lifts its shoulder with it (more puffs up the jacket)
  // the snow: an arm coming near it is turned up at the shoulder, whole, elbow as it is (your call 2026-12-04): from
  // `near` on, never closer than `keep` (m, the wrist). In a deep carve the front one goes out over it: ahead of the toes
  // or of the heels (`ahead`: towards the nose, per m to the side); `side`: a lifted arm goes out to its own side
  near: 0.25, keep: 0.08, aheadToe: 0.5, aheadHeel: 1.6, side: 0.5,
  stride: 0.45,                  // rad: skating, the arms swing against the pushing leg
  // the palms: only the arms were aimed, never turned about their own length, and leaning onto the toes the palms ended up
  // facing the sky. They turn over to the snow with the chest's lean (`palmLean`, rad: from, all the way), by as much as a
  // held turn needs (`palm`, rad: front, rear; `palmTuck`: the front one more, out over the snow in a crouch)
  palms: [11, 0.9], palmLean: [0.05, 0.6], palm: [1.75, 1.9], palmTuck: 1.1,
};

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const follow = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
const upTo = (x, most) => most * Math.tanh(x / most); // as it is while small, never past `most`
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// second-order follow: a damped spring (omega rad/s, zeta < 1 overshoots a little), so moves
// carry through and settle instead of gliding to a stop. Semi-implicit Euler, in sub-steps short
// enough (omega * h <= 0.5) to stay stable when a frame is long (a slow or throttled tab: dt up to 0.1)
function spring(m, key, target, omega, zeta, dt) {
  const vk = key + 'V';
  const n = Math.max(1, Math.ceil((dt * omega) / 0.5)), h = dt / n;
  for (let i = 0; i < n; i++) {
    m[vk] = (m[vk] || 0) + (omega * omega * (target - m[key]) - 2 * zeta * omega * (m[vk] || 0)) * h;
    m[key] += m[vk] * h;
  }
}

const STEP = 1 / 60; // s

export function createPoser(body = BODY, opts = {}) {
  const B = { ...body };
  const O = { jump: false, expr: false, body: false, joints: false, ...opts };
  if (!O.body) O.joints = false; // (built on the order)
  const fresh = () => ({ // smoothed values
    hipY: B.hipStand, hipX: 0, pitch: 0.12, twist: 0.35, head: 1.15, spread: 0.55, fwd: 0.1,
    comp: 0, compV: 0, wasAir: false, lastVn: 0, pushPhase: 0, rearFree: 0,
    lh: 0, lc: 0, la: 0, lt: 0, hipYaw: 0.105, ta: 0.35, // leans over the snow (hips, chest, arms, head) and turns in order
    ground: 1, hipZ: 0, hipTilt: 0, torsoLean: 0, lastEdge: null, change: 0, held: 0, brake: 0, // the weight along the board
    frontS: 0.55, frontF: 0.1, rs: 0.55, rf: 0.1, bend0: 0.35, bend1: 0.42,                                     // the rear arm; the elbows
    fs0: 0.55, ff0: 0.1, fs1: 0.55, ff1: 0.1, hs0: 0.55, hf0: 0.1, hs1: 0.55, hf1: 0.1, pr0: 0, pr1: 0, // forearms and hands; the palms
    lead: 0, yawRate: 0, lastHeading: null, lastV: null, aN: 0, activity: 0, t: 0, down: 0, side: -1, wasDown: false,
  });
  const m = fresh();
  let bank = 0; // s of frame time not stepped yet
  const DEG60 = Math.PI / 3;

  function reset() { for (const k in m) delete m[k]; Object.assign(m, fresh()); bank = 0; }

  // put there and already at rest in that state, as if they had been like that for a while (reset() alone
  // leaves the pose it is built with, and the figure is then seen moving into place: a skier's hands and
  // poles swung round for two seconds every time they were put at the start)
  function settle(s) { reset(); for (let i = 0; i < 30; i++) update(s, 0.1); }

  function update(s, frameDt) {
    bank += clamp(frameDt, 0, 0.1);
    const steps = Math.floor(bank / STEP + 1e-6), span = steps * STEP; // the state's changes took `span`
    bank = Math.max(0, bank - span);
    const e = clamp(Math.abs(s.edgeAngle) / DEG60, 0, 1);       // edge use, 0..1
    const onLegs = s.legs != null, bent = onLegs ? s.legs - s.legsRest : 0; // m, more (+) or less bent than they want to be
    const toe = s.edgeAngle > 0;
    const crouch = clamp(s.crouch || 0, 0, 1);
    const speed = s.speed || 0;
    const skid = !s.airborne && speed > 2 ? clamp(((s.slip || 0) - 0.25) / 0.6, 0, 1) : 0;
    const pushing = !!s.pushing && !s.airborne;
    const load = O.jump && !s.airborne ? clamp(s.jumpLoad || 0, 0, 1) : 0; // loading an ollie

    const n = s.normal || { x: 0, y: 1, z: 0 }, v = s.velocity || { x: 0, y: 0, z: 0 };
    const vn = v.x * n.x + v.y * n.y + v.z * n.z;
    const se = clamp(s.edgeAngle / DEG60, -1, 1);                 // + toeside, - heelside
    const h = s.heading ?? 0;
    const fallen = !!s.fallen;
    const still = !pushing && !s.airborne && !fallen && speed < 1 ? 1 : 0;
    // what changed since the last step, as rates over the time it took; a landing's jolt goes into one step
    // (then nothing), as it does at 60 frames a second, however long the frame was
    const landed = m.wasAir && !s.airborne;
    const turnRate = m.lastHeading !== null && steps > 0 ? wrap(h - m.lastHeading) / span : null;
    const dvn = m.lastV && steps > 0 ? (v.x - m.lastV.x) * n.x + (v.y - m.lastV.y) * n.y + (v.z - m.lastV.z) * n.z : null;
    const edgeRate = m.lastEdge !== null && steps > 0 ? (s.edgeAngle - m.lastEdge) / span : 0;
    const slowing = m.lastV && steps > 0 && speed > 1 ? -((v.x - m.lastV.x) * v.x + (v.y - m.lastV.y) * v.y + (v.z - m.lastV.z) * v.z) / (speed * span) : 0; // m/s²
    for (let i = 0; i < steps; i++) {
      const dt = STEP;
      // ---- landing: knees absorb the impact (a damped spring on a compression value) ----
      if (m.wasAir && !s.airborne) m.compV += clamp(-m.lastVn, 0, 8) * 0.32; // harder landing, deeper squat
      m.wasAir = !!s.airborne;
      m.lastVn = vn;
      // spring: k = 60, a little under critical damping (one soft bounce)
      m.compV += (-60 * m.comp - 12 * m.compV) * dt;
      m.comp = clamp(m.comp + m.compV * dt, 0, 0.3);
      // on real legs (board.js, state.legs) nothing is made up here: the squat is theirs
      if (onLegs) { m.comp = clamp(bent, 0, 0.3); m.compV = 0; }

      // ---- what the board is doing: turn rate, edge (signed), terrain push ----
      if (turnRate !== null) m.yawRate = follow(m.yawRate, turnRate, 12, dt);
      const turn = clamp(m.yawRate / 1.5, -1, 1);                    // + turning right (towards the toes)
      // acceleration along the snow's normal: + pressed into a dip, - floating over a crest
      if (dvn !== null && !s.airborne) {
        m.aN = follow(m.aN, clamp(landed ? (i === 0 ? dvn / dt : 0) : dvn / span, -25, 40), 25, dt);
      } else m.aN = follow(m.aN, 0, 10, dt);
      const bump = clamp(m.aN / 9.81, -0.8, 2);                     // in g
      m.activity = follow(m.activity, e, 1.5, dt);                   // recent carving, for unweighting
      m.t += dt;

      // ---- the order: each lean follows the one before it ----
      if (O.body) {
        spring(m, 'lh', s.edgeAngle, ...ORDER.hips, dt);
        spring(m, 'lc', m.lh, ...ORDER.chest, dt);
        spring(m, 'la', m.lc, ...ORDER.arms, dt);
        spring(m, 'lt', (1 - ORDER.level) * m.lc, ...ORDER.head, dt);
      }
      // the edge as the chest and the arms have it so far (without the order: the board's own)
      const as = (lean) => { const x = clamp(lean / DEG60, -1, 1); return { se: x, e: Math.abs(x), toe: x > 0 }; };
      const C = O.body ? as(m.lh) : { se, e, toe }, A = O.body ? as(m.lc) : { se, e, toe };

      // ---- targets ----
      // the deepest edges (past ~40°): the hips stop driving further towards the snow, and the low-side arm
      // stops reaching down into it, so knees and hands stay out of the snow while the legs keep their bend
      const T = DEEP;
      const deep = smooth(0.65, 1, e);
      let hipY = lerp(B.hipStand, B.hipCrouch, crouch);
      if (s.airborne) hipY = Math.min(hipY, B.hipAir);
      // (amplitudes sized to read from the chase camera, 7.5 m behind)
      hipY -= (toe ? 0.18 : 0.26) * e - (toe ? T.dropToe : T.dropHeel) * deep; // carving: lower (heelside deeper)
      hipY += 0.11 * m.activity * (1 - e) * (1 - crouch); // between carves: rise, unweight, change edge
      if (!onLegs) hipY -= 0.12 * Math.max(0, bump) - 0.05 * Math.min(0, bump); // bumps: knees soak them up
      hipY -= 0.12 * skid;                                // braking: sit into it
      hipY += 0.008 * still * Math.sin(m.t * 1.8);        // breathing when standing still
      if (pushing) hipY = Math.min(hipY, B.hipStand - 0.06);
      if (!onLegs) hipY -= m.comp;                        // (real legs: below, as they are, with no spring in between)
      hipY -= 0.07 * load;                                // loading: sink deeper than a crouch

      // toeside: knees and hips drive over the toes; heelside: sit back over the heels
      let hipX = toe ? 0.20 * e - T.driveToe * deep : -0.30 * e + T.driveHeel * deep;
      hipX += (toe ? 0.05 : -0.12) * skid;
      // heelside: chest forward to balance the hips; toeside: fairly upright
      let pitch = 0.12 + (C.toe ? 0.2 : 0.65) * C.e + 0.35 * crouch + (toe ? 0.05 : 0.25) * skid + 0.18 * load;
      // a hand brushing the snow on a toeside carve: the inside shoulder drops to it
      const brushToe = O.expr && toe ? (m.brush || 0) : 0;
      pitch += 0.55 * brushToe;
      hipY -= 0.06 * brushToe;

      // upper body and head turned towards the nose; more so when skating (walk-like stance)
      // the upper body leads the turn: it follows the edge (which comes before the heading moves)
      // and the turn rate; toeside turns square the chest to the toes, heelside opens it to the nose
      const twist = pushing ? 0.9 : 0.35 - 0.55 * se - 0.3 * turn;
      const head = pushing ? 0.5 : 1.15 - 0.5 * se - 0.35 * turn; // eyes into the turn
      let lead = pushing ? 0 : 0.6 * A.se * (A.toe ? 1 : 1 - T.leadHeel * (O.body ? smooth(0.65, 1, A.e) : deep)) + 0.3 * turn;

      // arms: out for balance, more when slow or in the air, tucked in a crouch, lower at speed
      let spread = 0.4 + 0.15 * clamp(1 - speed / 6, 0, 1) + (s.airborne ? 0.45 : 0) + 0.5 * A.e + 0.35 * Math.max(0, -bump);
      spread = lerp(spread, 0.25, crouch);
      spread = lerp(spread, 0.12, 0.7 * load);            // loading: arms in and down...
      // toeside: hands reach back over the heel edge to balance; heelside: reach forward
      let fwd = 0.1 + 0.4 * crouch + (A.toe ? -0.35 : 0.7) * A.e + 0.05 * still * Math.sin(m.t * 0.9) - 0.45 * load; // ...and back: the wind-up

      if (O.body) {
        pitch += ORDER.fold * m.comp;
        if (!s.airborne) spread += clamp(-ORDER.float * (m.hipYV || 0), -0.2, 0.35);
        fwd -= ORDER.hang * (m.lc - m.la);
        lead += ORDER.trail * (m.twist - m.ta);
      }

      // the pop: legs spring open, arms swing up (a kick to the springs, once per ollie)
      if (O.jump) {
        if (m.pops === undefined) m.pops = s.pops || 0;
        if ((s.pops || 0) !== m.pops) { m.pops = s.pops || 0; m.hipYV = (m.hipYV || 0) + 1.8; m.spreadV = (m.spreadV || 0) + 3; m.fwdV = (m.fwdV || 0) + 2.5; }
      }

      // ---- a fall: over to the side of the edge they were on (flat on the back if on neither), stiff ----
      if (fallen) m.side = s.fallSide ?? (m.wasDown ? m.side : s.edgeAngle > 0.09 ? 1 : -1); // (board.js says which way)
      m.wasDown = fallen;
      m.down = follow(m.down, fallen ? 1 : 0, fallen ? FLAT.down : FLAT.up, dt);
      if (!fallen && m.down < 0.002) m.down = 0; // up: all the way (it only ever came nearer, and the figure was never quite as before)
      const flat = (x, to) => lerp(x, to, m.down);

      // ---- smoothing (fast enough to read, slow enough not to twitch) ----
      spring(m, 'hipY', flat(hipY, FLAT.hipY), 13, 0.6, dt);
      spring(m, 'hipX', flat(hipX, 0), 10, 0.62, dt);
      spring(m, 'pitch', flat(pitch, FLAT.pitch), 10, 0.65, dt);
      if (O.body) { // the hips turn first, the chest after them, the arms after the chest; the head looks round without swinging past
        spring(m, 'hipYaw', flat(0.3 * twist, 0), 14, 0.8, dt);
        spring(m, 'twist', m.hipYaw / 0.3, 11, 0.62, dt);
        spring(m, 'ta', m.twist, 8, 0.55, dt);
        spring(m, 'head', flat(head, FLAT.head), 10, 1, dt);
      } else {
        spring(m, 'twist', flat(twist, FLAT.twist), 9, 0.6, dt);
        spring(m, 'head', flat(head, FLAT.head), 8, 0.75, dt);
      }
      spring(m, 'spread', flat(spread, FLAT.spread), 7, 0.45, dt);   // arms: looser, they lag and swing
      const swing = O.body ? 9.5 : 7; // (already late by the order: a quicker spring, or they would come half a turn behind)
      spring(m, 'fwd', flat(fwd, FLAT.fwd), swing, 0.45, dt);
      spring(m, 'lead', flat(lead, 0), swing, 0.5, dt);
      if (O.joints) joints(s, { dt, e, se, crouch, still, pushing, edgeRate, slowing });
      // a deep, fast carve: the front hand brushes the snow (ahead of the toes toeside, beside the heels
      // heelside), on the snow plane as it is in this rolled frame
      const brushTo = O.expr && !s.airborne && !fallen && skid < 0.3 ? smooth(35 * Math.PI / 180, 50 * Math.PI / 180, Math.abs(s.edgeAngle)) * smooth(6, 12, speed) : 0;
      if (O.joints) { if (m.brush === undefined) m.brush = 0; spring(m, 'brush', brushTo, 7, 1, dt); } // (it starts to go there gently)
      else m.brush = follow(m.brush || 0, brushTo, brushTo > (m.brush || 0) ? 6 : 9, dt);
      m.brushSide = brushTo > 0.01 ? (toe ? 1 : -1) : (m.brushSide || 1);

      // ---- feet: front locked; rear locked unless skating ----
      m.rearFree = follow(m.rearFree, pushing ? 1 : 0, 8, dt);
      if (pushing) m.pushPhase = (m.pushPhase + dt / 0.8) % 1; else m.pushPhase = 0;
    }
    if (steps > 0) { m.lastHeading = h; m.lastEdge = s.edgeAngle; m.lastV = { x: v.x, y: v.y, z: v.z }; }
    const front = { x: 0, y: B.ankleY, z: -B.stance / 2 };
    const rearLocked = { x: 0, y: B.ankleY, z: B.stance / 2 };
    // skating stride: plant beside the board on the heel side, kick back, swing forward
    const ph = m.pushPhase, kick = ph < 0.55 ? ph / 0.55 : 1 - (ph - 0.55) / 0.45;
    const rearSkate = { x: -0.22, y: 0.10 + (ph > 0.55 ? 0.08 * Math.sin(Math.PI * (ph - 0.55) / 0.45) : 0), z: 0.05 + 0.30 * kick };
    const rear = {
      x: lerp(rearLocked.x, rearSkate.x, m.rearFree),
      y: lerp(rearLocked.y, rearSkate.y, m.rearFree),
      z: lerp(rearLocked.z, rearSkate.z, m.rearFree),
    };

    // the front hand on the snow: ahead of the toes or beside the heels, just above the snow plane
    function brushHand() {
      if (!(m.brush > 0.02)) return null;
      const a = clamp(Math.abs(s.edgeAngle), 0, 1.2), t = Math.tan(a), sd = m.brushSide;
      const x = sd * 0.55, y = (Math.abs(x) - BOARD_HALF) * t + 0.03;
      return { x, y, z: sd > 0 ? -0.2 : -0.05, w: m.brush };
    }
    const now = (k) => m[k] + (m[k + 'V'] || 0) * bank; // (carried on over the time not stepped yet)
    // the body behind the board, in the board's own frame: the hips over the ankles, the chest over the hips
    let hipX = m.hipX, hipY = m.hipY, pitch = m.pitch, headLean = 0;
    // the knees do what the legs do: the hips keep their line while the board goes up and down under them
    if (onLegs) hipY -= (1 - m.down) * (bent > 0 ? upTo(bent, Math.max(0.05, hipY - LEGS_LOW)) : bent);
    if (O.body) {
      // (each lean carried on over the time not stepped yet: the board turns every frame, and a body that only moved
      // every 1/60 s would shake against it on faster screens and uneven frames)
      const up = 1 - m.down, dh = up * upTo(s.edgeAngle - now('lh'), ORDER.hipMost), dc = up * upTo(s.edgeAngle - now('lc'), ORDER.chestMost);
      const over = hipY - B.ankleY;
      hipX -= Math.sin(dh) * over;
      hipY -= (1 - Math.cos(dh)) * over;
      const most = Math.sqrt(Math.max(0, ORDER.reach ** 2 - hipX * hipX)) + B.ankleY;
      hipY = Math.min(hipY, most);
      pitch -= dc;
      if (pitch < 0) pitch = -upTo(-pitch, ORDER.arch);
      headLean = up * upTo(s.edgeAngle - now('lt'), ORDER.headMost);
    }
    let free = null, hipZ = 0;
    if (O.joints) {
      const up = 1 - m.down, trail = (a, b, j) => up * upTo(JOINTS.loose[j] * (now(a) - now(b)), j ? JOINTS.wristMost : JOINTS.elbowMost);
      hipZ = up * now('hipZ');
      const arm = (k, spread, fwd) => {
        const fore = { spread: spread + trail('fs' + k, k ? 'rs' : 'frontS', 0), fwd: fwd + trail('ff' + k, k ? 'rf' : 'frontF', 0) };
        return { up: { spread, fwd }, fore,
          hand: { spread: fore.spread + trail('hs' + k, 'fs' + k, 1), fwd: fore.fwd + trail('hf' + k, 'ff' + k, 1) },
          bend: lerp(now('bend' + k), 0.35, m.down), roll: up * now('pr' + k), shrug: up * JOINTS.shrug * Math.max(0, spread - 0.5) };
      };
      free = { hipPitch: up * JOINTS.pelvis * pitch, hipTilt: up * now('hipTilt'), torsoLean: up * now('torsoLean'), snow: { edge: s.edgeAngle, w: up * m.ground },
        arms: [arm(0, lerp(m.frontS, m.spread, m.down), lerp(m.frontF, m.fwd + m.lead, m.down)), arm(1, lerp(now('rs'), m.spread, m.down), lerp(now('rf'), m.fwd - m.lead, m.down))] };
    }
    return {
      ...(O.body ? { hipYaw: m.hipYaw, headLean } : null), ...free,
      // skating: weight over the front foot; standing still: slow weight shifts between the feet
      hip: { x: hipX, y: hipY, z: lerp(0, -0.06, m.rearFree) + 0.025 * still * Math.sin(m.t * 0.7) + hipZ },
      torsoPitch: pitch, torsoTwist: m.twist, headYaw: m.head,
      armSpread: m.spread, armForward: m.fwd, armLead: m.lead,
      feet: [front, rear], rearFree: m.rearFree, compression: m.comp,
      hands: [brushHand(), null],
      down: m.down, downSide: m.side,
    };
  }

  // one step of the joints of their own (JOINTS), after the rest of the body has moved
  function joints(s, { dt, e, se, crouch, still, pushing, edgeRate, slowing }) {
    const J = JOINTS, air = s.airborne ? 1 : 0, skate = m.rearFree * Math.sin(2 * Math.PI * m.pushPhase);
    // how far into the turn: `change` while the board goes over, `held` once it has been on this edge for a while
    m.change = follow(m.change, air ? 0 : clamp(Math.abs(edgeRate) / 3, 0, 1), 12, dt);
    m.held = follow(m.held, se, 1.2, dt);
    m.ground = follow(m.ground, air ? 0 : 1, 10, dt);
    m.brake = follow(m.brake, air ? 0 : clamp(slowing / 6, -0.5, 1), 5, dt);
    const late = clamp(m.held * Math.sign(se), 0, e);
    const over = 0.9 * m.change + 0.35 * (e - late) - 0.25 * late; // + over the front foot
    spring(m, 'hipZ', -J.shift * (over - 0.6 * m.brake), ...J.hipZ, dt); // (braking: the hips sit back, the chest goes on)
    spring(m, 'hipTilt', J.tilt * (over + 0.5 * skate) + 0.04 * still * Math.sin(m.t * 0.7), ...J.hipTilt, dt);
    spring(m, 'torsoLean', J.lean * (m.hipTilt / J.tilt * (1 - still) + 0.5 * m.brake - 0.6 * skate) - 0.02 * still * Math.sin(m.t * 0.7), ...J.torsoLean, dt);

    const palmsOver = (1 - air) * smooth(...J.palmLean, m.lc); // the palms turned over to the snow
    spring(m, 'pr0', palmsOver * (J.palm[0] + J.palmTuck * crouch * (m.brush || 0)), ...J.palms, dt);
    spring(m, 'pr1', palmsOver * J.palm[1], ...J.palms, dt);
    // arms: skating, they swing against the pushing leg
    const stride = J.stride * m.rearFree * -Math.cos(2 * Math.PI * m.pushPhase) * (pushing ? 1 : 0);
    // (they hang: as the chest leans, the arm on that side opens by as much and the other closes)
    m.frontS = m.spread + m.torsoLean; m.frontSV = (m.spreadV || 0) + m.torsoLeanV;
    m.frontF = m.fwd + m.lead - stride; m.frontFV = (m.fwdV || 0) + (m.leadV || 0);
    spring(m, 'rs', m.spread - m.torsoLean, ...J.rear, dt);
    spring(m, 'rf', m.fwd - m.lead + stride, ...J.rear, dt);
    [['frontS', 'frontF'], ['rs', 'rf']].forEach(([sp, fw], k) => {
      spring(m, 'fs' + k, m[sp], ...J.fore, dt); spring(m, 'ff' + k, m[fw], ...J.fore, dt);
      spring(m, 'hs' + k, m['fs' + k], ...J.hand, dt); spring(m, 'hf' + k, m['ff' + k], ...J.hand, dt);
      spring(m, 'bend' + k, J.bend[k] + J.bendTuck * crouch + J.bendLand * m.comp, 9, 0.7, dt);
    });
  }
  return { update, reset, settle, body: B };
}

const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
export function armAim(pose, k) {
  const z = k ? 1 : -1;
  const to = (a) => unit([Math.sin(a.fwd) * 0.6, -Math.cos(a.spread), z * Math.sin(a.spread)]);
  const bent = (d, b) => unit([d[0] + (1 - d[0]) * b, d[1] * (1 - b), d[2] * (1 - b)]); // the elbow: towards straight ahead of the chest
  const A = pose.arms?.[k];
  if (!A) { // both arms alike: the front one (towards the nose) leads turns, the rear one trails
    const up = to({ spread: pose.armSpread, fwd: pose.armForward - z * (pose.armLead || 0) }), fore = bent(up, 0.35);
    return { up, fore, hand: fore, roll: 0, shrug: 0 };
  }
  return { up: to(A.up), fore: bent(to(A.fore), A.bend), hand: bent(to(A.hand), A.bend), roll: A.roll, shrug: A.shrug };
}

// Two-bone IK: knee position for a leg from hip to ankle, bending towards `pole`
// (a direction, e.g. the toes). If the ankle is out of reach the leg is straight towards it.
export function solveLeg(hip, ankle, l1, l2, pole) {
  const dx = ankle.x - hip.x, dy = ankle.y - hip.y, dz = ankle.z - hip.z;
  const d0 = Math.hypot(dx, dy, dz) || 1e-6;
  const d = clamp(d0, Math.abs(l1 - l2) + 1e-4, l1 + l2 - 1e-4);
  const ux = dx / d0, uy = dy / d0, uz = dz / d0;
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  // pole direction made perpendicular to the hip -> ankle axis
  const pd = pole.x * ux + pole.y * uy + pole.z * uz;
  let px = pole.x - pd * ux, py = pole.y - pd * uy, pz = pole.z - pd * uz;
  const pl = Math.hypot(px, py, pz);
  if (pl < 1e-6) { px = 1; py = 0; pz = 0; } else { px /= pl; py /= pl; pz /= pl; }
  return { x: hip.x + ux * a + px * h, y: hip.y + uy * a + py * h, z: hip.z + uz * a + pz * h };
}

// How far (m) the jacket's front has to be pushed out to keep its belly, for a body folded this much at the hips
// (thighs raised + pelvis bent forward, radians): nothing standing up, more and more as the knees come up.
export function bellyOut(fold) {
  return Math.min(0.15, 0.125 * Math.pow(Math.max(0, fold - 0.44) / 1.08, 1.5));
}

export function armOverSnow(pose, k, sh, arm) {
  const J = JOINTS, a = pose.snow.edge, U = [-Math.sin(a), Math.cos(a), 0]; // U: up from the snow
  const r = Math.hypot(arm.x, arm.y, arm.z), high = sh.x * U[0] + sh.y * U[1]; // m: the shoulder over the snow
  const free = [arm.x / r, arm.y / r, arm.z / r], dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  const mix = (p, q, t) => unit(p.map((x, i) => lerp(x, q[i], t)));
  // the arm's height given (as a share of its length), pointing the way it does along the snow
  const at = (way, h) => { const f = unit(way.map((x, i) => x - dot(way, U) * U[i])), c = Math.sqrt(1 - h * h); return f.map((x, i) => x * c + U[i] * h); };
  let to = free;
  const reach = pose.hands?.[k]?.w || 0;
  if (reach > 0) { // from one side to the other it passes ahead, over the nose
    const out = clamp(a / 0.6, -1, 1);
    to = mix(to, at([out * Math.cos(a), out * Math.sin(a), -lerp(J.aheadHeel, J.aheadToe, (out + 1) / 2)], clamp((J.keep - high) / r, -0.9, 0.9)), reach);
  }
  const gap = high + r * dot(to, U);
  if (gap < J.near) {
    const want = J.keep + (J.near - J.keep) * Math.exp((gap - J.near) / (J.near - J.keep)); // eases in: no step at `near`
    const aside = J.side * smooth(J.near, -J.near, gap); // (to its own side: an arm straight down has no way of its own, and swung round)
    to = at([to[0], to[1], to[2] + (k ? aside : -aside)], clamp((want - high) / r, -1, 0.95));
  }
  return mix(free, to, pose.snow.w);
}
