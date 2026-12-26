// What a trick looks like (rider.js, skier.js): the board's spin and flip (board.js) as drawing values, eased
// so nothing snaps, and the name of the last trick for the ` readout. Pure JS, no imports: runs in Node.
// The figures keep their riding poses: only the whole body turns with the trick.
//
// createTrickView() -> { update(state, dt) -> view, view, reset() }
//   reset(): upright at once (a restart: nothing left of the last air to ease out of)
//   view: {
//     flip, flipAxis   the body turned by `flip` rad about the world axis `flipAxis` (board.js), about its middle;
//                      after a landing what's left of it eases back to upright
//     viewYaw          rad, first person turns with a spin (+ = clockwise from above), back to 0 after landing
//   }
// trickName(lastTrick) -> e.g. "back flip 180, clean"

const TAU = 2 * Math.PI;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);

export function createTrickView() {
  const v = { flip: 0, flipAxis: { x: 1, y: 0, z: 0 }, viewYaw: 0 };
  let wasAir = false;

  function update(s, dt) {
    dt = clamp(dt, 0, 0.1);
    const air = !!s.airborne && !!s.trick;
    if (air) {
      v.flip = s.flip;
      const a = s.flipAxis; v.flipAxis = { x: a.x, y: a.y, z: a.z };
      v.viewYaw = s.trick.spin;
    } else {
      if (wasAir) { v.flip = wrap(v.flip); v.viewYaw = wrap(v.viewYaw); } // a whole flip / spin is upright again
      v.flip -= v.flip * ease(12, dt);
      v.viewYaw -= v.viewYaw * ease(5, dt);
    }
    wasAir = air;
    return v;
  }
  function reset() { v.flip = 0; v.flipAxis = { x: 1, y: 0, z: 0 }; v.viewYaw = 0; wasAir = false; }
  return { update, view: v, reset };
}

const MULT = ['', '', 'double ', 'triple ', 'quad '];
export function trickName(t) {
  if (!t) return '';
  const parts = [];
  const flips = Math.round(Math.abs(t.flip) / TAU);
  if (flips) parts.push((MULT[flips] ?? `${flips}x `) + (t.flip > 0 ? 'front flip' : 'back flip'));
  const spin = Math.round(Math.abs(t.spin) / Math.PI) * 180;
  if (spin) parts.push(String(spin));
  return `${parts.length ? parts.join(' ') : 'straight air'}, ${t.landing}`;
}
