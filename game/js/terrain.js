// Terrain: loads a resort package (resorts/FORMAT.md) and builds the meshes.
//
// loadResort(baseUrl) -> { manifest, near: {level, data}, far: {level, data}, masks: {width, height, data}, pistes, lifts }
// createTerrain(resort, look) -> { object3d, heightAt(x, z), normalAt(x, z[, out]), maskAt(x, z), exposureAt(x, z), heightField, stats }
//
// Meshes:
// - near: full 5 m grid over the "near rectangle" (far-grid-aligned, see heightfield.js), in tiles.
// - far: full 25 m grid over ±10 km, in tiles, with an exact hole where near is. Because the
//   rectangle edges sit on far nodes and near heights are blended onto the far surface at the
//   edge, the two surfaces meet without overlap (no z-fighting) and without a step.
// - skirt: a 40 m curtain hanging from the near edge, hiding any sub-pixel T-junction crack.
import * as THREE from 'three';
import { computeExposure } from './terrain-exposure.js';
import { decodeU16, createHeightField } from './heightfield.js';
import { pieces, fetchBuffer } from './progress.js';

const BLEND_WIDTH = 100;   // m: near heights fade onto far over this band at the near edge
const NEAR_TILE = 128;     // cells per tile side (129² vertices -> Uint16 indices)
const FAR_TILE = 100;
const SKIRT_DEPTH = 40;

export async function loadResort(baseUrl) {
  const base = new URL(baseUrl, document.baseURI);
  // the loading screen's 'terrain': every file, weighted by its usual size (MB), the heights by the byte
  const piece = pieces('terrain');
  const got = { manifest: piece(0.01), near: piece(1.6), far: piece(1.3), masks: piece(0.2), pistes: piece(0.05), lifts: piece(0.01) };
  const get = async (path, kind, done) => {
    const res = await fetch(new URL(path, base));
    if (!res.ok) throw new Error(`loadResort: ${path}: HTTP ${res.status}`);
    const out = await res[kind]();
    done?.(1);
    return out;
  };
  const bytes = async (path, onFraction) => {
    const { res, buf } = await fetchBuffer(new URL(path, base), onFraction);
    if (!res.ok) throw new Error(`loadResort: ${path}: HTTP ${res.status}`);
    return buf;
  };
  const manifest = await get('resort.json', 'json', got.manifest);
  if (![1, 2, 3, 4, 5].includes(manifest.format)) throw new Error(`loadResort: unsupported format ${manifest.format}`);
  const level = async (L, onFraction) => ({ level: L, data: decodeU16(await bytes(L.file, onFraction), L.width, L.height, L.elevation.min, L.elevation.max) });
  const [near, far, masks, pistes, lifts] = await Promise.all([
    level(manifest.terrain.near, got.near),
    level(manifest.terrain.far, got.far),
    loadMask(new URL(manifest.masks.file, base)).then((m) => { got.masks(1); return m; }),
    manifest.pistes ? get(manifest.pistes, 'json', got.pistes) : (got.pistes(1), []),
    manifest.lifts ? get(manifest.lifts, 'json', got.lifts) : (got.lifts(1), []),
  ]);
  if (masks.width !== near.level.width || masks.height !== near.level.height) {
    throw new Error(`loadResort: mask ${masks.width}×${masks.height} does not match near grid`);
  }
  return { manifest, baseUrl: base.href, near, far, masks, pistes, lifts };
}

// PNG -> RGBA bytes, without colour management (masks are data, not colour).
async function loadMask(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`loadResort: mask: HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width; canvas.height = bmp.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
  bmp.close?.();
  return { width: img.width, height: img.height, data: img.data };
}

export function createTerrain(resort, look) {
  const hf = createHeightField({ near: resort.near, far: resort.far, mask: resort.masks, blendWidth: BLEND_WIDTH });
  const N = hf.near, F = hf.far, rect = hf.rect;
  const nb = resort.near.level.bounds, fb = resort.far.level.bounds;
  if (!rect.aligned) console.warn('terrain: near/far grids not aligned; relying on the skirt to hide cracks');

  // ---- data textures ----
  // masks: R piste, G forest, B rock from the package; A (unused there) = exposure, derived here from the
  // terrain's shape: where the snow thins first (terrain-exposure.js). No format change.
  const exposure = computeExposure(N);
  const maskData = new Uint8Array(resort.masks.data);
  for (let i = 0; i < exposure.length; i++) maskData[4 * i + 3] = exposure[i];
  const maskTex = new THREE.DataTexture(maskData, N.width, N.height, THREE.RGBAFormat);
  maskTex.magFilter = THREE.LinearFilter;
  maskTex.minFilter = THREE.LinearMipmapLinearFilter;
  maskTex.generateMipmaps = true;
  maskTex.needsUpdate = true;

  const pisteTex = new THREE.DataTexture(pisteOffsets(resort.pistes, N, resort.masks), N.width, N.height, THREE.RedFormat, THREE.FloatType);
  pisteTex.magFilter = pisteTex.minFilter = THREE.NearestFilter;
  pisteTex.needsUpdate = true;

  const floatFilter = look.floatLinear ? THREE.LinearFilter : THREE.NearestFilter;
  const heightTex = (g) => {
    const t = new THREE.DataTexture(g.data, g.width, g.height, THREE.RedFormat, THREE.FloatType);
    t.magFilter = t.minFilter = floatFilter;
    t.needsUpdate = true;
    return t;
  };

  const nearBounds = new THREE.Vector4(nb.xmin, nb.zmin, nb.xmax, nb.zmax);
  const nearRect = new THREE.Vector4(rect.xmin, rect.zmin, rect.xmax, rect.zmax);
  const farBounds = new THREE.Vector4(fb.xmin, fb.zmin, fb.xmax, fb.zmax);

  const material = look.snowMaterial({
    maskTexture: maskTex, pisteTexture: pisteTex,
    nearBounds, nearSize: new THREE.Vector2(N.width, N.height), nearRect, blendWidth: BLEND_WIDTH,
  });

  // ---- meshes ----
  const group = new THREE.Group();
  group.name = 'terrain';
  const stats = { tiles: 0, vertices: 0, triangles: 0 };
  const add = (geo, name) => {
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // in the wide shadow map only (look.js installNearShadow says why)
    mesh.onBeforeShadow = (r, o, c, shadowCamera) => { if (shadowCamera === look.sunNear?.shadow.camera) geo.setDrawRange(0, 0); };
    mesh.onAfterShadow = () => geo.setDrawRange(0, Infinity);
    mesh.matrixAutoUpdate = false;
    group.add(mesh);
    stats.tiles++;
    stats.vertices += geo.attributes.position.count;
    stats.triangles += geo.index.count / 3;
  };

  for (const geo of gridTiles(N, hf.nearGrad, rect.col0, rect.col1, rect.row0, rect.row1, NEAR_TILE, null)) add(geo, 'near');
  const inHole = (c, r) => c >= rect.farCol0 && c < rect.farCol1 && r >= rect.farRow0 && r < rect.farRow1;
  for (const geo of gridTiles(F, hf.farGrad, 0, F.width - 1, 0, F.height - 1, FAR_TILE, inHole)) add(geo, 'far');
  add(skirt(N, hf.nearGrad, rect), 'skirt');

  look.attachTerrain?.({
    nearHeightTex: heightTex(N), farHeightTex: heightTex(F),
    nearBounds, nearRect, farBounds,
    nearRectSize: [rect.col1 - rect.col0 + 1, rect.row1 - rect.row0 + 1],
    maxHeight: Math.max(resort.far.level.elevation.max, resort.near.level.elevation.max),
  });

  return {
    object3d: group,
    heightAt: hf.heightAt,
    normalAt: hf.normalAt,
    maskAt: hf.maskAt,
    // 0..1, where the snow thins first (0 outside the near grid)
    exposureAt: (x, z) => {
      const i = Math.round((x - N.x0) / N.dx), j = Math.round((z - N.z0) / N.dz);
      return i < 0 || j < 0 || i >= N.width || j >= N.height ? 0 : exposure[j * N.width + i] / 255;
    },
    heightField: hf,
    material,
    textures: { mask: maskTex, piste: pisteTex },
    stats,
    /** Distance from the near centre to the farthest terrain corner: a safe camera.far. */
    horizonDistance: Math.hypot(Math.max(-fb.xmin, fb.xmax), Math.max(-fb.zmin, fb.zmax)) * 1.6,
  };
}

// Regular grid tiles over node range [c0..c1]×[r0..r1]. skip(c, r) drops cell (c, r).
function* gridTiles(g, grad, c0, c1, r0, r1, T, skip) {
  const W = g.width;
  for (let tr = r0; tr < r1; tr += T) {
    for (let tc = c0; tc < c1; tc += T) {
      const ce = Math.min(tc + T, c1), re = Math.min(tr + T, r1);
      const nx = ce - tc + 1, nz = re - tr + 1;
      const idx = [];
      for (let r = tr; r < re; r++) {
        for (let c = tc; c < ce; c++) {
          if (skip && skip(c, r)) continue;
          const a = (r - tr) * nx + (c - tc), b = a + 1, cc = a + nx, d = cc + 1;
          idx.push(a, cc, b, b, cc, d); // CCW seen from above (+y)
        }
      }
      if (idx.length === 0) continue;
      const pos = new Float32Array(nx * nz * 3), nor = new Float32Array(nx * nz * 3);
      let k = 0;
      for (let r = tr; r <= re; r++) {
        for (let c = tc; c <= ce; c++, k += 3) {
          const i = r * W + c;
          pos[k] = g.x0 + c * g.dx; pos[k + 1] = g.data[i]; pos[k + 2] = g.z0 + r * g.dz;
          const gx = grad.gx[i], gz = grad.gz[i], l = Math.sqrt(gx * gx + 1 + gz * gz);
          nor[k] = -gx / l; nor[k + 1] = 1 / l; nor[k + 2] = -gz / l;
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
      geo.setIndex(nx * nz > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
      yield geo;
    }
  }
}

// Vertical curtain along the near rectangle edge, both windings.
function skirt(g, grad, rect) {
  const W = g.width, nodes = [];
  for (let c = rect.col0; c <= rect.col1; c++) nodes.push([c, rect.row0]);
  for (let r = rect.row0 + 1; r <= rect.row1; r++) nodes.push([rect.col1, r]);
  for (let c = rect.col1 - 1; c >= rect.col0; c--) nodes.push([c, rect.row1]);
  for (let r = rect.row1 - 1; r >= rect.row0; r--) nodes.push([rect.col0, r]);
  const n = nodes.length;
  const pos = new Float32Array(n * 2 * 3), nor = new Float32Array(n * 2 * 3), idx = [];
  nodes.forEach(([c, r], j) => {
    const i = r * W + c, x = g.x0 + c * g.dx, z = g.z0 + r * g.dz, y = g.data[i];
    const gx = grad.gx[i], gz = grad.gz[i], l = Math.sqrt(gx * gx + 1 + gz * gz);
    for (let s = 0; s < 2; s++) {
      const k = (j * 2 + s) * 3;
      pos[k] = x; pos[k + 1] = y - s * SKIRT_DEPTH; pos[k + 2] = z;
      nor[k] = -gx / l; nor[k + 1] = 1 / l; nor[k + 2] = -gz / l;
    }
    if (j < n - 1) {
      const a = j * 2, b = a + 1, c2 = a + 2, d = a + 3;
      idx.push(a, b, c2, c2, b, d, a, c2, b, c2, d, b);
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

// Signed lateral offset (m) from the nearest piste centreline, on the near grid, for nodes
// on or next to the piste mask. Corduroy ribs follow its iso-lines, i.e. run parallel to
// the piste, the way a groomer lays them.
function pisteOffsets(pistes, g, mask) {
  const W = g.width, H = g.height, out = new Float32Array(W * H);
  const CELL = 40, segs = [], grid = new Map();
  const xmin = g.x0 - 300, xmax = g.x1 + 300, zmin = g.z0 - 300, zmax = g.z1 + 300;
  for (const p of pistes) {
    const pts = p.points;
    for (let i = 0; i + 1 < pts.length; i++) {
      const ax = pts[i][0], az = pts[i][2], bx = pts[i + 1][0], bz = pts[i + 1][2];
      if (Math.max(ax, bx) < xmin || Math.min(ax, bx) > xmax || Math.max(az, bz) < zmin || Math.min(az, bz) > zmax) continue;
      const s = segs.length;
      segs.push([ax, az, bx, bz]);
      for (let cx = Math.floor(Math.min(ax, bx) / CELL); cx <= Math.floor(Math.max(ax, bx) / CELL); cx++) {
        for (let cz = Math.floor(Math.min(az, bz) / CELL); cz <= Math.floor(Math.max(az, bz) / CELL); cz++) {
          const key = cx * 100003 + cz;
          let list = grid.get(key);
          if (!list) grid.set(key, (list = []));
          list.push(s);
        }
      }
    }
  }
  if (segs.length === 0) return out;
  // nodes on the piste mask, dilated by 2 so the bilinear lookup is sane at the piste edge
  const on = new Uint8Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
    if (mask.data[(r * W + c) * 4] === 0) continue;
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
      const rr = r + dr, cc = c + dc;
      if (rr >= 0 && rr < H && cc >= 0 && cc < W) on[rr * W + cc] = 1;
    }
  }
  for (let r = 0; r < H; r++) {
    const z = g.z0 + r * g.dz;
    for (let c = 0; c < W; c++) {
      if (!on[r * W + c]) continue;
      const x = g.x0 + c * g.dx;
      const kx = Math.floor(x / CELL), kz = Math.floor(z / CELL);
      let best = Infinity, bestT = 0;
      for (let ring = 1; ring <= 6; ring++) {
        for (let dx = -ring; dx <= ring; dx++) for (let dz = -ring; dz <= ring; dz++) {
          const list = grid.get((kx + dx) * 100003 + (kz + dz));
          if (!list) continue;
          for (const s of list) {
            const [ax, az, bx, bz] = segs[s];
            const ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez || 1e-9;
            const u = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / L2));
            const px = ax + ex * u - x, pz = az + ez * u - z, d2 = px * px + pz * pz;
            if (d2 < best) {
              best = d2;
              const side = ex * (z - az) - ez * (x - ax);
              bestT = (side >= 0 ? 1 : -1) * Math.sqrt(d2);
            }
          }
        }
        if (best <= (ring * CELL) ** 2) break; // cells within ±ring cover at least ring·CELL
      }
      out[r * W + c] = best === Infinity ? 0 : bestT;
    }
  }
  // Distance to a polyline has kinks on the inside of every bend (the bisector between two
  // segments), which would draw chevrons in the corduroy. Blurring a linear field leaves it
  // unchanged, so this only rounds the kinks, like a groomer's smooth line through a bend.
  blurMasked(out, on, W, H, 3, 3);
  return out;
}

// Box blur restricted to nodes with on[i] = 1, separable, repeated (~Gaussian).
function blurMasked(a, on, W, H, radius, iterations) {
  const tmp = new Float32Array(a.length);
  for (let it = 0; it < iterations; it++) {
    for (let pass = 0; pass < 2; pass++) {
      const src = pass === 0 ? a : tmp, dst = pass === 0 ? tmp : a;
      for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
        const i = r * W + c;
        if (!on[i]) { dst[i] = src[i]; continue; }
        let sum = 0, n = 0;
        for (let k = -radius; k <= radius; k++) {
          const rr = pass === 0 ? r : r + k, cc = pass === 0 ? c + k : c;
          if (rr < 0 || rr >= H || cc < 0 || cc >= W) continue;
          const j = rr * W + cc;
          if (on[j]) { sum += src[j]; n++; }
        }
        dst[i] = sum / n;
      }
    }
  }
}
