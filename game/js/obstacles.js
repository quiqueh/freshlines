// What knocks a rider down: tree trunks, boulders and lift towers as circles on the ground, lift stations as
// boxes, and when running into one is a fall (the player's level). Pure JS, no imports: runs in Node tests.
// Resort-agnostic (it works from where the trees, the stones and the lifts were placed).
//
// createObstacles({ trees, boulders, towers, stations }) -> { at(x, z) -> obstacle | null, count }
//   trees: as forest.js placeTrees returns ({ count, x, z, height }), or null; boulders: as boulders-place.js
//   placeBoulders returns ([{ x, z, size }]), or null; towers ([{ x, z, r }]) and stations ([{ x, z, len, wid,
//   dx, dz }], len along the unit line (dx, dz)): as markers-place.js liftSolids returns, or null
//   obstacle: { kind: 'tree' | 'rock' | 'tower' | 'station', x, z, ... } (a round one: r = m from its middle
//   within which a rider has run into it)
// wayOut(obstacle, x, z, hint) -> { x, z, nx, nz }: for a point inside it, the nearest spot outside and the unit
//   direction out (a round one: straight out from its middle; a station: through its nearest wall). hint { x, z }:
//   which way out when the point is on its very middle
// createHits(obstacles) -> { check(state, level) -> null | { knock, o } | { block, o, spot, out }, reset() }
//   check: once per physics step, for a rider at Real or Rare ('never', or any other level: always null, they
//   ride through everything as ever). In something solid:
//     knock: run into it hard enough to be knocked down at this level (the speed INTO it, not along it, over
//            HIT_SPEED). The game puts the rider down in front of it (board.js knockDown).
//     block: touched more softly than that, or already down and sliding into it, or just up again beside the one
//            that knocked them down (it lets them by, as far as falling goes, until they are CLEAR m from where
//            it happened): they cannot enter it. The game puts them on `spot` and takes away their speed against
//            `out` (board.js block), so they go round it.

export const RIDER_R = 0.3;                                // m, half a rider
export const trunkRadius = (height) => 0.15 + 0.012 * height; // m: a 22 m fir 0.41, a 6 m pine 0.22 (the branches don't count)
export const rockRadius = (size) => 0.45 * size;           // m: a stone `size` across, a little inside its widest
// running into one faster than this is a fall: at Real above walking pace, at Rare only at speed
export const HIT_SPEED = { never: Infinity, rare: 30 / 3.6, real: 6 / 3.6 }; // m/s

const CELL = 8; // m: a grid of lists, so a look-up reads a few obstacles, not all of them
export const CLEAR = 8; // m

export function createObstacles({ trees = null, boulders = null, towers = null, stations = null } = {}) {
  const grid = new Map();
  let count = 0;
  const add = (kind, x, z, r) => {
    const key = Math.floor(x / CELL) + ',' + Math.floor(z / CELL);
    let list = grid.get(key);
    if (!list) grid.set(key, list = []);
    list.push({ kind, x, z, r: r + RIDER_R });
    count++;
  };
  if (trees) for (let i = 0; i < trees.count; i++) add('tree', trees.x[i], trees.z[i], trunkRadius(trees.height[i]));
  if (boulders) for (const b of boulders) add('rock', b.x, b.z, rockRadius(b.size));
  if (towers) for (const t of towers) add('tower', t.x, t.z, t.r);
  // stations: few (two per lift), each a box on the ground, half a rider wider all round
  const boxes = (stations || []).map((s) => ({ kind: 'station', x: s.x, z: s.z, dx: s.dx, dz: s.dz, hl: s.len / 2 + RIDER_R, hw: s.wid / 2 + RIDER_R }));
  count += boxes.length;

  // the obstacle (x, z) is inside: a station if in one, else the nearest round one
  function at(x, z) {
    for (const b of boxes) {
      const ex = x - b.x, ez = z - b.z;
      if (Math.abs(ex * b.dx + ez * b.dz) < b.hl && Math.abs(ex * b.dz - ez * b.dx) < b.hw) return b;
    }
    const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    let best = null, bestD = Infinity;
    for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) {
      const list = grid.get(i + ',' + j);
      if (!list) continue;
      for (const o of list) {
        const d = Math.hypot(o.x - x, o.z - z);
        if (d < o.r && d < bestD) { best = o; bestD = d; }
      }
    }
    return best;
  }
  return { at, count };
}

const EPS = 1e-4; // m outside: the spot is not in it any more
export function wayOut(o, x, z, hint = null) {
  if (o.kind === 'station') {
    // in the box's own frame: `al` along its lift, `ac` across; out through the wall that is nearest
    const ex = x - o.x, ez = z - o.z;
    let al = ex * o.dx + ez * o.dz, ac = ex * o.dz - ez * o.dx, nl = 0, nc = 0;
    if (o.hl - Math.abs(al) < o.hw - Math.abs(ac)) { nl = al < 0 ? -1 : 1; al = nl * (o.hl + EPS); }
    else { nc = ac < 0 ? -1 : 1; ac = nc * (o.hw + EPS); }
    return { x: o.x + al * o.dx + ac * o.dz, z: o.z + al * o.dz - ac * o.dx, nx: nl * o.dx + nc * o.dz, nz: nl * o.dz - nc * o.dx };
  }
  let nx = x - o.x, nz = z - o.z, d = Math.hypot(nx, nz);
  if (d < 1e-9) { nx = hint ? hint.x : 1; nz = hint ? hint.z : 0; d = Math.hypot(nx, nz) || 1; if (!hint || d < 1e-9) { nx = 1; nz = 0; d = 1; } }
  nx /= d; nz /= d;
  return { x: o.x + nx * (o.r + EPS), z: o.z + nz * (o.r + EPS), nx, nz };
}

export function createHits(obstacles) {
  let spent = null;  // { o, x, z }: the one that has just knocked them down, and where
  return {
    check(s, level) {
      const limit = HIT_SPEED[level];
      if (!(limit < Infinity)) return null;               // Never (or no level): through everything
      const p = s.position, v = s.velocity;
      if (spent && Math.hypot(p.x - spent.x, p.z - spent.z) > CLEAR) spent = null;
      const o = obstacles.at(p.x, p.z);
      if (!o) return null;
      if (o.kind === 'rock' && s.airborne) return null;   // over a stone in the air: clear of it (a tree, a tower, a station: taller than any jump)
      const w = wayOut(o, p.x, p.z, { x: -v.x, z: -v.z });
      const into = -(v.x * w.nx + v.z * w.nz);            // m/s into it
      if (!s.fallen && into > limit && !(spent && spent.o === o)) {
        spent = { o, x: p.x, z: p.z };
        return { knock: true, o };
      }
      return { block: true, o, spot: { x: w.x, z: w.z }, out: { x: w.nx, z: w.nz } };
    },
    reset() { spent = null; },
  };
}
