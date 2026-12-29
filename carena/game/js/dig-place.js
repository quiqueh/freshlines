// How the board presses into the snow, from moment to moment: where the cut runs, how wide and deep it is, which wall
// is steep, how much snow is pushed up on either side. Pure JS (imports only skier-pose.js and nose-turn.js, also pure): runs in Node
// tests. Resort-agnostic. dig.js draws it.
//
// createDigLogic({ softAt, skis, ski, spacing }) -> { step(state) -> { down, start, keep, head, nose }, reset() }
//   softAt(x, z): how soft the snow is (conditions.js softness)
//   ski     { tail, tip, apart(edge, plough) }: the cut begins at the skis' trailing ends (createTrail below), not under and ahead of
//           the boots; apart: m from the middle to each of those ends (figure-ski.js SKI_TRACE). Without it: as the board's
//   powder(x, z): m of loose powder on top: the track goes that much deeper, its edges softer
//   down    the board is on the snow (false: in the air, or on bare ground: nothing is cut)
//   start   set on the first step of a new line: the point behind the board where the cut begins, at no depth
//   keep    a point to keep, one every `spacing` metres, or null
//   head    the same under the board now (ski: at the trailing ends), and nose just ahead of it, where the cut ends at no depth
//   a point: {
//     x, z          middle of the cut
//     sx, sz        unit vector across the direction of travel (horizontal), to its right
//     half, depth   m: half the width, and how deep
//     left, right   m: how high the pushed-up snow stands on either side (right = towards sx, sz)
//     tilt          -1 .. 1: the floor leans towards the edge that cuts (+ right); 0 flat, both walls alike
//     rag           how ragged the walls are: ~0.35 a clean carve on groomed snow .. 1
//     lip           m: how wide the pushed-up snow is
//     scrape        0 .. 1: a skid on hard snow, scratched along the travel
//     apart         skis: m from the middle to each ski's own cut (0: one cut)
//     reach         m: beyond this, to either side, the snow is untouched
//   }
import { skiOnSnow } from './skier-pose.js';
import { touching } from './nose-turn.js';

const DEG = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const BOARD = { length: 1.56, half: 0.13 }, SKIS = { length: 1.72, half: 0.19 };
const EASE = 0.35; // m of travel over which the shape follows the board (an edge change is not a step)
export const AHEAD = 8; // (points at the most between the board's middle and where the cut ends: dig.js `ahead`)
export const LIP_REACH = 2.6, RAGGED = 1.25; // the lips end this many lip widths out; the walls wander out this much

// A ski's trace shows once its trailing end has passed: the tail, or the tip riding backwards; sideways, the whole ski at once.
// Whatever is cut stays where it is in the snow until the skis have slid off it: out of a stop, or when he starts to slide back.
// Knee-deep, or in loose powder, the skis run under the snow: there the trench is open all round them.
// createTrail({ tail, tip }) -> { at(state, dir, skid, loose) -> { x, z, moved, held, deep }, reset() }
//   dir: { x, z } of travel; skid 0..1; loose 0..1: down in powder. x, z: from the boots to where it begins; moved: m since the last time, in the snow;
//   held: he slides back over his own cut, nothing new yet (then a new line begins, at the other end of the skis);
//   deep 0..1: how far it is a trench
export function createTrail({ tail, tip }) {
  let was = null, end = 0, old = null, way = null; // end: m along the skis from the boots, + towards the tips; way: the travel as it was cut
  return {
    at(s, dir, skid, loose = 0) {
      const p = s.position, hx = Math.sin(s.heading || 0), hz = -Math.cos(s.heading || 0), on = hx * dir.x + hz * dir.z, cross = hz * dir.x - hx * dir.z;
      const deep = Math.max(loose, smoothstep(0.1, 0.5, s.surface?.deep || 0)), room = Math.abs(on) * (1 - deep);
      end = clamp(was ? end - (p.x - was.x) * hx - (p.z - was.z) * hz : on >= 0 ? -tail : tip, -tail * room, tip * room);
      was = { x: p.x, z: p.z };
      const held = !!way && way.x * dir.x + way.z * dir.z < 0 && Math.abs(end - (on >= 0 ? -tail : tip) * room) > 0.01;
      if (!held) way = dir;
      const along = end * (on >= 0 ? 1 : -1), side = end * cross * (1 - skid), x = dir.x * along - dir.z * side, z = dir.z * along + dir.x * side;
      const moved = old ? Math.hypot(p.x + x - old.x, p.z + z - old.z) : 0; old = { x: p.x + x, z: p.z + z };
      return { x, z, moved, held, deep };
    },
    reset() { was = old = way = null; end = 0; },
  };
}

// how far down (m) a board riding flat is drawn in `lay` m of loose snow: well into it, but only as far as the groove it opens there
// lets it. Down in the snow it rides nose up (rider.js), its tail lower than its middle: that must stay over the groove's bottom
export function boardDown(soft, lay) {
  const firm = 1 - smoothstep(0.15, 0.6, soft), groove = lerp(0.05 * soft * 2 / 3, 0.004, firm) + lay;
  return Math.min((1 + 0.4 * Math.min(1, soft)) * lay, (groove + 0.029) / 1.77);
}

export function createDigLogic({ softAt = () => 0, skis = false, ski = null, spacing = 0.4, powder = null } = {}) {
  const GEAR = skis ? SKIS : BOARD, trail = skis && ski ? createTrail(ski) : null, apartAt = trail ? ski.apart : skiOnSnow;
  let last = null, was = null, shape = null, dir = null, now = null, held = false;

  function reset() { last = was = shape = dir = now = null; held = false; trail?.reset(); }

  function shapeOf(s, soft, across) {
    const deep = s.surface?.deep || 0, edge = s.edgeAngle || 0, e = Math.abs(edge), slip = Math.min(s.slip || 0, 90 * DEG);
    const skid = smoothstep(5 * DEG, 18 * DEG, slip), firm = 1 - smoothstep(0.15, 0.6, soft);
    const on = smoothstep(3 * DEG, 14 * DEG, e), hard = smoothstep(12 * DEG, 50 * DEG, e); // on its edge; pressed hard
    // groomed snow: flat, the base only smooths it; on edge, a clean narrow cut
    const lay = powder ? powder(s.position.x, s.position.z) : 0; // (loose snow on hard: the base goes down through it to the hard, and opens it as wide as soft snow)
    const cut = skis ? 0.032 : 0.05, base = skis ? 0.045 : 0.13;
    const dFirm = lerp(0.004, 0.015 + 0.02 * hard, on) + lay;
    // soft snow: the whole base sinks (depths as you set them for the old trench: half, then a third less)
    const wSoft = lerp(skis ? 0.065 : 0.15, skis ? 0.32 : 0.25, deep) * (1 + 0.15 * hard), dSoft = Math.min(0.155, (0.05 * soft + 0.11 * deep) * 2 / 3 + lay);
    const wFirm = lerp(lerp(base, cut + 0.022 * hard, on), wSoft, Math.min(1, lay / 0.02));
    const sweep = 0.5 * GEAR.length * Math.sin(slip) + GEAR.half * Math.cos(slip); // sideways, its whole length
    const half = lerp(lerp(wSoft, wFirm, firm), sweep, skid), depth = lerp(lerp(dSoft, dFirm, firm), lerp(dSoft, 0.01 + lay, firm), skid);
    // the pushed-up snow: most on the outside of the turn, where the base pushes; scraped-off snow on both sides
    const lipBase = lerp(lerp(0.42 * depth + 0.004, 0.32 * depth + 0.001, firm), lerp(0.5 * depth + 0.01, 0.016, firm), skid);
    const out = lipBase * (1 + 0.7 * on), inn = lipBase * (1 - 0.65 * on * (1 - 0.6 * skid));
    const side = clamp(edge / (8 * DEG), -1, 1) * across; // + the edge that cuts is on the right of the travel
    const toRight = 0.5 + 0.5 * side;
    const lip = 0.03 + 0.9 * lipBase + 0.12 * lerp(0.25, 0.05, firm) + 0.05 * skid;
    const apart = skis ? apartAt(edge, s.plough || 0) * (1 - skid) * (1 - smoothstep(0.1, 0.5, deep)) : 0;
    return {
      half, depth, skid, left: lerp(inn, out, toRight), right: lerp(out, inn, toRight), tilt: side * on * (1 - skid) * lerp(0.45, 1, firm),
      rag: lerp(1, 0.35, firm * (1 - skid)) * (1 - 0.35 * Math.min(1.6, lay / 0.05)), lip, scrape: skid * firm, apart,
      // a carve on hard snow is cut by the edge, not under the board's middle (sunk in soft snow, nearer to it)
      off: skis ? 0 : (1 - skid) * (1 - deep) * GEAR.half * clamp(edge / (8 * DEG), -1, 1) * lerp(0.35, 1, firm),
    };
  }
  const withReach = (p) => ({ ...p, reach: p.apart + RAGGED * p.half + LIP_REACH * p.lip });
  const atNoDepth = (p) => withReach({ ...p, half: Math.max(0.02, p.half * 0.35), depth: 0, left: 0, right: 0, lip: 0.02 });

  function step(s) {
    const sf = s.surface;
    if (s.airborne || (sf && Math.max(sf.ground || 0, sf.rock || 0) > 0.5)) { const ended = !!last; reset(); return { down: false, start: null, keep: null, head: null, nose: null, ended }; }
    const p = s.position, v = s.velocity, vh = Math.hypot(v.x, v.z), nx = Math.sin(s.heading || 0), nz = -Math.cos(s.heading || 0);
    if (vh > 0.5) dir = { x: v.x / vh, z: v.z / vh }; else dir ??= { x: nx, z: nz };
    const sx = -dir.z, sz = dir.x, rx = Math.cos(s.heading || 0), rz = Math.sin(s.heading || 0);
    const want = shapeOf(s, softAt(p.x, p.z), Math.sign(rx * sx + rz * sz) || 1);
    const loose = powder ? Math.min(1, powder(p.x, p.z) / 0.02) : 0, t = trail?.at(s, dir, want.skid, loose);
    if (t?.held && now) { // the cut stays as it is, with the point at its end kept
      const first = !held; held = true; was = { x: p.x, z: p.z };
      return { ...now, start: null, keep: first ? now.head : null };
    }
    if (held) { reset(); return { down: false, start: null, keep: null, head: null, nose: null, ended: true }; }
    const press = touching(s, skis); if (press) { want.half += (Math.max(want.half, press.half) - want.half) * press.on; if (skis) { want.apart *= 1 - press.on * press.round; want.depth *= 1 + 0.5 * press.on; } } // (on its nose or tail: dug there, not under his feet; across his way both tips go through the one cut)
    const k = shape && was ? 1 - Math.exp(-(t ? t.moved : Math.hypot(p.x - was.x, p.z - was.z)) / EASE) : 1;
    if (!shape) shape = want; else for (const n of Object.keys(want)) shape[n] = lerp(shape[n], want[n], k);
    was = { x: p.x, z: p.z };
    const { off, skid, ...cut } = shape, own = 1 - (press?.on ?? 0); // (own: how much of it is still where the tails leave it)
    const head = withReach({ x: p.x + rx * off + (t?.x ?? 0) * own + (press?.x ?? 0), z: p.z + rz * off + (t?.z ?? 0) * own + (press?.z ?? 0), sx, sz, ...cut });
    // how far the board reaches ahead of its middle along the travel
    const slip = Math.min(s.slip || 0, 90 * DEG); let ahead = 0.42 * GEAR.length * Math.cos(slip) + GEAR.half * Math.sin(slip);
    if (t) ahead = lerp(0.2, ahead, t.deep); // (under the tails)
    if (press) ahead = lerp(ahead, press.ahead, press.on);
    const nose = atNoDepth({ ...head, x: head.x + dir.x * ahead, z: head.z + dir.z * ahead });
    const at = t ? head : p; let start = null, keep = null;
    if (!last) {
      const back = (m) => ({ ...head, x: head.x - dir.x * m, z: head.z - dir.z * m }), under = loose > 0;
      // (in loose snow it is open from the tail on, or standing still, and just landed, the snow would lie over the tail)
      start = atNoDepth(back(under ? ahead + 0.55 : ahead)); if (under) keep = back(ahead + 0.2);
      last = { x: at.x, z: at.z };
    }
    else if (Math.hypot(at.x - last.x, at.z - last.z) >= spacing) { keep = head; last = { x: at.x, z: at.z }; }
    now = { down: true, start, keep, head, nose, ended: false };
    return now;
  }
  return { step, reset };
}
