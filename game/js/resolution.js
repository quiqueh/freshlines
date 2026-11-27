// Phones: render at a resolution that keeps the frame rate up. Watches the frame times and steps the
// pixel ratio down quickly when frames are slow, back up slowly when there's room. Pure JS, Node-tested.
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

  function update(dt) {
    if (!(dt > 0) || dt > 0.5) return null;   // a hidden tab or a hitch: not the GPU's fault
    if (settle > 0) { settle -= dt; return null; }
    t += dt; frames++;
    if (t < WINDOW) return null;
    const fps = frames / t;
    roomy = fps > ROOMY_FPS ? roomy + t : 0;
    t = 0; frames = 0;
    let next = value;
    if (fps < SLOW_FPS) next = clampPr(value - step);
    else if (roomy >= ROOMY_FOR) { next = clampPr(value + step); roomy = 0; }
    if (next === value) return null;
    value = next;
    settle = SETTLE;
    return value;
  }

  return { get value() { return value; }, update };
}
