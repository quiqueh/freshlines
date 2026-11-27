// What the board leaves in the snow: one track point every SPACING metres, and how much snow
// it sprays. Pure JS, no imports: runs in Node tests. Resort-agnostic.
//
// createTrackLogic({ pisteAt, softAt, spacing, skis }) -> { step(state, dt) -> { point, spray }, reset() }
//   skis: two thin lines (tracks.js draws a carve's strip as a pair), centred between the boots;
//         a skid sweeps both skis' length
//   softAt(x, z): how soft the snow is (conditions.js softness; default 1 - piste)
//   state: board.state (position, velocity, heading, edgeAngle, slip, speed, airborne, normal, surface)
//   point (or null): {
//     x, y, z            centre of the mark on the snow
//     nx, ny, nz         snow normal there
//     sx, sz             unit vector across the direction of travel (horizontal)
//     width              m
//     skid               0 = clean carve line, 1 = full sideways scrape
//     powder             softness: 0 = groomed piste, 1 = off-piste snow, more in deep powder
//     depth              m: how deep the trough is (0 on groomed snow: only a groove; ~3 cm off-piste,
//                        ~4.5 cm in deep powder, ~13 cm knee-deep)
//     gap                true: don't join this point to the previous one (after air or a restart)
//   }
//   spray: { carve, skid } particles per second to emit (0 when gliding or in the air)

const DEG = Math.PI / 180;
const BOARD = { length: 1.56, halfWidth: 0.13 };
const SKIS = { length: 1.72, halfWidth: 0.19, apart: 0.30 }; // halfWidth: both skis side by side; apart: the two lines
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function createTrackLogic({ pisteAt = () => 1, softAt = null, spacing = 0.5, skis = false } = {}) {
  const GEAR = skis ? SKIS : BOARD;
  let last = null, gap = true, wPrev = null, kPrev = 0;

  function reset() { last = null; gap = true; wPrev = null; kPrev = 0; }

  function step(s, dt = 1 / 60) {
    const v = s.velocity, vh = Math.hypot(v.x, v.z);
    const p = s.position;
    if (s.airborne || vh < 0.3) {
      if (s.airborne) gap = true;
      return { point: null, spray: { carve: 0, skid: 0 } };
    }
    // on bare ground or rock (board.state.surface): no snow to cut or throw; the track breaks there
    const sf = s.surface;
    if (sf && Math.max(sf.ground, sf.rock) > 0.5) {
      gap = true;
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

    if (last && Math.hypot(p.x - last.x, p.z - last.z) < spacing) return { point: null, spray };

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
    if (skis) carveW = SKIS.apart + carveW + 0.25 * (s.plough || 0); // both lines; a snowplough's tails apart
    let width = carveW + (sweep - carveW) * skid;
    width *= 1 + 0.6 * powder;                                       // soft snow: a wider trough
    width = Math.max(width, 0.5 * deep);                             // knee-deep: the sunk board's trench
    // smooth from point to point: an edge change's brief skid widens the mark gradually, not as a block
    const k = gap || wPrev === null ? 1 : 0.35;
    width = wPrev === null ? width : wPrev + (width - wPrev) * k;
    const skidS = gap ? skid : kPrev + (skid - kPrev) * k;
    wPrev = width; kPrev = skidS;
    const n = s.normal || { x: 0, y: 1, z: 0 };
    const point = {
      x: p.x + rx * off, y: p.y, z: p.z + rz * off,
      nx: n.x, ny: n.y, nz: n.z, sx, sz, width, skid: skidS, powder, gap,
      // your call: half, then a third less. Skis: two grooves, not one hollow, unless knee-deep (both skis sink in one trench)
      depth: powder < 0.5 || (skis && deep < 0.3) ? 0 : Math.min(0.155, (0.05 * powder + 0.11 * deep) * 2 / 3),
    };
    last = { x: p.x, z: p.z };
    gap = false;
    return { point, spray };
  }

  return { step, reset };
}
