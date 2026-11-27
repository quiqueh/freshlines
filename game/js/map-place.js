// The pause-screen map's geometry: where its camera stands, the rider's track, where labels go.
// Pure JS, no imports: runs in Node tests. map.js draws. Resort-agnostic.
//
// frameView({ run, heightAt, fovDeg, aspect }) -> { eye, target, distance }
//   A panorama like a printed piste map: from above the valley below the run, looking uphill, the run
//   running down the middle of the frame. The camera backs off until the whole run fits.
//   run: [[x, y, z], ...] top -> bottom.
// project(view, p, fovDeg, aspect) -> { x, y, z } normalised (-1..1, y up; z = distance along the view)
// pinYou(view, p, fovDeg, aspect, { insetX, insetY }) -> { x, y, pinned }  normalised like project():
//   where to draw you on the map. Inside the frame: your place. Off it (beside, beyond, or behind the
//   camera): pinned to the frame's edge, in your direction from the middle, so the map always shows you.
// createTrackRecorder({ spacing, max }) -> { add(x, y, z), reset(), points }
// layoutLabels(labels, { width, height, pad }) -> placed labels (no overlaps, inside the frame)
//   labels: [{ text, x, y, w, h, priority }] (centre and size in pixels); higher priority placed first;
//   each may shift a little off its anchor; one that can't fit is left out.

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const norm = (a) => { const l = Math.hypot(a.x, a.y, a.z) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };

export function project(view, p, fovDeg, aspect) {
  const f = norm(sub(view.target, view.eye));
  const r = norm(cross(f, { x: 0, y: 1, z: 0 })), u = cross(r, f);
  const v = sub(p, view.eye), z = dot(v, f), t = Math.tan((fovDeg * Math.PI) / 360);
  return { x: dot(v, r) / (z * t * aspect), y: dot(v, u) / (z * t), z };
}

export function pinYou(view, p, fovDeg, aspect, { insetX = 0.06, insetY = 0.08 } = {}) {
  const q = project(view, p, fovDeg, aspect);
  const limX = 1 - insetX, limY = 1 - insetY;
  if (q.z > 0 && Math.abs(q.x) <= limX && Math.abs(q.y) <= limY) return { x: q.x, y: q.y, pinned: false };
  // your direction across the picture (the same in front of the camera or behind it, never mirrored)
  const f = norm(sub(view.target, view.eye));
  const r = norm(cross(f, { x: 0, y: 1, z: 0 })), u = cross(r, f);
  const v = sub(p, view.eye);
  let dx = dot(v, r) / aspect, dy = dot(v, u);
  if (Math.hypot(dx, dy) < 1e-6) { dx = 0; dy = -1; } // straight behind: the bottom edge, nearest the viewer
  const k = Math.min(dx ? limX / Math.abs(dx) : Infinity, dy ? limY / Math.abs(dy) : Infinity);
  return { x: dx * k, y: dy * k, pinned: true };
}

export function frameView({ run, heightAt, fovDeg = 42, aspect = 1.5, elevation = 0.63, margin = { x: 0.8, top: 0.72, bottom: -0.8 } }) {
  const top = run[0], bot = run[run.length - 1];
  const L = Math.hypot(bot[0] - top[0], bot[2] - top[2]) || 1;
  const dir = { x: (bot[0] - top[0]) / L, z: (bot[2] - top[2]) / L }; // downhill, horizontal
  // aim between the run's start and its finish (as seen from the camera), a touch low: the run fills the
  // frame's height, with some sky and peaks above it
  const pts = run.map(([x, y, z]) => ({ x, y, z }));
  const S = pts[0], F = pts[pts.length - 1], tilt = Math.tan(0.08 * (fovDeg * Math.PI) / 360);
  const aim = (eye) => {
    const a = norm(sub(S, eye)), b = norm(sub(F, eye)), m = norm({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
    return { x: eye.x + m.x * 1000, y: eye.y + m.y * 1000 - 1000 * tilt, z: eye.z + m.z * 1000 };
  };
  const fits = (view) => pts.every((p) => {
    const q = project(view, p, fovDeg, aspect);
    return q.z > 0 && Math.abs(q.x) <= margin.x && q.y <= margin.top && q.y >= margin.bottom;
  });
  let view = null;
  for (let D = 400; D < 20000; D *= 1.08) {
    const ground = heightAt(bot[0] + dir.x * D, bot[2] + dir.z * D);
    const eye = { x: bot[0] + dir.x * D, y: Math.max(ground + 200, heightAt(bot[0], bot[2]) + D * elevation), z: bot[2] + dir.z * D };
    view = { eye, target: aim(eye), distance: D };
    if (fits(view)) break;
  }
  return view;
}

export function createTrackRecorder({ spacing = 5, max = 3000 } = {}) {
  const points = [];
  return {
    points,
    reset() { points.length = 0; },
    add(x, y, z) {
      const last = points[points.length - 1];
      if (last && Math.hypot(x - last.x, z - last.z) < spacing) return false;
      if (points.length >= max) points.splice(0, 1); // a very long ride: keep the most recent
      points.push({ x, y, z });
      return true;
    },
  };
}

export function layoutLabels(labels, { width, height, pad = 4 } = {}) {
  const placed = [];
  const overlaps = (a) => placed.some((b) => Math.abs(a.x - b.x) * 2 < a.w + b.w + 2 * pad && Math.abs(a.y - b.y) * 2 < a.h + b.h + 2 * pad);
  const inside = (a) => a.x - a.w / 2 >= pad && a.x + a.w / 2 <= width - pad && a.y - a.h / 2 >= pad && a.y + a.h / 2 <= height - pad;
  const order = labels.map((l, i) => ({ ...l, i })).sort((a, b) => (b.priority || 0) - (a.priority || 0) || a.i - b.i);
  for (const l of order) {
    // the anchor, then nudged above, below, right, left of it
    const tries = [[0, 0], [0, -(l.h + pad)], [0, l.h + pad], [l.w / 2 + 12, 0], [-(l.w / 2 + 12), 0],
      [0, -2 * (l.h + pad)], [0, 2 * (l.h + pad)]];
    for (const [dx, dy] of tries) {
      const c = { ...l, x: l.x + dx, y: l.y + dy };
      if (inside(c) && !overlaps(c)) { placed.push(c); break; }
    }
  }
  return placed.sort((a, b) => a.i - b.i).map(({ i, ...l }) => (void i, l));
}
