// Height field math over the resort heightmaps. Pure JS, no imports: runs in Node
// tests and in the browser. terrain.js builds meshes on top of this.
//
// Frame (resorts/FORMAT.md): x = east, y = up, z = south, metres. Row 0 = north = zmin.
//
// Two grids: near (5 m) and far (25 m, covers near). The near grid is used inside the
// "near rectangle": the largest rectangle inside the near data whose edges lie on far
// grid nodes (so the far mesh can have an exact hole there). Within `blendWidth` of the
// rectangle edge, near heights are blended towards the far surface, reaching it exactly
// at the edge. heightAt/normalAt therefore match the rendered meshes and stay continuous
// across the near/far boundary.

/** Decode a FORMAT.md .u16 heightmap (little-endian) into metres. */
export function decodeU16(arrayBuffer, width, height, min, max) {
  const n = width * height;
  if (arrayBuffer.byteLength !== n * 2) {
    throw new Error(`heightmap size ${arrayBuffer.byteLength} B, expected ${n * 2} B for ${width}×${height}`);
  }
  const view = new DataView(arrayBuffer);
  const out = new Float32Array(n);
  const k = (max - min) / 65535;
  for (let i = 0; i < n; i++) out[i] = min + view.getUint16(i * 2, true) * k;
  return out;
}

/** Grid descriptor from a resort.json terrain level + its decoded data. */
export function makeGrid(level, data) {
  const b = level.bounds;
  const dx = (b.xmax - b.xmin) / level.width;
  const dz = (b.zmax - b.zmin) / level.height;
  return {
    width: level.width, height: level.height, data,
    dx, dz,
    x0: b.xmin + 0.5 * dx, // first pixel centre
    z0: b.zmin + 0.5 * dz,
    x1: b.xmin + (level.width - 0.5) * dx, // last pixel centre
    z1: b.zmin + (level.height - 0.5) * dz,
  };
}

/** Bilinear sample of a scalar array laid out on `g` (clamped to the data area). */
// How far (m) a point is inside a grid's edge (negative: outside). The game brings you back to the top
// of the run before the far grid's edge: past it the ground is just its last height, flat for ever.
export function distanceToEdge(g, x, z) {
  return Math.min(x - g.x0, g.x1 - x, z - g.z0, g.z1 - z);
}

export function sampleBilinear(g, arr, x, z) {
  let fc = (x - g.x0) / g.dx, fr = (z - g.z0) / g.dz;
  const W = g.width, H = g.height;
  if (fc < 0) fc = 0; else if (fc > W - 1) fc = W - 1;
  if (fr < 0) fr = 0; else if (fr > H - 1) fr = H - 1;
  let c = Math.floor(fc), r = Math.floor(fr);
  if (c > W - 2) c = W - 2;
  if (r > H - 2) r = H - 2;
  const tx = fc - c, tz = fr - r;
  const i = r * W + c;
  const a = arr[i], b = arr[i + 1], cc = arr[i + W], d = arr[i + W + 1];
  return (a + (b - a) * tx) * (1 - tz) + (cc + (d - cc) * tx) * tz;
}

/** Height on the grid's triangles, exactly as terrain.js draws them: each cell split along the diagonal
 *  from its (c+1, r) corner to its (c, r+1) corner. Bilinear would bulge above the drawn snow on a rounded
 *  summit (and dip below it in a hollow) by several cm. */
export function sampleTriangles(g, arr, x, z) {
  let fc = (x - g.x0) / g.dx, fr = (z - g.z0) / g.dz;
  const W = g.width, H = g.height;
  if (fc < 0) fc = 0; else if (fc > W - 1) fc = W - 1;
  if (fr < 0) fr = 0; else if (fr > H - 1) fr = H - 1;
  let c = Math.floor(fc), r = Math.floor(fr);
  if (c > W - 2) c = W - 2;
  if (r > H - 2) r = H - 2;
  const tx = fc - c, tz = fr - r;
  const i = r * W + c;
  const a = arr[i], b = arr[i + 1], cc = arr[i + W], d = arr[i + W + 1];
  return tx + tz <= 1 ? a + (b - a) * tx + (cc - a) * tz : d + (cc - d) * (1 - tx) + (b - d) * (1 - tz);
}

/** Central-difference gradients (dh/dx, dh/dz) at every node; one-sided at the edges. */
export function computeGradients(g, h = g.data) {
  const W = g.width, H = g.height;
  const gx = new Float32Array(W * H), gz = new Float32Array(W * H);
  for (let r = 0; r < H; r++) {
    const rm = r > 0 ? r - 1 : r, rp = r < H - 1 ? r + 1 : r;
    for (let c = 0; c < W; c++) {
      const cm = c > 0 ? c - 1 : c, cp = c < W - 1 ? c + 1 : c;
      const i = r * W + c;
      gx[i] = (h[r * W + cp] - h[r * W + cm]) / ((cp - cm) * g.dx);
      gz[i] = (h[rp * W + c] - h[rm * W + c]) / ((rp - rm) * g.dz);
    }
  }
  return { gx, gz };
}

function smoothstep(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Near rectangle: far-grid-aligned rectangle inside the near data. Returns its bounds,
 * the far node index range, and whether its edges also land on near nodes (they do
 * for packages built by pipeline/, which aligns the grids; if not, the meshes still
 * work but rely on the skirt to hide sub-cell cracks).
 */
export function nearRectangle(near, far) {
  const cLo = Math.ceil((near.x0 - far.x0) / far.dx - 1e-9);
  const cHi = Math.floor((near.x1 - far.x0) / far.dx + 1e-9);
  const rLo = Math.ceil((near.z0 - far.z0) / far.dz - 1e-9);
  const rHi = Math.floor((near.z1 - far.z0) / far.dz + 1e-9);
  const rect = {
    xmin: far.x0 + cLo * far.dx, xmax: far.x0 + cHi * far.dx,
    zmin: far.z0 + rLo * far.dz, zmax: far.z0 + rHi * far.dz,
    farCol0: cLo, farCol1: cHi, farRow0: rLo, farRow1: rHi,
  };
  const onNear = (v, o, d) => Math.abs((v - o) / d - Math.round((v - o) / d)) < 1e-6;
  rect.col0 = Math.round((rect.xmin - near.x0) / near.dx);
  rect.col1 = Math.round((rect.xmax - near.x0) / near.dx);
  rect.row0 = Math.round((rect.zmin - near.z0) / near.dz);
  rect.row1 = Math.round((rect.zmax - near.z0) / near.dz);
  rect.aligned = onNear(rect.xmin, near.x0, near.dx) && onNear(rect.xmax, near.x0, near.dx)
              && onNear(rect.zmin, near.z0, near.dz) && onNear(rect.zmax, near.z0, near.dz);
  return rect;
}

/** Blend weight of the near data at (x, z): 0 at/outside the rectangle edge, 1 inside the band. */
export function nearWeight(rect, blendWidth, x, z) {
  const d = Math.min(x - rect.xmin, rect.xmax - x, z - rect.zmin, rect.zmax - z);
  return d <= 0 ? 0 : smoothstep(0, blendWidth, d);
}

/**
 * Far-terrain surface rules where no near mask exists (also used to fade the near
 * mask out at the rectangle edge). slopeCos = normal.y. Returns 0..1 values.
 * Calibrated on the near masks: rock is mapped on slopes > ~40°, forest sits below
 * ~2,150–2,250 m. This is a noise-free approximation for gameplay queries; the shader
 * (shaders/snow.glsl.js) draws a richer version (noise, aspect, open valley floors).
 */
export function farSurfaceRule(elevation, slopeCos) {
  const rock = smoothstep(0.80, 0.72, slopeCos);              // ~37° .. ~44°
  const forest = (1 - smoothstep(2100, 2250, elevation)) * (1 - smoothstep(0.78, 0.70, slopeCos));
  return { piste: 0, forest, rock };
}

/**
 * Build the combined height field.
 * near/far: { level (resort.json entry), data (Float32Array metres) }
 * mask (optional): { width, height, data: Uint8 RGBA (R piste, G forest, B rock) } on the near grid.
 */
export function createHeightField({ near, far, mask = null, blendWidth = 100 }) {
  const N = makeGrid(near.level, near.data);
  const F = makeGrid(far.level, far.data);
  const rect = nearRectangle(N, F);
  if (rect.xmax <= rect.xmin || rect.zmax <= rect.zmin) throw new Error('near grid does not overlap far grid');

  // Near heights blended towards the far surface near the rectangle edge.
  const W = N.width, H = N.height;
  const blended = new Float32Array(W * H);
  for (let r = 0; r < H; r++) {
    const z = N.z0 + r * N.dz;
    for (let c = 0; c < W; c++) {
      const x = N.x0 + c * N.dx;
      const i = r * W + c;
      const w = nearWeight(rect, blendWidth, x, z);
      const hf = sampleBilinear(F, F.data, x, z);
      blended[i] = w >= 1 ? N.data[i] : hf + (N.data[i] - hf) * w;
    }
  }
  const nearG = { ...N, data: blended };
  const nearGrad = computeGradients(nearG);
  const farGrad = computeGradients(F);
  // Gradients get the same blend, so at the rectangle edge the near mesh carries exactly the
  // normals the far mesh interpolates there (no shading line along the seam).
  for (let r = 0; r < H; r++) {
    const z = N.z0 + r * N.dz;
    for (let c = 0; c < W; c++) {
      const x = N.x0 + c * N.dx;
      const w = nearWeight(rect, blendWidth, x, z);
      if (w >= 1) continue;
      const i = r * W + c;
      const fgx = sampleBilinear(F, farGrad.gx, x, z), fgz = sampleBilinear(F, farGrad.gz, x, z);
      nearGrad.gx[i] = fgx + (nearGrad.gx[i] - fgx) * w;
      nearGrad.gz[i] = fgz + (nearGrad.gz[i] - fgz) * w;
    }
  }

  const inRect = (x, z) => x >= rect.xmin && x <= rect.xmax && z >= rect.zmin && z <= rect.zmax;

  // on the drawn triangles (so the board stands on the snow you see), not a bilinear blend
  function heightAt(x, z) {
    return inRect(x, z) ? sampleTriangles(nearG, blended, x, z) : sampleTriangles(F, F.data, x, z);
  }

  // Normal from bilinearly interpolated node gradients: continuous across cells.
  function normalAt(x, z, out = { x: 0, y: 1, z: 0 }) {
    let gx, gz;
    if (inRect(x, z)) { gx = sampleBilinear(nearG, nearGrad.gx, x, z); gz = sampleBilinear(nearG, nearGrad.gz, x, z); }
    else { gx = sampleBilinear(F, farGrad.gx, x, z); gz = sampleBilinear(F, farGrad.gz, x, z); }
    const l = Math.sqrt(gx * gx + 1 + gz * gz);
    out.x = -gx / l; out.y = 1 / l; out.z = -gz / l;
    return out;
  }

  function sampleMaskChannel(ch, x, z) {
    let fc = (x - N.x0) / N.dx, fr = (z - N.z0) / N.dz;
    fc = Math.min(W - 1, Math.max(0, fc)); fr = Math.min(H - 1, Math.max(0, fr));
    const c = Math.min(W - 2, Math.floor(fc)), r = Math.min(H - 2, Math.floor(fr));
    const tx = fc - c, tz = fr - r, d = mask.data, i = (r * W + c) * 4 + ch, s = W * 4;
    const a = d[i], b = d[i + 4], cc = d[i + s], e = d[i + s + 4];
    return ((a + (b - a) * tx) * (1 - tz) + (cc + (e - cc) * tx) * tz) / 255;
  }

  const tmpN = { x: 0, y: 1, z: 0 };
  function maskAt(x, z) {
    const w = mask && inRect(x, z) ? nearWeight(rect, blendWidth, x, z) : 0;
    const p = w > 0 ? sampleMaskChannel(0, x, z) : 0;
    const f = w > 0 ? sampleMaskChannel(1, x, z) : 0;
    const k = w > 0 ? sampleMaskChannel(2, x, z) : 0;
    if (w >= 1) return { piste: p, forest: f, rock: k };
    const rule = farSurfaceRule(heightAt(x, z), normalAt(x, z, tmpN).y);
    if (w <= 0) return rule;
    return {
      piste: p * w,
      forest: rule.forest + (f - rule.forest) * w,
      rock: rule.rock + (k - rule.rock) * w,
    };
  }

  return {
    near: nearG, far: F, rect, blendWidth,
    nearGrad, farGrad,
    heightAt, normalAt, maskAt,
    nearWeight: (x, z) => nearWeight(rect, blendWidth, x, z),
  };
}
