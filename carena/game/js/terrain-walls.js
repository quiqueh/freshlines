// Which steep ground is a wall of the mountain and which only a steep bit in a slope of snow. The snow shader shows bare
// stone where the ground's own faces are too steep for snow to lie on; on a small steep bit that would be a square of stone
// with cut edges in the middle of the snow, so there it leaves the snow (snow.glsl.js, ROCK_WALLS).
// Pure JS, no imports: runs in Node tests.
//
// computeWalls(grid, isRock) -> Uint8Array, 255 in the cells of a wall and just round it, 0 elsewhere. Row-major like
//   grid.data; cell (c, r) lies between the points (c, r) and (c + 1, r + 1)
//   grid: { width, height, data (heights, m), dx, dz } (heightfield.js makeGrid)
//   isRock(i): the package says there's rock at point i
export const WALLS = {
  steep: 0.62,   // a face this upright (its normal's y) or more is drawn as stone
  sheer: 0.36,   // touching ones are a wall if one of them is as steep as this,
  many: 50,      // or there are this many cells of them, or the package has rock there
  round: 2,      // cells round a wall that still count as it
};

export function computeWalls(grid, isRock) {
  const { width: W, height: H, data: h, dx, dz } = grid, out = new Uint8Array(W * H);
  const over = (y) => 1 / (y * y) - 1, STEEP = over(WALLS.steep), SHEER = over(WALLS.sheer); // as a slope, squared
  // the steeper of a cell's two triangles, cut the way terrain.js cuts them
  const slope = (i) => {
    const a = h[i], b = h[i + 1], c = h[i + W], d = h[i + W + 1];
    return Math.max(((b - a) / dx) ** 2 + ((c - a) / dz) ** 2, ((d - c) / dx) ** 2 + ((d - b) / dz) ** 2);
  };
  const seen = new Uint8Array(W * H), walls = [], bits = [];
  for (let r = 0; r < H - 1; r++) for (let c = 0; c < W - 1; c++) {
    const first = r * W + c;
    if (seen[first] || slope(first) <= STEEP) continue;
    // all the steep cells that touch
    const cells = [first];
    let wall = false;
    seen[first] = 1;
    for (let k = 0; k < cells.length; k++) {
      const i = cells[k], x = i % W, y = (i - x) / W;
      if (slope(i) > SHEER || isRock(i)) wall = true;
      for (let v = Math.max(0, y - 1); v <= Math.min(H - 2, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(W - 2, x + 1); u++) {
        const j = v * W + u;
        if (!seen[j] && slope(j) > STEEP) { seen[j] = 1; cells.push(j); }
      }
    }
    (wall || cells.length >= WALLS.many ? walls : bits).push(cells);
  }
  const R = WALLS.round;
  for (const cells of walls) for (const i of cells) {
    const x = i % W, y = (i - x) / W;
    for (let v = Math.max(0, y - R); v <= Math.min(H - 1, y + R); v++) out.fill(255, v * W + Math.max(0, x - R), v * W + Math.min(W - 1, x + R) + 1);
  }
  for (const cells of bits) for (const i of cells) out[i] = 0;
  return out;
}
