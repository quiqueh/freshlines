// Phones: render at a resolution that keeps the frame rate up. Watches the frame times and steps the
// pixel ratio down quickly when frames are slow, back up slowly when there's room. Pure JS, Node-tested.
// If it gets to the floor and the frame rate is where it was when it set off, the picture's size isn't what
// holds it there (a battery saver or a screen capped at 30: iPhone's Low Power Mode): it goes back to where it
// started and stays while the frame rate does. (It used to sit at the floor: a blurry picture for nothing.)
//
// createResolution({ start, min, max, step }) -> {
//   value                       the pixel ratio to use now
//   update(frameSeconds) -> number | null   the new pixel ratio when it changes, else null
// }

const WINDOW = 1.5;       // s of frames judged together
const SLOW_FPS = 48;      // below this over a window: one step down
const ROOMY_FPS = 58;     // above this...
const ROOMY_FOR = 6;      // ...for this long (s): one step up
const SETTLE = 2;         // s after a change before judging again (the change itself costs a frame or two)

export function createResolution({ start = 1, min = 0.6, max = 1.5, step = 0.125 } = {}) {
  const clampPr = (v) => Math.min(max, Math.max(min, v));
  let value = clampPr(start);
  let t = 0, frames = 0, roomy = 0, settle = SETTLE;
  let from = null; // where a run of steps down set off: { value, fps }
  let cap = 0;     // the frame rate that the picture's size was found to make no difference to (0: none)

  function update(dt) {
    if (!(dt > 0) || dt > 0.5) return null;   // a hidden tab or a hitch: not the GPU's fault
    if (settle > 0) { settle -= dt; return null; }
    t += dt; frames++;
    if (t < WINDOW) return null;
    const fps = frames / t;
    roomy = fps > ROOMY_FPS ? roomy + t : 0;
    t = 0; frames = 0;
    let next = value;
    const held = cap > 0 && Math.abs(fps - cap) < 0.12 * cap; // still the frame rate that size doesn't change
    if (fps < SLOW_FPS && !held) {
      if (value > min) { from ??= { value, fps }; next = clampPr(value - step); }
      else if (from) {
        // at the floor: did the way down buy anything? If not, back to where it set off, to stay
        if (fps < from.fps * 1.08) { cap = fps; next = from.value; }
        from = null;
      }
    } else {
      from = null;
      if (roomy >= ROOMY_FOR) { next = clampPr(value + step); roomy = 0; }
    }
    if (next === value) return null;
    value = next;
    settle = SETTLE;
    return value;
  }

  return { get value() { return value; }, update };
}
