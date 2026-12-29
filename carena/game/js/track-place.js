// What the board leaves in the snow: one track point every SPACING metres, and how much snow
// it sprays. Pure JS (imports only skier-pose.js, dig-place.js and nose-turn.js, also pure, for where the skis and the board are): runs in Node tests.
// Resort-agnostic.
//
// createTrackLogic({ pisteAt, softAt, spacing, skis, ski }) -> { step(state, dt) -> { point, spray }, reset() }
//   skis: two thin lines (tracks.js draws a carve's strip as a pair), centred between the boots and as far
//         apart as the skis are on the snow (point.apart); a skid sweeps both skis' length
//   ski: { tail, tip, apart(edge, plough) }: the line begins at the skis' trailing ends, that far from the middle (dig-place.js
//        createTrail; the new skier's: figure-ski.js SKI_TRACE). Without it: under the boots, as far apart as today's skier's
//   softAt(x, z): how soft the snow is (conditions.js softness; default 1 - piste)
//   state: board.state (position, velocity, heading, edgeAngle, slip, speed, airborne, normal, surface)
//   point (or null): {
//     x, y, z            centre of the mark on the snow
//     nx, ny, nz         snow normal there
//     sx, sz             unit vector across the direction of travel (horizontal)
//     width              m
//     apart              skis only: m from the strip's middle to each of the two lines (where each ski runs on
//                        the snow: 0.12 riding flat, more in a snowplough, up to 0.45 leaning 65 degrees)
//     skid               0 = clean carve line, 1 = full sideways scrape
//     powder             softness: 0 = groomed piste, 1 = off-piste snow, more in deep powder
//     depth              m: how deep the trough is (0 on groomed snow: only a groove; ~3 cm off-piste,
//                        ~4.5 cm in deep powder, ~13 cm knee-deep)
//     gap                true: don't join this point to the previous one (after air or a restart)
//   }
//   spray: { carve, skid } particles per second to emit (0 when gliding or in the air)

import { skiOnSnow } from './skier-pose.js';
import { createTrail } from './dig-place.js';
import { touching } from './nose-turn.js';

const DEG = Math.PI / 180;
const BOARD = { length: 1.56, halfWidth: 0.13 };
const SKIS = { length: 1.72, halfWidth: 0.19, line: 0.11 };  // halfWidth: both skis side by side; line: one ski's cut and its soft edges
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function createTrackLogic({ pisteAt = () => 1, softAt = null, spacing = 0.5, skis = false, ski = null } = {}) {
  const GEAR = skis ? SKIS : BOARD, trail = skis && ski ? createTrail(ski) : null, apartAt = trail ? ski.apart : skiOnSnow;
  let last = null, gap = true, wPrev = null, kPrev = 0;

  function reset() { last = null; gap = true; wPrev = null; kPrev = 0; trail?.reset(); }

  function lift() { gap = true; trail?.reset(); }

  function step(s, dt = 1 / 60) {
    const v = s.velocity, vh = Math.hypot(v.x, v.z);
    const p = s.position;
    if (s.airborne || vh < 0.3) {
      if (s.airborne) lift();
      return { point: null, spray: { carve: 0, skid: 0 } };
    }
    // on bare ground or rock (board.state.surface): no snow to cut or throw; the track breaks there
    const sf = s.surface;
    if (sf && Math.max(sf.ground, sf.rock) > 0.5) {
      lift();
      return { point: null, spray: { carve: 0, skid: 0 } };
    }
    const slip = s.slip || 0;
    const skid = smoothstep(5 * DEG, 18 * DEG, slip);
    const edge = Math.abs(s.edgeAngle || 0);
    const powder = softAt ? softAt(p.x, p.z) : 1 - Math.min(1, Math.max(0, pisteAt(p.x, p.z)));

    // spray: hard carves throw a little off the edge; skids throw a fan
    // knee-deep (s.surface.deep): every turn, even a gentle one, throws a plume
    const deep = s.surface?.deep || 0;
    const carveSpray = (1 - skid) * smoothstep((25 - 17 * deep) * DEG, (45 - 20 * deep) * DEG, edge) * smoothstep(3, 12, vh) * 40 * (0.7 + 0.3 * powder) * (1 + 3 * deep);
    const skidSpray = skid * smoothstep(2, 8, vh) * (90 + 60 * powder) * (1 + deep);
    const spray = { carve: carveSpray, skid: skidSpray };

    const t = trail?.at(s, { x: v.x / vh, z: v.z / vh }, skid), press = touching(s, skis), own = 1 - (press?.on ?? 0), at = { x: p.x + (t?.x ?? 0) * own, z: p.z + (t?.z ?? 0) * own }; // (press: on its nose or tail: there, not under his feet)
    if (t?.held) { gap = true; return { point: null, spray }; } // back over his own line: a new one begins at the other end
    if (last && Math.hypot(at.x - last.x, at.z - last.z) < spacing) return { point: null, spray };

    // across the travel direction, pointing to the board's right (toe side when riding forward)
    const sx = -v.z / vh, sz = v.x / vh;
    // board right axis (toe side) to put a carve's line on the engaged edge
    const rx = Math.cos(s.heading || 0), rz = Math.sin(s.heading || 0);
    const side = Math.sign(s.edgeAngle || 0);
    // (skis: the pair of lines sits centred between the boots)
    const off = skis ? 0 : (1 - skid) * (1 - deep) * BOARD.halfWidth * side; // knee-deep: the sunk board's middle
    // footprint across the travel direction: a carve is a thin cut, a skid sweeps the board's length
    const sweep = GEAR.length * Math.sin(Math.min(slip, 90 * DEG)) + 2 * GEAR.halfWidth * Math.cos(Math.min(slip, 90 * DEG));
    let carveW = 0.07 + 0.05 * smoothstep(20 * DEG, 50 * DEG, edge); // the cut plus the snow it pushes aside
    // skis: the two lines run where the skis do (they stood a fixed 34 cm apart: inside the skis in a carve,
    // outside them riding flat); the strip holds both, and a snowplough's tails apart
    const apart = skis ? apartAt(s.edgeAngle || 0, s.plough || 0) * (press ? 1 - press.on * press.round : 1) : 0;
    if (skis) carveW = 2 * apart + SKIS.line + (carveW - 0.07) + 0.25 * (s.plough || 0);
    let width = carveW + (sweep - carveW) * skid;
    width *= 1 + 0.6 * powder;                                       // soft snow: a wider trough
    width = Math.max(width, 0.5 * deep);                             // knee-deep: the sunk board's trench
    // smooth from point to point: an edge change's brief skid widens the mark gradually, not as a block
    const k = gap || wPrev === null ? 1 : 0.35;
    width = wPrev === null ? width : wPrev + (width - wPrev) * k;
    const skidS = gap ? skid : kPrev + (skid - kPrev) * k;
    // (the lines themselves are not eased: they are where the skis are at this point; the strip always holds them)
    if (skis) width = Math.max(width, 2 * apart + SKIS.line);
    wPrev = width; kPrev = skidS;
    const n = s.normal || { x: 0, y: 1, z: 0 };
    const point = {
      x: at.x + rx * off + (press?.x ?? 0), y: p.y, z: at.z + rz * off + (press?.z ?? 0),
      nx: n.x, ny: n.y, nz: n.z, sx, sz, width, skid: skidS, powder, gap,
      ...(skis ? { apart } : null),
      // your call: half, then a third less. Skis: two grooves, not one hollow, unless knee-deep (both skis sink in one trench)
      depth: powder < 0.5 || (skis && deep < 0.3) ? 0 : Math.min(0.155, (0.05 * powder + 0.11 * deep) * 2 / 3),
    };
    last = { x: p.x, z: p.z };
    gap = false;
    return { point, spray };
  }

  return { step, reset };
}
