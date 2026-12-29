// The snowboarder's grabs (Carena; tasks/plan-tricks.md, after the clips they picked): what each looks like, as numbers, and how one goes on. figure-ride.js poses him with
// it, rider.js turns him with the board. Pure JS, no imports: runs in Node tests. All of it riding nose first, in the figure's frame (+x toes, +y up, -z nose; the board's own
// middle and top): riding backwards figure-ride.js mirrors it.
//
// HOLDS[grab]: hand: which one takes hold, 'L' the front one, 'R' the back one
//   p: the wrist (m), along: where the knuckles point, back: where the back of the hand faces, curl: how far each joint of the fingers bends (thumb first). With the edge in the
//   crook of the fingers: they go under it, the thumb lies on top
//   by: m the hand goes round on its way there and back (not through a knee); over: ...and so much more out of a flip or a spin, rolled up as he is; elbow: which way it would rather point (z: outwards)
//   when: [from, to] s he has been in it: from its first look into its last
//   rear: [first, last] rad the end that goes first is up (set 1: over level, however he flies; or else over how he flies); raise: m the board comes up to him
//   set: 0: the pose is figure-ride.js BIG's, the hips where his weight is right. 1: all of the below, for holds where the board leaves its place under him:
//   poses: [first, last] { seat: the middle of his hips (m), hips, tip, side: their turn (deg: to the nose, forward, towards the tail +), bend, lean, twist: his back, knees: out,
//     kick: deg the board goes up behind him (-), body: where his weight comes to be (m) }; at: ...and where that stays as he flies (m over the board's path)
//   free: [first, last] where the other hand is from its shoulder, as the world stands (m: to the toes, up, to the tail +); inside: the same seen through his own eyes, out of the view
//   later: holding on, slowly, over the next second (nobody hangs up there still): the end that is up this much further (rad), the other hand so much on
//   view: how much of EYES.held (eyes.js) his eyes stay up; legs: 1: he sees his own legs too, not only the boots
export const CURL = [[-0.45, -0.45, -0.45], [0.85, 0.1, 0.1], [0.78, 0.1, 0.1], [0.66, 0.1, 0.1], [0.5, 0.1, 0.1]], MIDDLE = [0, 0.75, 0], NONE = { seat: [0, 0, 0], side: 0, kick: 0, body: MIDDLE };
export const HOLDS = {
  indy: { hand: 'R', p: [0.2, 0.12, 0.125], along: [-0.3, -0.954, 0], back: [0.954, -0.3, 0], curl: CURL, by: [0.15, 0, 0], over: [0.2, 0.05, 0], elbow: [0.6, 0.25, 0.8], inside: [0.3, -0.25, 0.34],
    when: [0.2, 0.7], rear: [0.30, 0.07], raise: 0.22, set: 0, view: 1, legs: 1 },
  method: { hand: 'L', p: [-0.2, 0.12, -0.167], along: [0.35, -0.937, 0], back: [-0.937, -0.35, 0], curl: CURL, by: [-0.12, 0, 0], elbow: [0, 0.75, 0.53],
    when: [0.04, 0.38], rear: [0, 0.5], raise: 0, set: 1, view: 0.3, legs: 1, at: [0, 0.93, 0], free: [[0.30, 0.10, 0.36], [-0.03, 0.46, 0.22]], later: [0.16, [-0.08, 0.04, -0.12]], inside: [0.25, -0.30, 0.36],
    poses: [
      { seat: [-0.427, 0.36, 0.07], hips: -22.4, tip: -39.4, side: -19.9, bend: 25.9, lean: 31, twist: 40, knees: 0, kick: -47.6, body: [-0.39, 0.47, -0.05] },
      { seat: [-0.246, 0.567, -0.012], hips: -21.8, tip: -77, side: -1.3, bend: -7.3, lean: 28.6, twist: 33.4, knees: 0, kick: -80, body: [-0.30, 0.54, -0.10] }] },
  nose: { hand: 'L', p: [0, 0.213, -0.791], along: [0, -0.983, -0.183], back: [0, 0.183, -0.983], curl: CURL, by: [0, 0.08, -0.10], elbow: [0.24, -0.07, -0.40],
    when: [0.04, 0.38], rear: [0.05, 1.0], raise: 0, set: 1, view: 0.3, legs: 1, at: [0, 1.0, 0], free: [[-0.05, 0.05, 0.50], [-0.08, 0.16, 0.48]], later: [0.12, [-0.06, 0.22, -0.10]], inside: [0.25, -0.30, 0.36],
    poses: [
      { seat: [-0.286, 0.601, -0.215], hips: -2.5, tip: 17, side: -30, bend: 42.8, lean: 23.1, twist: 28.3, knees: 0.08, kick: 0, body: [-0.12, 0.64, -0.28] },
      { seat: [-0.292, 0.784, -0.177], hips: -0.4, tip: 10.7, side: -60, bend: 36, lean: 21.4, twist: 29.6, knees: 0.14, kick: 0, body: [-0.15, 0.74, -0.30] }] },
  tail: { hand: 'R', p: [0, 0.206, 0.795], along: [0, -0.988, 0.156], back: [0, 0.156, 0.988], curl: CURL, by: [0, 0.08, 0.10], elbow: [0.11, -0.36, -0.85],
    when: [0.04, 0.38], rear: [-0.6, -1.15], raise: 0, set: 1, view: 0, at: [0, 1.0, 0], free: [[0.15, 0.00, -0.50], [0.12, 0.10, -0.49]], later: [-0.10, [-0.04, 0.26, 0.10]], inside: [0.25, -0.30, -0.36],
    poses: [
      { seat: [-0.293, 0.601, 0.244], hips: 11.3, tip: 15.1, side: 32.5, bend: 46.2, lean: -23.1, twist: -24.5, knees: 0.33, kick: 0, body: [-0.12, 0.64, 0.27] },
      { seat: [-0.238, 0.758, 0.264], hips: 13, tip: -3.4, side: 57, bend: 36, lean: -20.3, twist: -29.7, knees: 0.48, kick: 0, body: [-0.13, 0.74, 0.36] }] },
};

const D = Math.PI / 180, clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), num = (a, b, t) => a + (b - a) * t;
export const rise = (x, a, b) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const mixed = (a, b, t) => (t === 1 ? b : t === 0 ? a : typeof a === 'number' ? num(a, b, t) : Array.isArray(a) ? a.map((v, i) => mixed(v, b[i], t)) : Object.fromEntries(Object.keys(a).map((k) => [k, mixed(a[k], b[k], t)])));

// one moment of a grab: g, kept s into it. pose: W's (BIG) for one that has no poses of its own
function look(g, kept, W, eyes) { // (eyes: seen through his own, less further up: or his thigh comes up into the view as far as where it ends)
  const H = HOLDS[g], u = rise(kept, H.when[0], H.when[1]), q = H.set ? mixed(H.poses[0], H.poses[1], u) : NONE, w = H.hand === 'L' ? 1 : 0, on = H.later ? rise(kept, H.when[1] - 0.12, H.when[1] + 0.9) : 0;
  return { set: H.set, pose: H.set ? { ...W.ball, down: 0.3, knees: q.knees, hips: q.hips, tip: q.tip, bend: q.bend, lean: q.lean, twist: q.twist } : W[g], seat: q.seat, side: q.side, kick: q.kick * D, body: q.body, at: H.at || MIDDLE,
    rear: num(H.rear[0], H.rear[1], u) + (on ? H.later[0] * on * (eyes ? 0.4 : 1) : 0), raise: H.raise, view: H.view, legs: H.legs || 0, share: { L: w, R: 1 - w }, free: H.free ? mixed(H.free[0], H.free[1], u).map((v, i) => v + H.later[1][i] * on) : [0, 0, 0], inside: H.inside };
}

// how one goes on. update(grab, dt, kept) -> the moment (look), changing over from one grab to another on the way; null: none. A grab still being held must be let go of first: `mine` says if he may go on into it
// moment: whose (the skier's: figure-ski-grabs.js)
// back: how far he must have let go of one before he goes for another
export function createGrabs(W, moment = look, back = 0.5) {
  let from = null, to = null, over = 1, time = 0.12;
  return {
    get now() { return to; }, get from() { return from; }, get over() { return over; },
    // asked for `grab`, got: how far he is into the one he has, out: how far its hand is out there. -> whether that is the one he is going for
    ask(grab, got, out, dt) {
      if (over < 1) over = Math.min(1, over + dt / time);
      if (!grab) return false;
      if (!to) { from = to = grab; over = 1; } else if (grab !== to && got < back && over === 1) { from = to; to = grab; over = 0; time = 0.1 + 0.16 * out; }
      return grab === to;
    },
    end() { from = to = null; over = 1; },
    look(kept, eyes = false) { if (!to) return null; const b = moment(to, kept, W, eyes); if (over === 1) return b; const a = moment(from, kept, W, eyes), k = rise(over, 0, 1); if (!a.set) { a.seat = b.seat; a.side = b.side; a.body = b.set ? a.body : b.body; a.free = b.free; } else if (!b.set) { b.seat = a.seat; b.side = a.side; b.free = a.free; } return mixed(a, b, k); },
  };
}
