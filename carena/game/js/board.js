// Snowboard physics. Pure JS, no imports: runs in Node tests and in the browser.
//
// Frame (resorts/FORMAT.md): x = east, y = up, z = south, metres. North is -z.
// heading: radians, 0 = north (-z), clockwise seen from above (pi/2 = east).
// Board nose direction in xz: (sin h, 0, -cos h).
// edgeAngle: radians, signed. + = toeside, - = heelside. Regular stance is assumed:
// the toes point to the right of the nose, so a toeside edge turns the board right
// (clockwise, heading increases) and a heelside edge turns it left.
//
// Model in one paragraph: the rider is a point mass on the snow surface. Gravity,
// air drag and snow friction act on it. The board has a nose direction; velocity is
// split into an along-board part (base friction, small) and a lateral part (edge grip,
// large when edged and barely slipping, sliding friction once the edge lets go).
// Turning comes from three sources: (1) carving: an engaged edge bends the board onto
// an arc of radius R_sidecut * cos(edge), and board and velocity rotate together along
// it (no energy lost except a little edge drag); (2) pivot: at walking speed the rider
// twists the board directly; (3) brake: the rider throws the board across the direction
// of travel and sets the uphill edge, so the lateral friction scrubs speed. Anything
// that rotates the board without rotating the velocity creates slip, and slip is skid.

export const DEFAULT_PARAMS = {
  g: 9.81,               // m/s²
  mass: 80,              // rider + board, kg
  rhoAir: 1.0,           // kg/m³, air density at ~2,300 m
  cdaStand: 0.7,         // m², upright rider, arms out. Gives ~75 km/h on a 25% slope.
  cdaCrouch: 0.45,       // m², tucked. Faster, as it should be.

  muBase: 0.05,          // waxed base on groomed snow, along the board
  muGround: 0.12,        // extra along-board drag on bare ground (dry grass, earth): a base dragging on dirt
  muRock: 0.18,          // extra on rock: more still; on a 25% slope you still move, slowly
  muSoft: 0.035,         // extra in soft snow, per unit of softness (off-piste, deep powder, fresh snow)
  // knee-deep snow (surface.deep 0..1): the board floats and surfs. It bends into tighter arcs with
  // less edge, can be swung round at speed, the snow holds it sideways (you go where it points, skids
  // stay smooth), and the snow it ploughs through slows you more the faster you go
  deepSidecut: 0.5,      // x sidecut radius: tighter arcs...
  deepMinRadius: 4.5,    // m, ...but not tighter than this (a full-stick turn would spin you uphill)
  deepEngageHiDeg: 12,   // fully engaged at this edge angle (25 on firm snow)
  deepSlipHoldDeg: 18,   // the edge keeps its hold to larger slip angles (8 on firm snow)
  deepFlatLateral: 0.9,  // a flat board pushed sideways ploughs snow: velocity follows the board
  deepPivotRate: 1.2,    // rad/s, the board can be swung round...
  deepPivotFadeSpeed: 9, // m/s, ...at riding speed too, not only at walking pace
  deepRealignRate: 6,    // rad/s, skids straighten out quickly
  deepPlow: 0.008,       // 1/m, speed-squared drag of the snow: ~40 km/h on a 25% slope
  muCarve: 0.02,         // extra along-board drag while the edge is engaged (edge cutting snow)
  muFlatLateral: 0.12,   // board flat, pushed sideways: edges plough a little
  muSkid: 0.7,           // board sliding sideways on a set edge (hockey stop ~0.7 g)
  gripMax: 2.0,          // lateral hold of a fully engaged, non-slipping edge, in multiples of normal load
  slipHoldDeg: 8,        // slip angle where the edge starts losing hold; fully skidding at 3x this

  sidecutRadius: 7.5,    // m, typical all-mountain board (156 cm)
  maxEdgeDeg: 60,        // full stick = 60° edge angle
  edgeEngageLoDeg: 2,    // below this the board is effectively flat
  edgeEngageHiDeg: 25,   // above this the edge is fully engaged and the board fully decambered
  edgeTau: 0.1,          // s, edge angle follows its target with this lag...
  edgeRateMax: 4.0,      // rad/s, ...and never faster than this (no instant edge flips)

  pivotRate: 1.6,        // rad/s, direct board twist at walking speed
  pivotFadeSpeed: 2.5,   // m/s, above this speed twisting does nothing; you must carve
  brakePivotRate: 6.0,   // rad/s, how fast the board is thrown across when braking
  brakeMinAngleDeg: 30,  // a light brake turns the board this far across the travel direction...
  brakeFullAt: 0.75,     // ...and brake >= this throws it fully across (90°). Analog trigger = scrub speed.
  realignRate: 3.0,      // rad/s, after a skid the rider steers the board back onto its travel line
  brakeEdgeDeg: 35,      // edge angle used to skid when braking

  // tricks in the air: the edge input spins, flip (+ forward) flips over the axis across the travel.
  // Input winds a rotation up (the other way slows it). Let go, it carries on and the rider spots the landing:
  // it settles on the nearest way down it was heading for (a spin every half turn, a flip every full turn).
  // Commit too late and the air runs out first. Anything held from before the take-off doesn't count until
  // pressed again in the air, so a carve held over a bump doesn't spin you.
  spinMax: 9.0,          // rad/s (~515°/s): a 360 in ~0.75 s (fits a full ollie's air)
  spinAccel: 36,         // rad/s², winding a spin up (or down, with the other arrow)
  flipMax: 8.25,         // rad/s (~470°/s): a flip in ~0.8 s
  flipAccel: 30,         // rad/s²
  spotCommit: 2,         // rad/s, let go faster than this and the rotation goes on to the next landing ahead
  spotSettle: 1.5,       // rad/s, slower: it may still turn this fast to settle on the nearest
  spotFreq: 7,           // rad/s, how briskly it settles there (critically damped, ~0.6 s)...
  spotAccel: 40,         // rad/s², ...and no harder than this
  brakeSkids: 0,         // 1: however gently you brake, the edges let go and he skids: he slows down, it never takes him round
  rightIsRight: 0,       // 1: the key is where you go, backwards too (the new lean does so anyway)
  wholeTricks: 0,        // 1: only whole tricks instead, half turns and whole flips (WHOLE, below)
  butters: 0,            // 1: on the snow, `butter` held and a tap to a side: half a turn on the end of the board that goes first (BUTTER, below)
  grabs: 0,              // 1: in the air he takes hold of the board while `grab` is held, 2: of a ski (GRAB, GRABS, below): only to be seen, the jump is the same
  // landing, measured from the neutral pose (the rider meets the slope with the legs): how far over (flip,
  // cork) and how crossed (board against travel, forward or switch alike)
  // (a bad landing skids, the board crossed to the travel, and costs speed; whether it is a fall: `falls`)
  landTiltCleanDeg: 35, landTiltBadDeg: 70,
  landCrossCleanDeg: 30, landCrossBadDeg: 60,
  sketchyLoss: 0.15,     // share of the speed lost landing sketchy (past clean)...
  badLoss: 0.35,         // ...and landing bad (past the 'bad' angles)
  // when a landing is a fall, the player's level (the game sets it: board.params.falls): 'never' a bad landing
  // only skids; 'real' every bad landing is a fall; 'rare' only one on the back or the head (the body over
  // past fallTiltRareDeg). Trees and rocks are the game's business (it calls fall())
  falls: 'never',
  fallTiltRareDeg: 110,
  sideFall: null,        // [m/s, s]: with 'real', landing across the way you go is a fall from this speed on and after a real jump, not a hop, however
                         // you left the snow (the mountain); null: only by what the air added, as above
  // a fall (fall()): down in the snow, sliding on where you were going, no steering,
  // then back on your feet by yourself and riding on from there
  muFall: 0.8,           // a body sliding on snow
  fallMin: 2,            // s down at least...
  fallMax: 4,            // ...and at most (still sliding by then: up anyway)
  getUpSpeed: 2,         // m/s, slow enough to stand up
  // going over: the board whips across the slide (a caught edge) and the rider goes over it, flat on the snow;
  // with speed, on over the head and round again (fallRoll), the board as the axle
  fallAcrossRate: 12,    // rad/s, the board whipping across
  fallTipTime: 0.3,      // s to go flat...
  fallRollTime: 0.65,    // ...plus this for each roll on from there
  fallRollSpeed: [5, 12], // m/s: faster than the first it rolls once on the way, faster than the second twice
  fallTurnRate: 2.5,     // rad/s, then, lying flat, the board comes round onto the way it slides (to stand up on)
  // knocked down against something solid (knockDown(): a tree, a stone, a lift tower): stopped there and
  // thrown back the way it came with this share of its speed, at most knockBackMax
  knockBack: 0.15, knockBackMax: 1.5, // m/s
  blockSlide: 0.6,       // blocked by something solid (block()): this share of the speed into it goes along it instead

  // snowplough (skis only, skis.js): below this speed the brake is a wedge instead of a skid. 0 = never (board)
  ploughSpeed: 0,        // m/s; blends into the skid brake between 0.7x and 1.3x this
  muPlough: 0.4,         // wedge drag at full brake, in multiples of normal load: stops you on a 25% slope
  ploughTurnRate: 0.9,   // rad/s, steering in the wedge (weight one ski) from the edge input
  ploughRate: 4,         // 1/s, how fast the tips come together / open (state.plough, for the posture)

  pushImpulse: 0.85,     // m/s added along the board per push (back foot out of the binding, skating)
  pushPeriod: 0.8,       // s between pushes while push is held
  pushFadeLo: 1.4,       // m/s, pushes start losing effect above this speed...
  pushMaxSpeed: 2.6,     // m/s (~9 km/h), ...and do nothing above this: skating is never a boost on a slope

  ollieSpeed: 2.6,       // m/s added along the normal: a tap, ~35 cm hop
  ollieLoadBonus: 2.5,   // extra m/s fully loaded (jump held, or crouched): ~1.5 m, ~1.2 s of air (bigger
                         // than a real ollie, your call: room for a flip or a 360 anywhere on the piste)
  ollieLoadTime: 0.5,    // s of holding jump to load it fully
  // help with timing a pop at a lip (0 = none; JUMP_PARAMS, the game's, turns them on):
  lipBuffer: 0,          // s: let go up to this long before a lip and the pop waits for the lip
  coyoteTime: 0,         // s: let go up to this long after riding off a lip and it still pops
  takeoffProbe: 2.5,     // m, half-length over which terrain curvature is measured (>= half a 5 m cell)
  takeoffAccel: 1.0,     // multiples of g: leave the ground when following it needs more downward pull
  maxSnap: 0.3,          // m, never pull the board down more than this in one substep

  // the new lean (LEAN_PARAMS turns it on; ?feel=0 in the game: off). The rider's lean is a spring: it swings
  // through and settles, quick when slow, longer at speed. The sideways pull comes from the lean, so it bends
  // the travel at once; the board keeps its nose a few degrees inside the turn. Thrown well across (a brake, a
  // crossed landing) it skids as before. The stick is where you go: right is right, riding switch too.
  lean: 0,
  leanSlowDeg: 27, leanFastDeg: 57, // full stick, slow and fast...
  leanSpeed: [2, 15],    // m/s, ...from here to here
  leanStill: 0.4,        // standing still: this share of the slow lean, all of it from 3 m/s
  leanFreq: [13, 7],     // rad/s, how briskly the spring swings, slow and fast...
  leanFreqSpeed: [4, 18], // m/s, ...from here to here
  leanDamp: 0.8,         // below 1: it swings a touch past and settles
  leanMostDeg: 70,
  // pull towards the inside of the turn, in g of load: leanPull * tan(lean). A small lean bends more than its
  // angle alone (the board is tipped further than the body); a deep one less
  leanPull: [2.25, 1.45], leanPullDeg: [20, 50],
  leanBendMax: 2.8,      // rad/s, the travel never bends faster (slow, full stick: ~1.5 m round, not a spin on the spot)
  leanGrip: 1.75,        // most the edge holds, x load; asked for more, the turn is wider and the tail drifts
  leanDrift: [3, 8],     // deg, the nose inside the travel in a full turn: firm snow, soft snow
  leanDriftRate: 10,     // 1/s, how fast the board takes that angle...
  leanTurnMax: 6,        // rad/s, ...at most
  leanSkidDeg: [12, 26], // further across than that angle by this much: from carving to all skid
  leanBrakeCurve: 0.7,   // the brake turns the board across by how far it is pressed (at brakeFullAt: square); below 1,
                         // the first touch already slows you. Pressed lightly you still steer, as you slow
  leanFadeSpeed: [0.8, 2.5], // m/s: below, you twist the board on the spot; above, the lean turns you

  // legs under the new lean (LEGS_PARAMS turns them on; ?legs=0 in the game: off). The body keeps its own way over
  // the snow and the legs bend and stretch between it and the board: a bump goes into the knees, a dip presses you
  // down, over a crest you go light. The board leaves the snow only with the legs fully stretched, and only if that
  // is real air. (No terrain-curvature test: this works the same whatever the ground's grid.) Bend: m the hips are
  // nearer the board than on straight legs
  legs: 0,
  legsStand: 0.11, legsRide: 0.22, legsCrouch: 0.35, legsAir: 0.17, // bend: standing, at speed, crouched, in the air
  legsMost: 0.5,         // the deepest bend
  legsRideSpeed: [2, 9], // m/s: from standing tall to riding soft in the knees
  legsFreq: 5,           // rad/s, how firmly they push back to that bend...
  legsDamp: 3.5,         // 1/s, ...how much they resist bending and stretching...
  legsSteady: 5,         // 1/s, ...and how much they keep the body on an even line, whatever the board does
  legsTrend: 3,          // 1/s, that even line: how fast it takes the slope's direction
  legsEnd: [0.34, 130],  // past this bend they push back much harder (1/s2 for every m), so a long dip never folds them
  legsPushMax: 12,       // x g, the most they push
  legsAirMin: 0.15,      // m: stretched out, the board leaves the snow if it would rise at least this far over it...
  legsAirLook: 0.5,      // s, ...within this
  legsGrip: [0.25, 1.6], // light or pressed, the edge holds less or more: at least and at most, x the usual

  // a pace of its own (ARCADE_PARAMS turns these on): the faster you go, the less a slope adds; at `pace` it adds nothing
  // more. It only takes from the slope's pull, not from your speed; and what you climbed, you get back whole on the way
  // down again, so up a wall and back costs nothing by it
  pace: 0,               // m/s; 0 = off
  paceCurve: 2,          // how late that begins: higher, later
  paceOver: 1.5,         // 1/s: how fast it brings you back to it from above (down a cliff), in the air too
  grow: null,            // that pace grows on the way down (GROW_PARAMS); null: it stays the same
  pressDrag: 1,          // pressed into the snow (a dip, the foot of a wall, a hard turn) it drags more: 1 yes, 0 never more than on an even slope
  landKeep: 0,           // a landing keeps at least this share of the speed you came over the snow with, whatever you land against

  maxSubstep: 1 / 120,   // s
  maxFrameDt: 0.25,      // s, longer frames (tab switch) are clamped
};

// The game's jump (?jump=0 keeps the old one): a pop let go a little before or after a lip still goes off it
// (from the next build; its hang time and harder pop off a lip are left out: the air stays as tuned for tricks)
export const JUMP_PARAMS = { lipBuffer: 0.15, coyoteTime: 0.15 };

// The game's lean on the board (?feel=0 keeps the old one, where the edge follows the stick); skis keep the old one
export const LEAN_PARAMS = { lean: 1 };
// ...and the legs that go with it (?legs=0: the lean alone, the board stuck to the snow as before)
export const LEGS_PARAMS = { legs: 1 };


// The arcade ride (mountain.html): snow that hardly holds you, walls that give back what they took, easy landings, and
// one quick pace whether it is steep or not. It is quicker, not bigger: with 1.43 x the pull and 1.2 x the speed every
// jump and turn keeps its shape on the ground and takes 1.2 x less time (so do pops and tricks). Freshlines doesn't use it
export const ARCADE_PARAMS = {
  g: 14,
  muBase: 0.026, muSoft: 0.003, muCarve: 0.002, deepPlow: 0.0005, pressDrag: 0, // the snow
  cdaStand: 0.08, cdaCrouch: 0.05,                                            // the air
  pace: 24,
  sketchyLoss: 0, badLoss: 0.04, landKeep: 0.92, realignRate: 9, deepRealignRate: 9, // landings
  ollieSpeed: 3.1, ollieLoadBonus: 3, spinMax: 10.75, spinAccel: 51, flipMax: 9.85, flipAccel: 43,
  wholeTricks: 1, sideFall: [7, 0.6],
};

// The arcade ride's pace grows on the way down (the mountain; ?speed=0 without; tasks/plan-speed.md). Three parts on top of `pace`:
//   built  from the mountain: a little for every metre you come down (new ground only: up a wall and back adds nothing)
//   well   from riding well: crouched, or on the edge without skidding. There within seconds, gone a little slower; it waits in the air
//   lost   what mistakes cost: skidding (the brake skids too) and a bad landing up to `skids`, a fall all that was built. It
//          comes back on the way down, much sooner than it was built. Never slower than `pace` for it
export const GROW_PARAMS = {
  grow: {
    built: 0.0095, most: 7.8,          // m/s per m of height; m/s
    well: 3.3, comes: 2.5, goes: 6,    // m/s; s (most of it after twice that)
    edge: [12, 26], slip: [15, 30],    // degrees: from a turn that counts to a whole one; from a clean one to a skid (ordinary turns slip 12 at most)
    skid: 5, skids: 5.5, bad: 3.5,     // m/s a second; m/s at most; m/s
    back: 0.07,                        // m/s per m of height
  },
};

// Whole tricks (wholeTricks: 1, the mountain): spins of 180, 360, 540, flips all the way round, nothing in between.
// The rider knows how long he'll be in the air and starts only what he can finish: he eases into it, turns at one
// steady speed, no faster than the jump asks for, and is straight again just before the snow. A tap is one step, each
// tap more another; held, he goes for as many as fit, and let go he finishes the one he's in.
const WHOLE = {
  spin: { step: Math.PI, fast: 10.75, few: 2, calm: 8.5, least: 3, late: { share: 0.55, last: 0.25, room: 0.2 } }, // rad, rad/s: up to `few` steps as fast as `fast`,
  flip: { step: 2 * Math.PI, fast: 9.85, few: 1, calm: 9, least: 5, late: { share: 0.65, last: 0.3, room: 0.1 } }, // more only at `calm`; never slower than `least`
  accel: [12, 60],       // rad/s², easing in and out: gently when there's time
  early: 0.1,            // s before the snow he's straight, if he can
  short: 0.1,            // rad that may still be missing when he touches it
  look: 0.15,            // s, how often he looks again how long it'll be
  // late: begun too late (falls: 'real'). On a jump with room for it and `room` s to spare he starts all the same, and the snow comes in the
  // middle of it, `share` of a step round. A small hop hasn't that room: nothing starts, as ever. Pressed later than `last` s before the snow
  // it's for the landing, not for a trick; and so is a touch lighter than `press`
  press: 0.15,
};

// Grabs (grabs: 1 or 2): pressed in the air he goes for the board or the ski, and has it for as long as you hold on; a tap is a short one. He opens up by himself
// just before the snow, whatever you press, and with no time to get there and back he doesn't try. Held since before the jump doesn't count.
const GRAB = { least: 0.52, tap: 0.38, open: 0.24, look: 0.1, both: 0.15 }; // s: until the snow, or he doesn't try; a tap lasts; lets go so long before the snow; how often he looks how long that is; an arrow pressed so short before counts as pressed with it
// ...and which: the arrow with it says (`way`, as pressed: 'side', 'up', 'down', null). That arrow then does nothing else, no spin, no flip and no braking, until it is let go; one already turning him goes on turning him.
// (grabs: 1 on the snowboard, 2 on skis; plain: no arrow)
const GRABS = [{}, { plain: 'indy', side: 'method', up: 'nose', down: 'tail' }, { plain: 'safety', side: 'japan', up: 'mute', down: 'tail' }], WAYS = ['side', 'up', 'down'];

// Turns on the nose or the tail (butters: 1): riding, `butter` held and a side tapped. He leans onto the end that goes first and the board swings half a turn round
// it, then he rides on the other way round; the side held, or tapped again, all the way round. The turn is only the board's: where he goes and how fast stays what
// it would be riding straight on. `butter` has to go down while he rides (held since he was skating off it asks for nothing), and so has the side, after it or just before.
const BUTTER = {
  speed: 3,            // m/s: slower, it is skating (on skis that goes on up to pushMaxSpeed)
  side: [0.35, 0.2],   // how far over counts as pressed; and as let go
  both: 0.15,          // s: a side pressed so short before counts as pressed with it
  fast: 5.6, up: 26, down: 16, // rad/s; rad/s²: into the turn, and out of it
  flat: [14, 38],      // degrees of lean: the board turns freely; not at all yet (he comes up off the edge first)
  on: 0.2, off: 0.3,   // s: up onto that end, and down again...
  end: 1.1,            // ...from this many rad before the turn is over
  tilt: 6,             // degrees, across his way: the side that goes first is held clear of the snow
  slip: 10,            // degrees, across his way: how much of a skid it is to the snow and the ear
};

// ---------- tiny vector helpers (plain {x,y,z} objects) ----------
const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const len = (a) => Math.sqrt(dot(a, a));
const scale = (a, s) => v3(a.x * s, a.y * s, a.z * s);
const add = (a, b) => v3(a.x + b.x, a.y + b.y, a.z + b.z);
const sub = (a, b) => v3(a.x - b.x, a.y - b.y, a.z - b.z);
function norm(a, fallback = v3(0, 1, 0)) {
  const l = len(a);
  return l > 1e-9 ? scale(a, 1 / l) : { ...fallback };
}
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const lerp = (a, b, t) => a + (b - a) * t;
function smoothstep(lo, hi, x) {
  const t = clamp((x - lo) / (hi - lo), 0, 1);
  return t * t * (3 - 2 * t);
}
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const isNum = Number.isFinite;

// Coulomb friction on one velocity component: remove up to dv, never reverse it.
// This is also what makes the rider sit perfectly still when friction wins (no jitter).
function coulomb(v, dv) {
  return Math.abs(v) <= dv ? 0 : v - Math.sign(v) * dv;
}

const headingOf = (x, z) => Math.atan2(x, -z);
// v rotated by angle about the unit axis a (right-handed; Rodrigues)
function rotate(v, a, angle) {
  const c = Math.cos(angle), s = Math.sin(angle), k = dot(a, v) * (1 - c), w = cross(a, v);
  return v3(v.x * c + w.x * s + a.x * k, v.y * c + w.y * s + a.y * k, v.z * c + w.z * s + a.z * k);
}
// what's left of an input held from before the take-off: it shrinks as the input is let go, and is gone once
// it is (or once it goes the other way); input - latch is what counts in the air
const unlatch = (x, x0) => (Math.sign(x) === Math.sign(x0) ? Math.sign(x0) * Math.min(Math.abs(x0), Math.abs(x)) : 0);
// wind a rotation rate up with the input
const wind = (rate, input, accel, max, dt) => clamp(rate + accel * input * dt, -max, max);

// surfaceAt (optional): (x, z) -> { ground, rock, soft, deep } 0..1 cover of bare ground / rock (surface.js),
//   how soft the snow is (conditions.js softness; adds drag) and how knee-deep (floats, surfs, ploughs)
export function createBoard({ terrain, start, params, surfaceAt = null } = {}) {
  if (!terrain || typeof terrain.heightAt !== 'function' || typeof terrain.normalAt !== 'function') {
    throw new Error('createBoard: terrain must provide heightAt(x, z) and normalAt(x, z)');
  }
  const P = { ...DEFAULT_PARAMS, ...(params || {}) };
  const DEG = Math.PI / 180;

  const state = {
    position: v3(),
    velocity: v3(),
    heading: 0,
    edgeAngle: 0,
    airborne: false,
    speed: 0,
    // extras for rendering / debugging (not part of the core contract)
    normal: v3(0, 1, 0),
    slip: 0,       // rad, angle between board axis and travel direction
    crouch: 0,
    jumpLoad: 0,   // 0..1 while jump is held (the rider sinks into it); the ollie pops on release
    pushing: false, // push held and allowed (on the snow, not braking): for rider animation
    surface: { ground: 0, rock: 0, soft: 0, deep: 0 }, // what's under the board (surfaceAt), 0 in the air
    plough: 0,     // 0..1 how far into a snowplough (skis only; always 0 on the board)
    airTime: 0,    // s since leaving the snow (0 on it)
    pops: 0,       // counts ollies (so the rider and sound can react once to each)
    pushes: 0,     // counts skating pushes (so the sound steps as each one lands)
    lipPop: false, // the last ollie came off a lip (timed, or helped by lipBuffer / coyoteTime)
    // tricks. In the air the body is the heading's pose turned by `flip` about `flipAxis` (horizontal, across
    // the travel at take-off; + = forward), so a spin turns about the body's own up axis (a cork when flipped)
    flip: 0,                 // rad, 0 on the snow
    flipAxis: v3(1, 0, 0),
    spinRate: 0, flipRate: 0, // rad/s, + spin = clockwise from above (heading grows), + flip = forward
    bodyUp: v3(0, 1, 0), bodyNose: v3(0, 0, -1), // the body's axes in the world (for drawing)
    trick: null,             // in the air: { spin, flip (rad, signed), air (s) }
    lastTrick: null,         // the last one landed: the same, plus landing: 'clean' | 'sketchy' | 'bad' | 'fall'
    ...(P.grow ? { pace: P.pace } : {}), // m/s, the pace it has grown to (only with grow)
    ...(P.butters ? { butter: null } : {}), // a turn on the nose or tail: { end: the end he is on, 1 nose, -1 tail; way: 1 clockwise from above; turned, to: rad, signed; rate: rad/s; on: 0..1, how much he is on it } (only with butters)
    ...(P.grabs ? { grab: null } : {}), // the grab he is going for or holding (GRABS); null: none (only with grabs)
    // legs (null without them: skis, ?legs=0): the figure's knees follow them
    legs: null,              // m, how far they are bent from straight
    legsRest: null,          // m, the bend they are pushing back to
    press: 1,                // x g, how hard they push: 0 floating off a crest, 2 or more in a dip or a landing
    fallen: false,           // down in the snow (fall()), until it gets up by itself
    fallTime: 0,             // s since the fall
    falls: 0,                // counts falls (so the rider and sound can react once to each)
    fallSide: -1,            // which way it goes over: +1 over the toe edge (the skis' right), -1 over the heel edge (left)
    fallRoll: 0,             // rad, how far over (signed as fallSide): a quarter turn is flat, each full turn more a roll
  };

  let leanV = 0;         // rad/s, the lean's own swing (the new lean)
  let bodyV = 0;         // m/s, the body's own speed away from the snow (+) or into it (-)
  let trend = v3(0, 1, 0); // the slope as the body has followed it so far (legsTrend)
  let lead = 1;          // +1 riding nose first, -1 switch (the new lean; rightIsRight)
  let climbed = 0;       // m²/s², what the slope took from you on the way up and still owes you (P.pace)
  let built = 0, well = 0, lost = 0, low = 0; // m/s: how the pace grows (GROW_PARAMS); m, the lowest you've been
  let brakeSide = 0;     // +1 / -1 while a brake is in progress, so it never flips mid-stop
  let jumpPrev = false;
  let pushTimer = 0;     // s until the next push while push is held; 0 = push on the next step
  let lastGood = null;
  let latchEdge = 0, latchFlip = 0; // inputs held since the take-off
  let moveEdge = 0, moveFlip = 0;   // the way each was moving at the take-off (a key still easing in): -1, 0, 1
  let lastEdge = 0, lastFlip = 0;   // the step before's inputs
  let crossTakeoff = 0;  // rad, how crossed the board already was leaving the snow
  let spinning = null, flipping = null, skew = 0; // whole tricks: how each is going
  let prevEs = 0, prevEf = 0; // the step before's spin / flip input in the air (to tell holding from letting go)
  let nowEs = 0, nowEf = 0;   // this step's
  let grabWas = false, grabFor = 0, grabLeft = 0, grabLook = 0; // grabs: the button the step before; s since he went for it, until the snow, until he looks again
  let grabPick = null, asked = false, wayWas = null, wayFor = 0, sideWas = 0; const spent = { edge: false, flip: false, brake: false }, begun = { edge: 0, flip: 0 }; // which one; the button is down since this jump's air; the arrow the step before, s it has been down; what that arrow must not do besides; s he has been turning
  let swung = 0, swingV = 0, tilted = 0, onIt = 0; // a turn on the nose or tail: rad the board is round from the way he'd stand without it, rad/s, its tilt, 0..1 onto that end
  const rides = Math.max(BUTTER.speed, P.pushMaxSpeed); // m/s: from here on `butter` is for turning on the nose
  let butterWas = false, ready = false, side = 0, sideFor = 0, taken = false, mute = false, fading = false, next = 0; // `butter` the step before, pressed while riding; the side pressed (-1, 0, 1), s it has been; it has had its turn; it steers nothing; let go, till the key is back; the one that waits till this one is over
  let pendingPop = null; // { load, t }: let go just before a lip, the pop waits for it
  let poppedThisAir = false;
  let groundNormal = v3(0, 1, 0); // the snow's normal when the board last left it
  let rollTo = 0, rollTime = 0;   // this fall: how far over it ends (rad, unsigned), and how long that takes

  function newTurn() { return { press: 0, hi: 0, lo: 0, way: 0, to: 0, asked: 0, acc: 0, speed: 0, left: 0, look: 0, wait: false, tooLate: false, late: false }; } // (whole tricks)
  function clearTrick() {
    spinning = newTurn(); flipping = newTurn();
    state.flip = 0; state.spinRate = 0; state.flipRate = 0; state.trick = null; if (P.grabs) state.grab = null;
  }

  // leaving the snow: tricks start from here, and anything already held is latched
  function startAir(inp) {
    const v = state.velocity, vh = Math.hypot(v.x, v.z);
    const dx = vh > 0.5 ? v.x / vh : Math.sin(state.heading), dz = vh > 0.5 ? v.z / vh : -Math.cos(state.heading);
    state.flipAxis = norm(v3(dz, 0, -dx)); // up × travel: turning by + dips the travel direction (forward)
    clearTrick();
    state.trick = { spin: 0, flip: 0, air: 0 };
    latchEdge = inp.edge; latchFlip = inp.flip; prevEs = prevEf = nowEs = nowEf = 0;
    moveEdge = Math.sign(inp.edge - lastEdge); moveFlip = Math.sign(inp.flip - lastFlip);
    crossTakeoff = crossedAngle(v, state.normal);
  }

  // let go of a rotation: it carries on and settles on the nearest way to land (every `period` rad) from where
  // it was heading
  // it was heading: a committed rotation goes on to the next one ahead (never speeding up to get there, so it
  // can run out of air), a tap goes back to the nearest
  function spot(angle, rate, period, dt) {
    const x = angle / period, dir = Math.abs(rate) > P.spotCommit ? Math.sign(rate) : 0;
    const target = (dir > 0 ? Math.ceil(x - 0.05) : dir < 0 ? Math.floor(x + 0.05) : Math.round(x)) * period;
    const k = P.spotFreq;
    const acc = clamp(k * k * (target - angle) - 2 * k * rate, -P.spotAccel, P.spotAccel);
    const lim = Math.max(Math.abs(rate), P.spotSettle);
    return clamp(rate + acc * dt, -lim, lim);
  }

  // ---- grabs ----
  // before anything moves: which grab the arrows say, and those arrows taken out of what he does (inp)
  function picking(dt, inp) {
    const way = inp.way, fresh = inp.grab && !grabWas && state.airborne && !state.fallen, start = fresh && airLeft() - dt > GRAB.least, hand = way === 'side' ? Math.sign(inp.edge) || sideWas : 0;
    const anew = way !== null && (way !== wayWas || ((asked || fresh) && hand * sideWas < 0)); sideWas = hand; // (straight from one side to the other is pressed again too)
    asked = inp.grab && state.airborne && (asked || fresh); // (with no time left for a grab it is still no spin he asked for: that would land him on his back)
    wayFor = anew ? 0 : wayFor + dt; wayWas = way; begun.edge = spinning.way ? begun.edge + dt : 0; begun.flip = flipping.way ? begun.flip + dt : 0;
    if (anew) { if (way === 'side') spent.edge = false; else spent.flip = spent.brake = false; } // (pressed again: it counts again)
    if (start) grabPick = GRABS[P.grabs].plain;
    if (way !== null && (fresh || ((asked || state.grab) && anew))) {
      const side = way === 'side', T = side ? spinning : flipping;
      if (!(T.way && wayFor > GRAB.both)) {
        if (start || state.grab) grabPick = GRABS[P.grabs][way];
        spent.brake = way === 'down' && inp.brake > 0; if (side) spent.edge = true; else spent.flip = true;
        if (T.way && !anew && (side ? begun.edge : begun.flip) <= wayFor + dt) { if (side) spinning = { ...newTurn(), back: true }; else flipping = { ...newTurn(), back: true }; } // (begun by this arrow, just now: back to where it was; a turn from before goes on)
      }
    }
    if (asked || state.grab) { spent.edge ||= !spinning.way; spent.flip ||= !flipping.way; } // (nor does a thumb a little off the middle)
    if (!state.airborne) spent.edge = false;
    const edge = unlatch(inp.edge, latchEdge), flip = unlatch(inp.flip, latchFlip);
    if (spent.edge) { if (way !== 'side' && Math.abs(inp.edge - edge) < 0.02) spent.edge = false; else if (!moveEdge) inp.edge = edge; }
    if (spent.flip) { if (way !== 'up' && way !== 'down' && Math.abs(inp.flip - flip) < 0.02) spent.flip = false; else if (!moveFlip) inp.flip = flip; }
    if (spent.brake) { if (way !== 'down' && inp.brake < 0.02) spent.brake = false; else inp.brake = 0; }
  }
  // a turn barely begun when he goes for the board instead: back to where it was
  function undo(T, angle, rate, dt) {
    const k = 14, r = (rate - k * k * angle * dt) / (1 + 2 * k * dt);
    if (Math.abs(angle) < 0.004 && Math.abs(r) < 0.06) { T.back = false; return -angle / dt; }
    return r;
  }
  function grabbing(dt, on) {
    const pressed = on && !grabWas; grabWas = on;
    if (!P.grabs) return;
    if (!state.airborne || state.fallen) { state.grab = null; return; }
    if (state.grab) {
      grabFor += dt; grabLeft -= dt; if ((grabLook -= dt) <= 0) { grabLook = GRAB.look; grabLeft = airLeft(); }
      if (grabLeft < GRAB.open || (!on && grabFor >= GRAB.tap)) state.grab = null;
      else if (grabPick !== state.grab) { if (grabLeft > GRAB.least) { state.grab = grabPick; grabFor = 0; } else grabPick = state.grab; }
    } else if (pressed && (grabLeft = airLeft()) > GRAB.least) { state.grab = grabPick; grabFor = 0; grabLook = GRAB.look; }
  }

  // ---- turns on the nose or the tail ----
  // before anything moves: is one asked for? What asks for it steers, brakes and spins nothing (inp)
  function buttering(dt, inp) {
    const x = inp.side, now = Math.abs(x) > BUTTER.side[Math.sign(x) === side ? 1 : 0] ? Math.sign(x) : 0;
    if (now !== side) { fading = mute && !now; side = now; sideFor = 0; taken = false; } else sideFor += dt;
    if (Math.abs(inp.edge) < 0.02) fading = false;
    const riding = !state.airborne && !state.fallen && state.speed > rides;
    ready = inp.butter && (ready || (riding && !butterWas)); butterWas = inp.butter;
    const B = state.butter, turning = !!B && B.turned !== B.to;
    if (ready && side && !taken && (sideFor <= BUTTER.both || turning) && (riding || turning)) {
      if (turning && side === B.way && Math.abs(B.to) < 6 && Math.abs(B.to - B.turned) > stopping()) B.to += B.way * Math.PI; else next = side;
      taken = true;
    }
    if (next && !B) {
      if (riding && inp.brake <= 0.05) { state.butter = { end: lead, way: next, turned: 0, to: next * Math.PI, rate: 0, on: 0 }; swung = swingV = onIt = 0; brakeSide = 0; }
      next = 0;
    }
    if (state.butter && state.butter.turned !== state.butter.to) {
      const T = state.butter, held = ready && side === T.way && !next && inp.brake <= 0.05;
      if (held && Math.abs(T.to) < 6 && Math.abs(T.to - T.turned) <= stopping() + 2 * BUTTER.fast * dt) T.to += T.way * Math.PI; // (still held as he would have to slow down: on round)
      inp.edge = inp.brake = 0; mute = true;
    } else if (mute = fading || (taken && (ready || state.airborne || next))) inp.edge = 0; // (let go, the key eases back: that steers nothing either)
  }
  const stopping = () => (swingV * swingV) / (2 * BUTTER.down); // rad it takes to come to a stop
  function swingOn(dt) {
    const B = state.butter, left = Math.abs(B.to - B.turned), flat = 1 - smoothstep(BUTTER.flat[0] * DEG, BUTTER.flat[1] * DEG, Math.abs(state.edgeAngle));
    if (left > 0) {
      const b = BUTTER.down * dt / 2;
      swingV = Math.min(swingV + BUTTER.up * dt, BUTTER.fast * flat, Math.max(0.25, Math.sqrt(b * b + 2 * BUTTER.down * left) - b)); // (what he can still stop from)
      const by = Math.min(left, swingV * dt);
      state.heading = wrapAngle(state.heading + B.way * by); swung += B.way * by; B.turned = by === left ? B.to : B.turned + B.way * by;
      if (B.turned === B.to) { // round: half a turn, and the other end goes first from now on
        if (Math.round(Math.abs(B.to) / Math.PI) % 2) { lead = -lead; state.edgeAngle = -state.edgeAngle; leanV = -leanV; }
        swung = swingV = 0;
      }
    }
    B.rate = B.way * swingV;
    onIt = clamp(onIt + (!state.airborne && Math.abs(B.to - B.turned) > BUTTER.end ? flat * dt / BUTTER.on : -dt / BUTTER.off), 0, 1);
    B.on = smoothstep(0, 1, onIt);
    if (B.turned === B.to && onIt === 0) state.butter = null;
  }
  // a step on the snow in the middle of one: he rides on as he would straight ahead, and only the board turns
  function butterStep(dt, inp) {
    state.heading -= swung; state.edgeAngle -= tilted;
    if (P.lean) leanStep(dt, inp); else groundStep(dt, inp);
    state.heading = wrapAngle(state.heading + swung);
    swingOn(dt);
    const across = Math.sin(swung); tilted = lead * BUTTER.tilt * DEG * across; state.edgeAngle += tilted;
    state.slip = Math.max(state.slip, BUTTER.slip * DEG * across * across);
  }
  function noButter() { swung = swingV = tilted = onIt = 0; next = 0; ready = fading = mute = false; if (P.butters) state.butter = null; }

  // ---- the pace ----
  const paceNow = () => (P.grow ? P.pace + Math.max(0, built + well - lost) : P.pace);
  function growing(dt) {
    const G = P.grow, down = Math.max(0, low - state.position.y);
    low = Math.min(low, state.position.y);
    if (!state.fallen) {
      built = Math.min(G.most, built + G.built * down);
      lost = Math.max(0, lost - G.back * down);
      if (!state.airborne && !swung) { // (nor while the board turns under him)
        const skid = state.speed > 5 ? smoothstep(G.slip[0] * DEG, G.slip[1] * DEG, state.slip) : 0;
        const good = (1 - skid) * Math.max(state.crouch, smoothstep(G.edge[0] * DEG, G.edge[1] * DEG, Math.abs(state.edgeAngle)));
        well += (G.well * good - well) * (1 - Math.exp(-dt / (G.well * good > well ? G.comes : G.goes)));
        cost(G.skid * skid * dt);
      }
    }
    state.pace = paceNow();
  }
  function cost(by) { lost = Math.max(lost, Math.min(P.grow.skids, built + well, lost + by)); }

  // ---- whole tricks ----
  // s until the snow, flying on as he does now
  function airLeft() {
    const p = { ...state.position }, v = { ...state.velocity }, dt = P.maxSubstep, top = paceNow(); // (step by step as airStep does)
    let over = p.y - terrain.heightAt(p.x, p.z);
    for (let t = dt; t < 6; t += dt) {
      v.y -= P.g * dt;
      const vh = Math.hypot(v.x, v.z), k = (P.pace > 0 && vh > top ? 1 - P.paceOver * dt * (1 - top / vh) : 1), d = dragDivisor(len(v), dt);
      v.x *= k / d; v.y /= d; v.z *= k / d;
      p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
      const was = over; over = p.y - terrain.heightAt(p.x, p.z);
      if (over <= 0) return t - dt * (was > 0 ? over / (over - was) : 1);
    }
    return 6;
  }
  // rad the board is off the line he travels, nose or tail first
  function offLine() {
    const v = state.velocity;
    if (Math.hypot(v.x, v.z) < 0.5) return 0;
    const a = wrapAngle(state.heading - headingOf(v.x, v.z));
    return a - Math.PI * Math.round(a / Math.PI);
  }
  // the steady speed that takes him `a` rad further in `t` s from turning at w, speeding up and slowing down at acc,
  // and stops him there; Infinity: not in that time
  function steady(a, w, t, acc) {
    const stop = (w * w) / (2 * acc);
    if (a < stop - 1e-6 || t <= w / acc) return Infinity;
    if (w > 0 && (a - stop) / w + w / acc <= t) return (a - stop) / (t - w / acc);
    const b = acc * t + w, q = b * b - 4 * acc * a - 2 * w * w;
    return q < 0 ? Infinity : (b - Math.sqrt(q)) / 2;
  }
  // how he'd get to `n` steps (counted his way round) from angle a at speed w in the time left; null: he can't.
  // tight: only just in time will do
  function planTurn(W, n, a, w, left, tight) {
    const far = n * W.step - a, top = n <= W.few ? W.fast : W.calm;
    for (const [d, t] of [[far, left - WHOLE.early], [far, left - 0.02], [far - WHOLE.short, left]].slice(0, tight ? 3 : 1)) {
      if (t <= 0 || d <= 0) continue;
      const [soft, hard] = WHOLE.accel;
      for (const k of [4.8 * d / (t * t), 0.53 * w * w / d, hard]) { // (gently; one even slowing down to there; hard)
        const acc = clamp(k, soft, hard), c = steady(d, w, t, acc);
        if (c <= top) return { acc, speed: Math.max(c, W.least) };
      }
    }
    return null;
  }
  // begun too late: still turning when the snow comes. If there's more air than he thought after all, he makes it whole
  function lateTurn(T, W, a, w, dt) {
    if ((T.look -= dt) <= 0) {
      T.left = airLeft(); T.look = WHOLE.look;
      const n = Math.ceil(T.to), plan = planTurn(W, n, a, w, T.left, true);
      if (plan) { T.late = false; T.to = n; T.asked = n; T.acc = plan.acc; T.speed = plan.speed; return w; }
    }
    const far = Math.max(0, T.to * W.step - a), t = Math.max(dt, T.left), hard = WHOLE.accel[1], q = hard * hard * t * t - 2 * hard * far;
    const to = Math.min(W.fast, q > 0 ? hard * t - Math.sqrt(q) : W.fast); // (so fast that he is just there as he touches it)
    return clamp(to, w - hard * dt, w + hard * dt);
  }
  // one of the two (T: how it's going, W: its steps) for dt: x the input, angle and rate as they are -> the new rate
  function wholeTurn(T, W, x, angle, rate, dt) {
    // pressed: the input has come up from its lowest; let go: it has gone down again from its highest
    const m = Math.abs(x), was = T.press;
    if (T.press && (Math.sign(x) !== T.press || m < 0.75 * T.hi)) { T.lo = Math.sign(x) === T.press ? m : 0; T.press = 0; }
    if (T.press) T.hi = Math.max(T.hi, m);
    else if (m > (T.lo = Math.min(T.lo, m)) + 0.05) { T.press = Math.sign(x); T.hi = m; }
    const down = T.press !== 0 && T.press !== was, up = was !== 0 && !T.press;
    T.left -= dt; T.wait &&= T.press !== 0; // (no room when he pressed, and still held: the pop off a lip can come a moment later)
    if (T.late) return T.way * lateTurn(T, W, T.way * angle, Math.max(0, T.way * rate), dt);
    let anew = down || (up && T.way !== 0), left = 0;
    if (anew || ((T.way || T.wait) && (T.look -= dt) <= 0)) {
      left = airLeft(); T.look = T.wait ? 0.03 : WHOLE.look;
      if (Math.abs(left - T.left) > 0.04) anew = true; // (the snow comes sooner or later than he thought)
    }
    if (anew) {
      const go = T.way || T.press, a = go * angle, w = Math.max(0, go * rate), held = T.press === go;
      // the first step he can still stop at
      const next = T.way ? Math.min(T.to, Math.ceil((a + (w * w) / (2 * WHOLE.accel[1])) / W.step - 0.01)) : Math.floor(a / W.step + 0.5) + 1;
      if (down) T.asked = held && T.way ? T.asked + 1 : next; // (pressed the other way he finishes the one he's in)
      const want = Math.max(next, T.asked);
      T.left = left; T.wait = false;
      let n = held ? want + 6 : want, plan = null;
      while (n >= next && !(plan = planTurn(W, n, a, w, left, n <= Math.max(want, W.few)))) n--;
      if (plan) { T.way = go; T.to = n; T.acc = plan.acc; T.speed = plan.speed; T.asked = Math.min(T.asked, n); }
      else if (T.way) { T.to = next; T.acc = WHOLE.accel[1]; T.speed = W.fast; } // (the snow came nearer: as far as he gets)
      else {
        T.wait = true; T.look = 0.03;
        if (down) T.tooLate = P.falls === 'real' && left > W.late.last && !!planTurn(W, 1, 0, 0, state.trick.air + left - W.late.room, true);
      }
    }
    if (T.tooLate && !T.way && T.press && T.hi > WHOLE.press) {
      T.way = T.press; T.late = true; T.wait = T.tooLate = false; T.look = WHOLE.look;
      T.to = Math.floor(T.way * angle / W.step + 0.5) + W.late.share;
    }
    if (!T.press || T.way) T.tooLate = false;
    if (!T.way) return 0;
    const far = T.to * W.step - T.way * angle, w = Math.max(0, T.way * rate), way = T.way;
    if (far <= Math.max(0.004, w * dt)) { T.way = 0; return (way * far) / dt; } // there: exactly a whole step
    const b = T.acc * dt / 2, to = Math.min(T.speed, Math.max(0.3, Math.sqrt(b * b + 2 * T.acc * far) - b)); // (what he can still stop from, step by step)
    return way * clamp(to, w - Math.max(T.acc, (w * w) / Math.max(1e-6, 2 * far - w * dt)) * dt, w + T.acc * dt);
  }

  function airTricks(dt, inp) {
    // an input still on its way at the take-off (a key pressed a moment before: keys ease in) is that same
    // press, not a new one in the air: it stays latched for as long as it keeps moving that way
    if (moveEdge) { if (Math.sign(inp.edge - lastEdge) === moveEdge) latchEdge = inp.edge; else moveEdge = 0; }
    if (moveFlip) { if (Math.sign(inp.flip - lastFlip) === moveFlip) latchFlip = inp.flip; else moveFlip = 0; }
    latchEdge = unlatch(inp.edge, latchEdge);
    latchFlip = unlatch(inp.flip, latchFlip);
    const t = state.trick;
    const es = inp.edge - latchEdge, ef = inp.flip - latchFlip;
    // held = pressed and not being let go (keys and sticks ease out: easing out is letting go). Against the
    // step before, not the substep before: every substep of a step gets the same input, and that isn't holding
    const holdS = Math.abs(es) > 0.02 && Math.abs(es) >= Math.abs(prevEs) - 1e-9;
    const holdF = Math.abs(ef) > 0.02 && Math.abs(ef) >= Math.abs(prevEf) - 1e-9;
    nowEs = es; nowEf = ef;
    if (P.wholeTricks) {
      if (!spinning.way) skew = offLine() - t.spin; // (half turns of the line he travels: off the snow askew, he lands straight)
      state.spinRate = spinning.back ? undo(spinning, t.spin, state.spinRate, dt) : wholeTurn(spinning, WHOLE.spin, es, t.spin + skew, state.spinRate, dt);
      state.flipRate = flipping.back ? undo(flipping, state.flip, state.flipRate, dt) : wholeTurn(flipping, WHOLE.flip, ef, state.flip, state.flipRate, dt);
    } else {
      state.spinRate = holdS ? wind(state.spinRate, es, P.spinAccel, P.spinMax, dt) : spot(t.spin, state.spinRate, Math.PI, dt);
      state.flipRate = holdF ? wind(state.flipRate, ef, P.flipAccel, P.flipMax, dt) : spot(state.flip, state.flipRate, 2 * Math.PI, dt);
    }
    state.heading = wrapAngle(state.heading + state.spinRate * dt);
    state.flip += state.flipRate * dt;
    t.spin += state.spinRate * dt;
    t.flip = state.flip;
    t.air += dt;
  }

  // touching down after a trick: how far over and how crossed, against the neutral pose
  // the board's line against the travel on the surface, 0..90° (forward and switch alike)
  function crossedAngle(v, n) {
    const { f } = boardAxes(state.heading - swung, n); // (off a lip in the middle of a turn on the nose: it goes on turning, and isn't crossed for it)
    const vt = sub(v, scale(n, dot(v, n))), vtl = len(vt);
    return vtl > 0.5 ? Math.acos(clamp(Math.abs(dot(f, vt)) / vtl, 0, 1)) : 0;
  }

  function landing(v, n) {
    const up = rotate(v3(0, 1, 0), state.flipAxis, state.flip);
    const tilt = Math.acos(clamp(up.y, -1, 1));
    // only what the air added: a board already skidding sideways off a bump lands skidding, as before
    const crossed = Math.max(0, crossedAngle(v, n) - crossTakeoff);
    const how = tilt > P.landTiltBadDeg * DEG || crossed > P.landCrossBadDeg * DEG ? 'bad'
      : tilt > P.landTiltCleanDeg * DEG || crossed > P.landCrossCleanDeg * DEG ? 'sketchy' : 'clean';
    return { how, tilt };
  }

  function surfaceNormal(x, z) {
    const n = terrain.normalAt(x, z);
    let out = norm(v3(n.x, n.y, n.z));
    if (!(out.y > 0.05)) out = norm(v3(out.x, 0.05, out.z)); // never treat a wall as a floor upside down
    return out;
  }

  // what the board is on at (x, z): state.surface
  function underBoard(x, z) {
    const sf = surfaceAt ? surfaceAt(x, z) : null;
    state.surface.ground = sf ? sf.ground * (1 - sf.rock) : 0;
    state.surface.rock = sf ? sf.rock : 0;
    const snowy = 1 - Math.max(state.surface.ground, state.surface.rock);
    state.surface.soft = sf ? (sf.soft ?? 0) * snowy : 0;
    state.surface.deep = sf ? (sf.deep ?? 0) * snowy : 0;
  }

  // Board axes on the surface: f = nose, r = right of nose (toe side for regular).
  function boardAxes(h, n) {
    const d = v3(Math.sin(h), 0, -Math.cos(h));
    const f = norm(sub(d, scale(n, dot(d, n))), d);
    const r = norm(cross(f, n), v3(Math.cos(h), 0, Math.sin(h)));
    return { f, r };
  }

  function reset(s = start) {
    const sx = s?.x ?? 0, sz = s?.z ?? 0;
    state.position.x = sx;
    state.position.z = sz;
    state.position.y = terrain.heightAt(sx, sz);
    state.velocity.x = state.velocity.y = state.velocity.z = 0;
    state.heading = ((s?.heading_deg ?? 0) * DEG);
    state.edgeAngle = 0;
    state.airborne = false;
    state.speed = 0;
    state.slip = 0;
    state.crouch = 0;
    state.jumpLoad = 0;
    state.pushing = false;
    state.plough = 0;
    state.airTime = 0;
    pendingPop = null; poppedThisAir = false;
    lastEdge = lastFlip = 0; moveEdge = moveFlip = 0;
    state.normal = surfaceNormal(sx, sz);
    clearTrick(); noButter();
    state.lastTrick = null;
    state.fallen = false; state.fallTime = 0; state.fallRoll = 0;
    state.flipAxis = v3(1, 0, 0); state.lipPop = false;
    underBoard(sx, sz); // (it kept what was under the board where the last ride ended)
    state.bodyNose = boardAxes(state.heading, state.normal).f; state.bodyUp = { ...state.normal };
    brakeSide = 0; leanV = 0; lead = 1; climbed = 0;
    built = well = lost = 0; low = state.position.y; if (P.grow) state.pace = P.pace;
    restLegs();
    jumpPrev = false;
    pushTimer = 0;
    lastGood = snapshot();
  }

  function snapshot() {
    return {
      position: { ...state.position }, normal: { ...state.normal },
      heading: state.heading, edgeAngle: state.edgeAngle, airborne: state.airborne,
    };
  }
  function restore(s) {
    Object.assign(state.position, s.position);
    state.velocity.x = state.velocity.y = state.velocity.z = 0;
    state.normal = { ...s.normal };
    state.heading = s.heading;
    state.edgeAngle = s.edgeAngle;
    state.airborne = s.airborne;
    state.speed = 0;
    state.slip = 0;
    clearTrick(); noButter();
    state.fallen = false; state.fallTime = 0; state.fallRoll = 0;
    state.bodyNose = boardAxes(state.heading, state.normal).f; state.bodyUp = { ...state.normal };
    brakeSide = 0; leanV = 0;
    restLegs();
  }

  // Edge angle follows its target with a first-order lag and a rate limit:
  // the rider has to roll the board through flat to change edges.
  function updateEdge(target, dt) {
    const rate = clamp((target - state.edgeAngle) / P.edgeTau, -P.edgeRateMax, P.edgeRateMax);
    state.edgeAngle += rate * dt;
  }

  // The new lean's: a damped spring after the stick. How far depends on the speed: a slow turn needs little lean,
  // a fast one a lot (it is what balances the pull)
  const leanFor = (speed) => lerp(P.leanSlowDeg, P.leanFastDeg, smoothstep(P.leanSpeed[0], P.leanSpeed[1], speed)) * DEG
    * lerp(P.leanStill, 1, smoothstep(0, 3, speed));
  function swing(target, speed, dt) {
    const w = lerp(P.leanFreq[0], P.leanFreq[1], smoothstep(P.leanFreqSpeed[0], P.leanFreqSpeed[1], speed));
    leanV += (w * w * (target - state.edgeAngle) - 2 * P.leanDamp * w * leanV) * dt;
    state.edgeAngle += leanV * dt;
    const most = P.leanMostDeg * DEG;
    if (Math.abs(state.edgeAngle) > most) { state.edgeAngle = Math.sign(state.edgeAngle) * most; leanV = 0; }
  }

  // standing on them, nothing moving
  function restLegs() {
    bodyV = 0; trend = { ...state.normal }; state.press = 1;
    state.legs = state.legsRest = P.legs ? P.legsStand : null;
  }
  const legsBend = (speed) => lerp(lerp(P.legsStand, P.legsRide, smoothstep(P.legsRideSpeed[0], P.legsRideSpeed[1], speed)), P.legsCrouch, state.crouch);
  // off the snow they draw up (or, just popped, finish stretching first)
  function legsInAir(dt) {
    const w = 11;
    state.legsRest = lerp(P.legsAir, P.legsCrouch, state.crouch); state.press = 0;
    bodyV += (w * w * (state.legs - state.legsRest) - 2 * 0.8 * w * bodyV) * dt;
    state.legs = clamp(state.legs - bodyV * dt, 0, P.legsMost);
  }
  // Would the board really fly from here? Thrown at v, does it rise legsAirMin over the snow within legsAirLook
  function realAir(p, v) {
    const h0 = p.y - terrain.heightAt(p.x, p.z);
    for (let t = 0.05; t <= P.legsAirLook + 1e-9; t += 0.05) {
      const over = p.y + v.y * t - 0.5 * P.g * t * t - terrain.heightAt(p.x + v.x * t, p.z + v.z * t) - h0;
      if (over > P.legsAirMin) return true;
      if (over < -0.02) return false;
    }
    return false;
  }
  // Move along the snow with the body on its legs. v: the board's velocity, along the snow
  function followOnLegs(v, dt) {
    const p = state.position, n = state.normal, gN = P.g * n.y, speed = len(v);
    // the legs' push: back to their bend, against their own movement, and against the body leaving its even line
    state.legsRest = legsBend(speed);
    let push = gN + P.legsFreq ** 2 * (state.legs - state.legsRest) - P.legsDamp * bodyV
      - P.legsSteady * dot(add(v, scale(n, bodyV)), trend) + P.legsEnd[1] * Math.max(0, state.legs - P.legsEnd[0]);
    // going down hard (a landing): at least what stops the body before the legs are all bent
    if (bodyV < -0.5) push = Math.max(push, gN + bodyV * bodyV / (2 * Math.max(0.04, P.legsMost - state.legs)));
    push = clamp(push, 0, P.legsPushMax * P.g);
    state.press = push / P.g;
    bodyV += (push - gN) * dt;
    const k = 1 - Math.exp(-P.legsTrend * dt);
    trend = norm(add(trend, scale(sub(n, trend), k)));

    const whole = add(v, scale(n, bodyV)); // the body's velocity: it stays what it is as the snow turns under it
    p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
    const ground = terrain.heightAt(p.x, p.z);
    if (p.y - ground > P.maxSnap) { leave(whole); return; } // the snow is gone from under the board
    const n2 = surfaceNormal(p.x, p.z);
    bodyV = dot(whole, n2);
    state.legs -= bodyV * dt;
    if (state.legs <= 0) {
      state.legs = 0;
      if (bodyV > 0) {
        if (realAir({ x: p.x, y: ground, z: p.z }, whole)) { p.y = Math.max(p.y, ground); leave(whole); return; }
        bodyV = 0;
      }
    } else if (state.legs > P.legsMost) { state.legs = P.legsMost; bodyV = Math.max(0, bodyV); }
    p.y = ground;
    v = sub(whole, scale(n2, dot(whole, n2)));
    state.normal = n2;
    state.velocity.x = v.x; state.velocity.y = v.y; state.velocity.z = v.z;
  }
  function leave(v) {
    state.airborne = true;
    state.velocity.x = v.x; state.velocity.y = v.y; state.velocity.z = v.z;
  }

  function dragDivisor(speed, dt) {
    // F = ½ ρ CdA v², applied implicitly (v /= 1 + k|v|dt) so it can never overshoot.
    const cda = lerp(P.cdaStand, P.cdaCrouch, state.crouch);
    const k = (0.5 * P.rhoAir * cda) / P.mass;
    return 1 + k * speed * dt;
  }

  function airStep(dt, inp) {
    const p = state.position, v = state.velocity;
    state.plough = Math.max(0, state.plough - P.ploughRate * dt);
    state.surface.ground = state.surface.rock = state.surface.soft = state.surface.deep = 0;
    if (P.lean) swing(inp.edge * lead * leanFor(len(v)), len(v), dt);
    else updateEdge(inp.edge * (P.rightIsRight ? lead : 1) * P.maxEdgeDeg * DEG, dt);
    if (state.trick) airTricks(dt, inp);
    if (P.legs) legsInAir(dt);
    if (state.butter) { tilted = 0; swingOn(dt); }

    v.y -= P.g * dt;
    const vh = Math.hypot(v.x, v.z), top = paceNow();
    if (P.pace > 0 && vh > top) { const k = 1 - P.paceOver * dt * (1 - top / vh); v.x *= k; v.z *= k; }
    const d = dragDivisor(len(v), dt);
    v.x /= d; v.y /= d; v.z /= d;
    p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;

    const ground = terrain.heightAt(p.x, p.z);
    if (p.y <= ground) {
      // Landing: the board is pressed onto the surface, the normal component of the
      // velocity is absorbed by the legs (inelastic). If the board lands crossed to the
      // velocity, the lateral friction turns that into a skid on the next steps.
      p.y = ground;
      const n = surfaceNormal(p.x, p.z);
      const vn = dot(v, n);
      const along = Math.hypot(v.x, v.z), over = P.landKeep * along;
      if (vn < 0) { v.x -= vn * n.x; v.y -= vn * n.y; v.z -= vn * n.z; }
      const left = len(v);
      if (left > 0.3 && left < over) { const k = over / left; v.x *= k; v.y *= k; v.z *= k; }
      state.normal = n;
      state.airborne = false;
      if (P.legs) { bodyV = Math.min(0, vn); trend = { ...n }; } // the body still comes down: the legs take it
      if (state.trick) {
        // a trick (or just an air) lands clean, sketchy or bad: both skid on (the board lands as it is, crossed
        // or not) and cost speed; and at the player's level a bad one is a fall
        const { how, tilt } = landing(v, n);
        const keep = how === 'bad' ? 1 - P.badLoss : how === 'sketchy' ? 1 - P.sketchyLoss : 1;
        v.x *= keep; v.y *= keep; v.z *= keep;
        const crossed = crossedAngle(v, n), across = P.sideFall && crossed > P.landCrossBadDeg * DEG && along > P.sideFall[0] && state.trick.air > P.sideFall[1];
        const late = (spinning.late && crossed > P.landCrossCleanDeg * DEG) || (flipping.late && tilt > P.landTiltCleanDeg * DEG); // (come round straight after all: luck)
        const down = P.falls === 'real' ? (P.sideFall ? late || tilt > P.landTiltBadDeg * DEG || across : how === 'bad') : P.falls === 'rare' ? tilt > P.fallTiltRareDeg * DEG : false;
        state.lastTrick = { ...state.trick, landing: down ? 'fall' : how };
        if (P.grow && how === 'bad') cost(P.grow.bad);
        clearTrick();
        if (down) fall();
      }
    }
  }

  // down in the snow: a body sliding, no edge, no steering. It can still go off a drop (and lands as it is).
  function fallStep(dt) {
    const p = state.position;
    let v = state.velocity;
    const n = surfaceNormal(p.x, p.z);
    state.normal = n;
    updateEdge(0, dt); leanV = 0;
    if (P.legs) restLegs();
    state.plough = Math.max(0, state.plough - P.ploughRate * dt);
    v = sub(v, scale(n, dot(v, n)));
    v = add(v, scale(sub(v3(0, -P.g, 0), scale(n, -P.g * n.y)), dt)); // gravity along the slope
    v = scale(v, 1 / dragDivisor(len(v), dt));
    const sp = len(v), dv = P.muFall * P.g * n.y * dt;                // the snow holds a body: it stops, and stays
    v = sp <= dv ? v3() : scale(v, (sp - dv) / sp);
    p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
    const ground = terrain.heightAt(p.x, p.z);
    if (p.y - ground > P.maxSnap) state.airborne = true;
    else {
      p.y = ground;
      const n2 = surfaceNormal(p.x, p.z);
      v = sub(v, scale(n2, dot(v, n2)));
      state.normal = n2;
    }
    // the board (the skis) comes round under the sliding body: nose first the way it slides, down the slope once
    // it has stopped; by the time it stands up it points where it will ride
    const vh = Math.hypot(v.x, v.z), nh = Math.hypot(state.normal.x, state.normal.z);
    // ...but first, going over, it is across the slide, the side it goes over leading (the body rolls along the
    // slide with the board as the axle)
    const going = state.fallTime < rollTime && vh > 1;
    const want = going ? headingOf(v.x, v.z) - state.fallSide * Math.PI / 2
      : vh > 1 ? headingOf(v.x, v.z) : nh > 0.02 ? headingOf(state.normal.x, state.normal.z) : state.heading;
    const turn = (going ? P.fallAcrossRate : P.fallTurnRate) * dt;
    state.heading = wrapAngle(state.heading + clamp(wrapAngle(want - state.heading), -turn, turn));
    // how far across the slide the board is: the spray and the trace take it as the skid it is (a fan of snow,
    // a wide smear)
    const off = vh > 1 ? Math.abs(wrapAngle(headingOf(v.x, v.z) - state.heading)) : 0;
    state.slip = Math.min(off, Math.PI - off);
    underBoard(p.x, p.z);
    state.velocity.x = v.x; state.velocity.y = v.y; state.velocity.z = v.z;
  }

  // back on your feet, riding off the way you're sliding (or down the fall line when stopped)
  function getUp() {
    const v = state.velocity, n = state.normal;
    if (Math.hypot(v.x, v.z) > 1) state.heading = headingOf(v.x, v.z);
    else if (Math.hypot(n.x, n.z) > 0.02) state.heading = headingOf(n.x, n.z);
    state.fallen = false;
  }

  function pickBrakeSide(brake, edge, vr) {
    if (brake <= 0.05) { brakeSide = 0; return; }
    if (brakeSide !== 0) return;
    if (Math.abs(edge) > 0.2) brakeSide = Math.sign(edge);
    else if (Math.abs(vr) > 0.05) brakeSide = vr < 0 ? 1 : -1; // nose already right of travel -> keep going right
    else brakeSide = state.edgeAngle >= 0 ? 1 : -1;
  }
  // rad/s the board is thrown across the travel
  function brakeTurn(brake, v, n, speed, dt) {
    if (brakeSide === 0) return 0;
    let refX, refZ;
    if (speed > 0.5) { refX = v.x; refZ = v.z; }
    else { refX = n.x; refZ = n.z; } // stopped: stand across the fall line
    if (refX * refX + refZ * refZ <= 1e-6) return 0;
    // partial brake = partial skid angle (scrub speed); full brake = board fully across
    const k = clamp((brake - 0.05) / (P.brakeFullAt - 0.05), 0, 1);
    const across = (P.brakeMinAngleDeg + (90 - P.brakeMinAngleDeg) * k) * DEG;
    const target = headingOf(refX, refZ) + brakeSide * across;
    const delta = wrapAngle(target - state.heading);
    return Math.sign(delta) * Math.min(Math.abs(delta) / dt, P.brakePivotRate * (P.brakeSkids ? Math.sqrt(brake) : brake));
  }

  // The new lean's step on the snow (board only: no snowplough). The lean asks for a sideways pull; the edge
  // gives it, on top of what it needs to hold the board against the slope, up to its grip. The travel bends by it
  // (lossless); the board turns along, its nose a few degrees inside. The brake turns the board further across,
  // and as far as it is across it scrapes (`skid`: the old step's friction); so does a board that ended up across
  // by itself (a crossed landing), until it has come round.
  function leanStep(dt, inp) {
    let v = state.velocity;
    const n = surfaceNormal(state.position.x, state.position.z);
    state.normal = n;
    const gN = P.g * n.y;
    v = sub(v, scale(n, dot(v, n)));
    let { f, r } = boardAxes(state.heading, n);
    const speed = len(v), brake = clamp(inp.brake, 0, 1), deep = state.surface.deep || 0;
    const t = speed > 0.1 ? scale(v, 1 / speed) : scale(f, lead); // the travel...
    const right = cross(t, n);                                     // ...and the right of it
    const along = dot(t, f);
    if (speed > 1 && brake <= 0.05 && along * lead < -0.2) lead = -lead; // past square: the other end leads now
    const want = inp.edge * lead;
    pickBrakeSide(brake, want, dot(v, r));
    if (brakeSide * want < -0.3 && brake < 0.5) brakeSide = -brakeSide; // braking lightly into the next turn: with it

    swing(lerp(want * leanFor(speed), brakeSide * P.brakeEdgeDeg * DEG, brake), speed, dt);
    const lean = state.edgeAngle * lead, bent = Math.abs(lean);     // + = leaning to the right of the travel
    const engage = smoothstep(P.edgeEngageLoDeg * DEG, lerp(P.edgeEngageHiDeg, P.deepEngageHiDeg, deep) * DEG, bent);
    const muFlat = lerp(P.muFlatLateral, P.deepFlatLateral, deep);

    // the angle from the travel to the leading end of the board, + = to the right
    const off = Math.atan2(lead * dot(f, right), lead * along);
    const pull = lerp(P.leanPull[0], P.leanPull[1], smoothstep(P.leanPullDeg[0] * DEG, P.leanPullDeg[1] * DEG, bent));
    const slopePull = P.g * n.y * dot(n, right);                    // the slope's own pull to the right
    const turning = lean - brakeSide * lead * P.brakeEdgeDeg * DEG * brake; // (the edge set to brake turns nothing)
    const ask = gN * pull * Math.tan(turning) - slopePull;
    const load = P.legs ? clamp(state.press * P.g, P.legsGrip[0] * gN, P.legsGrip[1] * gN) : gN; // how hard the board is on the snow
    const grip = load * lerp(muFlat, P.leanGrip, engage);
    const drift = lerp(P.leanDrift[0], P.leanDrift[1], Math.max(deep, Math.min(1, state.surface.soft || 0))) * DEG
      * clamp(ask / grip, -1.5, 1.5) * engage;
    const across = brakeSide === 0 ? 0 : Math.PI / 2 * Math.pow(clamp(brake / P.brakeFullAt, 0, 1), P.leanBrakeCurve);
    const aim = clamp(drift + brakeSide * lead * across, -Math.PI / 2, Math.PI / 2); // where the board should point
    const moving = smoothstep(P.leanFadeSpeed[0], P.leanFadeSpeed[1], speed);
    const lost = smoothstep(P.leanSkidDeg[0] * DEG, P.leanSkidDeg[1] * DEG, Math.abs(wrapAngle(off - aim)));
    const hold = moving * (1 - lost) * Math.cos(across);            // how much the lean still turns you...
    const skid = Math.max(1 - hold, Math.sin(across));              // ...and how much the board scrapes
    const most = P.leanBendMax * speed;
    const force = clamp(clamp(ask, -grip, grip), -most - slopePull, most - slopePull) * hold;

    // the board: along with the travel and onto its angle; twisted on the spot when slow; thrown across by the brake
    const settle = clamp(-wrapAngle(off - aim) * P.leanDriftRate, -1, 1)
      * lerp(P.leanTurnMax, lerp(P.realignRate, P.deepRealignRate, deep), brakeSide === 0 ? lost : 0);
    const bend = speed > 0.3 ? (force + slopePull * hold) / speed : 0;
    const twist = inp.edge * lerp(P.pivotRate, P.deepPivotRate, deep) * (1 - moving);
    const turn = bend + settle * moving + (brakeSide === 0 ? twist : lerp(twist, brakeTurn(brake, v, n, speed, dt), brake) * (1 - moving));
    state.heading = wrapAngle(state.heading + turn * dt);
    if (speed > 0.3) {
      const a = -force / speed * dt, c = Math.cos(a), s = Math.sin(a);
      v = add(scale(v, c), scale(cross(n, v), s));
    }

    v = add(v, scale(downhill(v, n, speed, dt), dt));
    v = scale(v, 1 / dragDivisor(len(v), dt));

    // snow friction: along the travel while the lean turns it (its small angle costs nothing more), split along
    // and across the board as far as it skids
    ({ f, r } = boardAxes(state.heading, n));
    let vf = dot(v, f), vr = dot(v, r);
    underBoard(state.position.x, state.position.z);
    if (state.surface.deep > 0) { const k = 1 / (1 + P.deepPlow * state.surface.deep * Math.hypot(vf, vr) * dt); vf *= k; vr *= k; }
    const muAlong = P.muBase + P.muCarve * engage * hold + P.muGround * state.surface.ground + P.muRock * state.surface.rock + P.muSoft * state.surface.soft;
    const rub = P.pressDrag ? load : Math.min(load, gN);
    const sp = Math.hypot(vf, vr), keep = sp > 0 ? coulomb(sp, muAlong * rub * hold * dt) / sp : 0;
    vf = coulomb(vf * keep, muAlong * rub * (1 - hold) * dt);
    const slipHold = lerp(P.slipHoldDeg, P.deepSlipHoldDeg, deep) * DEG;
    const slip = Math.atan2(Math.abs(vr), Math.abs(vf));
    const muLat = lerp(lerp(muFlat, P.gripMax, engage), lerp(muFlat, P.muSkid, engage), smoothstep(slipHold, 3 * slipHold, slip));
    vr = coulomb(vr * keep, muLat * load * skid * dt);
    state.slip = (Math.abs(vf) + Math.abs(vr) > 0.1) ? Math.atan2(Math.abs(vr), Math.abs(vf)) : 0;
    if (P.legs) followOnLegs(add(scale(f, vf), scale(r, vr)), dt);
    else follow(add(scale(f, vf), scale(r, vr)), dt);
  }

  // gravity along the slope; with a pace of its own (P.pace), the faster you go down it, the less it adds
  function downhill(v, n, speed, dt) {
    let fall = sub(v3(0, -P.g, 0), scale(n, -P.g * n.y));
    if (P.pace > 0 && speed > 0.1) {
      const way = scale(v, 1 / len(v)), pullOn = dot(fall, way), top = paceNow();
      climbed = Math.max(0, climbed - pullOn * speed * dt);
      if (pullOn > 0 && climbed === 0) fall = sub(fall, scale(way, pullOn * Math.min(1, Math.pow(speed / top, P.paceCurve))));
      if (speed > top) fall = sub(fall, scale(way, P.paceOver * (speed - top)));
    }
    return fall;
  }

  function groundStep(dt, inp) {
    const p = state.position;
    let v = state.velocity;
    const n = surfaceNormal(p.x, p.z);
    state.normal = n;
    const gN = P.g * n.y; // normal load per unit mass (gravity's normal component)

    // keep velocity on the tangent plane
    v = sub(v, scale(n, dot(v, n)));
    let { f, r } = boardAxes(state.heading, n);
    let vf = dot(v, f), vr = dot(v, r);
    const speed = len(v);
    const brakeIn = clamp(inp.brake, 0, 1);
    // skis: slow, the brake is a snowplough (wedge drag, skis still pointing along the travel); faster, the
    // same skid as the board (a hockey stop). The board never ploughs (ploughSpeed 0).
    const ploughShare = P.ploughSpeed > 0 && brakeIn > 0.05
      ? 1 - smoothstep(0.7 * P.ploughSpeed, 1.3 * P.ploughSpeed, speed) : 0;
    const plough = brakeIn * ploughShare;
    const brake = brakeIn - plough;
    if (P.ploughSpeed > 0) state.plough += clamp(plough - state.plough, -P.ploughRate * dt, P.ploughRate * dt);

    // --- edge target (input, or the uphill edge when braking) ---
    if (P.rightIsRight && speed > 1 && brake <= 0.05 && vf * lead < -0.2 * speed) lead = -lead; // past square: the other end leads now
    const key = P.rightIsRight ? inp.edge * lead : inp.edge;
    pickBrakeSide(brake, key, vr);
    // in the wedge you stand tall on both inside edges: little lean whatever the input (skis only)
    const targetEdge = lerp(key * P.maxEdgeDeg * (1 - 0.7 * plough), brakeSide * P.brakeEdgeDeg, brake) * DEG;
    updateEdge(targetEdge, dt);
    const edgeAbs = Math.abs(state.edgeAngle);

    // --- how much the edge actually bites ---
    // engage: 0 with a flat board, 1 when the board is tilted enough to bend onto its sidecut.
    // Hold is lost as the slip angle grows: an edge that is already sliding sideways cannot carve.
    const deep = state.surface.deep || 0; // last substep's (set with the friction below)
    const engage = smoothstep(P.edgeEngageLoDeg * DEG, lerp(P.edgeEngageHiDeg, P.deepEngageHiDeg, deep) * DEG, edgeAbs);
    const slipHold = lerp(P.slipHoldDeg, P.deepSlipHoldDeg, deep) * DEG;
    const slip0 = Math.atan2(Math.abs(vr), Math.abs(vf));
    const engageEff = engage * (1 - smoothstep(slipHold, 3 * slipHold, slip0));
    const muFlat = lerp(P.muFlatLateral, P.deepFlatLateral, deep);
    const muPeak = lerp(muFlat, P.gripMax, engage);

    // --- carving: the board rides its own arc ---
    // Geometry: an edged, fully decambered board draws an arc of R = R_sidecut * cos(edge).
    // Balance: the rider can only sustain a lateral acceleration of about g * tan(edge)
    // (inclination matching edge angle). At high speed that is the limit, so the turn
    // gets wider instead of the board washing out: R = v² / (g tan(edge)).
    let omegaCarve = 0, omegaVel = 0;
    if (Math.abs(vf) > 0.05 && edgeAbs > 1e-4) {
      const rFirm = P.sidecutRadius * Math.cos(edgeAbs);
      const rGeo = lerp(rFirm, Math.max(P.deepMinRadius, rFirm * P.deepSidecut), deep);
      const wGeo = engageEff * Math.abs(vf) / rGeo;
      const wBal = (P.g * Math.tan(Math.min(edgeAbs, 85 * DEG))) / Math.abs(vf);
      omegaCarve = Math.sign(state.edgeAngle) * Math.sign(vf) * Math.min(wGeo, wBal);
      // The edge has to supply the centripetal force; if it cannot, the velocity
      // turns less than the board and the difference shows up as slip (skid).
      const aC = speed * Math.abs(omegaCarve);
      const cap = muPeak * gN;
      omegaVel = aC > cap && aC > 0 ? omegaCarve * (cap / aC) : omegaCarve;
    }

    // --- pivot: twisting the board, only useful at walking speed ---
    const pivotFade = 1 - smoothstep(0.5, lerp(P.pivotFadeSpeed, P.deepPivotFadeSpeed, deep), speed);
    const omegaPivot = inp.edge * lerp(P.pivotRate, P.deepPivotRate, deep) * pivotFade * (1 - brake);
    // in the wedge: steer by weighting one ski (works at plough speeds, where carving barely turns)
    const omegaPlough = plough > 0 ? inp.edge * P.ploughTurnRate * plough : 0;

    // --- brake: throw the board across the direction of travel ---
    const omegaBrake = brakeTurn(brake, v, n, speed, dt);

    // --- realign: once the brake is released, steer the board back onto the travel line ---
    // Without this a skid never ends (nothing else rotates the board relative to its motion).
    // Aims at whichever end is closer to the travel direction, so a board that has spun past
    // 90° continues riding switch instead of swinging all the way round.
    let omegaRealign = 0;
    if (brakeSide === 0 && !state.airborne && speed > 0.5) {
      const slipNow = Math.atan2(Math.abs(vr), Math.abs(vf));
      if (slipNow > slipHold) {
        let target = headingOf(v.x, v.z);
        if (vf < 0) target += Math.PI; // riding switch: align the tail
        const delta = wrapAngle(target - state.heading);
        const k = smoothstep(slipHold, 2 * slipHold, slipNow);
        omegaRealign = Math.sign(delta) * Math.min(Math.abs(delta) / dt, lerp(P.realignRate, P.deepRealignRate, deep) * k);
      }
    }

    state.heading = wrapAngle(state.heading + (omegaCarve + omegaPivot + omegaBrake + omegaRealign + omegaPlough) * dt);
    if (omegaPlough !== 0) {
      // the wedge steers the travel with it (the skis don't skid round: both edges hold)
      const a = -omegaPlough * dt, c = Math.cos(a), s = Math.sin(a);
      v = add(scale(v, c), scale(cross(n, v), s));
    }
    if (omegaVel !== 0) {
      // rotate the velocity about the normal by the carve angle (lossless: a force
      // perpendicular to motion does no work). Heading is clockwise, so rotate by -angle.
      const a = -omegaVel * dt;
      const c = Math.cos(a), s = Math.sin(a);
      v = add(scale(v, c), scale(cross(n, v), s));
    }

    // --- gravity along the slope, then air drag ---
    // tangential gravity = g - (g·n)n, with g = (0, -g, 0)
    v = add(v, scale(downhill(v, n, speed, dt), dt));
    const d = dragDivisor(len(v), dt);
    v = scale(v, 1 / d);

    // --- snow friction, split along / across the board ---
    ({ f, r } = boardAxes(state.heading, n));
    vf = dot(v, f); vr = dot(v, r);
    // bare ground or rock under the board: the base drags (rock wins where both)
    underBoard(p.x, p.z);
    // the snow the board ploughs through: drag growing with speed squared
    if (state.surface.deep > 0) { const k = 1 / (1 + P.deepPlow * state.surface.deep * Math.hypot(vf, vr) * dt); vf *= k; vr *= k; }
    const muAlong = P.muBase + P.muCarve * engageEff + P.muPlough * plough + P.muGround * state.surface.ground + P.muRock * state.surface.rock + P.muSoft * state.surface.soft;
    vf = coulomb(vf, muAlong * gN * dt);
    const slip1 = Math.atan2(Math.abs(vr), Math.abs(vf));
    const muSlide = lerp(muFlat, P.muSkid, engage);
    const letGo = P.brakeSkids && brakeSide !== 0 ? smoothstep(0.05, 0.25, brake) : 0;
    const muLat = lerp(muPeak, muSlide, Math.max(letGo, smoothstep(slipHold, 3 * slipHold, slip1)));
    vr = coulomb(vr, muLat * gN * dt);
    v = add(scale(f, vf), scale(r, vr));
    state.slip = (Math.abs(vf) + Math.abs(vr) > 0.1) ? Math.atan2(Math.abs(vr), Math.abs(vf)) : 0;

    follow(v, dt);
  }

  // move, then decide: follow the ground or leave it
  function follow(v, dt) {
    const p = state.position;
    const speedBefore = len(v);
    p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
    const ground = terrain.heightAt(p.x, p.z);

    let takeoff = false;
    const vh = Math.hypot(v.x, v.z);
    if (p.y > ground && vh > 2) {
      // To follow a surface with height h(s) along the path at horizontal speed vh,
      // the board needs vertical acceleration h''·vh². Gravity can pull down at most g.
      // If the crest is sharper than that, the board leaves the snow. Curvature is
      // measured over ±takeoffProbe metres so heightmap cell edges don't fake a lip. Ground that is
      // finer than the heightmap (a park feature) says how close to look instead (terrain.probeAt).
      const ux = v.x / vh, uz = v.z / vh, L = terrain.probeAt?.(p.x, p.z) ?? P.takeoffProbe;
      const hA = terrain.heightAt(p.x + ux * L, p.z + uz * L);
      const hB = terrain.heightAt(p.x - ux * L, p.z - uz * L);
      const curv = (hA - 2 * ground + hB) / (L * L);
      if (curv * vh * vh < -P.takeoffAccel * P.g) takeoff = true;
    }
    if (p.y - ground > P.maxSnap) takeoff = true;

    if (takeoff) {
      state.airborne = true;
    } else {
      p.y = ground;
      const n2 = surfaceNormal(p.x, p.z);
      const vn = dot(v, n2);
      v = sub(v, scale(n2, vn));
      // Smooth slope change: keep speed (the normal force does no work). A sharp kink
      // into a steeper face is an impact: keep only the projected velocity.
      const after = len(v);
      if (speedBefore > 1e-6 && after > 1e-6 && Math.abs(vn) < 0.15 * speedBefore) {
        v = scale(v, speedBefore / after);
      }
      state.normal = n2;
    }

    state.velocity.x = v.x; state.velocity.y = v.y; state.velocity.z = v.z;
  }

  // Skating: back foot out, kick along the board. Rhythmic impulses that fade out with speed,
  // so it gets you across a flat or up a gentle rise but adds nothing once you're riding.
  // Direction: the nose, or the tail when already rolling switch.
  function push(dt, inp) {
    state.pushing = inp.push > 0.5 && !state.airborne && inp.brake <= 0.05 && !(P.butters && state.speed > rides); // (faster, that key is for turning on the nose)
    if (!state.pushing) { pushTimer = 0; return; }
    pushTimer -= dt;
    if (pushTimer > 0) return;
    pushTimer += P.pushPeriod;
    if (pushTimer < 0) pushTimer = P.pushPeriod;
    state.pushes++;
    const n = surfaceNormal(state.position.x, state.position.z);
    const { f } = boardAxes(state.heading, n);
    const v = state.velocity;
    const dir = dot(v, f) < -0.3 ? scale(f, -1) : f;
    const k = P.pushImpulse * (1 - smoothstep(P.pushFadeLo, P.pushMaxSpeed, dot(v, dir)));
    v.x += dir.x * k; v.y += dir.y * k; v.z += dir.z * k;
  }

  function substep(dt, inp) {
    const was = state.airborne;
    if (state.airborne) airStep(dt, inp);
    else if (state.fallen) fallStep(dt);
    else if (state.butter) butterStep(dt, inp);
    else if (P.lean) leanStep(dt, inp);
    else groundStep(dt, inp);
    if (!was && state.airborne && !state.fallen) startAir(inp); // (down and off a drop: no tricks)
  }

  // Is there a lip within the next `secs` of travel? (the same test that throws the board into the air)
  function lipAhead(secs) {
    const p = state.position, v = state.velocity, vh = Math.hypot(v.x, v.z);
    if (vh < 3) return false;
    const ux = v.x / vh, uz = v.z / vh;
    for (let d = vh * 0.03; d <= vh * secs + 1e-9; d += Math.max(0.5, vh * 0.03)) {
      const x = p.x + ux * d, z = p.z + uz * d, g0 = terrain.heightAt(x, z);
      const L = terrain.probeAt?.(x, z) ?? P.takeoffProbe; // as the take-off check (finer on park features)
      const curv = (terrain.heightAt(x + ux * L, z + uz * L) - 2 * g0 + terrain.heightAt(x - ux * L, z - uz * L)) / (L * L);
      if (curv * vh * vh < -P.takeoffAccel * P.g) return true;
    }
    return false;
  }
  // the pop: along the snow's normal (off a lip, the normal it left from). From the snow it starts the air (and
  // its tricks); off a lip the air has already started
  function ollie(load, lip, inp) {
    const n = lip ? groundNormal : surfaceNormal(state.position.x, state.position.z);
    const pop = P.ollieSpeed + P.ollieLoadBonus * load;
    state.velocity.x += n.x * pop;
    state.velocity.y += n.y * pop;
    state.velocity.z += n.z * pop;
    const fromSnow = !state.airborne;
    if (P.legs) bodyV = 3; // the legs spring open (their stretch, for the figure: the speed is the pop's)
    state.airborne = true;
    state.pops++;
    state.lipPop = lip;
    poppedThisAir = true;
    brakeSide = 0;
    if (fromSnow) startAir(inp);
  }

  function step(dt, input = {}) {
    if (!(dt > 0)) return;
    dt = Math.min(dt, P.maxFrameDt);
    let inp = {
      edge: clamp(isNum(input.edge) ? input.edge : 0, -1, 1),
      brake: clamp(isNum(input.brake) ? input.brake : 0, 0, 1),
      crouch: clamp(isNum(input.crouch) ? input.crouch : 0, 0, 1),
      jump: !!input.jump,
      push: clamp(isNum(input.push) ? input.push : 0, 0, 1),
      flip: clamp(isNum(input.flip) ? input.flip : 0, -1, 1), // in the air: + forward flip, - back flip
      grab: !!input.grab,
      butter: !!input.butter,
      side: clamp(isNum(input.side) ? input.side : isNum(input.edge) ? input.edge : 0, -1, 1), // left or right as pressed, not eased in: for turns on the nose
      way: WAYS.includes(input.way) ? input.way : null, // the arrow as pressed: which grab (GRABS)
    };
    if (state.fallen) inp = { edge: 0, brake: 0, crouch: 0, jump: false, push: 0, flip: 0, grab: false, butter: false, side: 0, way: null }; // down: nothing you press counts
    if (P.butters) buttering(dt, inp);
    if (P.grabs) picking(dt, inp);

    // Ollie: holding jump loads it (the rider sinks), letting go pops along the surface normal. A tap pops
    // at once with almost no load; a crouch counts as loaded (the two don't add up). Let go in the air: nothing.
    if (inp.jump) state.jumpLoad = Math.min(1, state.jumpLoad + dt / P.ollieLoadTime);
    const release = !inp.jump && jumpPrev;
    const load = Math.max(state.jumpLoad, inp.crouch);
    if (!inp.jump) state.jumpLoad = 0;
    state.crouch = Math.max(inp.crouch, 0.8 * state.jumpLoad);
    if (release && !state.airborne) {
      // just before a lip: the pop waits for it (lipBuffer), so it adds to the lip's kick instead of hopping early
      if (P.lipBuffer > 0 && lipAhead(P.lipBuffer)) pendingPop = { load, t: P.lipBuffer };
      else ollie(load, false, inp);
    } else if (release && state.airborne && !poppedThisAir && state.airTime <= P.coyoteTime) {
      ollie(load, true, inp); // just after riding off a lip: still counts
    }
    jumpPrev = inp.jump;
    push(dt, inp);

    const n = Math.max(1, Math.ceil(dt / P.maxSubstep - 1e-9));
    const h = dt / n;
    const wasAir = state.airborne;
    for (let i = 0; i < n; i++) substep(h, inp);
    prevEs = nowEs; prevEf = nowEf;
    if (!wasAir && state.airborne) groundNormal = { ...state.normal };
    if (pendingPop) {
      if (state.airborne) { ollie(pendingPop.load, true, inp); pendingPop = null; }
      else if ((pendingPop.t -= dt) <= 0) { ollie(pendingPop.load, false, inp); pendingPop = null; }
    }
    if (state.airborne) state.airTime += dt; else { state.airTime = 0; poppedThisAir = false; }
    lastEdge = inp.edge; lastFlip = inp.flip;
    grabbing(dt, inp.grab);

    const v = state.velocity;
    state.speed = len(v);
    if (P.grow) growing(dt);

    if (state.fallen) {
      state.fallTime += dt;
      // over: fast at first, easing onto the snow
      const u = clamp(state.fallTime / rollTime, 0, 1);
      state.fallRoll = state.fallSide * rollTo * (1 - Math.pow(1 - u, 1.5));
      if (!state.airborne && ((state.fallTime >= P.fallMin && state.speed < P.getUpSpeed) || state.fallTime >= P.fallMax)) getUp();
    }

    // the body's axes, for drawing: on the snow the board's, in the air turned by the trick
    if (state.airborne) {
      const yaw = v3(Math.sin(state.heading), 0, -Math.cos(state.heading));
      state.bodyNose = rotate(yaw, state.flipAxis, state.flip);
      state.bodyUp = rotate(v3(0, 1, 0), state.flipAxis, state.flip);
    } else {
      state.bodyNose = boardAxes(state.heading, state.normal).f;
      state.bodyUp = { ...state.normal };
    }

    // Safety net: if anything went non-finite (bad terrain sample), go back to the
    // last good state at rest instead of propagating NaN into the renderer.
    const ok = [state.position.x, state.position.y, state.position.z, v.x, v.y, v.z,
      state.heading, state.edgeAngle, state.flip].every(isNum);
    if (!ok) restore(lastGood);
    else lastGood = snapshot();
  }

  // the jump being loaded is dropped: letting go of it then doesn't pop (the game: at the finish line and on a
  // pause, where the key coming up must not hop). Still held, it loads again from nothing
  function dropJump() { jumpPrev = false; state.jumpLoad = 0; pendingPop = null; }

  // a fall, from the snow or in the air: down, sliding on where it was going; nothing pressed counts until it
  // is up again (by itself: fallMin .. fallMax). A jump being loaded or a trick under way is dropped.
  function fall() {
    if (state.fallen) return;
    state.fallen = true; state.fallTime = 0; state.falls++;
    well = 0; lost = built; // (the pace starts over from here, but comes back sooner)
    // over the edge that leads: the side the board is already sliding towards if it is across the slide at all,
    // else the edge it is on (on neither: the heel edge, onto the back)
    const v = state.velocity, vh = Math.hypot(v.x, v.z);
    const across = vh > 1 ? Math.sin(wrapAngle(headingOf(v.x, v.z) - state.heading)) : 0; // + = sliding towards the toes
    state.fallSide = Math.abs(across) > 0.3 ? Math.sign(across) : state.edgeAngle > 0.09 ? 1 : -1;
    const rolls = vh > P.fallRollSpeed[1] ? 2 : vh > P.fallRollSpeed[0] ? 1 : 0;
    rollTo = Math.PI / 2 + 2 * Math.PI * rolls;
    rollTime = P.fallTipTime + P.fallRollTime * rolls;
    state.fallRoll = 0;
    clearTrick(); dropJump(); noButter();
    brakeSide = 0; pushTimer = 0; state.pushing = false; state.crouch = 0;
  }

  // knocked down by running into something solid: it does not go on through it. Put back where it was the step
  // before (`from` { x, z }: outside the thing), its speed along the snow turned round into a small throw back,
  // and down (a fall as any other: flat on the spot at that speed, then up by itself)
  function knockDown(from = null) {
    if (state.fallen) return;
    const v = state.velocity, vh = Math.hypot(v.x, v.z);
    if (from) {
      state.position.x = from.x; state.position.z = from.z;
      const ground = terrain.heightAt(from.x, from.z);
      if (!state.airborne || state.position.y < ground) state.position.y = ground;
    }
    const k = vh > 1e-6 ? -Math.min(P.knockBack * vh, P.knockBackMax) / vh : 0;
    v.x *= k; v.z *= k;
    if (!state.airborne) v.y = 0;
    state.speed = len(v);
    fall();
  }

  // down, and thrown about by something else (fall-body.js): put where that says it is, nothing here moves it. Then up again
  function carry(dt, { x, y, z, vx, vy, vz, heading }) {
    const p = state.position, v = state.velocity, ground = terrain.heightAt(x, z);
    updateEdge(0, dt); leanV = 0;
    if (P.legs) restLegs();
    p.x = x; p.y = Math.max(y, ground); p.z = z; v.x = vx; v.y = vy; v.z = vz;
    state.normal = surfaceNormal(x, z); state.heading = wrapAngle(heading); state.speed = len(v); state.slip = 0;
    state.airborne = p.y - ground > 0.3; state.fallTime += dt;
    state.bodyNose = boardAxes(state.heading, state.normal).f; state.bodyUp = { ...state.normal };
    underBoard(x, z); low = Math.min(low, p.y);
    lastGood = snapshot();
  }
  function stand(heading) { state.fallen = state.airborne = false; state.heading = wrapAngle(heading); state.position.y = terrain.heightAt(state.position.x, state.position.z); }

  // blocked by something solid, touched too softly for a knock-down (or by a body sliding into it): it cannot go
  // in. Put on `spot` { x, z } just outside it; the speed into it (against the unit direction `out` { x, z }) is
  // taken away and part of it (blockSlide) turned along it, the way it was already going round (to the right
  // if neither), so it goes round the thing and is never held against it; the speed along it is kept
  function block(spot, out) {
    state.position.x = spot.x; state.position.z = spot.z;
    const ground = terrain.heightAt(spot.x, spot.z);
    if (!state.airborne || state.position.y < ground) state.position.y = ground;
    const v = state.velocity, into = -(v.x * out.x + v.z * out.z);
    if (into > 0) {
      const tx = -out.z, tz = out.x, along = v.x * tx + v.z * tz, side = along < -1e-6 ? -1 : 1;
      v.x += out.x * into + tx * side * P.blockSlide * into;
      v.z += out.z * into + tz * side * P.blockSlide * into;
    }
    state.speed = len(v);
  }

  reset(start);
  return { step, state, reset, dropJump, fall, knockDown, carry, stand, block, params: P };
}
