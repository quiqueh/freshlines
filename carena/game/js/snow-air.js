// The air a snowfall comes down in, as numbers: the wind that carries the flakes (it gusts, eases off and shifts a little), the
// thicker and thinner spells of it, and how big a flake is and how fast it falls. flakes.js draws it. Pure JS, no imports: runs in Node.
//
// createAir({ way, seed }) -> { update(dt), wind {x, z} m/s, drift {x, z} m carried since the start, spell 0..1 (1: the thickest) }
//   way: [x, z], which way the wind blows (its length doesn't matter)
export const WIND = { least: 0.9, most: 4.6, turn: 0.45, gust: 3.7, spell: 17 }; // m/s in a lull and in a gust; radians it shifts; s: how quickly each comes and goes

const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
/** smooth noise over time, 0..1 */
export function waver(t, seed) {
  const i = Math.floor(t), f = t - i, k = f * f * (3 - 2 * f);
  return hash(i + seed * 57.3) * (1 - k) + hash(i + 1 + seed * 57.3) * k;
}

export function createAir({ way = [0.6, 0.8], seed = 1 } = {}) {
  const l = Math.hypot(way[0], way[1]) || 1, x = way[0] / l, z = way[1] / l;
  const air = { wind: { x: 0, z: 0 }, drift: { x: 0, z: 0 }, spell: 0.5, update };
  let time = 0;
  function update(dt) {
    time += dt;
    air.spell = 0.7 * waver(time / WIND.spell, seed + 3) + 0.3 * waver(time / (WIND.spell * 0.37), seed + 4);
    // gusts: a slow push and a quicker one, stronger in a thick spell
    const push = 0.55 * waver(time / WIND.gust, seed) + 0.25 * waver(time / (WIND.gust * 0.33), seed + 1) + 0.2 * air.spell;
    const v = WIND.least + (WIND.most - WIND.least) * push, a = WIND.turn * (2 * waver(time / 6.1, seed + 2) - 1), c = Math.cos(a), s = Math.sin(a);
    air.wind.x = v * (x * c - z * s); air.wind.z = v * (x * s + z * c);
    air.drift.x += air.wind.x * dt; air.drift.z += air.wind.z * dt;
  }
  update(0);
  return air;
}

// Flakes: most are small, a few are big soft clumps. r: 0..1, this flake's own number
export const SIZE = { small: 0.007, big: 0.032, most: 2.6 };                  // m across; how rare the big ones are
export const sizeOf = (r) => SIZE.small + (SIZE.big - SIZE.small) * r ** SIZE.most;
export const FALL = { slowest: 0.8, more: 24 };                               // m/s, and how much more per m across (7 mm: 0.97, 32 mm: 1.6)
export const fallOf = (size) => FALL.slowest + FALL.more * size;
