// Running into granite blocks (crag-shapes.js). Pure JS: runs in Node tests. Resort-agnostic.
//
// createCragHits(rocks) -> { check(state) -> null | { knock, rock } | { block, rock, spot, out }, reset(), at(x, y, z), wayOut(x, z, ground, heading) }
//   rocks  as makeCrag takes them; one with solid: false is only to look at (the face of a cliff, under the edge)
//   check  once per physics step, as obstacles.js: knock: run into hard enough to be knocked down (the game puts the
//          rider down in front of it: board.js knockDown); block: touched softly, or sliding into it after a fall, or just
//          up again beside it: the game puts them on `spot` and turns their speed along it (board.js block)
//   at     the block a point is in, or null;  around(x, z) -> the blocks within a body's reach of there (fall-body.js)
//   wayOut -> { x, z, heading }: from beside one, the nearest free spot with an open way (nothing in it for OPEN m) near
//          `heading` (rad). ground(x, z): the snow's height; also(x, z): something else in the way there (trees); room: m free round
//          him if he stays where he is
import { makeCrag } from './crag-shapes.js';

export const KNOCK = 6 / 3.6;    // m/s into it: faster than this is a fall (obstacles.js: the same as Freshlines' Real)
const BODY = [0.4, 1.1];         // m over the snow under the board: a stone lower than the first is ridden over
const HALF = 0.25;               // m, half a rider
const CLEAR = 8;                 // m from where one knocked you down before it can again
const CELL = 16;
const OPEN = 16;                 // m
const FARTHER = 30;              // m: how far to look for a way out when there is none close by
const PUSH = 0.35;               // m a step: how fast you're slid out of one

export function createCragHits(rocks) {
  const grid = new Map(), all = rocks.filter((r) => r.solid !== false).map(makeCrag);
  for (const c of all) {
    const { x, z } = c.rock, r = c.reach + HALF;
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
      const k = i + ',' + j;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(c);
    }
  }
  const near = (x, z) => grid.get(Math.floor(x / CELL) + ',' + Math.floor(z / CELL)) || [];
  function deepest(x, y, z) {
    let best = null, deep = -HALF;
    for (const c of near(x, z)) {
      if (Math.hypot(x - c.rock.x, z - c.rock.z) > c.reach + HALF) continue;
      for (const h of BODY) { const d = c.inside(x, y + h, z); if (d > deep) { deep = d; best = { c, h }; } }
    }
    return best && { ...best, deep: deep + HALF };
  }
  let spent = null;
  const around = (x, z, far = 2.5) => { const all = new Set(); for (const dx of [-far, 0, far]) for (const dz of [-far, 0, far]) for (const c of near(x + dx, z + dz)) if (Math.hypot(x - c.rock.x, z - c.rock.z) < c.reach + far) all.add(c); return [...all]; };
  const at = (x, y, z) => near(x, z).find((c) => c.inside(x, y, z) > 0)?.rock ?? null;
  return {
    at, around,
    wayOut(x, z, ground, heading, also = null, room = 0) {
      const in_ = (px, pz) => { if (also?.(px, pz)) return true; const y = ground(px, pz); return at(px, y + BODY[0], pz) || at(px, y + BODY[1], pz); };
      const h0 = ground(x, z);
      let best = null, cost = Infinity;
      for (let r = 0; r <= (best ? 9 : FARTHER); r += 1.5) for (let i = 0; i < (r ? 16 : 1); i++) { // (shut in among blocks: further away)
        const px = x + r * Math.cos(i * Math.PI / 8), pz = z + r * Math.sin(i * Math.PI / 8);
        const up = ground(px, pz) - h0, dear = r + 2 * Math.max(0, up); // (rather down than up)
        if (dear >= cost || Math.abs(up) > 1 + 0.7 * r || ((r || room) && [0, 1, 2, 3, 4, 5].some((k) => in_(px + (r ? 1 : room) * Math.cos(k * Math.PI / 3), pz + (r ? 1 : room) * Math.sin(k * Math.PI / 3))))) continue;
        for (let k = 0; k <= 12; k++) { // straight on, then a little more to each side in turn
          const off = Math.ceil(k / 2) * 0.14, a = heading + (k & 1 ? 1 : -1) * off, dx = Math.sin(a), dz = -Math.cos(a);
          if (dear + 4 * off >= cost) break;
          let d = 0.6;
          for (; d < OPEN; d += 0.6) { const wide = Math.min(1.1, 0.3 + 0.2 * d); if ([-wide, 0, wide].some((o) => in_(px + dx * d - dz * o, pz + dz * d + dx * o))) break; }
          if (d >= OPEN) { cost = dear + 4 * off; best = { x: px, z: pz, heading: a }; break; }
        }
      }
      return best ?? { x, z, heading };
    },
    check(s) {
      const p = s.position, v = s.velocity;
      if (spent && Math.hypot(p.x - spent.x, p.z - spent.z) > CLEAR) spent = null;
      const hit = deepest(p.x, p.y, p.z);
      if (!hit) return null;
      // the way out, level: where it gets shallower
      const { c, h, deep } = hit, e = 0.12, f = (dx, dz) => c.inside(p.x + dx, p.y + h, p.z + dz);
      let nx = f(-e, 0) - f(e, 0), nz = f(0, -e) - f(0, e), l = Math.hypot(nx, nz);
      if (l < 1e-6) { nx = p.x - c.rock.x; nz = p.z - c.rock.z; l = Math.hypot(nx, nz) || 1; }
      nx /= l; nz /= l;
      const into = -(v.x * nx + v.z * nz);
      if (!s.fallen && into > KNOCK && !(spent && spent.rock === c.rock)) { spent = { rock: c.rock, x: p.x, z: p.z }; return { knock: true, rock: c.rock }; }
      const out = Math.min(PUSH, deep + 0.01);
      return { block: true, rock: c.rock, spot: { x: p.x + nx * out, z: p.z + nz * out }, out: { x: nx, z: nz } };
    },
    reset() { spent = null; },
    crags: all,
  };
}
