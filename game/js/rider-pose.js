// Rider posture from the board's physics state, and two-bone leg IK. Pure JS, no imports:
// runs in Node tests. Units: metres, radians.
//
// Rider frame (as rider.js): origin at the board centre on its top surface, -z = nose,
// +x = toe side, +y = up (the whole frame is already rolled onto the edge by rider.js).
// Regular stance: front (left) foot towards the nose. The rider faces the toe side (+x).
//
// createPoser(body, { jump, expr }) -> { update(state, dt) -> pose, reset() }
//   update: dt = the frame's time. The pose advances in steps of 1/60 s (STEP), as the physics does, however
//   long the frames are: stepped once per frame, a landing's squat was deeper the slower the frames
//   reset(): the pose it is built with (nothing left of the carve or the air before it)
//   settle(state): reset, and already at rest in that state (a rider put at the start: seen standing, not
//   moving into place)
//   jump: the load shows (deeper, arms wind back) and the pop springs the legs open
//   expr: on deep, fast carves the front hand brushes the snow
//   state: board.state (speed, edgeAngle, crouch, airborne, slip, pushing, velocity, normal, fallen)
//   a fall (state.fallen): no pose of its own. The rider stays as they stand, stiff, the arms out, and rider.js
//   tips the whole figure over flat on the snow (pose.down, pose.downSide), and back up
//   pose: {
//     hip: {x,y,z}          pelvis centre
//     torsoPitch            forward bend at the waist, towards the toes (+), radians
//     torsoTwist            upper body turned towards the nose (+), radians
//     headYaw               head turned towards the nose (+), radians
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

export const BODY = {
  stance: 0.52,       // m between binding centres
  ankleY: 0.11,       // ankle above the board top (boot + binding)
  thigh: 0.44,
  shin: 0.44,
  hipStand: 0.84,     // pelvis height, knees soft
  hipCrouch: 0.60,    // full crouch
  hipAir: 0.76,       // knees pulled up a little in the air
};

const BOARD_HALF = 0.13; // m, half the board's width (the toe edge is at +x)

// down after a fall: as they stand, legs nearly straight, upright, the arms out (rider.js lays that flat)
export const FLAT = { hipY: 0.94, pitch: 0.04, twist: 0, head: 0.3, spread: 1.15, fwd: 0,
  down: 8, up: 3.5 }; // 1/s: over in a quarter of a second, back up in most of one

// how much the deepest edges hold back (see 'targets'): m of hip drop and drive, share of the arm lead
export const DEEP = { dropToe: 0.06, dropHeel: 0.12, driveToe: 0.32, driveHeel: 0.2, leadHeel: 0.9 };

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const follow = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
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
  const O = { jump: false, expr: false, ...opts };
  const fresh = () => ({ // smoothed values
    hipY: B.hipStand, hipX: 0, pitch: 0.12, twist: 0.35, head: 1.15, spread: 0.55, fwd: 0.1,
    comp: 0, compV: 0, wasAir: false, lastVn: 0, pushPhase: 0, rearFree: 0,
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
    for (let i = 0; i < steps; i++) {
      const dt = STEP;
      // ---- landing: knees absorb the impact (a damped spring on a compression value) ----
      if (m.wasAir && !s.airborne) m.compV += clamp(-m.lastVn, 0, 8) * 0.32; // harder landing, deeper squat
      m.wasAir = !!s.airborne;
      m.lastVn = vn;
      // spring: k = 60, a little under critical damping (one soft bounce)
      m.compV += (-60 * m.comp - 12 * m.compV) * dt;
      m.comp = clamp(m.comp + m.compV * dt, 0, 0.3);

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
      hipY -= 0.12 * Math.max(0, bump) - 0.05 * Math.min(0, bump); // bumps: knees soak them up
      hipY -= 0.12 * skid;                                // braking: sit into it
      hipY += 0.008 * still * Math.sin(m.t * 1.8);        // breathing when standing still
      if (pushing) hipY = Math.min(hipY, B.hipStand - 0.06);
      hipY -= m.comp;
      hipY -= 0.07 * load;                                // loading: sink deeper than a crouch

      // toeside: knees and hips drive over the toes; heelside: sit back over the heels
      let hipX = toe ? 0.20 * e - T.driveToe * deep : -0.30 * e + T.driveHeel * deep;
      hipX += (toe ? 0.05 : -0.12) * skid;
      // heelside: chest forward to balance the hips; toeside: fairly upright
      let pitch = 0.12 + (toe ? 0.2 : 0.65) * e + 0.35 * crouch + (toe ? 0.05 : 0.25) * skid + 0.18 * load;
      // a hand brushing the snow on a toeside carve: the inside shoulder drops to it
      const brushToe = O.expr && toe ? (m.brush || 0) : 0;
      pitch += 0.55 * brushToe;
      hipY -= 0.06 * brushToe;

      // upper body and head turned towards the nose; more so when skating (walk-like stance)
      // the upper body leads the turn: it follows the edge (which comes before the heading moves)
      // and the turn rate; toeside turns square the chest to the toes, heelside opens it to the nose
      const twist = pushing ? 0.9 : 0.35 - 0.55 * se - 0.3 * turn;
      const head = pushing ? 0.5 : 1.15 - 0.5 * se - 0.35 * turn; // eyes into the turn
      const lead = pushing ? 0 : 0.6 * se * (toe ? 1 : 1 - T.leadHeel * deep) + 0.3 * turn;

      // arms: out for balance, more when slow or in the air, tucked in a crouch, lower at speed
      let spread = 0.4 + 0.15 * clamp(1 - speed / 6, 0, 1) + (s.airborne ? 0.45 : 0) + 0.5 * e + 0.35 * Math.max(0, -bump);
      spread = lerp(spread, 0.25, crouch);
      spread = lerp(spread, 0.12, 0.7 * load);            // loading: arms in and down...
      // toeside: hands reach back over the heel edge to balance; heelside: reach forward
      const fwd = 0.1 + 0.4 * crouch + (toe ? -0.35 : 0.7) * e + 0.05 * still * Math.sin(m.t * 0.9) - 0.45 * load; // ...and back: the wind-up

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
      spring(m, 'twist', flat(twist, FLAT.twist), 9, 0.6, dt);
      spring(m, 'head', flat(head, FLAT.head), 8, 0.75, dt);
      spring(m, 'spread', flat(spread, FLAT.spread), 7, 0.45, dt);   // arms: looser, they lag and swing
      spring(m, 'fwd', flat(fwd, FLAT.fwd), 7, 0.45, dt);
      spring(m, 'lead', flat(lead, 0), 7, 0.5, dt);
      // a deep, fast carve: the front hand brushes the snow (ahead of the toes toeside, beside the heels
      // heelside), on the snow plane as it is in this rolled frame
      const brushTo = O.expr && !s.airborne && !fallen && skid < 0.3 ? smooth(35 * Math.PI / 180, 50 * Math.PI / 180, Math.abs(s.edgeAngle)) * smooth(6, 12, speed) : 0;
      m.brush = follow(m.brush || 0, brushTo, brushTo > (m.brush || 0) ? 6 : 9, dt);
      m.brushSide = brushTo > 0.01 ? (toe ? 1 : -1) : (m.brushSide || 1);

      // ---- feet: front locked; rear locked unless skating ----
      m.rearFree = follow(m.rearFree, pushing ? 1 : 0, 8, dt);
      if (pushing) m.pushPhase = (m.pushPhase + dt / 0.8) % 1; else m.pushPhase = 0;
    }
    if (steps > 0) { m.lastHeading = h; m.lastV = { x: v.x, y: v.y, z: v.z }; }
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
    return {
      // skating: weight over the front foot; standing still: slow weight shifts between the feet
      hip: { x: m.hipX, y: m.hipY, z: lerp(0, -0.06, m.rearFree) + 0.025 * still * Math.sin(m.t * 0.7) },
      torsoPitch: m.pitch, torsoTwist: m.twist, headYaw: m.head,
      armSpread: m.spread, armForward: m.fwd, armLead: m.lead,
      feet: [front, rear], rearFree: m.rearFree, compression: m.comp,
      hands: [brushHand(), null],
      down: m.down, downSide: m.side,
    };
  }
  return { update, reset, settle, body: B };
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
