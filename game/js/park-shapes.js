// Snowpark features as shapes on the ground: kickers and snow ramps built up on top of the base, the pipe
// cut into it, rails and boxes as lines above it. Pure JS, no imports: runs in Node tests. Resort-agnostic:
// the base is any heightAt(x, z) (in the game, the graded ground of the park) and each feature says where it is.
//
// createPark({ base, features }) -> { heightAt(x, z), normalAt(x, z[, out]), probeAt(x, z), rails, features }
//   base(x, z) -> m: the ground the park is built on
//   features: [{ type, x, z, heading_deg, ... }]; heading_deg as in FORMAT.md (0 = north, -z; 90 = east, +x),
//     the way you ride over it (downhill)
//     { type: 'kicker', size: 'S' | 'M' }       x, z = the lip
//     { type: 'pipe', length }                  x, z = top of the full-depth pipe, centreline
//     { type: 'box' | 'flatdown' | 'downrail' } x, z = where the box/rail starts (its snow on-ramp is added before it)
//   heightAt: the snow surface (base, plus kickers and ramps, minus the pipe). Continuous everywhere.
//   probeAt(x, z) -> m: how far ahead the board's take-off check may look here (null = its default)
//   rails: [{ type, width, points: [{ x, y, z }] }]: the top line of each rail/box, world metres
//
// Sizes (the design, 2026-11-27): see KICKERS, PIPE, JIBS. Kicker windows (speed at the lip): S 27-36 km/h,
// M 36-42 km/h (from the game's physics, tasks/todo.md "Snowpark at La Pleta").

const DEG = Math.PI / 180;

export const KICKERS = {
  // lip: angle at the lip; height: lip above the lowest point of the take-off curve; gap: table length;
  // land/landLen: landing angle and its nominal length from the knuckle; width: take-off width
  S: { lip: 22, height: 0.9, gap: 4, land: 27, landLen: 15, width: 5 },
  M: { lip: 27, height: 1.7, gap: 8, land: 30, landLen: 22, width: 6 },
};
export const PIPE = { wall: 3.7, radius: 4.5, flat: 6, dropIn: 12, exit: 25, length: 80 };
export const JIBS = {
  // on-ramp: a snow wedge (length, height) ending `gap` m before the box/rail
  box:      { width: 0.5,  ramp: { length: 1.5, height: 0.3, gap: 0 } },
  flatdown: { width: 0.08, ramp: { length: 2.2, height: 0.45, gap: 0.2 } },
  downrail: { width: 0.08, ramp: { length: 2.0, height: 0.45, gap: 0.2 } },
};
const SIDE = Math.tan(40 * DEG);  // side walls of built snow
const KNUCKLE_R = 3;              // m, rounding of the table's edge into the landing
const LIP_ROLL = 0.4;             // m, rounding of the lip into the table
const BLEND_TAKEOFF = 0;          // m: none where the take-off meets the ground (it is tangent there already, and a
                                  //   blend between two tangent curves would raise a hump that throws the board)
const BLEND_LANDING = 1.5;        // m, ...and where the landing meets it (a soft transition into the run-out)
export const FINE_PROBE = 0.25;   // m, take-off check on park features

// polynomial smooth max / min: equal to max/min when a and b differ by more than k
function smax(a, b, k) {
  if (k <= 0) return Math.max(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const dirOf = (deg) => ({ x: Math.sin(deg * DEG), z: -Math.cos(deg * DEG) });

// local frame of a feature: along = downhill distance from its anchor, across = to the right
function frame(f) {
  const d = dirOf(f.heading_deg || 0);
  const r = { x: -d.z, z: d.x };
  return {
    d, r,
    toLocal: (x, z) => ({ s: (x - f.x) * d.x + (z - f.z) * d.z, a: (x - f.x) * r.x + (z - f.z) * r.z }),
    toWorld: (s, a) => ({ x: f.x + d.x * s + r.x * a, z: f.z + d.z * s + r.z * a }),
  };
}
// base pitch along the riding direction around (x, z), radians (positive = falling)
function pitchAt(base, x, z, d, span = 3) {
  return Math.atan((base(x - d.x * span, z - d.z * span) - base(x + d.x * span, z + d.z * span)) / (2 * span));
}
function bboxOf(fr, s0, s1, half) {
  const c = [fr.toWorld(s0, -half), fr.toWorld(s0, half), fr.toWorld(s1, -half), fr.toWorld(s1, half)];
  return { xmin: Math.min(...c.map((p) => p.x)), xmax: Math.max(...c.map((p) => p.x)),
    zmin: Math.min(...c.map((p) => p.z)), zmax: Math.max(...c.map((p) => p.z)) };
}
const inBox = (b, x, z, m = 0) => x >= b.xmin - m && x <= b.xmax + m && z >= b.zmin - m && z <= b.zmax + m;

// ---------- kicker: take-off curve, table, rounded knuckle, landing ----------
// Profile y(s) relative to the lip (s = 0, y = 0), s downhill. The take-off is a circle of radius R tangent to
// the base where it starts and at `lip` degrees at the lip; the table is level; the landing runs on at `land`
// degrees until it meets the ground (smooth-max blends it into the run-out).
function compileKicker(f, base) {
  const K = KICKERS[f.size];
  if (!K) throw new Error(`park: kicker size ${f.size}?`);
  const fr = frame(f);
  const lip = K.lip * DEG, land = K.land * DEG;
  const R = K.height / (1 - Math.cos(lip));
  // where the curve leaves the base: estimate the pitch a few metres above the lip, then place the lip height
  const p0 = pitchAt(base, f.x - fr.d.x * R * Math.sin(lip), f.z - fr.d.z * R * Math.sin(lip), fr.d);
  const pitch = clamp(p0, -10 * DEG, 40 * DEG);
  const sT = -R * (Math.sin(lip) + Math.sin(pitch));                  // tangent point, along
  const T = fr.toWorld(sT, 0);
  const lipY = base(T.x, T.z) + R * (Math.cos(pitch) - Math.cos(lip)); // lip elevation
  const cs = -R * Math.sin(lip), cy = R * Math.cos(lip);               // take-off circle centre (lip frame)
  const tk = KNUCKLE_R * Math.tan(land / 2);                          // knuckle tangent length
  const kc = K.gap - tk;                                               // knuckle centre, along
  const sLand0 = K.gap + tk * Math.cos(land);
  const sLandEnd = K.gap + K.landLen * Math.cos(land);
  const lowY = cy - R;                                                 // lowest point of the take-off (lip frame)

  const BEHIND = 6;
  // the lip itself is rounded a little (a sharp edge would tilt the board's normal, averaged over a few cm, just
  // before it leaves, and it would leave at a random flatter angle); the board still leaves where the roll starts
  const tl = LIP_ROLL * Math.tan(lip / 2), sRoll = -tl * Math.cos(lip);
  function profile(s) {
    // above the take-off: along the base's tangent, then falling away under it (no edge where the curve starts)
    if (s < sT) return lowY + R - R * Math.cos(pitch) + (sT - s) * Math.tan(pitch) - 0.3 * (sT - s) ** 2;
    if (s <= sRoll) return cy - Math.sqrt(Math.max(0, R * R - (s - cs) * (s - cs)));
    if (s <= tl) return -LIP_ROLL + Math.sqrt(Math.max(0, LIP_ROLL * LIP_ROLL - (s - tl) * (s - tl)));
    if (s <= kc) return 0;
    if (s <= sLand0) return -KNUCKLE_R + Math.sqrt(Math.max(0, KNUCKLE_R * KNUCKLE_R - (s - kc) * (s - kc)));
    return -(s - K.gap) * Math.tan(land);
  }
  function halfWidth(s) {
    if (s <= 0) return K.width / 2;
    if (s <= K.gap) return K.width / 2 + 0.5 * smoothstep(0, 1.5, s);
    return K.width / 2 + 0.5 + 1.5 * smoothstep(K.gap, sLandEnd, s);
  }
  const FADE = 20;                 // m past the landing's end where any fill left fades back into the ground
  const sMax = sLandEnd + FADE;
  const bbox = bboxOf(fr, sT - BEHIND, sMax, K.width / 2 + 2 + 12);
  return {
    type: 'kicker', f, bbox, fine: bboxOf(fr, sT - 1, sLandEnd + 6, K.width / 2 + 6),
    geometry: { R, pitch, sT, lipY, lowY: lipY + lowY, sLandEnd, lip: fr.toWorld(0, 0), dir: fr.d },
    apply(x, z, h) {
      if (!inBox(bbox, x, z)) return h;
      const { s, a } = fr.toLocal(x, z);
      if (s < sT - BEHIND || s > sMax) return h;
      let y = lipY + profile(s) - SIDE * Math.max(0, Math.abs(a) - halfWidth(s));
      if (s > sLandEnd) y += (h - BLEND_LANDING - 0.5 - y) * smoothstep(sLandEnd, sMax, s);
      if (y < h - BLEND_LANDING) return h;
      const k = s <= 0 ? BLEND_TAKEOFF : BLEND_TAKEOFF + (BLEND_LANDING - BLEND_TAKEOFF) * smoothstep(0, K.gap, s);
      return smax(h, y, k);
    },
  };
}

// ---------- snow on-ramp for a jib: a wedge up to `height`, then a steep back face ----------
function compileRamp(f, base, R) {
  const fr = frame(f);
  const s1 = -R.gap, s0 = s1 - R.length;          // ramp from s0 (flush) to s1 (top)
  const back = R.height / Math.tan(60 * DEG);
  const hw = 1.2;
  const bbox = bboxOf(fr, s0 - 0.5, s1 + back + 0.5, hw + 2);
  const K = 0.06;
  // height over the base; keeps falling past the wedge's ends and sides, so the blend has no edge
  function rise(s, a) {
    const r = s <= s1 ? R.height * (s - s0) / R.length : R.height - (s - s1) * Math.tan(60 * DEG);
    return r - SIDE * Math.max(0, Math.abs(a) - hw);
  }
  return {
    type: 'ramp', f, bbox, fine: bbox,
    apply(x, z, h) {
      if (!inBox(bbox, x, z)) return h;
      const { s, a } = fr.toLocal(x, z);
      const y = base(x, z) + rise(s, a);
      if (y <= h - K) return h;
      return smax(h, y, K);
    },
  };
}

// ---------- rails and boxes: the top line, relative to the base where it stands ----------
// box: 6 m, 30 cm over the snow, parallel to the slope. flatdown: starts 50 cm up, 3 m level, then 4 m down
// 8° steeper than the slope. downrail: 8 m, starts 70 cm up, 2° steeper than the slope (ends ~40 cm up).
function compileRail(f, base) {
  const fr = frame(f);
  const J = JIBS[f.type];
  const pitch = pitchAt(base, f.x + fr.d.x * 3, f.z + fr.d.z * 3, fr.d, 3);
  const at = (s, y) => { const p = fr.toWorld(s, 0); return { x: p.x, y, z: p.z }; };
  const b0 = base(f.x, f.z);
  let points;
  if (f.type === 'box') {
    points = [];
    for (let s = 0; s <= 6 + 1e-9; s += 1) { const p = fr.toWorld(s, 0); points.push({ x: p.x, y: base(p.x, p.z) + 0.3, z: p.z }); }
  } else if (f.type === 'flatdown') {
    const y0 = b0 + 0.5, a = pitch + 8 * DEG;
    points = [at(0, y0), at(3, y0), at(3 + 4 * Math.cos(a), y0 - 4 * Math.sin(a))];
  } else if (f.type === 'downrail') {
    const y0 = b0 + 0.7, a = pitch + 2 * DEG;
    points = [at(0, y0), at(8 * Math.cos(a), y0 - 8 * Math.sin(a))];
  } else throw new Error(`park: rail type ${f.type}?`);
  // the on-ramp's top meets the start: flush for the box
  const ramp = { ...J.ramp };
  if (f.type === 'box') ramp.height = points[0].y - b0;
  return { rail: { type: f.type, width: J.width, points }, ramp: compileRamp(f, base, ramp),
    fine: bboxOf(fr, -4, 10, 3) };
}

// ---------- pipe: a U cut into the base, drop-in at the top, opening out at the bottom ----------
function compilePipe(f, base) {
  const P = { ...PIPE, ...(f.length ? { length: f.length } : {}) };
  const fr = frame(f);
  const half = P.flat / 2 + P.radius;   // the wall's circle reaches vertical here (clipped at the deck)
  const sMin = -P.dropIn, sMax = P.length + P.exit;
  const bbox = bboxOf(fr, sMin - 1, sMax + 1, half + 1);
  const depthAt = (s) => P.wall * (s < 0 ? smoothstep(-P.dropIn, 0, s) : 1 - smoothstep(P.length, P.length + P.exit, s));
  function wall(a) {   // height of the pipe surface over its floor, |a| from the centreline
    const t = Math.abs(a) - P.flat / 2;
    if (t <= 0) return 0;
    if (t >= P.radius) return Infinity;
    return P.radius - Math.sqrt(P.radius * P.radius - t * t);
  }
  return {
    type: 'pipe', f, bbox, fine: bbox,
    geometry: { half, P, dir: fr.d, copingHalf: P.flat / 2 + Math.sqrt(P.radius * P.radius - (P.radius - P.wall) ** 2) },
    apply(x, z, h) {
      if (!inBox(bbox, x, z)) return h;
      const { s, a } = fr.toLocal(x, z);
      if (s < sMin || s > sMax || Math.abs(a) >= half) return h;
      const c = fr.toWorld(s, 0);
      const bc = base(c.x, c.z);
      // the flat is level across; the walls follow the ground beside them, so on a cross-slope each
      // coping still meets its own deck
      // (the levelling fades with the depth, so the drop-in and the exit start exactly on the ground)
      const b = base(x, z), depth = depthAt(s);
      const level = (bc - b) * (1 - smoothstep(P.flat / 2, half, Math.abs(a))) * (depth / P.wall);
      return Math.min(h, b + level - depth + wall(a));
    },
  };
}

export function createPark({ base, features = [] }) {
  if (typeof base !== 'function') throw new Error('createPark: base(x, z) is required');
  const pipes = [], built = [], rails = [], fine = [];
  for (const f of features) {
    if (f.type === 'kicker') { const k = compileKicker(f, base); built.push(k); fine.push(k.fine); }
    else if (f.type === 'pipe') { const p = compilePipe(f, base); pipes.push(p); fine.push(p.fine); }
    else if (JIBS[f.type]) { const r = compileRail(f, base); rails.push(r.rail); built.push(r.ramp); fine.push(r.fine); }
    else throw new Error(`createPark: unknown feature type ${f.type}`);
  }
  function heightAt(x, z) {
    let h = base(x, z);
    for (const p of pipes) h = p.apply(x, z, h);
    for (const b of built) h = b.apply(x, z, h);
    return h;
  }
  const E = 0.01; // m: close enough to see a lip as it is (a lip has a 40 cm roll)
  function normalAt(x, z, out = { x: 0, y: 1, z: 0 }) {
    const hx = (heightAt(x + E, z) - heightAt(x - E, z)) / (2 * E);
    const hz = (heightAt(x, z + E) - heightAt(x, z - E)) / (2 * E);
    const l = Math.sqrt(hx * hx + 1 + hz * hz);
    out.x = -hx / l; out.y = 1 / l; out.z = -hz / l;
    return out;
  }
  function probeAt(x, z) {
    for (const b of fine) if (inBox(b, x, z)) return FINE_PROBE;
    return null;
  }
  return { heightAt, normalAt, probeAt, rails, features: [...pipes, ...built] };
}
