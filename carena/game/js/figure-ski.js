// How the new skier skis: from what the skis are doing to where the body wants to be. The snowboarder's method (figure-ride.js:
// stand along the pull, a handful of ways of standing mixed, every part on its own spring, no two turns alike), a skier's movement.
// Pure JS: runs in Node tests.
//
// The frame is the slope's, not the skis': +x where the ski tips point, +y out of the snow, +z to the right. The body leans in it by the
// pull of the turn, the skis tip onto their edges under it, and the chest stays nearer upright than either.
//
// createSkiRide({ seed, gravity, carve }) -> { update(s, dt) -> goal, now, trace, throughEyes(on) }
//   carve: he turns like the skier in the carving video (Carena, tasks/plan-skier.md): no standing up between turns. The legs fold as a
//   turn ends, the skis swing across under him, and he stretches out again only when he already leans into the next one
//   (on skis with CARVE_PARAMS, skis.js: he folds and swaps his arms in the time they take to come across)
//   and the rest in the same style (step 5): one arm ahead of the other, a flat back in the tuck, legs that take a landing, a stop with weight
//   ground: (x, z) -> the snow's height: he then sees his landings coming
//   s: the skis' state (skis.js). goal: for figure-joints.js solve(), and
//     skis: [left, right] { p, q }     the middle of the base under each boot, and the ski's turn
//     poles: [left, right] { dir, tip, drag }  where each pole would point; tip: planted there (a point in the frame), or null;
//                                      drag: 0..1, how much its tip is let down to run over the snow
import { Q, V, chestOf } from './figure-joints.js';
import { SOLE_TO_ANKLE } from './figure-poses.js';
import { createSprings } from './figure-ride.js';
import { SKI_PARAMS, CARVE_PARAMS } from './skis.js';
import { createGrabs } from './figure-grabs.js';
import { HOLDS, GRIP, MIDDLE, skiMoment } from './figure-ski-grabs.js';
import { PRESS, tipped, raised } from './nose-turn.js';

const D = Math.PI / 180, G = 9.81, STEP = 1 / 120;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
const rise = (x, a, b) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export const POLE = 1.08;                    // m from the fist to the tip
const PLATE = 0.044; export const ANKLE = [-0.069, PLATE + SOLE_TO_ANKLE, 0]; // the ankle from the middle of the ski's base: on the binding's plate
const PLOUGH = 0.235;                        // rad: how far each ski is turned in, in a full snowplough
const STEP_TIME = 0.7;                       // s from one skating push to the next (skis.js pushPeriod)
// m from the middle to each ski, on the snow: a little wider on edge, wide in a snowplough. The tracks run there too (track-place.js)
// deep: how deep he is in a carving turn, 0..1 (null: not that way of turning): close together early in it, so that both legs can be long
// side by side, wide when he is right down, so that the inside knee can come up
export const skisApart = (edge = 0, plough = 0, deep = null) => 0.12 + (deep === null ? 0.085 : 0.045 + 0.055 * deep) * Math.min(1, Math.abs(edge) / (65 * D)) + 0.17 * clamp(plough);
// where their traces begin (dig-place.js, track-place.js): m from the boot back to the tail, and ahead to where the tip leaves the
// snow; and how far each tail is from the middle (a snowplough's are further out than its boots)
const traceOf = (deep) => ({ tail: 0.80, tip: 0.68, apart: (edge, plough) => skisApart(edge, plough, deep()) + 0.80 * Math.sin(PLOUGH * clamp(plough)) });
export const SKI_TRACE = traceOf(() => null);

// ---------- the ways of standing ----------
// down: m the hips are under standing tall. tip: degrees the hips' bowl tips forward. bend: the spine forward.
// out: how much of the body's lean the chest gives back (1: stays upright). I, O: the hand on the inside and the outside of the
// turn from its shoulder [ahead, up, outwards], m, near level whatever the chest does. curl: fingers, 1 round the grip.
// back, wide: degrees the poles trail behind the hand, and out to the side
const POSES = {
  // going straight: soft, folded a little forward, hands low and ahead, poles trailing; and two more drifted into on a long straight
  glide: { down: 0.17, tip: 16, bend: 22, out: 0.6, I: [0.30, -0.32, 0.12], O: [0.30, -0.32, 0.12], back: 50, wide: 9 },
  low: { down: 0.26, tip: 22, bend: 30, out: 0.6, I: [0.35, -0.28, 0.12], O: [0.35, -0.28, 0.12], back: 58, wide: 10 },
  tall: { down: 0.07, tip: 8, bend: 12, out: 0.6, I: [0.20, -0.40, 0.11], O: [0.20, -0.40, 0.11], back: 42, wide: 8 },
  // between two turns: soft in the knees, the skis passing under
  light: { down: 0.15, tip: 15, bend: 18, out: 0.6, I: [0.32, -0.30, 0.13], O: [0.29, -0.33, 0.14], back: 46, wide: 9 },
  // in the turn: long outside leg, short inside one, the chest kept up over the outside ski, the inside hand leading
  turn: { down: 0.04, tip: 17, bend: 21, out: 0.76, I: [0.35, -0.27, 0.05], O: [0.28, -0.35, 0.11], back: 56, wide: 13 },
  // the bottom of a hard one, on top: pressed down small
  press: { down: 0.045, tip: 5, bend: 8, out: 0.05, I: [0.01, -0.01, 0], O: [0.02, -0.03, 0.02], back: 3, wide: 2 },
  // the turn of the carving video (carve). fold: a turn ending, sunk down with the skis still on edge. under: flat, the skis passing under
  // him. long: early in the new one, stretched out. deep: right down in it, one leg long, the other folded
  fold: { down: 0.40, tip: 16, bend: 34, out: 0.62, I: [0.32, -0.30, 0.13], O: [0.29, -0.33, 0.14], back: 50, wide: 11 },
  under: { down: 0.12, tip: 16, bend: 24, out: .85, I: [0.32, -0.30, 0.13], O: [0.29, -0.33, 0.14], back: 46, wide: 9 },
  long: { down: -0.05, tip: 10, bend: 17, out: 1.0, I: [0.35, -0.27, 0.05], O: [0.28, -0.35, 0.11], back: 56, wide: 13 },
  deep: { down: -0.01, tip: 19, bend: 36, out: .84, I: [0.35, -0.27, 0.05], O: [0.28, -0.35, 0.11], back: 56, wide: 13 },
  // a jump. Held: right down over the skis, arms back. Let go: long, arms thrown up. In the air: the skis pulled up under
  load: { down: 0.40, tip: 27, bend: 38, out: 0.6, I: [0.02, -0.46, 0.13], O: [0.02, -0.46, 0.13], back: 66, wide: 10 },
  push: { down: -0.02, tip: 3, bend: 4, out: 0.6, I: [0.38, -0.08, 0.15], O: [0.38, -0.08, 0.15], back: 34, wide: 16 },
  air: { down: 0.33, tip: 21, bend: 28, out: 0.8, I: [0.34, -0.27, 0.17], O: [0.34, -0.27, 0.17], back: 52, wide: 18 },
  // standing about, poles in the snow beside the boots; lean: the weight on both of them for a while
  stand: { down: -0.02, tip: 4, bend: 7, out: 0.6, I: [0.23, -0.35, 0.10], O: [0.23, -0.35, 0.10], back: -14, wide: 9 },
  rest: { down: 0.05, tip: 17, bend: 24, out: 0.6, I: [0.33, -0.31, 0.07], O: [0.33, -0.31, 0.07], back: -9, wide: 6 },
  // skating: forward over the gliding ski
  skate: { down: 0.13, tip: 18, bend: 20, out: 0.6, I: [0.22, -0.36, 0.09], O: [0.22, -0.36, 0.09], back: 52, wide: 8 },
  // crouched for speed: back flat, fists together ahead of the chin, poles under the arms
  tuck: { down: 0.38, tip: 42, bend: 46, out: 0.5, I: [0.37, -0.10, -0.08], O: [0.37, -0.10, -0.08], back: 80, wide: 3 },
  // a snowplough: wide and low, hands ahead. stop: both skis thrown across, sat against them, facing down the hill
  plough: { down: 0.17, tip: 15, bend: 20, out: 0.6, I: [0.32, -0.29, 0.14], O: [0.32, -0.29, 0.14], back: 50, wide: 14 },
  stop: { down: 0.27, tip: 20, bend: 27, out: 0.85, I: [0.33, -0.27, 0.16], O: [0.37, -0.25, 0.16], back: 42, wide: 16 },
  // turning in the air: a spin with the arms drawn in, a flip rolled up small
  spin: { down: 0.26, tip: 14, bend: 22, out: 0.8, I: [0.27, -0.30, 0.03], O: [0.27, -0.30, 0.03], back: 54, wide: 10 },
  ball: { down: 0.41, tip: 34, bend: 50, out: 0.8, I: [0.34, -0.33, 0.08], O: [0.34, -0.33, 0.08], back: 60, wide: 14 },
  // the same, Carena's (carve). egg: crouched for speed, the back flat, fists ahead of the face. wind: a jump held, arms behind him. fly: in the
  // air, the skis pulled well up. land: the legs take it. brake: a stop, sat deep against the skis, the uphill hand low behind, the other long ahead
  egg: { down: 0.32, tip: 55, bend: 17, out: 0.5, I: [0.44, 0.04, -0.09], O: [0.44, 0.04, -0.09], back: 80, wide: 2 },
  wind: { down: 0.41, tip: 27, bend: 35, out: 0.6, I: [-0.06, -0.44, 0.17], O: [-0.06, -0.44, 0.17], back: 72, wide: 13 },
  fly: { down: 0.39, tip: 25, bend: 30, out: 0.8, I: [0.31, -0.26, 0.18], O: [0.31, -0.26, 0.18], back: 56, wide: 20 },
  land: { down: 0.41, tip: 25, bend: 36, out: 0.7, I: [0.31, -0.33, 0.18], O: [0.31, -0.33, 0.18], back: 54, wide: 16 },
  brake: { down: 0.33, tip: 22, bend: 30, out: 0.85, I: [0.06, -0.41, 0.27], O: [0.36, -0.15, 0.29], back: 62, wide: 22 },
  // down after a fall: stiff and straight, as today's (your call). up: small over the skis, then stands
  flat: { down: -0.03, tip: 0, bend: 3, out: 0.6, I: [0.06, -0.39, 0.20], O: [0.06, -0.39, 0.20], back: 12, wide: 14 },
  up: { down: 0.38, tip: 24, bend: 34, out: 0.6, I: [0.34, -0.33, 0.13], O: [0.34, -0.33, 0.13], back: 20, wide: 14 },
};
// the arms of the carving turn (carve), seen level and from where the chest faces: I, O the hand on the inside and the outside of the turn he
// goes into, from its shoulder [ahead, up, outwards], m; pI, pO their poles [degrees behind the hand, out to the side]. The hand that was
// on the snow stays long out at the side as he comes across over it; the other folds at the chest, drags its pole through the change, and goes down
const ARMS = {
  fold: { I: [0.37, -0.15, -0.12], O: [0.20, -0.24, 0.44], pI: [51, 46], pO: [75, -19] },
  under: { I: [0.28, -0.25, 0.02], O: [0.22, -0.09, 0.49], pI: [25, 34], pO: [69, -14] },
  long: { I: [0.27, -0.34, 0.05], O: [0.22, -0.10, 0.49], pI: [30, 38], pO: [72, -8] },
  deep: { I: [0.04, -0.44, 0.24], O: [0.30, -0.20, 0.42], pI: [84, 32], pO: [76, 33] },
};
// one arm ahead of the other (carve): how far each hand goes from where both would be, the leading one and the other; gliding and in the air
const APART = { glide: [[0.03, 0.09, 0.15], [-0.07, -0.05, -0.02]], air: [[-0.07, 0.15, 0.24], [0.03, -0.05, -0.05]] };
const HAND_WAYS = ['Lx', 'Ly', 'Lz', 'Rx', 'Ry', 'Rz'];
const KEYS = ['down', 'tip', 'bend', 'out', 'back', 'wide'], HANDS = ['I', 'O'];
const towards = (P, to, w) => { if (w > 0) { for (const k of KEYS) P[k] += (to[k] - P[k]) * w; for (const h of HANDS) for (let i = 0; i < 3; i++) P[h][i] += (to[h][i] - P[h][i]) * w; } };
const blend = (w) => {
  const o = { I: [0, 0, 0], O: [0, 0, 0] }; for (const k of KEYS) o[k] = 0;
  for (const [n, a] of Object.entries(w)) if (a) { const P = POSES[n]; for (const k of KEYS) o[k] += P[k] * a; for (const h of HANDS) for (let i = 0; i < 3; i++) o[h][i] += P[h][i] * a; }
  return o;
};

// each part's own spring: w how quick (rad/s), z how damped (under 1 it goes past and comes back)
const SPRINGS = {
  lie: [13, 0.95], edge: [22, 1], fore: [6, 0.9], over: [13, 1], sway: [11, 0.9],
  down: [11, 0.52], sit: [16, 0.9], wide: [12, 1], hips: [8, 0.65], tipBowl: [8, 0.65], bend: [7, 0.5], out: [7, 0.7], lean: [6, 0.45], twist: [7, 0.55],
  Lx: [7, 0.48], Ly: [6.4, 0.45], Lz: [6.8, 0.5], Rx: [6.6, 0.47], Ry: [6.1, 0.44], Rz: [6.4, 0.5], curl: [7, 0.9],
  gLx: [10, 0.55], gLy: [9.5, 0.55], gRx: [9.4, 0.52], gRy: [9, 0.52], // the arms' own weight, following the shoulders
  pLb: [10, 0.5], pLw: [8, 0.55], pRb: [9.4, 0.48], pRw: [7.6, 0.55],   // the poles swing from the fists
  lookYaw: [14, 0.85], lookDown: [7, 0.8],
  arms: [9, 1], swap: [18, 1], snow: [13, 1],                           // carving: how much of its arms, which of them is the inside one, and which hand goes for the snow (+1 the right)
};

const GO = [0.22, 0.2]; // s: into a grab, and out of it again (Carena: figure-ski-grabs.js)
export function createSkiRide({ seed = 5, gravity = G, carve = false, ground = null } = {}) { // gravity: the ride's, if not the real one (he stands along what he feels)
  let dice = seed * 7919 % 2147483647 || 1; const roll = () => { dice = dice * 48271 % 2147483647; return dice / 2147483647 * 2 - 1; }; // -1..1
  let bones = (seed * 104729 + 17) % 2147483647 || 1; const toss = () => { bones = bones * 48271 % 2147483647; return bones / 2147483647 * 2 - 1; };
  const { S, pull } = createSprings(SPRINGS), x = (k) => S[k].x, grabs = carve ? createGrabs(null, skiMoment, 0.3) : null; // (0.3: his hand is back from the one ski before it goes for the other: not through his knees)
  const now = { eyes: false }; const pace = carve ? CARVE_PARAMS.edgeRateMax / SKI_PARAMS.edgeRateMax : 1; // how quick the skis come across
  let was = null, pullOf = [0, 0, 0], style = null, life = null;
  const WAYS = ['deep', 'reach', 'wing', 'open', 'fold', 'eyes'], fresh = (k = 1) => Object.fromEntries(WAYS.map((w) => [w, roll() * k]));

  const read = (s) => ({ v: [s.velocity.x, s.velocity.y, s.velocity.z], n: [s.normal.x, s.normal.y, s.normal.z], h: s.heading, edge: s.edgeAngle || 0, speed: s.speed || 0, crouch: s.crouch || 0, plough: s.plough || 0, air: !!s.airborne, airTime: s.airTime || 0,
    hold: s.jumpLoad || 0, pops: s.pops || 0, pushing: !!s.pushing && !s.airborne, pushes: s.pushes || 0, spin: s.airborne ? s.spinRate || 0 : 0, roll: s.airborne ? s.flipRate || 0 : 0, landed: s.lastTrick || null, at: s.position, grab: s.grab || null, butter: s.butter || null });
  // s until he is on the snow again, 1.2 at most
  function landing(s) {
    for (let t = 0.04; t < 1.2; t += 0.04) if (s.at.y + s.v[1] * t - 0.5 * gravity * t * t <= ground(s.at.x + s.v[0] * t, s.at.z + s.v[2] * t)) return t;
    return 1.2;
  }
  // the slope's own axes under the skis: right, out of the snow, ahead (tips)
  function axes(s) { let a = [Math.sin(s.h), 0, -Math.cos(s.h)]; a = V.unit(V.sub(a, V.mul(s.n, V.dot(a, s.n)))); return { r: V.cross(a, s.n), n: s.n, a }; }

  function step(s, accel, h, jump) {
    const A = axes(s), ease = (a, b, w) => jump ? b : a + (b - a) * (1 - Math.exp(-w * h));
    for (let i = 0; i < 3; i++) pullOf[i] = ease(pullOf[i], clamp(accel[i], -25, 25), 14);
    // ---- what it feels: the way to stand, and how heavy it is ----
    const f = s.air ? A.n : V.add([0, gravity, 0], pullOf), upish = Math.max(2, V.dot(f, A.n)), need = Math.atan2(V.dot(f, A.r), upish); now.need = need;
    now.load = ease(now.load, s.air ? 0 : V.len(f) / gravity, 12);
    // over by the pull, as far as a skier dares: past that only the skis go further
    const room = carve ? 0.28 + 0.24 * rise(now.held, 0.08, 0.55) : 0.3; // (carving: deeper the longer he is in it)
    const low = Math.sign(need) * (Math.abs(need) < 0.6 ? Math.abs(need) : 0.6 + room * Math.tanh((Math.abs(need) - 0.6) / room));
    pull('lie', s.air ? 0.22 * s.edge : low * (1 - 0.7 * s.plough), h, jump); const lie = x('lie'); now.tip = lie;
    pull('fore', s.air ? 0 : clamp(0.5 * Math.atan2(V.dot(f, A.a), upish), -0.10, 0.10), h, jump);
    // the skis: on edge with the legs, and a little more by the knees; never less than flat on the way across
    const more = s.edge - lie; pull('edge', s.air ? 0.45 * s.edge : lie + 0.30 * Math.tanh(more / 0.30), h, jump);
    // ---- where in the turn ----
    const side = s.air ? now.side : lie > 0.14 ? 1 : lie < -0.14 ? -1 : now.side;
    if (side !== now.side) { now.side = side; now.held = 0; now.turns++; style = fresh(); }
    const depth = Math.abs(lie), turning = rise(depth, 0.05, 0.62); now.held = depth > 0.14 && !s.air ? now.held + h : Math.max(0, now.held - 2 * h); now.turning = turning;
    now.way = jump ? 0 : ease(now.way, clamp((lie - now.lieWas) / h / (2.6 * pace), -1.3, 1.3), 9); now.lieWas = lie; now.cross = Math.min(1, Math.abs(now.way)); // way: to the right +
    now.light = s.air ? 0.6 : now.cross * (1 - rise(depth, 0.15, 0.6));
    const press = turning * clamp(0.5 * (now.load - 1.05) + 0.6 * rise(now.held, 0.25, 1.1), 0, 1.2); now.press = press;

    if (carve) { // where in the video's turn: coming out of it (the skis first: tilt, rad/s) he folds, held in it he goes deep
      now.tilt = jump ? 0 : ease(now.tilt, (s.edge - now.edgeWas) / h, 40); now.edgeWas = s.edge;
      now.peak = jump ? depth : Math.max(depth, now.peak - 0.6 * h); // how deep he comes from (at a slower pace he stays folded till further up: flat, his knees are as bent)
      now.deep = rise(now.held, 0.12, 0.6) * rise(depth, 0.45, 0.95);
      const fold = s.air ? 0 : Math.max(rise(-Math.sign(lie) * S.lie.v, 0.5 * pace, 2.6 * pace), rise(-Math.sign(lie) * now.tilt, 1.5 * pace, 4 * pace)) * Math.min(rise(now.peak, 0.42, 0.80), rise(depth / (1 - 0.72 * (1 - pace)), 0.42, 0.80)); now.fold = jump ? 0 : ease(now.fold, fold, fold > now.fold ? 16 : 30);
      // the arms: only in turns with some depth, kept from one to the next; as he folds they are already the next turn's
      const big = s.air ? 0 : rise(depth, 0.34, 0.74); now.arms = jump ? 0 : ease(now.arms, big, big > now.arms ? 10 : mix(5, 1, now.cross)); const leave = -Math.sign(lie) * S.lie.v; now.into = fold > 0.2 || leave > 1.2 * pace ? -Math.sign(lie) : depth > 0.14 && leave < 0.3 * pace ? Math.sign(lie) : now.into;
    }
    // ---- a turn on the tips or the tails: how much he is on that end, how far the skis are tipped, and how much of him is busy with it ----
    const N = carve ? s.butter : null, turns = !!N && N.turned !== N.to, rest = turns ? Math.abs(N.to - N.turned) : 0;
    now.on = N ? N.on : 0; if (N) now.onEnd = N.end; now.pitch = N ? tipped(N) : 0; now.swing = jump ? 0 : ease(now.swing, turns ? 1 : 0, turns ? 16 : 6);
    // ---- how he stands: on a straight it drifts, slowly, from one way to another ----
    const free = (1 - turning) * (1 - now.light), M = life.mood; if ((M.next -= h) <= 0) { M.next = 1.9 + 0.9 * (roll() + 1); M.to = (M.to + 1 + (roll() > 0 ? 1 : 0)) % 3; M.much = 0.75 + 0.25 * roll(); M.hand = -Math.sign(M.hand) * (0.4 + 0.6 * M.much); }
    M.low = ease(M.low, M.to === 1 ? M.much : 0, 2.6); M.tall = ease(M.tall, M.to === 2 ? M.much : 0, 2.6);
    const P = blend({ glide: free * (1 - M.low - M.tall), low: free * M.low, tall: free * M.tall, ...(carve ? { under: (1 - turning) * now.light, long: turning * (1 - now.deep), deep: turning * now.deep } : { light: (1 - turning) * now.light, turn: turning, press }) }), y = style;
    if (now.fold) towards(P, POSES.fold, now.fold);
    let twist = 0, lean = 0, hips = 0, L = [0, 0, 0], R = [0, 0, 0]; // what goes by left and right, on top
    P.bend -= (carve ? 0 : 5) * now.cross; P.down += (carve ? 0.02 : 0.045) * y.deep * turning; P.bend += 5 * y.fold * turning; twist += 5 * y.open * turning; P.I[0] += 0.05 * y.reach; P.I[1] += 0.04 * y.wing; P.O[1] += 0.05 * y.reach; P.O[2] += 0.03 * y.fold;
    P.O[1] += 0.05 * now.cross; P.I[1] += 0.03 * now.cross; // the arms float up as the body goes across
    // ---- never quite still ----
    life.t += h; if ((life.next -= h) <= 0) { life.next = 0.7 + 0.45 * (roll() + 1); life.to = fresh(); }
    const Z = life.to, v = V.len(s.v), loose = (0.55 + 0.45 * rise(s.speed, 2, 12)) * (1.2 - 0.7 * turning);
    P.down += 0.03 * Z.deep * loose + 0.004 * Math.sin(life.t * 1.7); lean += 4.5 * Z.reach * loose; twist += 6 * Z.open * loose; P.bend += 5 * Z.fold * loose; hips += 3.5 * Z.wing * loose;
    L[0] += 0.05 * Z.fold * loose; L[1] += 0.05 * Z.wing * loose; R[0] += 0.05 * Z.open * loose; R[1] += 0.05 * Z.reach * loose; P.back += 7 * Z.eyes * loose;
    now.carving = carve && !s.air ? ease(now.carving, Math.max(turning, now.light, now.fold), 16) * (jump ? 0 : 1) : ease(now.carving, 0, 16);
    // ---- the snow through the legs ----
    const give = carve ? 1 - turning : 1; P.down += clamp(0.10 * (now.load - 1), -0.10, 0.12) * (1 - 0.7 * turning) * give; P.bend += clamp(9 * (now.load - 1), -5, 8) * (1 - 0.7 * turning); const heavy = clamp(-0.06 * (now.load - 1), -0.07, 0.07); L[1] += heavy; R[1] += heavy;
    const fast = rise(s.speed, 9, 22); P.down += 0.04 * fast * give; P.bend += 5 * fast; P.back += 5 * fast;
    // ---- crouched for speed ----
    now.tuck = ease(now.tuck, s.air ? 0 : Math.max(0, s.crouch - 0.8 * s.hold) * (1 - now.swing), 7); towards(P, carve ? POSES.egg : POSES.tuck, rise(now.tuck, 0, 0.95) * (1 - 0.45 * turning)); lean *= 1 - 0.7 * now.tuck; twist *= 1 - 0.7 * now.tuck;

    // ---- the chest looks down the way he is going while the skis turn under it, and comes round after them ----
    const go = v > 1 ? Math.atan2(V.dot(s.v, A.r), V.dot(s.v, A.a)) : 0, back = turns ? Math.abs(wrap(go - N.way * rest)) > 1.95 && rest < 1.3 : v > 1 && Math.abs(go) > 1.95 && !s.air && Math.abs(s.spin) < 1.5; // go: to the right +; back: tails first (turning on an end: as he is about to be)
    if (back && !now.backwards) now.shoulder = go > 0 ? 1 : -1; now.backwards = back; now.tail = ease(now.tail, back ? 1 : 0, 6);
    const way = s.h + (back ? 0 : go); now.face = jump || v < 1 || turns ? way : now.face + wrap(way - now.face) * (1 - Math.exp(-h * 1.4));
    const apart = clamp(wrap(s.h - now.face) / D, -120, 120) * (1 - now.tail) * (s.air ? 0 : 1); now.apart = ease(now.apart, 52 * Math.tanh(apart / 52), 12); // degrees, to his left +
    const aside = now.apart * (carve ? 1 - 0.4 * turning - 0.5 * now.deep : 1) * (1 - now.swing); hips += 0.40 * aside + 5 * -now.side * turning; twist += 0.58 * aside; hips += 24 * -now.shoulder * now.tail; twist += 34 * -now.shoulder * now.tail;
    // ---- standing about ----
    now.still = ease(now.still, s.air || s.pushing ? 0 : 1 - rise(v, 0.4, 1.8), 3.5);
    const I = life.idle; if ((I.next -= h) <= 0) { I.next = 2.2 + 1.6 * (toss() + 1); I.foot = -Math.sign(I.foot || 1) * (0.6 + 0.4 * Math.abs(toss())); I.rest = toss() > 0.1 ? 1 : 0; I.hand = toss(); }
    if ((I.look -= h) <= 0) { I.look = 1.3 + 1.1 * (toss() + 1); const k = toss(); I.yaw = Math.abs(k) > 0.35 ? 0.95 * k : 0.1 * k; I.down = toss() > 0.6 ? 0.35 : 0.04; }
    now.rest = ease(now.rest, now.still > 0.9 ? I.rest : 0, 2.6);
    towards(P, POSES.stand, now.still); towards(P, POSES.rest, now.rest * now.still); lean += 9 * I.foot * now.still; hips += 9 * I.foot * now.still; twist -= 5 * I.foot * now.still - 14 * I.yaw * now.still; L[1] -= 0.05 * I.foot * now.still; R[1] += 0.05 * I.foot * now.still; L[0] += 0.04 * I.hand * now.still; R[0] -= 0.04 * I.hand * now.still; P.down += 0.004 * Math.sin(life.t * 1.9) * now.still;

    // ---- a snowplough, a stop ----
    now.plough = s.plough; towards(P, POSES.plough, s.plough);
    const across = v > 0.3 ? V.dot(s.v, A.r) / v : 0, stop = s.air || N ? 0 : rise(Math.abs(across), 0.42, 0.88) * rise(v, 0.6, 2.6);
    if (carve) { P.down -= 0.26 * Math.max(0, stop - now.stop) * rise(v, 3, 7); now.halt = ease(now.halt, stop, stop > now.halt ? 8 : 2); } // (he comes up light to throw them across, then sits down on them; halt: it goes on as he comes to rest)
    now.stop = ease(now.stop, stop, 8); towards(P, carve ? POSES.brake : POSES.stop, now.stop);

    // ---- skating: off one ski onto the other; every second push with both poles too ----
    if (s.pushes !== now.pushes) { if (now.beat > 1.6 || !now.push) now.push = 1; else now.push = -now.push; now.pushes = s.pushes; now.beat = 0; } else now.beat += h; // push: +1 the right ski
    now.out = jump ? +s.pushing : clamp(now.out + (s.pushing ? h / 0.25 : -h / 0.35)); now.skate = rise(now.out, 0, 1);
    now.poling = now.beat + (now.push > 0 ? 0 : STEP_TIME); // s since both poles went in
    if (now.skate > 0) {
      const w = now.skate, c = now.poling; towards(P, POSES.skate, w);
      // up tall as the hands come forward, folding over the poles as they push
      const shove = rise(c, 0, 0.16) * (1 - rise(c, 0.42, 0.95)), reach = rise(c, 0.85, 1.32) + (1 - rise(c, 0, 0.12)) * (c < 0.12 ? 1 : 0); P.bend += w * (15 * shove - 7 * reach); P.tip += 6 * w * shove; P.down += w * (0.06 * shove - 0.05 * reach);
      now.arm = rise(c, 0.02, 0.46) * (1 - rise(c, 0.66, 1.26)); // 0 hands ahead, 1 past the hips
      const H = armSwing(now.arm); for (const k of HANDS) for (let i = 0; i < 3; i++) P[k][i] += (H[i] - P[k][i]) * w; P.back += (mix(24, 70, now.arm) - P.back) * w;
      if (c < h * 1.5 && !jump) now.tips = 0.08; now.planted = c < Math.min(0.5, 1.0 / Math.max(1, v)) && w > 0.5 && now.tips !== null; if (now.tips !== null) now.tips -= v * h;
    } else { now.arm = 0; now.planted = false; }
    lean += -5 * now.push * Math.sin(Math.PI * clamp(now.beat / STEP_TIME)) * now.skate;

    // ---- a turn on the tips or the tails: the chest goes round first and the skis come after. Half a turn: it soon waits, and he goes on looking down the
    // slope over that shoulder. All the way: it stays ahead of them, and as his back turns to the slope his head goes round to the other side ----
    const past = Math.PI - Math.abs(go), whole = turns && (go * N.way > 0 || rest > past + 0.15), seen = turns && Math.abs(go) > 1.95 ? (whole ? N.way : -N.way) : now.shoulder; if (turns && Math.abs(go) > 1.95) now.shoulder = seen;
    const first = turns ? N.way * rise(rest, 0.1, 1.3) * (whole ? 1 : 1 - rise(Math.abs(go), 0.9, 2.1)) : 0; now.first = jump ? 0 : ease(now.first, first, 14);
    if (now.swing > 1e-3) { const k = now.swing, f = now.first * k; twist -= 26 * f; hips -= 12 * f; P.down += (now.onEnd < 0 ? -0.02 : -0.13) * now.on; P.bend += (now.onEnd < 0 ? 9 : -4) * now.on; P.tip += (now.onEnd < 0 ? 6 : 0) * now.on; }

    // ---- a jump ----
    if (s.hold > 0) now.power = s.hold; if (s.pops !== now.pops) { now.pops = s.pops; now.kick = Math.max(0.35, now.power); now.since = 0; } now.since += h;
    now.sink = jump ? rise(s.hold, 0, 0.9) : ease(now.sink, s.air ? 0 : rise(s.hold, 0, 0.9), s.hold > 0 ? 16 : 24);
    const soon = carve && ground && s.air ? landing(s) : 0;
    const off = V.dot(s.v, A.n), long = now.kick * (1 - rise(now.since, 0.12, 0.30)), high = s.air ? Math.max(now.since < 6 ? now.kick * rise(now.since, 0.14, 0.36) : 0, (soon ? 0.9 : 0.4) * rise(s.airTime, 0.12, 0.4)) * (soon ? rise(soon, 0.16, 0.44) : 1 - rise(-off, 0.9, 2.8)) : 0; // (soon: the legs reach for the snow when it's near)
    towards(P, carve ? POSES.wind : POSES.load, now.sink); towards(P, POSES.push, long); towards(P, carve ? POSES.fly : POSES.air, high); now.high = high; now.free = jump ? 0 : ease(now.free, Math.max(long, 0.4 * high), 14);
    if (now.flying && !s.air && !jump) { S.down.v += clamp(0.42 * now.fell, 0, 2.4); now.hit = carve ? rise(now.fell, 0.8, 6.5) : 0; now.down0 = 0; } now.down0 += h; now.soft = now.hit * (1 - rise(now.down0, 0.30, 0.95));
    if (now.soft > 0 && !s.air) towards(P, POSES.land, now.soft * rise(now.down0, 0, 0.08) * (1 - 0.55 * turning)); now.flying = s.air; now.fell = s.air ? Math.max(0, -off) : 0; // down: the legs take it
    // ---- turning in the air: eyes and chest lead a spin, the skis come after; a flip is rolled up while it turns ----
    now.spin = ease(now.spin, clamp(s.spin / 7, -1.1, 1.1), 10); now.roll = ease(now.roll, clamp(s.roll / 6.5, -1.1, 1.1), 10); const rolling = Math.min(1, Math.abs(now.roll));
    towards(P, POSES.spin, Math.min(1, Math.abs(now.spin)) * (1 - 0.7 * long)); towards(P, POSES.ball, rolling * (1 - 0.8 * long)); if (now.roll < 0) { P.bend -= 16 * rolling; P.tip -= 8 * rolling; }
    twist -= 22 * now.spin; hips -= 8 * now.spin;
    // one arm ahead of the other: gliding they take turns, slowly; in the air the leading one goes out long
    if (carve) {
      now.hand = ease(now.hand, M.hand, 1.8); const quiet = (1 - now.stop) * (1 - now.tuck) * (1 - now.skate) * (1 - s.plough) * (1 - now.small), a = now.hand * (1 - turning) * (1 - 0.6 * now.light) * (1 - now.still) * (1 - now.sink) * (1 - now.soft) * (s.air ? 0 : 1) * quiet, b = now.hand * high * (1 - Math.min(1, Math.abs(now.spin))) * (1 - rolling);
      for (let i = 0; i < 3; i++) { L[i] += APART.glide[a < 0 ? 0 : 1][i] * Math.abs(a) + APART.air[b < 0 ? 0 : 1][i] * Math.abs(b); R[i] += APART.glide[a > 0 ? 0 : 1][i] * Math.abs(a) + APART.air[b > 0 ? 0 : 1][i] * Math.abs(b); }
      twist += 7 * a + 5 * b; const o = Math.sign(lie); now.raise = [Math.max(-a, -b, o > 0 ? now.stop : 0), Math.max(a, b, o < 0 ? now.stop : 0)].map((w) => clamp(1.4 * w)); // raise: how much this hand may come up
    }
    // ---- a grab: the skis come up to him, he folds over them; the hand goes last and comes away last ----
    if (grabs && (s.grab || now.got > 0)) {
      const go = grabs.ask(s.grab, now.got, 0, h); now.grab = grabs.now; // (another one than he has hold of: that one is let go of first)
      if (go) { now.ball = Math.max(now.got > 0 ? now.ball : 0, rolling, Math.min(1, Math.abs(now.spin))); if (!(now.got > 0)) { now.kept = 0; now.low = clamp(1.05 - S.down.x - MIDDLE[1], -0.2, 0); } now.kept += h; } // (low: his weight stays where it is flying)
      const up = [A.a[1], A.n[1], A.r[1]]; now.level = now.level ? V.unit(V.mix(up, now.level, Math.exp(-8 * h))) : up; // (which way is up: he holds on over level, however steep it is below him)
      now.got = clamp(now.got + (go ? h / GO[0] : -h / GO[1])); now.hug = rise(now.got, 0, 1); now.grip = rise(now.got, 0.3, 1);
      const H = now.pose = grabs.look(now.kept); now.hang = [Math.sin(life.t * 2.9), Math.sin(life.t * 2.3 + 1.7)]; now.view = H.view; now.legs = H.legs * now.hug;
      if (!(now.got > 0)) letGo();
    }
    // a landing that only just held: thrown about, arms out to catch it
    if (s.landed !== now.landed) { now.landed = s.landed; if (s.landed && s.landed.landing !== 'clean') now.wobble = s.landed.landing === 'sketchy' ? 0.8 : 1; } now.wobble *= Math.exp(-1.9 * h);
    const wob = now.wobble * (s.air ? 0 : 1); lean += 12 * wob * Math.sin(life.t * 9); twist += 8 * wob * Math.sin(life.t * 7 + 1); L[1] += (0.09 + 0.06 * Math.sin(life.t * 8)) * wob; R[1] += (0.09 + 0.06 * Math.sin(life.t * 8 + 2)) * wob; L[2] += 0.10 * wob; R[2] += 0.10 * wob;
    // ---- getting up ----
    now.up += h; now.small = 1 - rise(now.up, 0.35, 1.05); towards(P, POSES.up, now.small);
    const burst = now.kick * (1 - rise(now.since, 0.2, 0.5)); S.down.w = mix(mix(SPRINGS.down[0], 22, now.carving), 25, burst); S.down.z = mix(SPRINGS.down[1], 0.8, now.carving); if (now.soft > 0 && !s.air) S.down.w = mix(S.down.w, 24, now.soft); S.out.w = mix(SPRINGS.out[0], 13, now.carving); S.bend.w = mix(mix(SPRINGS.bend[0], 12, now.skate), 14, burst); for (const k of ['Lx', 'Ly', 'Rx', 'Ry']) { S[k].w = mix(mix(mix(SPRINGS[k][0], 18, x('arms')), 20, now.skate), 15, burst); S[k].z = mix(mix(SPRINGS[k][1], 0.8, x('arms')), 0.85, now.skate); } for (const k of ['Lz', 'Rz']) { S[k].w = mix(SPRINGS[k][0], 18, x('arms')); S[k].z = mix(SPRINGS[k][1], 0.8, x('arms')); }
    if (carve && now.tuck > 0) for (const k of HAND_WAYS) S[k].z = mix(S[k].z, 0.95, now.tuck); // (the fists go ahead of his face and stay there, they don't swing past it)

    // ---- each hand: inside or outside of the turn; a touch of the pole as the skis change edge, on the side he turns to ----
    const inR = 0.5 + 0.5 * Math.tanh(lie / 0.12), pole = { L: [P.back, P.wide], R: [P.back, P.wide] };
    for (let i = 0; i < 3; i++) { L[i] += mix(P.I[i], P.O[i], inR); R[i] += mix(P.O[i], P.I[i], inR); }
    const on = N ? 0 : s.edge > 0.10 ? 1 : s.edge < -0.10 ? -1 : now.edgeSide; if (on !== now.edgeSide) { if (now.edgeSide && now.lasted > 0.3 && v > 2 && !s.air && !jump) { now.touch = 0; now.touching = on; now.tap = (0.8 + 0.2 * roll()) * (1 - 0.35 * rise(v, 12, 20)); } now.edgeSide = on; now.lasted = 0; } else now.lasted += h;
    now.touch += h; const T = now.touch, may = (1 - (carve ? now.arms : 0)) * now.tap * (1 - now.tuck) * (1 - now.stop) * (s.air ? 0 : 1), tap = may * rise(T, 0.05, 0.17) * (1 - rise(T, 0.23, 0.42)), lift = may * rise(T, 0, 0.11) * (1 - rise(T, 0.33, 0.62)), hand = now.touching > 0 ? R : L; now.taps = tap; now.lifts = lift;
    if (lift > 0) { hand[0] += 0.10 * lift; hand[1] += 0.24 * lift; hand[2] -= 0.03 * lift; P.down -= (carve ? 0 : 0.09) * lift; const p = pole[now.touching > 0 ? 'R' : 'L']; p[0] += (-26 - p[0]) * tap; p[1] += (8 - p[1]) * tap; } // (the hand comes up and he with it, so the pole has room to swing through under it)

    const wing = carve ? now.arms * (1 - now.tuck) * (1 - now.stop) * (1 - s.plough) * (1 - now.skate) * (1 - now.sink) * (1 - now.halt) * (1 - now.swing) * (s.air ? 0 : 1) : 0; pull('arms', wing, h, jump); pull('swap', now.into, h, jump); pull('snow', now.into === Math.sign(lie) ? now.into * rise(now.held, 0.06, 0.4) * rise(depth, 0.45, 0.85) * wing : 0, h, jump);
    if (wing > 0) {
      const inn = 0.5 + 0.5 * clamp(x('swap'), -1, 1), W = { under: 1 - turning, long: turning * (1 - now.deep), deep: turning * now.deep }, of = (n, i) => mix(W.under * ARMS.under[n][i] + W.long * ARMS.long[n][i] + W.deep * ARMS.deep[n][i], ARMS.fold[n][i], now.fold);
      for (let i = 0; i < 3; i++) { const a = of('I', i), b = of('O', i); L[i] = mix(L[i], mix(a, b, inn), wing); R[i] = mix(R[i], mix(b, a, inn), wing); }
      for (let i = 0; i < 2; i++) { const a = of('pI', i), b = of('pO', i); pole.L[i] = mix(pole.L[i], mix(a, b, inn), wing); pole.R[i] = mix(pole.R[i], mix(b, a, inn), wing); }
    }

    if (carve && now.tail > 0) { const [hand, p] = now.shoulder > 0 ? [L, pole.L] : [R, pole.R]; hand[2] += 0.1 * now.tail; p[1] += 15 * now.tail; } // (backwards, his chest turned to that shoulder, the other hand is ahead of his knees: its pole goes past them, not through)
    if (now.swing > 1e-3) { // turning on an end: both arms out wide, one round ahead of him and the other behind, the poles trailing clear of the skis. Through the eyes they stay low
      const k = 0.92 * now.swing, f = now.first, fore = 0.2 - 0.07 * now.onEnd * now.on;
      for (const [hand, p, o] of [[L, pole.L, -1], [R, pole.R, 1]]) { const lead = o * f, to = now.inside ? [0.1 - 0.04 * lead, -0.48, 0.2] : [fore - 0.17 * lead, -0.2 + 0.07 * lead, 0.4]; for (let i = 0; i < 3; i++) hand[i] = mix(hand[i], to[i], k); p[0] = mix(p[0], 62, k); p[1] = mix(p[1], 24, k); }
    }

    pull('down', clamp(P.down, P.down < 0 ? -0.07 : 0, 0.47), h, jump); pull('hips', clamp(hips, -36, 36), h, jump); pull('sit', now.fold, h, jump); pull('wide', now.deep, h, jump); // (sit: back on his heels as he folds, or his boots would have to bend)
    pull('tipBowl', P.tip, h, jump);
    pull('bend', P.bend, h, jump); pull('out', P.out, h, jump); pull('lean', lean, h, jump); pull('twist', twist, h, jump); pull('curl', mix(1, 0.45, now.arm * now.skate), h, jump);
    const shove = clamp(S.down.v, -1.5, 1.5) * 0.03, held = { L, R };
    for (const k of 'LR') {
      pull(k + 'x', held[k][0], h, jump); pull(k + 'y', held[k][1] + shove, h, jump); pull(k + 'z', held[k][2], h, jump);
      const busy = now.touch < 0.62 && (k === 'R') === now.touching > 0; if (busy) { S[k + 'y'].w = 17; S[k + 'y'].z = 0.8; S[k + 'x'].w = 12; }
      const b = 'p' + k + 'b'; S[b].w = mix(mix(SPRINGS[b][0], 24, now.touch < 0.5 && (k === 'R') === now.touching > 0 ? 1 : 0), 20, now.skate); S[b].z = mix(mix(SPRINGS[b][1], 0.8, x('arms')), 0.85, now.skate); if (carve) { S[b].w = mix(S[b].w, 16, x('arms')); S['p' + k + 'w'].w = mix(SPRINGS['p' + k + 'w'][0], 16, x('arms')); S['p' + k + 'w'].z = mix(SPRINGS['p' + k + 'w'][1], 0.8, x('arms')); } pull(b, pole[k][0], h, jump); pull('p' + k + 'w', pole[k][1], h, jump);
    }
    const tall = 1.3 - S.down.x, sx = Math.sin(lie) * tall, sy = Math.cos(lie) * tall; pull('gLx', sx, h, jump); pull('gRx', sx, h, jump); pull('gLy', sy, h, jump); pull('gRy', sy, h, jump); now.shoulders = [sx, sy];
    // the weight: over the outside ski in a turn, over the gliding one as he skates, from foot to foot as he stands
    const slow = now.still * (1 - now.skate); S.over.w = mix(SPRINGS.over[0], 5, slow); // (standing, he takes his time from foot to foot)
    pull('over', Math.tanh(lie / 0.22) * -(0.72 - 0.25 * s.plough) + 0.8 * I.foot * slow, h, jump);
    // ---- the eyes: down the line it is taking, into the turn before the body gets there ----
    const lead = clamp(mix(need, 1.1 * s.edge, 0.75), -1, 1) * 0.40, ahead = clamp(back ? 0 : go, -1.35, 1.35);
    const eyes = clamp(ahead * 0.9 + lead * (1 - now.stop) + (0.07 * y.eyes + 0.09 * Z.eyes) * (1 - 0.5 * turning), -1.4, 1.4) * (1 - now.still) * (1 - now.tail) + I.yaw * now.still + 2.05 * now.shoulder * now.tail;
    pull('lookYaw', mix(eyes + 0.8 * now.spin, Math.abs(go) > 1.95 ? 2.05 * seen : go, now.swing), h, jump);
    pull('lookDown', mix(0.10 + 0.05 * turning + 0.05 * Z.deep * loose, I.down, now.still) + 0.06 * now.skate - 0.06 * now.tuck + (now.roll > 0 ? 0.35 : -0.75) * rolling, h, jump);
  }

  // the hands' way in a push with both poles: from high ahead, down past the hips, to behind him
  const armSwing = (u) => u < 0.5 ? V.mix([0.42, -0.17, 0.04], [0.16, -0.44, 0.08], u * 2) : V.mix([0.16, -0.44, 0.08], [-0.24, -0.38, 0.10], u * 2 - 1);

  // ---------- the skis ----------
  // skating, one ski's round (1.4 s, from its own push): out to the side pushing, off the snow, back in under him, down again and gliding.
  // On the snow it runs where it points: its angle is made from how fast it goes out
  const CYCLE = 2 * STEP_TIME, LIFT = 0.42, LAND = 0.98, IN = 0.0, OUT = 0.47;
  function skating(c, v) {
    const on = CYCLE - LAND + LIFT, u = c <= LIFT ? (c + CYCLE - LAND) / on : (c - LAND) / on;
    if (u >= 0) return { z: IN + (OUT - IN) * (0.4 * u + 0.6 * u * u), yaw: Math.atan2((OUT - IN) * (0.4 + 1.2 * u) / on, Math.max(1.3, v)), lift: 0, x: -0.10 * rise(u, 0.6, 1), roll: rise(u, 0.4, 0.95), u };
    const k = (c - LIFT) / (LAND - LIFT), e = k * k * (3 - 2 * k), a = skating(LIFT, v), b = skating(LAND, v); return { z: mix(a.z, b.z, e), yaw: mix(a.yaw, b.yaw, e), lift: Math.sin(Math.PI * e), x: mix(a.x, 0.03, e), roll: mix(1, 0, e), u: -1 };
  }
  // his weight drifts across in one smooth sway: over the ski that has just come down, out with it, and back as he pushes off it (c: s since the right ski's push)
  const SWAY = 0.13, swayAt = (c) => SWAY * Math.sin(2 * Math.PI * (c - 0.95) / CYCLE);
  const legTime = (o) => (o === now.push ? now.beat : now.beat + STEP_TIME) % CYCLE; // s since this ski's own push

  const wide = () => (carve ? clamp(x('wide')) : null);
  function skisAt(s) {
    const lie = x('lie'), e = x('edge'), g = skisApart(s.edge, s.plough, wide()), w = now.skate, v = V.len(s.v), turn = Math.tanh(lie / 0.3);
    return [-1, 1].map((o) => {
      let z = o * g, X = mix(0.055, 0.10, now.carving * Math.abs(turn)) * turn * o - 0.03 * Math.abs(turn), yaw = o * PLOUGH * s.plough, tip = e * (1 - 0.8 * s.plough) - o * 0.24 * s.plough, lift = 0, nose = 0; // yaw: to his left +
      if (now.still > 0) X += 0.05 * o * now.still * 0.6;
      if (w > 0) { const k = skating(legTime(o), v); z = mix(z, o * k.z, w); X = mix(X, k.x, w); yaw = mix(yaw, -o * k.yaw, w); tip = mix(tip, -o * 0.20 * k.roll, w); lift = (0.10 * k.lift + 0.04 * Math.sin(Math.PI * w) * (k.u < 0 ? 1 : 0)) * w; nose = -0.10 * k.lift * w; }
      if (s.air) { nose -= 0.13 * now.high; X += 0.03 * o * now.high; }
      if (now.on > 0) { nose += now.pitch; lift += raised(now.pitch); X -= PRESS.over * now.onEnd * now.on; } // (on the tips or the tails: both tipped over that end, swinging round under him)
      const at = (by) => ({ p: [X, 0.034 * Math.sin(Math.abs(tip + by)) + lift, z], q: Q.mul(Q.axis([0, 1, 0], yaw), Q.mul(Q.axis([1, 0, 0], tip + by), Q.axis([0, 0, 1], nose))) });
      return { ...at(0), at }; // (at: so much more on edge)
    });
  }
  // ...and in a grab where that has them: from the way they were, all the way. A grab stands level in the world, turned about his weight
  const upright = () => Q.between([0, 1, 0], now.level), placed = (p, up) => V.add(V.add(MIDDLE, [0, now.low, 0]), Q.rot(up, V.sub(p, MIDDLE)));
  const heldAt = (skis, H, w, up) => skis.map((k, i) => {
    const { p, turn: [yaw, tip, roll] } = H.skis[i], to = placed(p, up), q = Q.mul(up, Q.mul(Q.axis([0, 1, 0], yaw * D), Q.axis([0, 0, 1], tip * D)));
    const at = (by) => { const a = k.at(by); return { p: V.mix(a.p, to, w), q: Q.mix(a.q, Q.mul(q, Q.axis([1, 0, 0], roll * D + by)), w) }; }; return { ...at(0), at };
  });
  // the wrist on the edge, wherever that ski is by then (its boot has the last word on that: figure-joints.js)
  const holdOf = (skis, much) => {
    const H = HOLDS[grabs.now], k = skis[H.ski], turned = (v) => Q.rot(k.q, v);
    return { get p() { return V.add(k.p, turned(H.p)); }, get along() { return turned(H.along); }, get back() { return turned(H.back); }, by: H.by, much, ...(now.ball > 0 && H.over && { over: V.mul(H.over, now.ball) }) };
  };

  // a ski boot is a stiff shell: the shin tips forward in it and hardly any other way; the ski goes on edge with the shin (figure-joints.js shell). Degrees
  const shellOf = (skis) => ({ side: 4, turn: [-19, -2], foot(i, by) { const k = skis[i]; Object.assign(k, k.at(by)); return { p: V.add(k.p, Q.rot(k.q, ANKLE)), q: k.q }; } });

  function goal(s) {
    const A = axes(s), lie = x('lie'), H = now.pose, held = H ? now.hug : 0, stand = held > 0 ? upright() : null, skis = held > 0 ? heldAt(skisAt(s), H, held, stand) : skisAt(s), level = [A.a[1], A.n[1], A.r[1]], w = now.skate;
    const c = now.carving * (1 - 0.6 * now.tuck) * (1 - now.stop) * (1 - s.plough) * (1 - w), legs = lie + 0.16 * Math.sign(lie) * rise(Math.abs(lie), 0.5, 1) * c; // legs: they lean further than his weight does: the chest stays back over the skis
    // where the weight goes: between the two skis, by how much is on each
    let share = 0.5 + 0.5 * x('over'); now.share = share;
    const under = V.mix(skis[0].p, skis[1].p, clamp(share)); if (w > 0) { under[0] = mix(under[0], -0.02, w); under[2] = mix(under[2], swayAt(legTime(1)), w); }
    const over = [under[0] + PRESS.over * now.onEnd * now.on + 0.012 + 0.03 * now.tuck - 0.09 * x('sit') * c - (carve ? 0.6 * Math.max(0, x('down') - 0.33) * (1 - c) : 0), 0, under[2]], along = [Math.tan(x('fore')), 1, Math.tan(lie)];
    // the hips go over with the legs but not as far, the chest less again
    const bowl = lie * mix(0.62, 0.66 + .14 * clamp(x('wide')), c), chestLean = lie * (1 - clamp(x('out'), 0, 1.1));
    let turn = Q.mul(Q.axis([1, 0, 0], bowl), Q.mul(Q.axis([0, 1, 0], x('hips') * D), Q.axis([0, 0, 1], -x('tipBowl') * D)));
    const spine = { bend: x('bend') * D, lean: bowl - chestLean + x('lean') * D, twist: x('twist') * D };
    if (held > 0) { turn = Q.mix(turn, Q.mul(stand, Q.mul(Q.axis([1, 0, 0], H.side * D), Q.mul(Q.axis([0, 1, 0], H.hips * D), Q.axis([0, 0, 1], -H.tip * D)))), held); spine.bend = mix(spine.bend, H.bend * D, held); spine.lean = mix(spine.lean, (H.lean + 2 * now.hang[0]) * D, held); spine.twist = mix(spine.twist, (H.twist + 2.5 * now.hang[1]) * D, held); }
    const chest = chestOf(turn, spine), yaw = (x('hips') + 0.9 * x('twist')) * D;
    // arms: turned with the chest, but near level however it leans and folds
    const near = Q.mul(Q.axis([1, 0, 0], 0.5 * chestLean), Q.mul(Q.axis([0, 1, 0], yaw), Q.axis([0, 0, 1], -10 * D))), wing = clamp(x('arms')), arm = wing > 0 ? Q.mix(Q.mix(chest, near, 0.82), Q.axis([0, 1, 0], yaw), wing) : Q.mix(chest, near, 0.82), inC = Q.inv(chest);
    const inside = (o) => 0.5 + 0.5 * clamp(x('swap') * o, -1, 1); // carving: how far this arm is the inside one
    const poles = [], hands = ['L', 'R'].map((k, i) => {
      const o = i ? 1 : -1, late = (g, at) => (0.08 - 0.06 * wing) * Math.tanh((x(g) - at) / 0.12);
      let p = [x(k + 'x'), x(k + 'y'), x(k + 'z')]; if (now.eyes) { const e = (1 - w) * (1 - now.tuck); p[0] += 0.10 * e; p[1] += 0.10 * e; } // (through the eyes: hands where they show)
      const top = mix(mix(now.eyes ? -0.16 : -0.20, carve && now.tuck > w ? 0.09 : -0.02, Math.max(now.tuck, w)), 0.06, wing) + (now.eyes ? 0 : 0.16 * now.free) + ((now.touching > 0) === i > 0 ? 0.13 * now.lifts : 0) + 0.12 * now.raise[i] + (now.inside ? 0 : 0.14 * now.swing), ov = p[1] - top + 0.05; if (ov > 0) p[1] = top - 0.05 + 0.05 * Math.tanh(ov / 0.05); // carried low
      const far = V.len(p); if (wing > 0) { const l = V.len(p), long = wing * Math.max(1 - inside(o), clamp(x('snow') * o)); if (l < 0.51) p = V.mul(p, mix(1, 0.51 / l, long)); } // (the long arm swings out and up long, it doesn't fold on the way)
      const most = 0.46 + 0.06 * wing; if (far > most) p = V.mul(p, (most + 0.04 * Math.tanh((far - most) / 0.04)) / far);
      let at = V.add(Q.rot(arm, [p[0], p[1], p[2] * o]), [0, late('g' + k + 'y', now.shoulders[1]), late('g' + k + 'x', now.shoulders[0])]); const mine = held > 0 && i === 1; // (mine: the hand that goes for the ski)
      if (held > 0 && !mine) at = V.mix(at, Q.rot(stand, V.add(now.inside ? H.inside : H.free, [0.03 * now.hang[1], 0.02 * now.hang[0], 0])), held); // the other arm: out in the world
      // the pole: back and out from the fist, hanging in the upright world
      const b = x('p' + k + 'b') * D, wd = x('p' + k + 'w') * D; let dir = V.unit(Q.rot(Q.axis([0, 1, 0], 0.5 * yaw), [-Math.sin(b) * Math.cos(wd), -Math.cos(b) * Math.cos(wd), Math.sin(wd) * o])); if (held > 0 && !mine) dir = V.unit(V.mix(dir, V.unit(Q.rot(stand, H.freePole)), held));
      if (mine) { const k = rise(now.got, 0.05, 0.85), to = V.unit(Q.rot(skis[HOLDS[grabs.now].ski].q, now.inside ? HOLDS[grabs.now].pole[1] : H.pole)), by = Q.rot(stand, H.round); dir = V.unit(V.add(V.mix(dir, to, k), V.mul(by, 4 * k * (1 - k)))); } // (round the outside of him, not through him)
      poles[i] = { dir, tip: now.planted ? [now.tips, 0, o * 0.30] : null, loose: 48 + 40 * now.arm * w + (mine ? 132 * now.grip : 0), ...(wing > 0 && { drag: wing * inside(o) }) }; // (past the hips the hand opens and lets the pole trail)
      // the fist round it: the knuckles where the forearm points, the wrist giving as far as a wrist does
      const fore = V.unit(V.sub(at, Q.rot(arm, [-0.05, -0.27, 0.08 * o]))), c = clamp(V.dot(fore, dir), -0.30, 0.34), hold = V.unit(V.add(V.mul(V.unit(V.sub(dir, V.mul(fore, V.dot(dir, fore)))), Math.sqrt(1 - c * c)), V.mul(fore, c)));
      const kn = V.unit(V.sub(fore, V.mul(hold, V.dot(fore, hold)))), bk = V.mul(V.cross(hold, kn), o), I = (q) => { const r = Q.rot(inC, q); return [r[0], r[1], r[2] * o]; };
      return { on: 'shoulder', p: I(at), ...(wing > 0 && { down: clamp(x('snow') * o) }), elbow: Q.rot(arm, [-0.5, -1, 0.25 * o]), aim: { along: I(kn), back: I(bk) }, ...(mine && now.grip > 0 && { hold: holdOf(skis, now.grip), elbow: V.unit(V.mix(V.unit(Q.rot(arm, [-0.5, -1, 0.25 * o])), V.unit(HOLDS[grabs.now].elbow), now.grip)) }) }; // (elbows down by his sides, not out)
    });
    const ya = x('lookYaw'), d = x('lookDown') + (held > 0 ? H.look * held : 0), look = [Math.cos(ya) * Math.cos(d), -Math.sin(d), Math.sin(ya) * Math.cos(d)], grip = clamp(x('curl')), FIST = [0.75, 0.85, 0.9, 0.9, 0.9], EASY = [0.4, 0.55, 0.35, 0.3, 0.3];
    const tall = 1.0 - x('down') + raised(now.pitch), high = tall * Math.cos(legs) + 0.05 * (1 - Math.cos(legs)), seat = high + c * 0.04 * Math.log1p(Math.exp((0.33 - high) / 0.04)); // (seat: folding deep in a turn, he doesn't sit down in the snow)
    return {
      pelvis: { p: held > 0 ? V.mix([over[0] - 0.06, seat, over[2] + tall * Math.sin(legs) * mix(0.9, 1, c)], placed(H.seat, stand), held) : [over[0] - 0.06, seat, over[2] + tall * Math.sin(legs) * mix(0.9, 1, c)], q: turn }, spine,
      head: { look, up: V.unit(V.mix(Q.rot(chest, [0, 1, 0]), V.unit(level), 0.7)) }, hands, poles, skis,
      feet: skis.map((k, i) => ({ p: V.add(k.p, Q.rot(k.q, ANKLE)), q: k.q, knee: V.unit(Q.rot(k.q, [1, 0, (i ? 1 : -1) * (0.06 - 0.45 * now.plough)])) })),
      fingers: [0, 1].map((i) => { const curl = EASY.map((a, j) => a + (FIST[j] - a) * grip), shut = i && held > 0 ? rise(now.got, 0.75, 1) : 0; return { curl: shut > 0 ? curl.map((a, j) => GRIP[j].map((b) => mix(a, b, shut))) : curl, spread: 0 }; }), // (they close on the edge last)
      snow: { p: [0, 0, 0], n: [0, 1, 0], over: 0.2 }, boots: [0, 1].map(() => 23 + 4 * now.sink + 40 * held), // (held: his hips stay where the grab has them)
       ...(carve && { shell: shellOf(skis) }), legs: held > 0 ? [mix(0.40, 0.28, held), mix(0.872, 0.89, held)] : [0.40, 0.872], balance: { over, up: along, share: 1, ...(c > 0 && { side: 1 - c }), ...(held > 0 && { set: held }) },
    };
  }

  const letGo = () => { now.got = now.hug = now.grip = now.kept = now.ball = now.low = now.legs = 0; now.view = 1; now.grab = now.pose = now.level = null; now.hang = [0, 0]; grabs?.end(); };
  let last = null;
  function update(state, dt) {
    if (state.fallen && last) return (last = lying(state, dt));
    if (now.down) { now.down = false; was = read(state); pullOf = [0, 0, 0]; now.up = 0; now.held = 0; now.lieWas = 0; now.edgeWas = was.edge; now.way = 0; now.face = state.heading; now.apart = 0; } // up again: nothing left of the speed before
    return (last = move(state, dt));
  }
  // a fall is stiff (your call): straight in a quarter of a second, and so it stays; skier.js lays it down
  function lying(state, dt) {
    now.down = true; now.wobble = 0; for (const k of ['skate', 'out', 'still', 'stop', 'spin', 'roll', 'sink', 'tuck', 'plough', 'tail', 'high', 'deep', 'fold', 'carving', 'arms', 'halt', 'hit', 'soft', 'swing', 'on', 'pitch', 'first']) now[k] = 0; now.raise = [0, 0]; now.planted = false; letGo(); const F = POSES.flat;
    const to = { lie: 0, edge: 0, fore: 0, over: 0, sit: 0, wide: 0, arms: 0, snow: 0, down: F.down, hips: 0, tipBowl: F.tip, bend: F.bend, out: F.out, lean: 0, twist: 0, curl: 1, lookYaw: 0, lookDown: 0 }; now.shoulders = [0, 1.3];
    for (const k of 'LR') { to[k + 'x'] = F.I[0]; to[k + 'y'] = F.I[1]; to[k + 'z'] = F.I[2]; to['g' + k + 'x'] = 0; to['g' + k + 'y'] = 1.3; to['p' + k + 'b'] = F.back; to['p' + k + 'w'] = F.wide; }
    const e = Math.exp(-11 * dt); for (const [k, a] of Object.entries(to)) { S[k].x = a + (S[k].x - a) * e; S[k].v = 0; }
    return goal({ ...read(state), edge: 0, plough: 0 });
  }
  function move(state, dt) {
    const s = read(state), jump = !(dt > 0) || !was;
    if (jump) {
      style = fresh(0); life = { t: 0, next: 0.6, to: fresh(0), mood: { to: 0, next: 1.6, low: 0, tall: 0, much: 1, hand: 0.8 }, idle: { next: 2.4, foot: 0.7, hand: 0, rest: 0, look: 1.5, yaw: 0.1, down: 0.04 } }; pullOf = [0, 0, 0];
      Object.assign(now, { swing: 0, on: 0, onEnd: 1, pitch: 0, first: 0, tip: 0, side: 0, held: 0, deep: 0, fold: 0, carving: 0, need: 0, tilt: 0, peak: 0, edgeWas: s.edge, turns: 0, load: 1, light: 0, lieWas: 0, way: 0, cross: 0, sink: 0, power: 0, kick: 0, free: 0, since: 9, up: 9, small: 0, pops: s.pops, still: 0, rest: 0, out: 0, skate: 0, stop: 0, spin: 0, roll: 0, wobble: 0, tuck: s.crouch, tail: 0, shoulder: 1, backwards: false,
        face: s.h, apart: 0, pushes: s.pushes, push: 0, beat: 9, poling: 9, arm: 0, arms: 0, into: 0, tips: null, planted: false, landed: s.landed, down: false, touch: 9, touching: 1, tap: 0, lifts: 0, edgeSide: 0, lasted: 0, flying: s.air, fell: 0, hit: 0, down0: 9, soft: 0, halt: 0, hand: 0.5, raise: [0, 0], high: 0, plough: s.plough }); letGo();
      step(s, state.pull || [0, 0, 0], 0, true); was = s; return goal(s);
    }
    dt = Math.min(dt, 0.25);
    const accel = state.pull || V.mul(V.sub(s.v, was.v), 1 / dt), n = Math.max(1, Math.ceil(dt / STEP - 1e-6)), h = dt / n;
    for (let i = 1; i <= n; i++) { const t = i / n; step({ ...s, v: V.mix(was.v, s.v, t), n: V.unit(V.mix(was.n, s.n, t)), h: was.h + wrap(s.h - was.h) * t, edge: mix(was.edge, s.edge, t), speed: mix(was.speed, s.speed, t), plough: mix(was.plough, s.plough, t), hold: s.hold > 0 ? mix(was.hold, s.hold, t) : 0 }, accel, h, false); }
    was = s; return goal(s);
  }
  return { update, now, springs: S, trace: traceOf(wide), // (trace: where his own skis' lines run)
     throughEyes(on) { now.eyes = !!on; } };
}

// ---------- the poles ----------
// where a pole goes from a fist at `at` that holds it along `fist` (out past the little finger): towards where it is wanted as far as
// the fingers let it swing, full length always; and never into the snow: it lies back along it instead. All in the slope's frame
// drag: how much of it is let down (or lifted) until its tip runs over the snow, 0..1
export function poleFrom(at, fist, { dir, tip, loose = 48, drag = 0 }) {
  const h = at[1] / POLE;
  if (drag > 0) { const y = Math.min(h, 0.96), k = Math.sqrt(1 - y * y) / (Math.hypot(dir[0], dir[2]) || 1); dir = V.unit(V.mix(dir, [dir[0] * k, -y, dir[2] * k], drag)); }
  if (tip) { const d = V.sub(tip, at), l = Math.hypot(d[0], d[2]) || 1, k = Math.sqrt(Math.max(0, 1 - h * h)) / l; if (h < 1) return [d[0] * k, -h, d[2] * k]; }
  const a = Math.acos(clamp(V.dot(fist, dir), -1, 1)), most = loose * D; let to = a > most ? Q.rot(Q.mix(Q.id(), Q.between(fist, dir), most / a), fist) : dir;
  return overSnow(to, h);
}
const overSnow = (to, h) => { if (-to[1] <= h - 0.004) return to; const l = Math.hypot(to[0], to[2]) || 1, y = Math.max(0, h - 0.004), k = Math.sqrt(1 - y * y) / l; return l > 1e-3 ? [to[0] * k, -y, to[2] * k] : to; };
// both of them from one frame to the next: a pole has weight, it swings to where it is going and doesn't jump there
export function createPoles() {
  const was = [null, null], from = (k, dir) => { was[k] = dir; }; // (from: it points there now, however it came to)
  return Object.assign((k, at, fist, want, dt = 0) => {
    let to = poleFrom(at, fist, want); const w = was[k];
    if (w && dt > 0) { const a = Math.acos(clamp(V.dot(w, to), -1, 1)), go = Math.min(a * (1 - Math.exp(-(want.tip ? 45 : 24) * dt)), 14 * dt); if (a > 1e-4) to = overSnow(V.unit(Q.rot(Q.mix(Q.id(), Q.between(w, to), go / a), w)), at[1] / POLE); }
    return (was[k] = to);
  }, { from });
}
// the hole of a fist (0 left, 1 right) and which way a pole in it points, from the joints (figure-joints.js)
export function fistOf(joints, k) {
  const s = 'LR'[k], p = (n) => joints.placeOf(n + s), at = V.mul(V.add(V.add(p('middle0'), p('middle2')), p('thumb2')), 1 / 3);
  return { at, down: V.unit(V.sub(p('little1'), p('index1'))) };
}

// ---------- held still, for pictures and tests ----------
// going round at a steady lean: edge and lean (degrees, + right), at a speed (m/s), for this long (s); more: anything of the state
export function held({ edge = 0, lean = edge, speed = 13, secs = 3, grade = 0.22, ...more }, ride = createSkiRide()) {
  const n = [0, 1 / Math.hypot(1, grade), -grade / Math.hypot(1, grade)], v = V.mul(V.unit([0, n[2], -n[1]]), speed), side = G * n[1] * Math.tan(lean * D);
  const s = { velocity: { x: v[0], y: v[1], z: v[2] }, normal: { x: n[0], y: n[1], z: n[2] }, heading: 0, edgeAngle: edge * D, speed, crouch: 0, plough: 0, airborne: false, position: { x: 0, y: 0, z: 0 }, pull: [side, 0, 0], ...more };
  let g = ride.update({ ...s, edgeAngle: 0, pull: [0, 0, 0] }, 0); for (let i = 0; i < secs * 60; i++) g = ride.update(s, 1 / 60);
  return { goal: g, state: s, ride };
}
