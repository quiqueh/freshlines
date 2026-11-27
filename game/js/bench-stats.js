// The frame-rate benchmark's numbers (?bench, app.js): pure JS, Node-tested.
//
// The rider rides the run by itself. Time is cut into short windows; most windows have everything on,
// and every other one switches one thing off (trees, people, spray and tracks, shadows), in turn. So:
//   - each stretch of the run (by distance) gets its fps from the everything-on frames only
//   - each thing's cost is the frame time of the windows either side (on) minus the window without it
//     (neighbours, so the same bit of mountain: what's in view changes little in a few seconds)
// The first moments after a switch aren't counted (a switch can cost a frame or two by itself).
//
// createBenchStats({ length, stretches, window, skip, warmup }) -> {
//   feed(frameSeconds, distanceAlongRun, extra) -> name of the thing to have off now, or null
//   result() -> { stretches: [{ from, to, frames, fps, worstFps, ms, worstMs, tris, calls, people }],
//                 all: { frames, fps, worstFps, ms, worstMs }, costs: { trees: ms, ... }, seconds }
// }
// extra (optional, per frame): { tris, calls, people } averaged per stretch.

export const BENCH_OFF = ['trees', 'people', 'spray', 'shadows'];

const median = (a) => quantile(a, 0.5);
function quantile(a, q) {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const i = Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))));
  return s[i];
}

export function createBenchStats({ length, stretches = 8, window = 2, skip = 0.3, warmup = 3 } = {}) {
  // the schedule: on, trees off, on, people off, on, spray off, on, shadows off, on, ...
  const plan = [];
  for (const k of BENCH_OFF) plan.push(null, k);
  const wins = [];                      // { off, ms: [] } per window in time order
  const st = Array.from({ length: stretches }, () => ({ ms: [], tris: 0, calls: 0, people: 0, n: 0 }));
  let t = 0, w = -1, winT = window, seconds = 0;

  function feed(dt, d, extra) {
    if (!(dt > 0)) return wins.length ? wins[wins.length - 1].off : null;
    seconds += dt;
    t += dt;
    if (t < warmup) return null;        // the first seconds: shaders still compiling, things loading
    winT += dt;
    if (winT >= window) {               // next window
      winT = 0; w++;
      wins.push({ off: plan[w % plan.length], ms: [] });
      return wins[wins.length - 1].off;  // this frame was drawn under the old window's switches: not counted
    }
    const cur = wins[wins.length - 1];
    if (winT < skip) return cur.off;
    if (dt > 0.5) return cur.off;       // a hitch (tab hidden, phone call): not the GPU's doing
    const ms = dt * 1000;
    cur.ms.push(ms);
    if (cur.off === null) {
      const i = Math.min(stretches - 1, Math.max(0, Math.floor((d / length) * stretches)));
      const s = st[i];
      s.ms.push(ms);
      if (extra) { s.tris += extra.tris || 0; s.calls += extra.calls || 0; s.people += extra.people || 0; s.n++; }
    }
    return cur.off;
  }

  function result() {
    const fps = (ms) => (ms > 0 ? 1000 / ms : NaN);
    const sum = (a) => { const ms = median(a), worst = quantile(a, 0.95); return { frames: a.length, ms, worstMs: worst, fps: fps(ms), worstFps: fps(worst) }; };
    const stretchesOut = st.map((s, i) => ({
      from: (i / stretches) * length, to: ((i + 1) / stretches) * length, ...sum(s.ms),
      tris: s.n ? s.tris / s.n : NaN, calls: s.n ? s.calls / s.n : NaN, people: s.n ? s.people / s.n : NaN,
    }));
    const allMs = st.flatMap((s) => s.ms);
    // each off window against the mean of its on neighbours
    const diffs = Object.fromEntries(BENCH_OFF.map((k) => [k, []]));
    for (let i = 1; i < wins.length - 1; i++) {
      const o = wins[i];
      if (o.off === null || o.ms.length < 5) continue;
      const a = wins[i - 1], b = wins[i + 1];
      if (a.off !== null || b.off !== null || a.ms.length < 5 || b.ms.length < 5) continue;
      diffs[o.off].push((median(a.ms) + median(b.ms)) / 2 - median(o.ms));
    }
    const costs = Object.fromEntries(BENCH_OFF.map((k) => [k, diffs[k].length ? median(diffs[k]) : NaN]));
    const samples = Object.fromEntries(BENCH_OFF.map((k) => [k, diffs[k].length]));
    return { stretches: stretchesOut, all: sum(allMs), costs, samples, seconds };
  }

  return { feed, result };
}
