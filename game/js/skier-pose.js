// Skier posture from the ski physics state (skis.js). Pure JS, no imports: runs in Node tests.
// Units: metres, radians. Uses the same damped springs as the snowboarder (rider-pose.js).
//
// Skier frame (skier.js): origin on the snow between the boots, -z = ski tips, +x = right, +y = up,
// already rolled onto the edge (edgeAngle + = tipped right, turning right; the whole skier leans in).
//
// createSkierPoser() -> { update(state, dt) -> pose, reset(), settle(state) }
//   settle(state): a skier put there, already at rest in that state (rider-pose.js)
//   pose: {
//     hip: {x,y,z}         pelvis centre
//     torsoPitch           forward bend at the waist (+ = chest down towards the tips)
//     torsoYaw             upper body turned about +y (+ = to the left): faces down the hill, not along the skis
//     torsoLean            upper body rolled back towards the vertical (angulation, about the tips' axis)
//     headYaw              about +y, + = left
//     hands: [left, right] hand position relative to its shoulder, in the torso frame
//     feet: [left, right]  ankle positions; both skis on the snow (the inside foot higher in the leaned frame)
//     skiYaw: [l, r]       ski turned about +y (+ = tip to the left): tips together in a snowplough
//     skiRoll: [l, r]      extra roll of each ski (onto its inside edge in a snowplough)
//     knees: [l, r]        direction the knees bend towards
//     poleTips: [l, r]     where each pole points (its basket), in the skier frame
//     poleAhead            true: a basket on the snow may be planted further ahead (skier.js); not while pushing,
//                          not standing still (the poles stand beside the boots)
//     wristLoose           0..1: pushing with the poles: the fist follows the pole only as far as a wrist bends
//     compression          landing squat (m)
//     down, downSide       a fall (state.fallen): 0..1 down, and to which side (-1 left, +1 right). No pose of
//                          its own: the skier stays as they stand, stiff, and skier.js tips the whole figure
//                          over flat on the snow, and back up (as the snowboarder, rider-pose.js)
//   }
export const SKI_BODY = {
  stance: 0.12,       // m, each boot from the centre line
  ankleY: 0.115,      // ankle above the snow: ski + binding + boot sole
  thigh: 0.44,
  shin: 0.44,
  hipStand: 0.86,     // pelvis height, knees soft
  hipTuck: 0.56,      // a full tuck
  hipAir: 0.76,
  pole: 1.18,         // grip to basket
};

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const follow = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
function spring(m, key, target, omega, zeta, dt) {
  const vk = key + 'V';
  const n = Math.max(1, Math.ceil((dt * omega) / 0.5)), h = dt / n;
  for (let i = 0; i < n; i++) {
    m[vk] = (m[vk] || 0) + (omega * omega * (target - m[key]) - 2 * zeta * omega * (m[vk] || 0)) * h;
    m[key] += m[vk] * h;
  }
}
const springV = (m, key, t, omega, zeta, dt) => { for (const c of ['x', 'y', 'z']) spring(m, key + c, t[c], omega, zeta, dt); };
const vec = (m, key) => ({ x: m[key + 'x'], y: m[key + 'y'], z: m[key + 'z'] });

const MAX_EDGE = 65 * Math.PI / 180;
// how far each boot stands from the middle (m, in the leaned skier frame): wider in a snowplough and when
// carving. One place: the pose puts the feet (and so the skis) there, and track-place.js the two lines they cut
export const skiStance = (edgeAngle = 0, plough = 0, stance = SKI_BODY.stance) =>
  stance + 0.11 * clamp(plough, 0, 1) + 0.07 * Math.min(1, Math.abs(edgeAngle) / MAX_EDGE);
// ...and how far each ski is from the middle on the snow: the skier leans, the snow does not, so the same
// stance spans more of it (0.12 m riding flat, 0.45 m at 65 degrees of lean)
export const skiOnSnow = (edgeAngle = 0, plough = 0, stance = SKI_BODY.stance) =>
  skiStance(edgeAngle, plough, stance) / Math.cos(clamp(edgeAngle, -1.3, 1.3));
const PLANT = 0.45;   // s a pole plant lasts
const STRIDE = 0.7;   // s per skating step (skis.js pushPeriod)
const PUSH = 0.5;     // of a step: the poles in the snow, pushing; the rest of it they swing forward
// down after a fall: as they stand, legs nearly straight, upright (skier.js lays that flat)
export const SKI_FLAT = { hipY: 0.93, hipZ: 0.02, pitch: 0.08, down: 8, up: 3.5 }; // 1/s: over, and back up

// opts (skier.js): { jump: the ollie's load shows and the pop springs the legs open }
const STEP = 1 / 60; // s: the pose advances in steps of this, as the physics does (as rider-pose.js)

export function createSkierPoser(body = SKI_BODY, opts = {}) {
  const B = { ...body };
  const O = { jump: false, ...opts };
  const fresh = () => {
    const f = {
      hipY: B.hipStand, hipX: 0, hipZ: 0.06, pitch: 0.25, yaw: 0, lean: 0, head: 0,
      comp: 0, compV: 0, wasAir: false, lastVn: 0, yawRate: 0, lastHeading: null, lastV: null, aN: 0,
      activity: 0, t: 0, lastSide: 0, plantSide: 0, plantT: PLANT, stride: 0, strideSide: 1, loose: 0,
      down: 0, side: -1, wasDown: false,
    };
    for (const [k, v] of [['hl', { x: -0.22, y: -0.42, z: -0.3 }], ['hr', { x: 0.22, y: -0.42, z: -0.3 }],
      ['pl', { x: -0.42, y: 0.25, z: 0.45 }], ['pr', { x: 0.42, y: 0.25, z: 0.45 }]]) {
      for (const c of ['x', 'y', 'z']) f[k + c] = v[c];
    }
    return f;
  };
  const m = fresh();
  let bank = 0; // s of frame time not stepped yet

  // the pose of a skier just put there (a restart: nothing left of the turn or the air before it)
  function reset() { for (const k in m) delete m[k]; Object.assign(m, fresh()); bank = 0; }

  // put there and already at rest in that state, as if they had been like that for a while (reset() alone
  // leaves the pose it is built with, and the figure is then seen moving into place: a skier's hands and
  // poles swung round for two seconds every time they were put at the start)
  function settle(s) { reset(); for (let i = 0; i < 30; i++) update(s, 0.1); }

  // dt: the frame's time; the pose advances in steps of STEP however long the frames are (stepped once per
  // frame, a landing's squat was deeper the slower the frames)
  function update(s, frameDt) {
    bank += clamp(frameDt, 0, 0.1);
    const steps = Math.floor(bank / STEP + 1e-6), span = steps * STEP; // the state's changes took `span`
    bank = Math.max(0, bank - span);
    const a = s.edgeAngle || 0;
    const se = clamp(a / MAX_EDGE, -1, 1), e = Math.abs(se);
    const tanA = Math.tan(clamp(a, -1.3, 1.3));
    const ca = Math.cos(a), sa = Math.sin(a);
    const snowY = (x) => x * tanA;                 // the snow plane in the leaned frame
    const crouch = clamp(s.crouch || 0, 0, 1);
    const plough = clamp(s.plough || 0, 0, 1);
    const speed = s.speed || 0;
    const air = !!s.airborne;
    const pushing = !!s.pushing && !air;
    const fallen = !!s.fallen;
    const skid = !air && speed > 2 ? clamp(((s.slip || 0) - 0.25) / 0.6, 0, 1) : 0;
    const v = s.velocity || { x: 0, y: 0, z: 0 }, n = s.normal || { x: 0, y: 1, z: 0 };
    const h = s.heading ?? 0;
    // where you're going, relative to the ski tips (+ = to the right of them)
    const rel = speed > 1 ? wrap(Math.atan2(v.x, -v.z) - h) : 0;

    // ---- landing squat, bumps, turn rate (as the snowboarder) ----
    const vn = v.x * n.x + v.y * n.y + v.z * n.z;
    // what changed since the last step, as rates over the time it took; a landing's jolt goes into one step
    const landed = m.wasAir && !air;
    const turnRate = m.lastHeading !== null && steps > 0 ? wrap(h - m.lastHeading) / span : null;
    const dvn = m.lastV && steps > 0 ? (v.x - m.lastV.x) * n.x + (v.y - m.lastV.y) * n.y + (v.z - m.lastV.z) * n.z : null;
    for (let i = 0; i < steps; i++) {
      const dt = STEP;
      if (m.wasAir && !air) m.compV += clamp(-m.lastVn, 0, 8) * 0.32;
      m.wasAir = air; m.lastVn = vn;
      m.compV += (-60 * m.comp - 12 * m.compV) * dt;
      m.comp = clamp(m.comp + m.compV * dt, 0, 0.3);
      if (turnRate !== null) m.yawRate = follow(m.yawRate, turnRate, 12, dt);
      const turn = clamp(m.yawRate / 1.5, -1, 1);
      if (dvn !== null && !air) {
        m.aN = follow(m.aN, clamp(landed ? (i === 0 ? dvn / dt : 0) : dvn / span, -25, 40), 25, dt);
      } else m.aN = follow(m.aN, 0, 10, dt);
      const bump = clamp(m.aN / 9.81, -0.8, 2);
      m.activity = follow(m.activity, e, 1.5, dt);
      m.t += dt;
      const still = !pushing && !air && !fallen && speed < 1 ? 1 : 0; // (down: the poles stay in the hands, not planted)
      m.still = still;

      // ---- pole plant: as a new turn starts, the inside pole touches the snow ahead ----
      const side = e > 0.15 ? Math.sign(se) : 0;
      if (side !== 0 && side !== m.lastSide) {
        if (speed > 3 && !air && plough < 0.3 && crouch < 0.5 && m.lastSide !== 0) { m.plantSide = side; m.plantT = 0; }
        m.lastSide = side;
      }
      m.plantT = Math.min(PLANT, m.plantT + dt);
      const plant = m.plantT < PLANT ? Math.sin(Math.PI * m.plantT / PLANT) : 0;

      // ---- skating: alternate feet, a double-pole push with each step ----
      if (pushing) {
        m.stride += dt / STRIDE;
        if (m.stride >= 1) { m.stride -= 1; m.strideSide = -m.strideSide; }
      } else { m.stride = 0; }
      const kick = pushing ? Math.sin(Math.PI * m.stride) : 0;          // the pushing foot out and back
      const ss = m.strideSide;
      // ...with a double-pole push each step, a cross-country skier's: both hands reach forward and up and the
      // poles plant by the boots; the arms drive down and back past the hips, the body folding into it, the
      // baskets staying in the snow (so the poles lean further and further back as you glide on); then the
      // hands swing forward again, the poles hanging from them with the baskets just off the snow. (The hands
      // only went to and fro at hip height with the poles upright: it read as a twist of the wrists.)
      const sp = m.stride, planted = pushing && sp < PUSH;
      const drive = pushing ? (planted ? smooth(0, PUSH, sp) : 1 - smooth(PUSH, 1, sp)) : 0; // hands: 0 forward and up .. 1 down and back
      m.loose = follow(m.loose, pushing ? 1 : 0, 8, dt);
      // a fall: over to the side of the edges they were on (to the left if on neither), stiff
      if (fallen) m.side = s.fallSide ?? (m.wasDown ? m.side : a > 0.09 ? 1 : -1); // (board.js says which way)
      m.wasDown = fallen;
      m.down = follow(m.down, fallen ? 1 : 0, fallen ? SKI_FLAT.down : SKI_FLAT.up, dt);
      if (!fallen && m.down < 0.002) m.down = 0; // up: all the way (it only ever came nearer, and the figure was never quite as before)
      const flat = (x, to) => lerp(x, to, m.down);

      // ---- targets ----
      let hipY = lerp(B.hipStand, B.hipTuck, crouch);
      if (air) hipY = Math.min(hipY, B.hipAir);
      if (O.jump && !air) hipY -= 0.06 * clamp(s.jumpLoad || 0, 0, 1); // loading an ollie: sink deeper
      if (O.jump) {
        if (m.pops === undefined) m.pops = s.pops || 0;
        if ((s.pops || 0) !== m.pops) { m.pops = s.pops || 0; m.hipYV = (m.hipYV || 0) + 1.6; }
      }
      // carving: an attacking stance (a racer's): low, wide, hips inside, chest forward over the knees,
      // the body leaning in as one with a moderate break at the hips, hands forward and wide, poles trailing back and out
      const atk = clamp(e / 0.6, 0, 1) * (1 - crouch);           // full from ~40° of edge
      hipY -= 0.22 * e;                                         // into the carve
      hipY += 0.06 * m.activity * (1 - e) * (1 - crouch);       // between turns: rise, change edges
      hipY -= 0.12 * Math.max(0, bump) - 0.05 * Math.min(0, bump);
      hipY -= 0.10 * skid + 0.04 * plough;
      hipY += 0.008 * still * Math.sin(m.t * 1.8);
      if (pushing) hipY -= 0.04 + 0.05 * drive;
      hipY -= m.comp;
      // hips to the inside of the turn (angulation); over the gliding ski when skating
      const hipX = 0.16 * se + (pushing ? -0.08 * ss * kick : 0);
      const hipZ = 0.05 + 0.12 * crouch + 0.05 * skid;
      const pitch = 0.22 + 1.05 * crouch + 0.70 * e * (1 - crouch) + 0.15 * skid + (air ? 0.1 : 0) + (pushing ? 0.08 + 0.42 * drive : 0);
      // upper body: rolled back towards the vertical, and facing down the hill: a little outside the turn
      // when carving, along the travel when the skis are thrown across (hockey stop)
      const lean = 0.5 * a;   // moderate: the whole body leans in, the shoulders tilt with it
      const yaw = clamp(0.30 * se - 0.8 * rel * skid, -1.3, 1.3);
      const head = 0.5 * yaw - 0.3 * turn;

      // hands (from the shoulder, torso frame): forward and a little out, like holding a tray
      const hand = (sd) => {
        let x = sd * lerp(0.22 + 0.05 * clamp(1 - speed / 5, 0, 1), 0.10, crouch);
        let y = lerp(-0.42, -0.32, crouch) + (air ? 0.08 : 0);
        let z = lerp(-0.30, -0.55, crouch) - (air ? 0.06 : 0);
        if (atk > 0) {                                         // attack: inside hand low and out, outside hand forward
          const inside = sd === Math.sign(se);
          x = lerp(x, sd * (inside ? 0.40 : 0.32), atk);
          y = lerp(y, inside ? -0.38 : -0.24, atk);
          z = lerp(z, inside ? -0.36 : -0.50, atk);
        }
        if (m.plantSide === sd) { z -= 0.14 * plant; y -= 0.08 * plant; }  // reach to plant
        // the pole push: from up in front of the shoulders, down, then back beside the thighs
        if (pushing) { x = sd * lerp(0.2, 0.27, drive); y = lerp(0.05, -0.6, smooth(0, 0.8, drive)); z = lerp(-0.5, 0.1, smooth(0.15, 1, drive)); }
        return { x, y, z };
      };
      // where a hand is in the skier frame, about: the shoulder over the folded hips (skier-skinned.js puts the
      // real one), from the hand as drawn
      const handAt = (sd) => {
        const k = sd < 0 ? 'hl' : 'hr', cp = Math.cos(m.pitch), sn = Math.sin(m.pitch);
        return { x: m.hipX + sd * 0.19 + m[k + 'x'], y: m.hipY + (0.5 + m[k + 'y']) * cp + m[k + 'z'] * sn, z: m.hipZ - (0.5 + m[k + 'y']) * sn + m[k + 'z'] * cp };
      };
      // pole baskets (skier frame): trailing behind, off the snow; tucked under the arms in a tuck
      const tip = (sd) => {
        let x = sd * 0.42, y = 0.25, z = 0.45;
        if (atk > 0) {
          // attack: baskets trailing back and out, low over the snow (set upright, not in the leaning frame,
          // where 'out' on the outside of the turn would point them up into the air)
          const X = sd * 0.7, Y = sd === Math.sign(se) ? 0.15 : 0.3;
          x = lerp(x, X * ca - Y * sa, atk); y = lerp(y, X * sa + Y * ca, atk); z = lerp(z, 0.6, atk);
        }
        x = lerp(x, sd * 0.24, crouch); y = lerp(y, 0.62, crouch); z = lerp(z, 0.95, crouch);
        if (still) { x = sd * 0.40; z = -0.05; y = snowY(x) + 0.02; }                // leaning on them
        if (m.plantSide === sd && plant > 0) {                                        // planted ahead
          const px = sd * 0.45;
          // swings forward first, then down: the basket touches the snow ahead of the boots
          const down = plant * plant * (3 - 2 * plant);
          x = lerp(x, px, plant); y = lerp(y, snowY(px), down * down); z = lerp(z, -0.3, Math.min(1, 1.6 * plant));
        }
        if (pushing) {
          // the pole is as long as it is: on the snow (or just off it, swinging forward) as far behind the hand
          // as the hand's height leaves it. So it stands nearly upright under a high hand, and trails under a low one
          const H = handAt(sd), L = B.pole + 0.06, clear = planted ? 0 : 0.1 * Math.sin(Math.PI * (sp - PUSH) / (1 - PUSH));
          x = H.x + sd * 0.06; y = snowY(x) + clear;
          z = H.z + Math.sqrt(Math.max(0.04, L * L - (H.y - y) * (H.y - y)));
        }
        // leaning into a turn, the inside basket would trail through the snow: keep it over it
        y = Math.max(y, snowY(x) + 0.12 * (1 - Math.max(still, m.plantSide === sd ? plant : 0, pushing ? 1 : 0)));
        return { x, y, z };
      };

      // ---- smoothing ----
      spring(m, 'hipY', flat(hipY, SKI_FLAT.hipY), 13, 0.6, dt);
      spring(m, 'hipX', flat(hipX, 0), 10, 0.65, dt);
      spring(m, 'hipZ', flat(hipZ, SKI_FLAT.hipZ), 10, 0.7, dt);
      spring(m, 'pitch', flat(pitch, SKI_FLAT.pitch), 10, 0.65, dt);
      spring(m, 'yaw', flat(yaw, 0), 9, 0.6, dt);
      spring(m, 'lean', flat(lean, 0), 10, 0.7, dt);
      spring(m, 'head', flat(head, 0), 8, 0.75, dt);
      // (pushing: the arms work, they don't dangle: tighter, so the hands are where the push needs them)
      springV(m, 'hl', hand(-1), pushing ? 22 : 9, pushing ? 0.8 : 0.55, dt);
      springV(m, 'hr', hand(1), pushing ? 22 : 9, pushing ? 0.8 : 0.55, dt);
      // the baskets swing in the upright world, not the leaning body frame: when the skier rolls from
      // edge to edge, the snow plane swings through the body frame faster than a spring could follow
      const upright = (p) => ({ x: p.x * ca + p.y * sa, y: p.y * ca - p.x * sa, z: p.z });
      springV(m, 'pl', upright(tip(-1)), pushing ? 26 : 12, pushing ? 0.9 : 0.7, dt);
      springV(m, 'pr', upright(tip(1)), pushing ? 26 : 12, pushing ? 0.9 : 0.7, dt);
    }
    if (steps > 0) { m.lastHeading = h; m.lastV = { x: v.x, y: v.y, z: v.z }; }
    const ss = m.strideSide, kick = pushing ? Math.sin(Math.PI * m.stride) : 0; // as in the steps above

    // ---- feet: both skis on the snow; wider and tips together in a snowplough ----
    const feet = [-1, 1].map((sd) => {
      let x = sd * skiStance(a, plough, B.stance);              // wider in a snowplough and when carving
      let z = -0.07 * se * sd;                                  // inside ski a little ahead
      let lift = 0;
      if (pushing && sd === ss) { x += sd * 0.16 * kick; z += 0.12 * kick; lift = m.stride > 0.6 ? 0.07 * Math.sin(Math.PI * (m.stride - 0.6) / 0.4) : 0; }
      return { x, y: B.ankleY + snowY(x) + lift, z };
    });
    const skiYaw = [-1, 1].map((sd) => sd * 0.30 * plough - (pushing && sd === ss ? sd * 0.35 * kick : 0));
    const skiRoll = [-1, 1].map((sd) => sd * 0.25 * plough);
    const knees = [-1, 1].map((sd) => ({ x: -sd * 0.5 * plough, y: 0, z: -1 }));

    // back into the skier frame; never below the snow (the springs can overshoot a plant)
    const tips = ['pl', 'pr'].map((k) => {
      const u = vec(m, k); u.y = Math.max(0, u.y);
      return { x: u.x * ca - u.y * sa, y: u.x * sa + u.y * ca, z: u.z };
    });

    return {
      hip: { x: m.hipX, y: m.hipY, z: m.hipZ },
      torsoPitch: m.pitch, torsoYaw: m.yaw, torsoLean: m.lean, headYaw: m.head,
      hands: [vec(m, 'hl'), vec(m, 'hr')],
      feet, skiYaw, skiRoll, knees,
      poleTips: tips,
      // skier.js may plant a basket further ahead to keep the pole full length. Not while pushing, and not standing
      // still: those baskets rest 2 cm over the snow, right where that rule begins, and a spring settling on it
      // threw both poles out ahead and back (63 degrees, the wrists with them) each time it crossed
      poleAhead: !pushing && !m.still && !(m.down > 0.02),
      wristLoose: m.loose,  // 0..1: pushing with the poles, the wrists give (skier-skinned.js)
      down: m.down, downSide: m.side,
      compression: m.comp,
    };
  }
  return { update, reset, settle, body: B };
}
