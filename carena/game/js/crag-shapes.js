// The shapes of granite blocks (crags.js draws them, crag-hits.js runs you into them, from the same numbers).
// Granite breaks along flat joints and weathers round at the edges: a block is one or a few solids, each cut by planes,
// its edges rounded. Pure JS, no imports: runs in Node tests. Resort-agnostic.
//
// makeCrag(rock) -> { rock, parts, reach, inside(x, y, z) }
//   rock    { kind: 'block' | 'tor' | 'lean' | 'stone', x, y, z, size: [thick, tall, long], turn, lean }: m; x, y, z the
//           middle of its foot; turn: which way its long side points (degrees, 0 north, clockwise); lean: how far its top
//           hangs over to the right of that way (degrees)
//   parts   [{ at(dx, dy, dz) -> metres from the part's middle to its skin that way, world(dx, dy, dz, r) -> [x, y, z] }]
//   reach   m: nothing of it is further than this from its foot
//   inside  how deep a point is inside it (m, along the way out from the part's middle); 0 or less: outside

const RAD = Math.PI / 180;
export function dice(seed) { // the same numbers every time for the same rock
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// one solid: half sizes hx, hy, hz (m), its corners cut off
function solid(rnd, [hx, hy, hz], { cuts, tilt, round, rough }) {
  const planes = [], add = (x, y, z, d) => { const l = Math.hypot(x, y, z); planes.push(x / l, y / l, z / l, d); };
  const j = () => (rnd() - 0.5) * 2 * tilt;
  for (const s of [-1, 1]) { add(s, j(), j(), hx); add(j(), s, j(), hy); add(j(), j(), s, hz); }
  for (let i = 0; i < cuts; i++) {
    // through a corner or an edge: never deeper than a third of the way in
    const sx = rnd() < 0.5 ? -1 : 1, sz = rnd() < 0.5 ? -1 : 1, sy = rnd() < 0.72 ? 1 : 0, k = 0.62 + 0.26 * rnd();
    const nx = sx * (0.35 + rnd()) / hx, ny = sy * (0.3 + rnd()) / hy, nz = sz * (0.35 + rnd()) / hz, l = Math.hypot(nx, ny, nz);
    add(nx, ny, nz, k * (Math.abs(nx) * hx + Math.abs(ny) * hy + Math.abs(nz) * hz) / l);
  }
  const sharp = 1 / round, a = rnd() * 9, b = rnd() * 9;
  return (x, y, z) => { // (x, y, z) a unit direction
    let sum = 0, least = Infinity;
    for (let i = 0; i < planes.length; i += 4) { const c = planes[i] * x + planes[i + 1] * y + planes[i + 2] * z; if (c > 0.03) { const r = planes[i + 3] / c; if (r < least) least = r; } }
    for (let i = 0; i < planes.length; i += 4) { const c = planes[i] * x + planes[i + 1] * y + planes[i + 2] * z; if (c > 0.03) sum += Math.exp((least - planes[i + 3] / c) * sharp); }
    const lumps = Math.sin(3.1 * x + a) * Math.sin(2.7 * y + b) * Math.sin(3.4 * z + a - b) + 0.45 * Math.sin(7.3 * x + b) * Math.sin(8.1 * y - a) * Math.sin(6.7 * z + a);
    return (least - Math.log(sum) / sharp) * (1 + rough * lumps);
  };
}

export function makeCrag(rock) {
  const [thick, tall, long] = rock.size, rnd = dice(Math.round(rock.x * 131 + rock.z * 977 + 40503));
  const list = []; // { mid: [x, y, z] in the rock's own frame, yaw, at }
  const put = (mid, yaw, half, o) => list.push({ mid, yaw: yaw * RAD, at: solid(rnd, half, o), most: Math.hypot(...half) });
  const small = Math.min(thick, tall, long);
  if (rock.kind === 'tor') {
    // slabs lying one on another, rounded by the weather, none quite over the one below
    const n = tall > 6 ? 4 : 3;
    let y = 0;
    for (let i = 0; i < n; i++) {
      const h = tall * [0.36, 0.27, 0.22, 0.15][i] * (n === 3 ? 1.18 : 1) * (0.92 + 0.16 * rnd()), k = 1 - 0.13 * i - 0.12 * rnd();
      put([(rnd() - 0.5) * 0.16 * thick, y + h * 0.5, (rnd() - 0.5) * 0.18 * long], (rnd() - 0.5) * 40, [thick / 2 * k, h * 0.56, long / 2 * k], { cuts: 5, tilt: 0.10, round: 0.10 * small * k, rough: 0.045 });
      y += h;
    }
  } else if (rock.kind === 'block' && tall > 5.5) {
    // a big one is split by its joints: the main block, one lying on it or standing against it
    const up = 0.60 + 0.16 * rnd();
    put([0, tall * up / 2, 0], 0, [thick / 2, tall * up * 0.53, long / 2], { cuts: 6, tilt: 0.12, round: 0.32, rough: 0.03 });
    put([(rnd() - 0.5) * 0.16 * thick, tall * (up + (1 - up) * 0.47), (rnd() - 0.5) * 0.2 * long], 6 + 16 * rnd(), [thick * (0.36 + 0.08 * rnd()), tall * (1 - up) * 0.58, long * (0.34 + 0.1 * rnd())], { cuts: 6, tilt: 0.16, round: 0.28, rough: 0.035 });
    const s = rnd() < 0.5 ? -1 : 1, h = tall * (0.34 + 0.22 * rnd());
    put([s * thick * 0.40, h * 0.45, (rnd() - 0.5) * 0.5 * long], 20 * (rnd() - 0.5), [thick * 0.24, h * 0.55, long * (0.24 + 0.12 * rnd())], { cuts: 5, tilt: 0.16, round: 0.24, rough: 0.035 });
  } else if (rock.kind === 'lean') put([0, tall / 2, 0], 0, [thick / 2, tall / 2, long / 2], { cuts: 7, tilt: 0.07, round: 0.38, rough: 0.028 });
  else if (rock.kind === 'stone') put([0, tall / 2, 0], 0, [thick / 2, tall * 0.55, long / 2], { cuts: 5, tilt: 0.22, round: 0.13 * small, rough: 0.06 });
  else put([0, tall / 2, 0], 0, [thick / 2, tall * 0.54, long / 2], { cuts: 7, tilt: 0.14, round: Math.min(0.3, 0.09 * small), rough: 0.035 });

  // the rock's own frame in the world: z along its long side, x to the right of it, leaning over its foot towards x
  const t = rock.turn * RAD, l = rock.lean * RAD, cl = Math.cos(l), sl = Math.sin(l);
  const X = [cl * Math.cos(t), -sl, cl * Math.sin(t)], Y = [sl * Math.cos(t), cl, sl * Math.sin(t)], Z = [Math.sin(t), 0, -Math.cos(t)];
  const parts = list.map(({ mid, yaw, at, most }) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const ax = [0, 1, 2].map((i) => c * X[i] + s * Z[i]), az = [0, 1, 2].map((i) => c * Z[i] - s * X[i]);
    const m = [rock.x, rock.y, rock.z].map((v, i) => v + mid[0] * X[i] + mid[1] * Y[i] + mid[2] * Z[i]);
    return {
      at, mid: m, most: most * 1.08,
      world: (x, y, z, r) => [0, 1, 2].map((i) => m[i] + r * (x * ax[i] + y * Y[i] + z * az[i])),
      inside(px, py, pz) {
        const dx = px - m[0], dy = py - m[1], dz = pz - m[2], d = Math.hypot(dx, dy, dz);
        if (d > most * 1.08 + 2) return most * 1.08 - d; // (far off: how far it is at least. Not nearer than that, or its edge would be felt as a wall in the air)
        if (d < 1e-6) return small / 2;
        return at((dx * ax[0] + dy * ax[1] + dz * ax[2]) / d, (dx * Y[0] + dy * Y[1] + dz * Y[2]) / d, (dx * az[0] + dy * az[1] + dz * az[2]) / d) - d;
      },
    };
  });
  const foot = [rock.x, rock.y, rock.z];
  return {
    rock, parts,
    reach: Math.max(...parts.map((p) => Math.hypot(p.mid[0] - foot[0], p.mid[2] - foot[2]) + p.most)),
    inside: (x, y, z) => Math.max(...parts.map((p) => p.inside(x, y, z))),
  };
}
