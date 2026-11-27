// Tileable 2D gradient noise, shared by the terrain shader (as a texture, see look.js) and
// by JS code that must agree with it (forest.js). Pure JS, no imports: runs in Node tests.
//
// makeNoiseField(size, cells): quintic gradient noise (as noised() in shaders/snow.glsl.js)
// on a size×size grid covering `cells`×`cells` noise cells, so it repeats every `cells`.
// Returns { size, cells, value, dx, dy } (Float32Array, row-major, row 0 = v 0).
// sampleNoise(field, x, y): what the shader's tvnoise(p) returns at p = (x, y): a bilinear,
// repeating lookup at uv = p / cells (texel centres at (i + 0.5) / size), value channel only.

export function makeNoiseField(size = 256, cells = 32) {
  let seed = 0x9e3779b9;
  const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const gx = new Float32Array(cells * cells), gy = new Float32Array(cells * cells);
  for (let i = 0; i < cells * cells; i++) { const a = rnd() * Math.PI * 2; gx[i] = Math.cos(a); gy[i] = Math.sin(a); }
  const G = (i, j) => ((j % cells) * cells + (i % cells));
  const value = new Float32Array(size * size), dxa = new Float32Array(size * size), dya = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const px = (x + 0.5) / size * cells, py = (y + 0.5) / size * cells;
    const i = Math.floor(px), j = Math.floor(py), fx = px - i, fy = py - j;
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10), uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const dux = 30 * fx * fx * (fx * (fx - 2) + 1), duy = 30 * fy * fy * (fy * (fy - 2) + 1);
    const a = G(i, j), b = G(i + 1, j), c = G(i, j + 1), d = G(i + 1, j + 1);
    const va = gx[a] * fx + gy[a] * fy, vb = gx[b] * (fx - 1) + gy[b] * fy;
    const vc = gx[c] * fx + gy[c] * (fy - 1), vd = gx[d] * (fx - 1) + gy[d] * (fy - 1);
    const k = va - vb - vc + vd;
    const o = y * size + x;
    value[o] = va + ux * (vb - va) + uy * (vc - va) + ux * uy * k;
    dxa[o] = gx[a] + ux * (gx[b] - gx[a]) + uy * (gx[c] - gx[a]) + ux * uy * (gx[a] - gx[b] - gx[c] + gx[d]) + dux * (uy * k + vb - va);
    dya[o] = gy[a] + ux * (gy[b] - gy[a]) + uy * (gy[c] - gy[a]) + ux * uy * (gy[a] - gy[b] - gy[c] + gy[d]) + duy * (ux * k + vc - va);
  }
  return { size, cells, value, dx: dxa, dy: dya };
}

export function sampleNoise(field, x, y) {
  const { size, cells, value } = field;
  const k = size / cells;
  const fx = x * k - 0.5, fy = y * k - 0.5;
  const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
  const x0 = ((ix % size) + size) % size, y0 = ((iy % size) + size) % size;
  const x1 = (x0 + 1) % size, y1 = (y0 + 1) % size;
  const a = value[y0 * size + x0], b = value[y0 * size + x1], c = value[y1 * size + x0], d = value[y1 * size + x1];
  return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
}
