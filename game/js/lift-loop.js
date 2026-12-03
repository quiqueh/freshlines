// A chairlift as a closed loop: up the right-hand cable, round the top station's wheel, down the
// left-hand cable, round the bottom wheel. Where every chair is at a given time, and who sits on it.
// Pure JS, no imports: runs in Node tests. Resort-agnostic.
//
// createLiftLoop(sup, { arm, sag, spacing, speed, seed, detach }) -> {
//   length                      m, the whole loop
//   count                       number of chairs (evenly spaced, about `spacing` apart; detachable: `spacing`
//                               apart on the open cable, closer in the stations)
//   period                      s, once round the loop
//   speedAt(s)                  m/s at loop distance s
//   upEnd, downStart, downEnd   loop distances: top of the up cable, start and end of the down cable
//   at(s, out?)                 point at loop distance s: { x, y, z, yaw, leg } (leg: up | top | down | bottom)
//   chair(i, t, out?, swing?)   chair i at time t (s): at(...) plus { s, lap, pitch, roll }
//                               pitch/roll (rad): the chair swinging under its grip; swing = false skips it
//                               (0, 0: far chairs) and swing(out, i, t) adds it later
//   riders(i, lap, s)           who sits on chair i on that lap at loop distance s:
//                               [{ seat, kind: 'ski' | 'board', jacket, pants, helmet, gear, // colour indices
//                                  h, w,       // build: height and width factors (~0.92..1.08)
//                                  look }]     // 0..1, phase of where they look (chairs.js turns the head)
//   bar(s, occupied)            safety bar: 1 = down (people on), 0 = up; lowered just after boarding,
//                               raised just before getting off
// }
// sup: cable attach points bottom -> top ({ x, y, z }: stations and towers at cable height).
// yaw: rotation about y turning +z towards the travel direction (the chair faces where it goes).
// Loop distance 0 = leaving the bottom wheel on the up cable (where people get on).
// detach { slow, ramp } (a detachable lift, the gondola): `speed` on the cable, easing down to `slow` over the
// last `ramp` m before each wheel, round the wheel at `slow`, and up to speed again over `ramp` m after it.
// Every chair (cabin) goes the same way round, a fixed time after the one before: on the cable they are
// `spacing` apart, in the stations they close up, as on the real thing. Without it: `speed` all the way round.

export const SEATS = 3;
export const COLOURS = { jacket: 10, pants: 6, helmet: 4, gear: 6 }; // palette sizes (lifts.js has the colours)

function rng32(a) { // mulberry32
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createLiftLoop(sup, { arm = 2.6, sag = 0.012, spacing = 40, speed = 2.3, seed = 1, segs = 8, detach = null } = {}) {
  const a = sup[0], b = sup[sup.length - 1];
  const L0 = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  const dir = { x: (b.x - a.x) / L0, z: (b.z - a.z) / L0 };
  const side = { x: dir.z, z: -dir.x }; // right of the way up (the up cable)

  // the loop as a fine polyline, with cumulative length
  const P = [], kicks = []; // kicks: polyline indices where the chair gets a jolt (towers, wheels)
  const push = (x, y, z) => P.push({ x, y, z });
  const strand = (pts, off) => {
    const line = pts.map((t) => ({ x: t.x + side.x * off, y: t.y, z: t.z + side.z * off }));
    for (let i = 1; i < line.length; i++) {
      const p = line[i - 1], q = line[i], L = Math.hypot(q.x - p.x, q.z - p.z);
      for (let k = i === 1 ? 0 : 1; k <= segs; k++) {
        const t = k / segs;
        push(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t - 4 * sag * L * t * (1 - t), p.z + (q.z - p.z) * t);
      }
      if (i < line.length - 1) kicks.push(P.length - 1); // over a tower's sheaves
    }
  };
  // half a turn round a station wheel, from the +side (or -side) cable to the other, bulging along `out`
  const wheel = (c, fromSide, out, n = 12) => {
    for (let k = 1; k < n; k++) {
      const th = Math.PI * (k / n), cs = Math.cos(th) * fromSide, sn = Math.sin(th);
      push(c.x + (side.x * cs + out.x * sn) * arm, c.y, c.z + (side.z * cs + out.z * sn) * arm);
    }
  };
  strand(sup, arm);
  const iUpEnd = P.length - 1;
  kicks.push(iUpEnd);
  wheel(b, 1, dir);
  const iDownStart = P.length;
  strand([...sup].reverse(), -arm);
  const iDownEnd = P.length - 1;
  kicks.push(iDownEnd);
  wheel(a, -1, { x: -dir.x, z: -dir.z });
  push(P[0].x, P[0].y, P[0].z); // close

  const cum = [0];
  for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y, P[i].z - P[i - 1].z));
  const length = cum[cum.length - 1];
  const upEnd = cum[iUpEnd], downStart = cum[iDownStart], downEnd = cum[iDownEnd];
  // speed round the loop; detachable: slow through the stations (the wheels), eased in and out over `ramp`
  const smooth = (e0, e1, x) => { const u = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return u * u * (3 - 2 * u); };
  function speedAt(s) {
    if (!detach) return speed;
    s = ((s % length) + length) % length;
    // distance to the nearer station (0 inside one): the top wheel [upEnd, downStart], the bottom [downEnd, length]
    const dTop = s < upEnd ? upEnd - s : s > downStart ? s - downStart : 0;
    const dBot = s > downEnd ? 0 : Math.min(s, downEnd - s);
    return detach.slow + (speed - detach.slow) * smooth(0, detach.ramp, Math.min(dTop, dBot));
  }
  // time table: T[k] = seconds from loop distance 0 to k * DS (detachable only)
  const DS = 0.25, T = [];
  let period = length / speed;
  if (detach) {
    T.push(0);
    const n = Math.ceil(length / DS);
    for (let k = 1; k <= n; k++) { const a = (k - 1) * DS, b = Math.min(k * DS, length); T.push(T[k - 1] + (b - a) / speedAt((a + b) / 2)); }
    period = T[n];
  }
  const count = detach ? Math.max(2, Math.round(speed * period / spacing)) : Math.max(2, Math.round(length / spacing));
  const gap = detach ? speed * period / count : length / count; // on the open cable
  // loop distance reached `tau` s after leaving distance 0 (0 <= tau < period)
  function sAtTime(tau) {
    let lo = 0, hi = T.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= tau) lo = m; else hi = m; }
    return Math.min(length, (lo + (tau - T[lo]) / ((T[hi] - T[lo]) || 1)) * DS);
  }
  const kickS = [0, ...kicks.map((k) => cum[k])].sort((x, y) => x - y);

  function at(s, out = {}) {
    s = ((s % length) + length) % length;
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
    const p = P[lo], q = P[hi], f = (s - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
    out.x = p.x + (q.x - p.x) * f; out.y = p.y + (q.y - p.y) * f; out.z = p.z + (q.z - p.z) * f;
    out.yaw = Math.atan2(q.x - p.x, q.z - p.z);
    out.leg = s <= upEnd ? 'up' : s < downStart ? 'top' : s <= downEnd ? 'down' : 'bottom';
    return out;
  }

  // Swing: a chair hangs ~2 m under its grip, a pendulum of ~3 s. Round a wheel it leans out (centripetal);
  // over a tower's sheaves or onto a wheel it gets a small jolt that rocks it fore and aft and dies away;
  // the rest of the time a faint sway (wind). Small angles, calm.
  const G = 9.81, PERIOD = 3.0, KICK = 0.07, KICK_DECAY = 20, SWAY = 0.012;
  const tmp = {};
  const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));
  function chair(i, t, out = {}, withSwing = true) {
    if (detach) {
      // a fixed time behind the one before; chair 0 leaves the bottom wheel at t = 0
      const tt = t + i * period / count, lap = Math.floor(tt / period);
      out.s = sAtTime(tt - lap * period);
      at(out.s, out);
      out.lap = lap;
    } else {
      const d = i * gap + speed * t;
      at(d, out);
      out.s = ((d % length) + length) % length;
      out.lap = Math.floor(d / length);
    }
    out.pitch = out.roll = 0;
    return withSwing ? swing(out, i, t) : out;
  }
  function swing(out, i, t) {
    const s = out.s;
    // lean out on a curve: turn rate from the headings of two 1.5 m chords either side (smooth on the
    // wheel's short straight pieces)
    at(s - 1.5, tmp); const x0 = tmp.x, z0 = tmp.z;
    at(s + 1.5, tmp);
    const h1 = Math.atan2(out.x - x0, out.z - z0), h2 = Math.atan2(tmp.x - out.x, tmp.z - out.z);
    const turn = wrap(h2 - h1) / 1.5;                       // rad per m; + = turning towards the chair's +x
    const v = speedAt(s);
    out.roll = -Math.atan(v * v * turn / G) + SWAY * Math.sin(1.3 * t + i * 2.3); // swings out: bottom to -x
    // fore-aft rocking after the last jolt
    let lo = 0, hi = kickS.length - 1;
    while (hi > lo) { const m = (lo + hi + 1) >> 1; if (kickS[m] <= s) lo = m; else hi = m - 1; }
    const since = s - kickS[lo];
    out.pitch = KICK * Math.exp(-since / KICK_DECAY) * Math.sin((2 * Math.PI * since) / (v * PERIOD)) + SWAY * Math.sin(1.9 * t + i * 1.7);
    return out;
  }

  // People get on at the bottom (loop distance 0) and off halfway round the top wheel; a few ride
  // down, getting on there and off halfway round the bottom wheel. `lap` changes at distance 0.
  const midTop = (upEnd + downStart) / 2, midBottom = (downEnd + length) / 2;
  const cache = new Map();
  function riders(i, lap, s) {
    if (s >= midBottom) return [];
    const goingUp = s < midTop;
    const key = `${i}|${lap}|${goingUp ? 1 : 0}`;
    let r = cache.get(key);
    if (r) return r;
    const rnd = rng32((seed * 73856093) ^ (i * 19349663) ^ (lap * 83492791) ^ (goingUp ? 0 : 0x5bd1e995));
    let n = 0;
    if (goingUp) { if (rnd() < 0.6) { const u = rnd(); n = u < 0.45 ? 1 : u < 0.8 ? 2 : 3; } }
    else if (rnd() < 0.06) n = 1;
    const seats = [0, 1, 2];
    for (let k = seats.length - 1; k > 0; k--) { const j = Math.floor(rnd() * (k + 1)); [seats[k], seats[j]] = [seats[j], seats[k]]; }
    r = seats.slice(0, n).sort().map((seat) => ({
      seat, kind: rnd() < 0.55 ? 'ski' : 'board',
      jacket: Math.floor(rnd() * COLOURS.jacket), pants: Math.floor(rnd() * COLOURS.pants),
      helmet: Math.floor(rnd() * COLOURS.helmet), gear: Math.floor(rnd() * COLOURS.gear),
      h: 0.92 + 0.16 * rnd(), w: 0.92 + 0.18 * rnd(), look: rnd(),
    }));
    if (cache.size > 4096) cache.clear();
    cache.set(key, r);
    return r;
  }

  function bar(s, occupied) {
    if (!occupied) return 0;
    const fromOn = s < midTop ? s : s - midTop, toOff = s < midTop ? midTop - s : midBottom - s;
    return smooth(1, 7, fromOn) * smooth(1, 9, toOff);
  }

  return { length, count, gap, period, speedAt, upEnd, downStart, downEnd, midTop, midBottom, at, chair, swing, riders, bar };
}
