// How the people on the pistes hold themselves, frame by frame: knees, upper body, hands, pole tips.
// Pure JS, no imports (runs in Node tests). people.js turns this into matrices.
//
// Frames (the person's own, metres, before their build's scale):
//   body: on the snow between the boots, +y up, +z the way the body faces, +x its left
//         (a skier faces ahead; a boarder's body is turned sideways, its nose to +x * stance)
//   torso: at the hip joint, leaning forward; shoulders at SHOULDER (x = +-SHOULDER[0])
//
// createPoser() -> { pose(p, dt) -> pose, forget(ids) }
//   p: a person from piste-people.js (id, kind, style, stance, v, lean, crouch, plough, leanMax)
//   pose: { lead: [left, right] (m the foot is ahead), twist, roll (torso, rad), hands: [[x,y,z] left, right]
//           (torso frame), tips: [[x,y,z] left, right] (body frame, ski pole tips), plant: 0..1 }

export const SHOULDER = [0.2, 0.52, 0];
export const UPPER = 0.27, FORE = 0.26; // arm bones, m

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (dt, tau) => 1 - Math.exp(-dt / tau);
const PLANT = 0.55; // s: reach, plant, lift

// a pole plant's swing: up fast to the plant (~0.15 s), back down over the rest
function plantCurve(t) {
  if (t <= 0 || t >= PLANT) return 0;
  const a = 0.15;
  if (t < a) { const u = t / a; return u * u * (3 - 2 * u); }
  const u = (t - a) / (PLANT - a);
  return 1 - u * u * (3 - 2 * u);
}

export function createPoser() {
  const state = new Map(); // id -> { edge, t, side, sway }

  function pose(p, dt) {
    let s = state.get(p.id);
    if (!s) { s = { edge: Math.sign(p.lean) || 1, t: [PLANT, PLANT], side: 1, sway: (p.id * 0.618) % 1 * 6.28, twist: 0, roll: 0 }; state.set(p.id, s); }
    s.t[0] += dt; s.t[1] += dt;
    s.sway += dt * (0.9 + 0.4 * ((p.id * 0.37) % 1));
    const board = p.kind === 'board';
    const L = p.leanMax || 0.5;
    const k = clamp(p.lean / L, -1, 1); // -1..1: how hard into a left (-) / right (+) turn
    // edge change (with a little hysteresis): a skier plants the pole on the new turn's inside
    const th = 0.25 * L;
    if ((s.edge > 0 && p.lean < -th) || (s.edge < 0 && p.lean > th)) {
      s.edge = -s.edge;
      if (!board && !(p.plough > 0.5) && p.v > 3) {
        s.side = s.edge > 0 ? -1 : 1; // right turn: the right (-x) pole
        const i = s.side === 1 ? 0 : 1;
        if (s.t[i] >= PLANT) s.t[i] = 0; // each pole finishes its swing before the next
      }
    }
    const still = board || p.plough > 0.5;
    const ws = [still ? 0 : plantCurve(s.t[0]), still ? 0 : plantCurve(s.t[1])];

    // legs: the inside foot leads through a skier's turn (so that knee bends more; people.js solves the
    // legs from hip to ankle)
    const inside = k > 0 ? -1 : 1; // right turn: the right leg (-x) is inside
    const lead = [1, -1].map((side) => (board || p.plough > 0.5 ? 0 : (side === inside ? 0.09 : -0.02) * Math.abs(k)));

    // upper body: skiers keep the chest down the hill while the skis turn under them (counter) and stay
    // more upright than the legs (angulation); boarders' shoulders follow the turn a little
    const twistTo = board ? 0.12 * k * p.stance : 0.45 * p.lean;
    const rollTo = board ? -0.2 * p.lean : -0.45 * p.lean;
    s.twist += (twistTo - s.twist) * ease(dt, 0.15);
    s.roll += (rollTo - s.roll) * ease(dt, 0.15);

    // hands (torso frame) and pole tips (body frame), [left (+x), right (-x)]
    const hands = [], tips = [];
    const sway = Math.sin(s.sway);
    for (const side of [1, -1]) {
      if (board) {
        // arms out for balance: the front one (towards the nose) leads, higher; the back one low and out.
        // Toe side (leaning towards where the body faces) reach forward; heel side lift a little
        const front = side === p.stance;
        const toe = clamp(k * p.stance, -1, 1); // + toe side, - heel side (regular faces its right)
        hands.push(front
          ? [side * (0.4 + 0.03 * sway), 0.1 + 0.08 * Math.max(0, -toe) + 0.03 * sway, 0.2 + 0.1 * Math.max(0, toe)]
          : [side * (0.34 - 0.02 * sway), 0.0 + 0.05 * Math.max(0, -toe), 0.1 + 0.08 * Math.max(0, toe)]);
        tips.push(null);
        continue;
      }
      const plough = p.plough > 0.5;
      const pw = ws[side === 1 ? 0 : 1];
      // skiers: fists in front, a little wider on a snowplough; the planting hand reaches forward and down
      const base = plough ? [side * 0.29, 0.22, 0.3] : [side * 0.23, 0.21, 0.34];
      hands.push([base[0] - side * 0.03 * pw, base[1] - 0.05 * pw, base[2] + 0.14 * pw]);
      // pole tip: just off the snow behind and outside the boot; planting, down in the snow by the boot
      const rest = plough ? [side * 0.42, 0.1, -0.3] : [side * 0.34, 0.12, -0.42];
      const plant = [side * 0.3, 0.0, 0.32];
      tips.push(rest.map((r, i) => r + (plant[i] - r) * pw));
    }
    return { lead, twist: s.twist, roll: s.roll, hands, tips, plant: Math.max(ws[0], ws[1]), plantSide: ws[0] >= ws[1] ? 1 : -1 };
  }

  function forget(alive) { for (const id of state.keys()) if (!alive.has(id)) state.delete(id); }

  return { pose, forget, get size() { return state.size; } };
}

// Elbow for a two-bone arm from shoulder S to hand H (bones UPPER, FORE), bending towards `hint`.
// If the hand is out of reach it is pulled in along the line. Returns { elbow, hand } ([x, y, z]).
export function armIK(S, H, hint, U = UPPER, F = FORE) {
  let dx = H[0] - S[0], dy = H[1] - S[1], dz = H[2] - S[2];
  let d = Math.hypot(dx, dy, dz) || 1e-6;
  dx /= d; dy /= d; dz /= d;
  d = clamp(d, Math.abs(U - F) + 1e-3, U + F - 1e-3);
  const hand = [S[0] + dx * d, S[1] + dy * d, S[2] + dz * d];
  const along = (U * U - F * F + d * d) / (2 * d), h = Math.sqrt(Math.max(0, U * U - along * along));
  // hint's part across the shoulder-hand line
  const hd = hint[0] * dx + hint[1] * dy + hint[2] * dz;
  let nx = hint[0] - hd * dx, ny = hint[1] - hd * dy, nz = hint[2] - hd * dz;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  return { elbow: [S[0] + dx * along + nx * h, S[1] + dy * along + ny * h, S[2] + dz * along + nz * h], hand };
}
