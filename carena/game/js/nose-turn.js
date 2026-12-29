// A turn on the nose or the tail (board.js butters): how the board lies in it, or both skis, and where they touch the snow. One place for whoever draws it: the
// riders (rider.js, figure-ride.js; skier.js, figure-ski.js), the board and the skis that bend (carena-gear.js), its cut in the snow (dig-place.js, track-place.js, eyes-snow.js, powder-place.js).
// Pure JS, no imports: runs in Node tests.
//
// He stands over the foot at that end and the other end comes up; the end he is on bends back till it lies flat on the snow, as a real one does.
export const PRESS = {
  pitch: 0.27,            // rad: how far the board is tipped under his feet
  bend: [0.3, 0.62],      // m from its middle: from where it bends back, till where it lies flat
  over: 0.28,             // m from its middle: where his weight is. That goes on straight down the slope; the board swings round under it
  touch: 0.58,            // m from its middle: the middle of what touches
};
const [A, F] = PRESS.bend;
// m that the end he is on bends up at `d` m from the middle, for every radian
export function bent(d) { const u = Math.max(0, (d - A) / (F - A)); return (F - A) * (u < 1 ? u ** 3 - u ** 4 / 2 : u - 0.5); }
// ...and how much steeper it is there, for every radian
export function bentBy(d) { const u = Math.min(1, Math.max(0, (d - A) / (F - A))); return u * u * (3 - 2 * u); }
// b: state.butter (or null). rad the board is turned about the line from its heels to its toes: + the nose up
export const tipped = (b) => (b ? -b.end * b.on * PRESS.pitch : 0);
// m its middle is up, tipped so far, with that end on the snow
export const raised = (a) => { const t = Math.abs(a); return F * Math.sin(t) - t * bent(F) * Math.cos(t); };
// m from where he is to the middle of what touches the snow, along the board (+ towards the nose); 0: under his feet, as ever
export const touches = (b) => (b ? b.end * b.on * (PRESS.touch - PRESS.over) : 0);
// what goes through the snow there, straight ahead and square across his way, m: half as wide; how far it reaches ahead of the middle of what touches; and how far
// ahead of that the cut is still whole (two skis: square across, one goes through before the other; dragged behind him, they lie in it as far as they are down).
// The third number: this much more standing diagonally, where the two skis take up the most room
const BOARD = { half: [0.155, 0.2, 0], ahead: [0.2, 0.17, 0], whole: [0, 0, 0], drag: 0 }, SKIS = { half: [0.085, 0.27, 0.13], ahead: [0.17, 0.16, 0], whole: [0.08, 0.13, 0.05], drag: 0.28 };
// the same in the world: m to add to state.position (s: the board's state, or the skis'), and [half, ahead]
// on: 0..1; round: 0..1 how far across his way the board is
export function touching(s, skis = false) {
  const m = touches(s.butter); if (!m) return null;
  const nx = Math.sin(s.heading), nz = -Math.cos(s.heading), v = s.velocity, vh = Math.hypot(v.x, v.z), along = vh > 0.5 ? (nx * v.x + nz * v.z) / vh : 1, c = Math.abs(along), round = Math.sqrt(Math.max(0, 1 - c * c));
  const size = skis ? SKIS : BOARD, of = ([a, b, d]) => a * c + b * round + d * 2 * c * round, far = vh > 0.5 ? s.butter.on * (of(size.whole) + size.drag * Math.max(0, -along * Math.sign(m))) / vh : 0;
  return { x: nx * m + v.x * far, z: nz * m + v.z * far, on: s.butter.on, ahead: of(size.ahead), half: of(size.half), round };
}
