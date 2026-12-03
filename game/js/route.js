// A run as a polyline with distances. Pure JS, no imports (runs in Node tests).
// points: [[x, y, z], ...] top -> bottom, as in pistes.json.
//
// runLine(run, pistes) -> { osm_id, ways, name, difficulty, points } | null: a run's line (resort.json run),
//   shaped like a pistes.json entry: the run's own `points` when it follows several pistes (format 5: `ways`),
//   else its `osm_way` piste's. osm_id = the first piste's; ways = every piste it follows; name = that piste's.

export function runLine(run, pistes) {
  const piste = pistes.find((p) => p.osm_id === run.osm_way);
  if (!piste && !run.points) return null;
  return { osm_id: run.osm_way, ways: run.ways || [run.osm_way], name: piste?.name ?? run.name,
    difficulty: run.difficulty ?? piste?.difficulty, points: run.points ?? piste.points };
}

export function createRoute(points) {
  const pts = points.map(([x, y, z]) => ({ x, y, z }));
  const dist = [0];
  for (let i = 1; i < pts.length; i++) {
    dist.push(dist[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  }
  const length = dist[dist.length - 1];

  /** Point on the line at distance d from the top (clamped). */
  function pointAt(d) {
    d = Math.max(0, Math.min(length, d));
    let i = 1;
    while (i < pts.length - 1 && dist[i] < d) i++;
    const a = pts[i - 1], b = pts[i], seg = dist[i] - dist[i - 1];
    const t = seg > 0 ? (d - dist[i - 1]) / seg : 0;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
  }

  /** Closest point on the line to (x, z): { d (distance along), offset (metres sideways) }. */
  function project(x, z) {
    let best = { d: 0, offset: Infinity };
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const ex = b.x - a.x, ez = b.z - a.z, l2 = ex * ex + ez * ez;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * ex + (z - a.z) * ez) / l2)) : 0;
      const off = Math.hypot(x - (a.x + ex * t), z - (a.z + ez * t));
      if (off < best.offset) best = { d: dist[i - 1] + t * (dist[i] - dist[i - 1]), offset: off };
    }
    return best;
  }

  /** Heading in degrees (0 = north/-z, clockwise) from point at d0 towards point at d1. */
  function headingDeg(d0, d1) {
    const a = pointAt(d0), b = pointAt(d1);
    return ((Math.atan2(b.x - a.x, -(b.z - a.z)) * 180 / Math.PI) + 360) % 360;
  }

  return { points: pts, length, pointAt, project, headingDeg };
}

/**
 * Where the rider appears. The first metres of a run are often the flat lift arrival,
 * so spawn `skipM` down the line (default 30 m), facing the point `lookM` further on.
 */
export function spawnOnRoute(route, skipM = 30, lookM = 70) {
  const p = route.pointAt(skipM);
  return { x: p.x, z: p.z, heading_deg: route.headingDeg(skipM, skipM + lookM) };
}
