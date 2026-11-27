// Skier posture from the ski physics state (skis.js). Pure JS, no imports: runs in Node tests.
// Units: metres, radians. Uses the same damped springs as the snowboarder (rider-pose.js).
//
// Skier frame (skier.js): origin on the snow between the boots, -z = ski tips, +x = right, +y = up,
// already rolled onto the edge (edgeAngle + = tipped right, turning right; the whole skier leans in).
//
// createSkierPoser() -> { update(state, dt) -> pose }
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
//     poleAhead            true: a basket on the snow may be planted further ahead (skier.js); not while pushing
//     compression          landing squat (m)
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
const PLANT = 0.45;   // s a pole plant lasts
const STRIDE = 0.7;   // s per skating step (skis.js pushPeriod)

// opts (skier.js): { jump: the ollie's load shows and the pop springs the legs open }
export function createSkierPoser(body = SKI_BODY, opts = {}) {
  const B = { ...body };
  const O = { jump: false, ...opts };
  const m = {
    hipY: B.hipStand, hipX: 0, hipZ: 0.06, pitch: 0.25, yaw: 0, lean: 0, head: 0,
    comp: 0, compV: 0, wasAir: false, lastVn: 0, yawRate: 0, lastHeading: null, lastV: null, aN: 0,
    activity: 0, t: 0, lastSide: 0, plantSide: 0, plantT: PLANT, stride: 0, strideSide: 1,
  };
  for (const [k, v] of [['hl', { x: -0.22, y: -0.42, z: -0.3 }], ['hr', { x: 0.22, y: -0.42, z: -0.3 }],
    ['pl', { x: -0.42, y: 0.25, z: 0.45 }], ['pr', { x: 0.42, y: 0.25, z: 0.45 }]]) {
    for (const c of ['x', 'y', 'z']) m[k + c] = v[c];
  }

  function update(s, dt) {
    dt = clamp(dt, 0, 0.1);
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
    const skid = !air && speed > 2 ? clamp(((s.slip || 0) - 0.25) / 0.6, 0, 1) : 0;
    const v = s.velocity || { x: 0, y: 0, z: 0 }, n = s.normal || { x: 0, y: 1, z: 0 };
    const h = s.heading ?? 0;
    // where you're going, relative to the ski tips (+ = to the right of them)
    const rel = speed > 1 ? wrap(Math.atan2(v.x, -v.z) - h) : 0;

    // ---- landing squat, bumps, turn rate (as the snowboarder) ----
    const vn = v.x * n.x + v.y * n.y + v.z * n.z;
    if (m.wasAir && !air) m.compV += clamp(-m.lastVn, 0, 8) * 0.32;
    m.wasAir = air; m.lastVn = vn;
    m.compV += (-60 * m.comp - 12 * m.compV) * dt;
    m.comp = clamp(m.comp + m.compV * dt, 0, 0.3);
    if (m.lastHeading !== null && dt > 0) m.yawRate = follow(m.yawRate, wrap(h - m.lastHeading) / dt, 12, dt);
    m.lastHeading = h;
    const turn = clamp(m.yawRate / 1.5, -1, 1);
    if (m.lastV && dt > 0 && !air) {
      const ax = (v.x - m.lastV.x) / dt, ay = (v.y - m.lastV.y) / dt, az = (v.z - m.lastV.z) / dt;
      m.aN = follow(m.aN, clamp(ax * n.x + ay * n.y + az * n.z, -25, 40), 25, dt);
    } else m.aN = follow(m.aN, 0, 10, dt);
    m.lastV = { x: v.x, y: v.y, z: v.z };
    const bump = clamp(m.aN / 9.81, -0.8, 2);
    m.activity = follow(m.activity, e, 1.5, dt);
    m.t += dt;
    const still = !pushing && !air && speed < 1 ? 1 : 0;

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
    // ...with a double-pole push each step: the poles plant beside the boots with the hands forward, the
    // hands drive down and back past the hips while the baskets stay in the snow (sliding back as you glide
    // on), then swing forward again just off the snow. The poles always point down and back
    const sp = m.stride, planted = sp < 0.55;
    const drive = pushing ? (planted ? smooth(0, 0.55, sp) : 1 - smooth(0.55, 1, sp)) : 0; // hands: 0 forward .. 1 back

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
    if (pushing) hipY -= 0.05;
    hipY -= m.comp;
    // hips to the inside of the turn (angulation); over the gliding ski when skating
    const hipX = 0.16 * se + (pushing ? -0.08 * ss * kick : 0);
    const hipZ = 0.05 + 0.12 * crouch + 0.05 * skid;
    const pitch = 0.22 + 1.05 * crouch + 0.70 * e * (1 - crouch) + 0.15 * skid + (air ? 0.1 : 0) + (pushing ? 0.15 + 0.3 * drive : 0);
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
      if (pushing) { x = sd * 0.24; y = lerp(-0.28, -0.58, drive); z = lerp(-0.40, 0.12, drive); } // pole push
      return { x, y, z };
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
        x = sd * 0.32;
        z = planted ? lerp(-0.05, 0.45, sp / 0.55) : lerp(0.45, -0.05, smooth(0.55, 1, sp));
        y = snowY(x) + (planted ? 0 : 0.15 * Math.sin(Math.PI * (sp - 0.55) / 0.45));
      }
      // leaning into a turn, the inside basket would trail through the snow: keep it over it
      y = Math.max(y, snowY(x) + 0.12 * (1 - Math.max(still, m.plantSide === sd ? plant : 0, pushing ? 1 : 0)));
      return { x, y, z };
    };

    // ---- smoothing ----
    spring(m, 'hipY', hipY, 13, 0.6, dt);
    spring(m, 'hipX', hipX, 10, 0.65, dt);
    spring(m, 'hipZ', hipZ, 10, 0.7, dt);
    spring(m, 'pitch', pitch, 10, 0.65, dt);
    spring(m, 'yaw', yaw, 9, 0.6, dt);
    spring(m, 'lean', lean, 10, 0.7, dt);
    spring(m, 'head', head, 8, 0.75, dt);
    springV(m, 'hl', hand(-1), 9, 0.55, dt);
    springV(m, 'hr', hand(1), 9, 0.55, dt);
    // the baskets swing in the upright world, not the leaning body frame: when the skier rolls from
    // edge to edge, the snow plane swings through the body frame faster than a spring could follow
    const upright = (p) => ({ x: p.x * ca + p.y * sa, y: p.y * ca - p.x * sa, z: p.z });
    springV(m, 'pl', upright(tip(-1)), 12, 0.7, dt);
    springV(m, 'pr', upright(tip(1)), 12, 0.7, dt);

    // ---- feet: both skis on the snow; wider and tips together in a snowplough ----
    const feet = [-1, 1].map((sd) => {
      let x = sd * (B.stance + 0.11 * plough + 0.07 * e);  // wider when carving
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
      poleAhead: !pushing,  // skier.js may plant a basket further ahead to keep the pole full length (not while pushing)
      compression: m.comp,
    };
  }
  return { update, body: B };
}
