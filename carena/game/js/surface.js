// What's under the board: snow, bare ground (dry grass and earth) or rock. The same rules and noise the
// terrain shader (shaders/snow.glsl.js) uses for its bare ground and exposed rock, so what you hear and
// feel matches what you see (the shader's finest detail aside). Pure JS: runs in Node tests.
//
// createSurface({ maskAt, exposureAt, normalAt, noise, snowDepth, wholeMask }) -> surfaceAt(x, z) -> { ground, rock }
//   maskAt(x, z) -> { piste, forest, rock }; exposureAt(x, z) -> 0..1; normalAt(x, z, out) -> unit normal
//   noise: makeNoiseField(256, 32) (noise.js; the shader's tNoise); snowDepth: () -> 0..1 (uSnowDepth)
//   wholeMask: the masks are drawn whole (FORMAT.md masks.whole): no bare ground, only the rock drawn there
//   ground, rock: 0..1 cover (they don't add up: rock wins where both)
import { sampleNoise } from './noise.js';

const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function createSurface({ maskAt, exposureAt, normalAt, noise, snowDepth = () => 0.8, wholeMask = false }) {
  const tv = (x, z) => sampleNoise(noise, x, z);
  const n = { x: 0, y: 1, z: 0 };
  return function surfaceAt(x, z) {
    const m = maskAt(x, z);
    const depth = snowDepth();
    const pisteAmt = smoothstep(0.15, 0.6, m.piste);
    const nLarge = tv(x / 140, z / 140) + 0.5 * tv(x / 47 + 3.1, z / 47 + 3.1);
    // deep snow buries rock and ground (shader: buried, gone)
    const buried = 2.0 * Math.max(0, depth - 0.8), gone = 1 - smoothstep(1.1, 1.2, depth);
    // bare ground: exposure beats the snow depth (shader: arg, groundCover)
    let ground = 0;
    const exposure = exposureAt(x, z);
    if (!wholeMask && exposure + 0.4 + 0.08 * nLarge - depth > -0.14) {
      const brk = 0.55 * tv(x / 13 + 6.1, z / 13 + 6.1) + 0.3 * tv(x / 4.1 + 1.9, z / 4.1 + 1.9) + 0.15 * tv(x / 1.3 + 4.7, z / 1.3 + 4.7);
      const arg = exposure + 0.4 * brk + 0.08 * nLarge - depth;
      ground = smoothstep(0, 0.05, arg) * (1 - pisteAmt) * (1 - smoothstep(0.2, 0.6, m.forest)) * gone;
    }
    // exposed rock on steep faces (shader: rockCover, with its coarse relief instead of the fine one)
    let rock = 0;
    normalAt(x, z, n);
    if (m.rock > 0.12 && (n.y < 0.95 || m.rock > 0.4)) {
      const steep = smoothstep(0.93, 0.80, n.y);
      const rockH = 1.4 + 0.5 * tv(x / 37 + 3, z / 37 + 3);
      rock = smoothstep(0.43, 0.57, m.rock + 0.5 * (rockH - 1.4) - 0.7 * (1 - steep) + 0.35 * (0.8 - depth) - buried) * (1 - pisteAmt) * gone;
    }
    return { ground, rock };
  };
}
