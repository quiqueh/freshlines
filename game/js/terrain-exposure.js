// Where the snow thins first: wind-scoured crests and ridges, then steep sunny (south-facing) slopes;
// hollows and gullies hold it longest. One number per near-grid cell, from the terrain's shape alone,
// so it works for any resort. The snow shader shows ground where exposure beats the snow depth.
// Pure JS, no imports: runs in Node tests.
//
// computeExposure(grid, { radius }) -> Uint8Array (0..255 = 0..1), one per cell, row-major like grid.data
//   grid: { width, height, data (heights, m), dx, dz } (heightfield.js makeGrid)
//   radius: m, how far round a cell to compare heights (crest vs hollow)

const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function computeExposure(grid, { radius = 25 } = {}) {
  const { width: W, height: H, data, dx, dz } = grid;
  const out = new Uint8Array(W * H);
  const at = (i, j) => data[Math.min(H - 1, Math.max(0, j)) * W + Math.min(W - 1, Math.max(0, i))];
  // a ring of 8 points `radius` away (in cells)
  const ring = [];
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2;
    ring.push([Math.round((Math.cos(a) * radius) / dx), Math.round((Math.sin(a) * radius) / dz)]);
  }
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const h = at(i, j);
      let mean = 0;
      for (const [oi, oj] of ring) mean += at(i + oi, j + oj);
      mean /= ring.length;
      // convexity: higher than the ring round it (a crest); a plane gives 0, a hollow < 0
      const convex = h - mean;
      // slope and which way it faces: +z is south, so a slope falling towards +z faces south
      const gx = (at(i + 1, j) - at(i - 1, j)) / (2 * dx), gz = (at(i, j + 1) - at(i, j - 1)) / (2 * dz);
      const slope = Math.hypot(gx, gz);
      const south = slope > 1e-6 ? -gz / slope : 0;
      const crest = smoothstep(0.3, 4, convex);                         // wind strips crests
      const sunny = smoothstep(0.2, 0.7, slope) * Math.max(0, south);    // steep and facing the sun
      const hollow = smoothstep(-0.5, -4, convex);                       // drifts fill hollows
      const e = 0.7 * crest + 0.4 * sunny - 0.5 * hollow + 0.15;
      out[j * W + i] = Math.round(255 * Math.min(1, Math.max(0, e)));
    }
  }
  return out;
}
