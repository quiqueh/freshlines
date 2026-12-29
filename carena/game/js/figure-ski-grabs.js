// The skier's grabs (Carena; tasks/plan-tricks.md, after the clips they picked): what each looks like, as numbers. figure-ski.js poses him with it, figure-grabs.js says how
// one goes on. Always his right hand, whichever way he goes: a skier has a right ski. Pure JS: runs in Node tests. In the figure's frame (+x where the tips point, +y up, +z
// to his right), his weight at MIDDLE: where it is as he goes for the ski, there it stays, and the skis come up to him.
//
// HOLDS[grab]: ski: which one he holds, 0 the left, 1 the right. In that ski's own frame (from the middle of its base under the boot):
//   p: the wrist (m), along: where the knuckles point, back: where the back of the hand faces. With the edge in the crook of the fingers, which go under it
//   pole: [first, last] where the pole in that hand points: along the ski and clear of it, out of the fist by the thumb or by the little finger, as it lies; round: what it swings by on the way
//   by: m the hand goes round on its way there and back (not through a boot or a knee); over: ...and so much more out of a flip or a spin, rolled up as he is; elbow: which way it would rather point
//   when: [from, to] s he has been in it: from its first look into its last; look: rad his eyes go down with it
//   poses: [first, last] { seat: the middle of his hips (m), hips, tip, side: their turn (deg: to his left, forward, over to the right +), bend, lean, twist: his back,
//     skis: [left, right] { p: that middle of the base (m), turn: deg to his left, tip up, its right edge down (+) } }
//   free: [first, last] where the other hand is from its shoulder (m); freePole: where its pole points; later: holding on, slowly, over the next second, that hand so much on
//   inside: the other hand as seen through his own eyes; view: how much of EYES.held (eyes.js) his eyes stay up; legs: 1: he sees his own legs too
import { CURL, rise, mixed } from './figure-grabs.js';

export const MIDDLE = [-0.02, 0.92, 0], GRIP = CURL;
export const HOLDS = {
  safety: { ski: 1, p: [-0.12, 0.114, 0.116], along: [0, -0.954, -0.3], back: [0, -0.3, 0.954], by: [0.05, 0, 0.12], elbow: [0.75, 0.69, 0.34], when: [0.06, 0.7], view: 0.3, legs: 1, look: 0.1,
    pole: [[-0.95, 0.25, 0.2], [-0.95, 0.25, 0.2]], free: [[0.32, 0.12, -0.42], [0.08, 0.5, -0.2]], round: [0, 0, 0.8], freePole: [-0.75, 0.35, -0.55], later: [-0.1, 0.03, 0.08], inside: [0.3, -0.25, -0.34],
    poses: [
      { seat: [-0.184, 0.807, -0.031], hips: 18.5, tip: 30.9, side: 2.5, bend: -2.4, lean: -18.3, twist: -13.6,
        skis: [{ p: [-0.048, 0.439, 0.28], turn: [-2.2, -11.2, -50.7] }, { p: [0.022, 0.542, 0.52], turn: [-5.8, -6.1, -64.4] }] },
      { seat: [-0.169, 0.825, -0.05], hips: 21.3, tip: 32.2, side: 11.4, bend: -9.6, lean: -19.2, twist: -15.2,
        skis: [{ p: [-0.154, 0.42, 0.244], turn: [-5.6, -35.2, -52.3] }, { p: [-0.067, 0.491, 0.489], turn: [-12.1, -24.1, -62.5] }] }] },
  japan: { ski: 1, p: [-0.29, 0.128, 0.009], along: [0, -0.751, -0.661], back: [0, 0.661, -0.751], by: [-0.05, 0, 0.16], elbow: [0.46, -0.54, -0.75], when: [0.08, 0.7], view: 0.3, legs: 1, look: 0.15,
    pole: [[-0.85, 0.5, 0.25], [-0.85, 0.5, 0.25]], free: [[0.4, 0.24, -0.24], [0.47, 0.14, -0.2]], round: [0, 0, 0.4], freePole: [-0.6, -0.6, -0.5], later: [-0.06, 0.16, -0.06], inside: [0.35, -0.25, -0.3],
    poses: [
      { seat: [-0.213, 0.848, -0.012], hips: 4.5, tip: 21.2, side: -10.2, bend: 40.1, lean: -20, twist: -10.8,
        skis: [{ p: [0.414, 0.104, -0.093], turn: [0.2, 40, -1.7] }, { p: [0.037, 0.579, 0.499], turn: [-4.1, -8.9, -55.5] }] },
      { seat: [-0.239, 0.911, -0.058], hips: -7.1, tip: 44.6, side: -4, bend: 40.5, lean: -20, twist: -5.7,
        skis: [{ p: [0.572, 0.282, -0.115], turn: [-3.7, 56.5, 1.2] }, { p: [-0.226, 0.504, 0.418], turn: [-12.7, -32.5, -48] }] }] },
  mute: { ski: 0, p: [0.2, 0.128, 0.01], along: [0, -0.751, -0.661], back: [0, 0.661, -0.751], by: [0.16, 0.03, 0], over: [0.18, 0.06, 0], elbow: [-0.22, -0.31, 0.01], when: [0.08, 0.7], view: 0.3, legs: 0, look: 0.15,
    pole: [[0.55, 0.8, 0.25], [0.75, 0.62, 0.2]], free: [[-0.05, 0.34, -0.4], [-0.26, 0.44, -0.16]], round: [0.5, 0, 1.3], freePole: [-0.7, 0.45, -0.5], later: [-0.06, -0.1, -0.14], inside: [0.25, -0.28, -0.36],
    poses: [
      { seat: [-0.167, 0.819, -0.021], hips: 6.5, tip: 12.2, side: 2.2, bend: 29.5, lean: -9.7, twist: 17.1,
        skis: [{ p: [0.171, 0.426, 0.103], turn: [1.4, 17.4, -27.8] }, { p: [-0.023, 0.155, 0.433], turn: [3.1, -10, -29.9] }] },
      { seat: [-0.159, 0.824, 0], hips: 22, tip: 13.8, side: 17.8, bend: 38.7, lean: -2.1, twist: 24.5,
        skis: [{ p: [0.213, 0.441, -0.041], turn: [12.7, 22.3, -16.7] }, { p: [-0.238, 0.264, 0.383], turn: [8.9, -47.9, -26.1] }] }] },
  tail: { ski: 1, p: [-0.747, 0.114, 0.129], along: [0, -0.954, -0.3], back: [0, -0.3, 0.954], by: [-0.05, 0.05, 0.12], elbow: [-0.68, -0.58, -0.21], when: [0.06, 0.7], view: 0.3, legs: 1, look: 0.05,
    pole: [[0.95, 0.05, 0.32], [0.96, 0.05, 0.28]], free: [[0.34, 0.1, -0.4], [0.36, 0.3, -0.26]], round: [0, 0, 0.4], freePole: [-0.2, -0.9, -0.4], later: [-0.04, 0.1, -0.1], inside: [0.3, -0.25, -0.34],
    poses: [
      { seat: [-0.079, 0.828, -0.005], hips: 6.7, tip: -6.7, side: -3.7, bend: 12.4, lean: -8, twist: -13.5,
        skis: [{ p: [0.05, 0.029, -0.048], turn: [1.3, -5.7, -6.2] }, { p: [-0.124, 0.328, 0.326], turn: [-0.8, -47.1, -29.2] }] },
      { seat: [-0.068, 0.835, -0.005], hips: 10.7, tip: 0.7, side: -5.4, bend: 2.7, lean: -0.6, twist: -13.7,
        skis: [{ p: [0.008, 0.043, 0.144], turn: [3.8, -16.8, -22.4] }, { p: [-0.325, 0.417, 0.435], turn: [5.4, -76.6, -32.2] }] }] },
};

// one moment of a grab: g, kept s into it
export function skiMoment(g, kept) {
  const H = HOLDS[g], u = rise(kept, H.when[0], H.when[1]), on = rise(kept, H.when[1] - 0.12, H.when[1] + 0.9);
  return { set: 1, ...mixed(H.poses[0], H.poses[1], u), free: mixed(H.free[0], H.free[1], u).map((v, i) => v + H.later[i] * on), freePole: H.freePole, round: H.round, pole: mixed(H.pole[0], H.pole[1], u), inside: H.inside, look: H.look, view: H.view, legs: H.legs };
}
