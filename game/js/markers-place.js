// Where piste marker poles and lift parts stand. Pure JS, no imports: runs in Node tests.
// Resort-agnostic: everything comes from the package (pistes.json, lifts.json, the piste mask).
//
// placePoles(pistes, { heightAt, pisteAt }, options) -> [{ x, y, z, difficulty, side, piste }]
//   Poles mark the outer edges of the groomed snow, as on a real mountain: every `spacing` metres
//   along each marked piste's centreline, walk out sideways until the piste mask drops below 0.5 and
//   stand a pole there. Where pistes run side by side or cross, the mask is one wide groomed area
//   (the pipeline joins narrow gaps), so the walk goes on to its outer edge; if there's no edge
//   within `maxHalfWidth` (a wide open slope) that side gets no pole from this piste (a piste nearer
//   that edge marks it). A pole within `minGap` of one already standing is left out, so pistes that
//   share an edge don't double it. Where the centreline isn't on the mask (outside the data area)
//   the pole goes `fallbackHalfWidth` out.
// liftSupports(lift, heightAt) -> { stations: [bottom, top], towers: [...], dir }  (see below)

export const POLE_DEFAULTS = {
  spacing: 30,             // m along the centreline
  fallbackHalfWidth: 15,   // m, when the centreline isn't on the mask
  maxHalfWidth: 150,       // m, search limit sideways; no edge within it -> no pole that side
  step: 1,                 // m, search step
  minGap: 15,              // m, no two poles closer than this (pistes sharing an edge)
};

// OSM piste:difficulty -> pole colour family; freeride routes are not marked
export const MARKED = { novice: 'green', easy: 'blue', intermediate: 'red', advanced: 'black', expert: 'black' };

export function placePoles(pistes, { heightAt, pisteAt }, options = {}) {
  const o = { ...POLE_DEFAULTS, ...options };
  const poles = [];
  // spatial hash for the minGap check
  const cell = o.minGap || 1, grid = new Map();
  const key = (i, j) => i * 73856093 ^ j * 19349663;
  const crowded = (x, z) => {
    if (!o.minGap) return false;
    const i0 = Math.floor(x / cell), j0 = Math.floor(z / cell);
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) {
      for (const q of grid.get(key(i, j)) || []) if (Math.hypot(q.x - x, q.z - z) < o.minGap) return true;
    }
    return false;
  };
  const add = (pole) => {
    poles.push(pole);
    const k = key(Math.floor(pole.x / cell), Math.floor(pole.z / cell));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(pole);
  };
  for (const p of pistes) {
    if (!MARKED[p.difficulty]) continue;
    const pts = p.points;
    let carry = o.spacing / 2; // first pair half a spacing in
    for (let i = 1; i < pts.length; i++) {
      const ax = pts[i - 1][0], az = pts[i - 1][2], bx = pts[i][0], bz = pts[i][2];
      const L = Math.hypot(bx - ax, bz - az);
      if (L < 1e-6) continue;
      const tx = (bx - ax) / L, tz = (bz - az) / L;
      // right of the direction of travel (pistes run top -> bottom), in x-east / z-south
      const rx = -tz, rz = tx;
      for (let d = carry; d <= L; d += o.spacing) {
        const cx = ax + tx * d, cz = az + tz * d;
        const onPiste = pisteAt(cx, cz) >= 0.5;
        for (const side of [1, -1]) {
          let w = onPiste ? null : o.fallbackHalfWidth;
          if (onPiste) {
            for (let s = o.step; s <= o.maxHalfWidth; s += o.step) {
              if (pisteAt(cx + rx * side * s, cz + rz * side * s) < 0.5) { w = s - o.step / 2; break; }
            }
          }
          if (w === null) continue; // open slope: no edge this side
          const x = cx + rx * side * w, z = cz + rz * side * w;
          if (crowded(x, z)) continue;
          add({ x, y: heightAt(x, z), z, difficulty: p.difficulty, colour: MARKED[p.difficulty], side, piste: p.osm_id });
        }
      }
      carry = (carry - L) % o.spacing;
      if (carry < 0) carry += o.spacing;
    }
  }
  return poles;
}

// A detachable gondola (La Molina's: 8 seats, 2,000 an hour -> a cabin every 14.4 s, 72 m apart at 5 m/s).
// towerH / stationH: cable height on the towers and at the stations (there the cabin floor is ~0.6 m up, at the
// platform). slow, ramp: walking pace round the wheel, eased over `ramp` m of cable before and after it.
// join: two gondolas meeting end to end (a middle station) put their wheels this far either side of the point.
// Station (m, along the line from its wheel): `back` towards the line (the whole slowing stretch under the roof),
// `front` beyond the wheel (round it); `wid` across; `roof` up to the roof's underside.
export const GONDOLA = {
  towerH: 14, stationH: 4.4, arm: 2.9, sag: 0.012, spacing: 72, speed: 5, slow: 0.35, ramp: 14, join: 9,
  back: 17, front: 5.4, wid: 11.1, roof: 6.4, platform: 0.4,
};

// The lifts as they are drawn and stood on: gondolas meeting end to end (one OSM way up to a middle station,
// another on from it) have their shared end moved `join` m back along each one's own line, and say so:
// joined: [bottom, top], joinAt: [the shared point or null, ...] (both halves stand at its height). Everything
// else as it is.
export function prepareLifts(lifts) {
  const gondolas = lifts.filter((l) => l.type === 'gondola');
  const ends = gondolas.flatMap((l) => [l.points[0], l.points[l.points.length - 1]]);
  const shared = (q) => ends.filter((r) => Math.hypot(r[0] - q[0], r[2] - q[2]) < 5).length > 1;
  const inward = (from, to) => { const L = Math.hypot(to[0] - from[0], to[2] - from[2]) || 1, k = GONDOLA.join / L;
    return [from[0] + (to[0] - from[0]) * k, from[1], from[2] + (to[2] - from[2]) * k]; };
  return lifts.map((lift) => {
    if (lift.type !== 'gondola') return lift;
    const pts = [...lift.points], n = pts.length - 1, joined = [shared(pts[0]), shared(pts[n])];
    const joinAt = [joined[0] ? pts[0] : null, joined[1] ? pts[n] : null];
    if (joined[0]) pts[0] = inward(pts[0], pts[1]);
    if (joined[1]) pts[n] = inward(pts[n], pts[n - 1]);
    return { ...lift, points: pts, joined, joinAt };
  });
}

// Lift line (points bottom -> top, as in lifts.json): the end points are stations, the points
// between are towers (OSM aerialways are usually drawn pylon to pylon). y = ground height.
export function liftSupports(lift, heightAt) {
  const pts = lift.points.map(([x, , z]) => ({ x, y: heightAt(x, z), z }));
  const a = pts[0], b = pts[pts.length - 1];
  const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return {
    stations: [pts[0], pts[pts.length - 1]],
    towers: pts.slice(1, -1),
    all: pts,
    dir: { x: (b.x - a.x) / L, z: (b.z - a.z) / L },
  };
}

// What stands solid on the ground along a lift: its towers (round) and its two stations (a low building at each
// end, set back along the line). markers.js builds them from this and obstacles.js lets a rider run into them.
// S: liftSupports(lift, heightAt); arm: m from the line to each cable of a chairlift
// -> { chair, towers: [{ x, z, r }], stations: [{ x, z, len, wid, hgt, dx, dz }] } (len along the line (dx, dz))
// A magic carpet (a strip on the snow) and a rope tow (low thin posts) have nothing to run into.
export function liftSolids(lift, S, { arm = 2.6 } = {}) {
  if (lift.type === 'magic_carpet' || lift.type === 'rope_tow') return { chair: false, towers: [], stations: [] };
  if (lift.type === 'gondola') {
    // a gondola: thick posts; each station from `back` m down the line from its wheel to `front` m beyond it
    // (a middle station's half: on to the meeting point), `wid` across
    const G = GONDOLA, wid = G.wid, hgt = G.roof + 1.3;
    const stations = S.stations.map((st, k) => {
      const out = k === 0 ? -1 : 1, front = lift.joined?.[k] ? G.join : G.front, len = G.back + front;
      const c = out * (front - G.back) / 2; // the middle, from the wheel along the line
      return { x: st.x + S.dir.x * c, z: st.z + S.dir.z * c, len, wid, hgt, dx: S.dir.x, dz: S.dir.z, front, back: G.back };
    });
    return { chair: true, towers: S.towers.map((t) => ({ x: t.x, z: t.z, r: 0.5 })), stations };
  }
  const chair = lift.type === 'chair_lift' || lift.type === 'mixed_lift' || lift.type === 'gondola';
  const towers = S.towers.map((t) => ({ x: t.x, z: t.z, r: chair ? 0.38 : 0.22 }));
  const len = chair ? 12 : 6, wid = chair ? 2 * arm + 3 : 4, hgt = chair ? 4.5 : 3;
  const stations = S.stations.map((st, k) => {
    const back = k === 0 ? -1 : 1; // the bottom one back down the line, the top one on up it
    return { x: st.x + S.dir.x * back * len * 0.35, z: st.z + S.dir.z * back * len * 0.35, len, wid, hgt, dx: S.dir.x, dz: S.dir.z };
  });
  return { chair, towers, stations };
}

// ---------- finish line and piste signs ----------

// Groomed half-width to one side of (cx, cz) along unit (dx, dz): walk out until the piste mask
// drops below 0.5. `fallback` when the centre isn't on the mask; `beyond` when the groomed snow goes on
// past `max` (a wide slope, pistes joining).
export function edgeDistance(cx, cz, dx, dz, pisteAt, { max = 45, step = 1, fallback = 15, beyond = fallback } = {}) {
  if (pisteAt(cx, cz) < 0.5) return fallback;
  for (let s = step; s <= max; s += step) if (pisteAt(cx + dx * s, cz + dz * s) < 0.5) return s - step / 2;
  return beyond;
}

// Run line helpers: points [[x, y, z], ...] top -> bottom.
function runSamples(points, every) {
  const out = [];
  let d = 0;
  for (let i = 1; i < points.length; i++) {
    const [ax, , az] = points[i - 1], [bx, , bz] = points[i];
    const L = Math.hypot(bx - ax, bz - az);
    if (L < 1e-6) continue;
    for (let s = (out.length ? (every - ((d) % every)) % every : 0); s <= L; s += every) {
      out.push({ x: ax + (bx - ax) * s / L, z: az + (bz - az) * s / L, tx: (bx - ax) / L, tz: (bz - az) / L, d: d + s });
    }
    d += L;
  }
  return out;
}
const at = (samples, d) => samples.reduce((best, s) => (Math.abs(s.d - d) < Math.abs(best.d - d) ? s : best), samples[0]);

// Finish line: across the run at the finish point, perpendicular to the run, from groomed edge to
// groomed edge plus `margin` either side (so riding a bit wide still crosses it): a-b, what counts. Its
// edges are looked for up to `reach` m out. The posts (the gate with the banner) stand at the groomed edges
// too where those are within 45 m, and 15 m out on a wider side: a gate on the run, not a banner right
// across a wide finish (85 m at Ticolet, its low post 16 m tall). The line used to end with the gate: on a
// wide finish, riding down the far side never finished the run. `reach` 300: Comella and Estadi (La Molina)
// end on the edge of a groomed field over 300 m wide (150 left riding wide down it unfinished).
// Returns { a, b, posts: [left, right], dir: {x, z} (run direction), center }.
export function finishLine(runPoints, finish, { pisteAt, margin = 25, reach = 300 } = {}) {
  const S = runSamples(runPoints, 2);
  let best = S[0], bd = Infinity;
  for (const s of S) { const d = Math.hypot(s.x - finish.x, s.z - finish.z); if (d < bd) { bd = d; best = s; } }
  // run direction there, averaged over ±10 m so a kink in the OSM line doesn't tilt the line
  const a0 = at(S, best.d - 10), a1 = at(S, best.d + 10);
  let tx = a1.x - a0.x, tz = a1.z - a0.z; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
  const rx = -tz, rz = tx; // right of the direction of travel
  const wr = edgeDistance(finish.x, finish.z, rx, rz, pisteAt), wl = edgeDistance(finish.x, finish.z, -rx, -rz, pisteAt); // the gate
  const far = { max: reach, beyond: reach };
  const er = edgeDistance(finish.x, finish.z, rx, rz, pisteAt, far), el = edgeDistance(finish.x, finish.z, -rx, -rz, pisteAt, far); // the snow
  return {
    center: { x: finish.x, z: finish.z }, dir: { x: tx, z: tz },
    a: { x: finish.x - rx * (el + margin), z: finish.z - rz * (el + margin) },
    b: { x: finish.x + rx * (er + margin), z: finish.z + rz * (er + margin) },
    posts: [{ x: finish.x - rx * wl, z: finish.z - rz * wl }, { x: finish.x + rx * wr, z: finish.z + rz * wr }],
  };
}

// Did the move p0 -> p1 cross segment a-b (in xz)?
export function crossedLine(p0, p1, line) {
  const { a, b } = line;
  const d1x = p1.x - p0.x, d1z = p1.z - p0.z, d2x = b.x - a.x, d2z = b.z - a.z;
  const den = d1x * d2z - d1z * d2x;
  if (Math.abs(den) < 1e-12) return false;
  const t = ((a.x - p0.x) * d2z - (a.z - p0.z) * d2x) / den;
  const u = ((a.x - p0.x) * d1z - (a.z - p0.z) * d1x) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1;
}

// Piste signs for the run: one near the start, and one `before` metres ahead of every place where
// another piste comes within `contact` metres of the run (a fork or a junction), at least `minGap`
// metres apart. Each sign stands just outside the run's right-hand groomed edge, facing riders
// coming down, with an arrow for where the run goes next: -1 left, 0 straight, 1 right. Where the groomed
// snow goes on to the right (pistes joining) it stands outside the left-hand edge instead; in the open middle
// of a wide junction, on the snow 15 m to the right, as a signpost at a fork does.
// Each: { x, z, d, junction, arrow, facing, side: 1 right | -1 left of the run's line, out: m from it }
export function placeSigns(run, pistes, { pisteAt, start = 45, before = 30, contact = 25, minGap = 150, finishD = Infinity } = {}) {
  const S = runSamples(run.points, 10);
  const others = pistes.filter((p) => p.osm_id !== run.osm_id);
  const distTo = (x, z, pts) => {
    let m = Infinity;
    for (let i = 1; i < pts.length; i++) {
      const [ax, , az] = pts[i - 1], [bx, , bz] = pts[i];
      const ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2)) : 0;
      m = Math.min(m, Math.hypot(x - (ax + ex * t), z - (az + ez * t)));
    }
    return m;
  };
  const events = [start + before];
  for (const p of others) {
    let was = false;
    for (const s of S) {
      const now = distTo(s.x, s.z, p.points) < contact;
      if (now && !was && s.d > start + before) events.push(s.d);
      was = now;
    }
  }
  events.sort((a, b) => a - b);
  const signs = [];
  for (const dj of events) {
    const ds = Math.max(start, dj - before);
    if (ds > finishD - 40) continue;
    if (signs.length && ds - signs[signs.length - 1].d < minGap) continue;
    const s = at(S, ds);
    // where the run goes: heading at the junction vs 60 m beyond it
    const h0 = Math.atan2(at(S, dj + 5).x - at(S, dj - 5).x, -(at(S, dj + 5).z - at(S, dj - 5).z));
    const h1 = Math.atan2(at(S, dj + 70).x - at(S, dj + 50).x, -(at(S, dj + 70).z - at(S, dj + 50).z));
    const turn = Math.atan2(Math.sin(h1 - h0), Math.cos(h1 - h0)); // + = clockwise = to the right
    const arrow = turn > 0.35 ? 1 : turn < -0.35 ? -1 : 0;
    const rx = -s.tz, rz = s.tx;
    const wr = edgeDistance(s.x, s.z, rx, rz, pisteAt, { beyond: Infinity }), wl = edgeDistance(s.x, s.z, -rx, -rz, pisteAt, { beyond: Infinity });
    // right-hand edge, else left-hand edge: the first where the sign's own spot is off the groomed snow (an
    // edge can be a thin seam with the next piste's snow right behind it); else the open middle
    const spots = [[1, wr + 2], [-1, wl + 2]].filter(([sd, o]) => o < Infinity && pisteAt(s.x + sd * rx * o, s.z + sd * rz * o) < 0.5);
    const [side, out] = spots[0] || [1, (wr < Infinity ? wr : 15) + 2];
    signs.push({ x: s.x + side * rx * out, z: s.z + side * rz * out, d: ds, junction: dj, arrow, facing: Math.atan2(-s.tx, -s.tz), side, out });
  }
  return signs;
}

// ---------- review ----------

// Poles that look out of place (for tests and the pole-map review tool): `inside` stands in the
// middle of groomed snow; `between` has groomed snow again within `gap` metres beyond it, across
// open snow (an un-joined strip between pistes; a strip with trees or rock in it is a real island and
// fine). Outward = down the mask's slope at the pole. Only poles whose surroundings are on the mask.
// openAt(x, z) -> true where the snow between could be groomed (no trees, no rock).
export function poleProblems(poles, { pisteAt, openAt = () => true, gap = 25 }) {
  const out = [];
  for (const p of poles) {
    const v = pisteAt(p.x, p.z);
    if (v >= 0.85) { out.push({ pole: p, kind: 'inside' }); continue; }
    const h = 3;
    let nx = pisteAt(p.x - h, p.z) - pisteAt(p.x + h, p.z), nz = pisteAt(p.x, p.z - h) - pisteAt(p.x, p.z + h);
    const l = Math.hypot(nx, nz);
    if (l < 1e-3) continue; // no mask gradient: outside the data area (fallback poles)
    nx /= l; nz /= l;
    let open = true;
    for (let s = 2; s <= gap; s++) {
      const x = p.x + nx * s, z = p.z + nz * s;
      if (!openAt(x, z)) { open = false; break; }
      if (pisteAt(x, z) >= 0.5) { if (open && s > 2) out.push({ pole: p, kind: 'between', gap: s }); break; }
    }
  }
  return out;
}
