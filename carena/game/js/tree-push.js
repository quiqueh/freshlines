// Trees push you gently aside: riding at one, your line bends into the nearest gap before you're there; your speed stays. Pure JS, no imports.
//
// createTreePush(trees, terrain) -> { steer(state, dt) -> 0..1, near(x, z) }
//   trees  as forest.js placeTrees returns: { count, x, y, z, height, width }
//   steer  (state, dt, fast) once per physics step, after the board's: turns the velocity (and on the snow the board with it) away from the
//          trunks ahead; what still comes too close is slid round it, never stopped. -> how hard a branch brushes you now.
//          fast (m/s, or nothing): going faster than that straight at a trunk, nobody leads you round it; but once you're being led, you are led
//          past all that stands there (your line may swing across the next trunk on the way round this one)
//   reset  another ride begins
//   near   the trees in the squares round a place (indices)
//   hit(state, fast) -> { x, z, into, tree } | null: into a tree's branches just now, towards the trunk: which way is out, and how fast you go into it
//          (m/s); with fast only if you go faster than that and straight at the trunk
//   among(x, z)  whether there are branches there
//   sun(x, y, z, to) -> 0..1, how much sun the trees let through to there
//   around(x, z) -> the trees within a body's reach of there, for fall-body.js: { soft, inside(x, y, z), out(x, z), branch(angle, up) }: branches that
//          give and throw him back out, so that he comes down in the open and not in among them; branch: a place on their edge (the snow drops off there)
const HALF = 0.3;          // m, half a rider
const AHEAD = [9, 1.1];   // m, s: how far ahead it looks: at least, and by speed
const CROWN = 0.36;        // of the tree's width: from there in, the branches hold a body
const BRUSH = 0.30;        // of the lowest branches' reach: that close to the trunk you still pass
const MOST = 6;          // rad/s it bends your line at most
const DOWN = [0.6, 14];     // rad, m per rad: the gaps that lead further from straight down the hill than that count as less open (or one pine hands you to the next, right out across the slope)
const STEP = 0.06, STEPS = 16; // rad, times: the gaps it looks at, to each side
const CELL = 8;            // m

export const trunk = (height) => 0.15 + 0.012 * height; // m (as obstacles.js)

export function createTreePush(trees, terrain) {
  const grid = new Map(), none = [];
  let reach = 0, side = 0, led = false; // (side: which way round, once begun)
  const solid = (i) => trunk(trees.height[i]) + HALF; // m from its middle you'd strike the trunk itself
  const gap = (i) => trunk(trees.height[i]) + HALF + BRUSH * 0.5 * trees.width[i]; // m from the trunk's middle you're led past at
  for (let i = 0; i < trees.count; i++) {
    const k = Math.floor(trees.x[i] / CELL) + ',' + Math.floor(trees.z[i] / CELL);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
    reach = Math.max(reach, gap(i));
  }
  const cell = (i, j) => grid.get(i + ',' + j) || none;
  function* within(x, z, r) {
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) yield* cell(i, j);
  }
  function turn(s, by) {
    const v = s.velocity, c = Math.cos(by), n = Math.sin(by), x = v.x * c - v.z * n;
    v.z = v.x * n + v.z * c; v.x = x;
    if (!s.airborne) s.heading += by;
  }
  const crown = (i, up) => CROWN * trees.width[i] * Math.max(0, 1 - Math.max(0, up) / trees.height[i]); // m, how far out the branches hold at that height
  const blocks = new Map(), block = (i) => {
    if (!blocks.has(i)) { const x = trees.x[i], y = trees.y[i], z = trees.z[i]; blocks.set(i, { soft: true, inside: (px, py, pz) => crown(i, py - y) - Math.hypot(px - x, pz - z), out: (px, pz) => { const l = Math.hypot(px - x, pz - z) || 1; return [(px - x) / l, 0, (pz - z) / l]; }, branch: (a, up) => { const r = 1.15 * crown(i, up); return [x + r * Math.cos(a), y + up, z + r * Math.sin(a)]; } }); }
    return blocks.get(i);
  };
  return {
    around: (x, z, far = 2) => [...within(x, z, far + reach)].filter((i) => Math.hypot(trees.x[i] - x, trees.z[i] - z) < far + crown(i, 0)).map(block),
    hit(s, fast = 0) {
      const p = s.position, v = s.velocity, vh = Math.hypot(v.x, v.z); if (vh < 0.3 || vh < fast || (fast && led)) return null;
      for (const i of within(p.x, p.z, reach + 1)) {
        const x = p.x - trees.x[i], z = p.z - trees.z[i], d = Math.hypot(x, z) || 1e-6, on = -(x * v.x + z * v.z) / vh; if (on <= 0 || d >= crown(i, 1.1) + HALF + vh / 60 || Math.abs(x * v.z - z * v.x) / vh > (fast ? solid(i) : gap(i)) || p.y > trees.y[i] + trees.height[i] * 0.8) continue;
        return { x: x / d, z: z / d, into: vh * on / d, tree: i };
      }
      return null;
    },
    among: (x, z) => { for (const i of within(x, z, reach + 1)) if (Math.hypot(x - trees.x[i], z - trees.z[i]) < 0.7 * crown(i, 0)) return true; return false; },
    sun(x, y, z, to) { // (a tree's shape as a cone; to: towards the sun)
      const h = to.x * to.x + to.z * to.z; if (h < 1e-4) return 1; let open = 1;
      for (const i of within(x, z, 36)) { const a = trees.x[i] - x, b = trees.z[i] - z, t = Math.max(0, (a * to.x + b * to.z) / h), up = y + t * to.y - trees.y[i], r = 0.5 * trees.width[i] * (1 - Math.max(0, up) / trees.height[i]); if (r > 0) open = Math.min(open, Math.max(0, Math.min(1, (Math.hypot(a - t * to.x, b - t * to.z) - 0.6 * r) / (0.5 * r)))); }
      return 0.15 + 0.85 * open; // (a little always comes through)
    },
    near: (x, z) => [...within(x, z, CELL)],
    reset() { led = false; },
    steer(s, dt, fast = Infinity) {
      const p = s.position, v = s.velocity, vh = Math.hypot(v.x, v.z);
      if (vh < 0.3) return 0;
      // the gap ahead that's nearest to where you're going: straight on if that's open, else a little more to each side in turn
      const far = Math.max(AHEAD[0], AHEAD[1] * vh), dx = v.x / vh, dz = v.z / vh, list = [];
      let brush = 0, first = far;
      for (const i of within(p.x, p.z, far + reach)) {
        const x = trees.x[i] - p.x, z = trees.z[i] - p.z, d = Math.hypot(x, z), r = gap(i);
        if (d > far + r || p.y > trees.y[i] + trees.height[i] * 0.8) continue;
        if (d < r) brush = Math.max(brush, 1 - (d - trunk(trees.height[i]) - HALF) / r);
        list.push([x * dx + z * dz, z * dx - x * dz, r, solid(i)]); // m ahead, m to the right of your line, m to keep from it, m to strike it
      }
      const shut = (a, k) => { // the first tree in the way going a radians to the right, keeping k of the distance; far: none
        const c = Math.cos(a), n = Math.sin(a);
        let at = far;
        for (const [on, off, r] of list) { const f = on * c + off * n, o = off * c - on * n; if (f > 0 && f < at && Math.abs(o) < r * k) at = f; }
        return at;
      };
      first = shut(0, 1);
      if (vh > fast && !led && list.some(([on, off, , hard]) => on === first && Math.abs(off) < hard)) { side = 0; return Math.min(1, brush); }
      led = first < far;
      if (led) {
        let best = 0, much = -99;
        const fx = terrain.heightAt(p.x - 2, p.z) - terrain.heightAt(p.x + 2, p.z), fz = terrain.heightAt(p.x, p.z - 2) - terrain.heightAt(p.x, p.z + 2);
        const down = Math.hypot(fx, fz) > 0.3 ? Math.atan2(fz * dx - fx * dz, fx * dx + fz * dz) : 0; // (rad to the right of your line)
        const across = (a) => DOWN[1] * Math.max(0, Math.abs(Math.atan2(Math.sin(a - down), Math.cos(a - down))) - DOWN[0]);
        for (let i = 1; i <= 2 * STEPS; i++) { // (once it has begun to one side it goes on to that side)
          const a = Math.ceil(i / 2) * STEP * (i & 1 ? side || 1 : -(side || 1)), open = shut(a, 1) - 6 * Math.abs(a) - across(a);
          if (open > much + 0.5) { much = open; best = a; }
          if (open >= far - 6 * Math.abs(a) - 1e-6) break;
        }
        side = Math.sign(best);
        turn(s, Math.max(-MOST, Math.min(MOST, 4 * best * vh / Math.max(first, 1.2))) * dt);
      } else side = 0;
      // right against a trunk after all: out of it, and along it with all your speed
      for (const i of within(p.x, p.z, 1)) {
        const x = p.x - trees.x[i], z = p.z - trees.z[i], d = Math.hypot(x, z) || 1e-6, r = trunk(trees.height[i]) + HALF;
        if (d >= r || p.y > trees.y[i] + trees.height[i] * 0.8) continue;
        const nx = x / d, nz = z / d, h = Math.hypot(v.x, v.z), into = v.x * nx + v.z * nz;
        p.x = trees.x[i] + nx * r; p.z = trees.z[i] + nz * r;
        const y = terrain.heightAt(p.x, p.z);
        if (!s.airborne || p.y < y) p.y = y;
        if (into < 0) {
          let tx = v.x - into * nx, tz = v.z - into * nz, l = Math.hypot(tx, tz);
          if (l < 1e-3) { tx = -nz; tz = nx; l = 1; }
          const was = Math.atan2(v.x, -v.z);
          v.x = tx / l * h; v.z = tz / l * h;
          if (!s.airborne) s.heading += Math.atan2(Math.sin(Math.atan2(v.x, -v.z) - was), Math.cos(Math.atan2(v.x, -v.z) - was));
        }
        brush = 1;
      }
      return Math.max(0, Math.min(1, brush));
    },
  };
}
