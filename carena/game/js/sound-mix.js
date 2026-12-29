// What the ride should sound like this frame: loudness and tone for each sound, from the board's state.
// Pure JS, no imports: runs in Node tests. sound.js turns these numbers into Web Audio. Resort-agnostic.
//
// createSoundMix({ lifts, rng, crunchy }) -> { update(state, dt, { powder }) -> levels, reset(state) }
//   state: board.state (speed, velocity, edgeAngle, slip, airborne, pushing, pushes, normal, position, surface)
//   reset(state): a new ride (state: the board's as it starts, so its pushes so far aren't heard)
//   lifts: [{ points: [[x, y, z], ...] }] (lifts.json): chairlift creaks near them
//   powder: softness (conditions.js): 0 = groomed piste, 1 = off-piste snow, up to ~1.8 knee-deep
//   (state.surface.deep: knee-deep, the edge's hiss becomes a low, muffled whoosh of snow)
//   crunchy: the snow as grains that come with the turns, no steady hiss, and next to no wind (CRUNCHY): Carena
//   levels: {
//     wind:   { gain, cutoff }   rushing air, grows with speed (cutoff in Hz); gusts and a drifting tone
//     whistle: { gain, freq }    a faint whistle round the helmet at the top of a strong gust
//     carve:  { gain, cutoff }   smooth hiss of a clean edge
//     scrape: { gain, cutoff }   grainy scrape of a skid or a brake
//     crunch: { gain, cutoff, rate }  (crunchy) the edge crunching through snow, grain by grain (scratch.js), instead of carve and scrape
//     grit:   { gain, cutoff, rate }  the base scratching over bare ground (dry grass, earth); rate: how fast
//                                     the scratch texture plays (scratch.js), faster with speed
//     grind:  gain               the base grinding over rock
//     clack:  0..1               a stone catching the base this frame (rock often, a pebble on ground now and then)
//     breeze: gain               faint constant mountain air
//     thump:  0..1               landing this frame (0 = none)
//     step:   0..1               a skating push's step this frame (0 = none): one per push the board counts
//                                (state.pushes), so it lands with the push on a board and on skis alike
//     creak:  0..1               a distant chairlift creak this frame (0 = none)
//     load:   { gain, cutoff }   (jumpSound) snow compressing under the board while an ollie loads
//     pop:    0..1               (jumpSound) the tail snapping off the snow as an ollie pops (0 = none)
//   }
// Gains are 0..1 relative to each other; sound.js sets the overall (quiet) volume.

const DEG = Math.PI / 180;
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// the wind (your ride 2026-11-26: too loud, one tone all the time -> half as loud, gusts, a tone that drifts;
// 2026-11-27: still too loud -> another third off; then a whisper: a third of that, the glide unchanged)
export const WIND = {
  level: 1 / 9,               // of the old wind (0.157 at full speed): half, then 2/3 of that, then 1/3 of that
  gustMin: 0.6, gustMax: 1.4, // loudness swings between these (times the level), mean ~1
  gustS: [1.5, 4.5],          // s from one gust shape to the next (irregular)
  toneLo: 0.7, toneHi: 1.3,   // the brightness (cutoff) drifts between these, on its own rhythm
  toneS: [3, 9],
  whistle: 0.35,              // whistle loudness at the top of a strong gust, relative to the wind
  whistleHz: [900, 1700],     // its pitch wanders in here
  whistleS: [4, 10],
};

// a value 0..1 that wanders smoothly to a new random value every minS..maxS seconds: never the same twice
export function createDrift(rng, minS, maxS) {
  let from = rng(), to = rng(), t = 0, dur = minS + (maxS - minS) * rng();
  return (dt) => {
    t += dt;
    while (t >= dur) { t -= dur; from = to; to = rng(); dur = minS + (maxS - minS) * rng(); }
    const k = t / dur, e = k * k * (3 - 2 * k);
    return from + (to - from) * e;
  };
}

// distance in the horizontal plane from (x, z) to a polyline [[x, y, z], ...]
export function distanceToLine(x, z, pts) {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const ax = pts[i - 1][0], az = pts[i - 1][2], bx = pts[i][0], bz = pts[i][2];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

// (`crunchy`) Carena, your rides on the phone, 2026-12-29: any smooth noise that comes with speed and stays is heard as wind, the snow's own hiss as well.
// So: grains instead of a hiss, loud in a turn or a skid, next to nothing on a flat board (glide: its share of a full edge's);
// wind: so much of the usual whisper, dark: its tone so much lower; no whistle, and no breeze under it all: standing still is silent
export const CRUNCHY = { level: 0.42, glide: 0.06, edge: [6 * DEG, 42 * DEG], wind: 0.5, dark: 0.6 };

export function createSoundMix({ lifts = [], rng = Math.random, jumpSound = false, crunchy = false } = {}) {
  const gust = createDrift(rng, ...WIND.gustS), tone = createDrift(rng, ...WIND.toneS), pitch = createDrift(rng, ...WIND.whistleS);
  let wasAir = false, prevV = { x: 0, y: 0, z: 0 }, liftTimer = 0, liftNear = 0;
  let popsPrev = null, loadPrev = 0;
  let pushesPrev = null, bout = false; // the board's push count last heard; in a run of pushes

  function reset(s = null) {
    wasAir = false; prevV = { x: 0, y: 0, z: 0 }; liftTimer = 0; liftNear = 0; popsPrev = null; loadPrev = 0;
    pushesPrev = s ? s.pushes || 0 : null; bout = false;
  }

  function update(s, dt, { powder = 0 } = {}) {
    const v = s.speed || 0, air = !!s.airborne;
    const edge = Math.abs(s.edgeAngle || 0), slip = s.slip || 0;
    const skid = smoothstep(5 * DEG, 18 * DEG, slip); // as the snow tracks

    // wind: barely there when slow, a full rush at ~80 km/h; brighter as it grows; a little more in the air
    const w = smoothstep(1, 22, v);
    // (your rides: 2/3 off, then 1/3 of that, then half of that with gusts and a drifting tone, then 2/3 of that, then 1/3)
    const g = gust(dt), tn = tone(dt), ph = pitch(dt);
    const swell = WIND.gustMin + (WIND.gustMax - WIND.gustMin) * g;
    const wind = {
      gain: Math.min(1, WIND.level * swell * (0.157 * Math.pow(w, 1.4) + (air ? 0.027 * w : 0))),
      cutoff: (250 + 2600 * w) * (WIND.toneLo + (WIND.toneHi - WIND.toneLo) * tn),
    };
    const whistle = {
      gain: WIND.whistle * wind.gain * smoothstep(0.65, 0.95, g) * smoothstep(0.4, 0.8, w),
      freq: WIND.whistleHz[0] + (WIND.whistleHz[1] - WIND.whistleHz[0]) * ph,
    };

    // what's under the board: snow, or bare ground / rock (surface.js via board.state.surface)
    const sf = s.surface || { ground: 0, rock: 0 };
    const bare = air ? 0 : Math.max(sf.ground, sf.rock), snowy = 1 - bare;
    // board on snow: nothing in the air; soft snow muffles (lower and quieter)
    const pw = Math.min(Math.max(powder, 0), 1.4), deep = air ? 0 : (sf.deep || 0);
    const ground = air ? 0 : snowy, soft = (1 - 0.45 * pw) * (1 - 0.3 * deep);
    const edgeTone = 0.25 + 0.75 * smoothstep(5 * DEG, 45 * DEG, edge);
    const carve = {
      gain: ground * (1 - skid) * smoothstep(0.5, 12, v) * (edgeTone + (0.8 - edgeTone) * deep) * 0.55 * soft,
      cutoff: Math.max(180, (2200 + 3200 * smoothstep(3, 20, v)) * (1 - 0.6 * pw) * (1 - 0.35 * deep)),
    };
    const scrape = {
      gain: ground * skid * smoothstep(0.4, 8, v) * 0.6 * soft,
      cutoff: Math.max(200, (800 + 1600 * smoothstep(2, 12, v)) * (1 - 0.45 * pw) * (1 - 0.3 * deep)),
    };

    let crunch = null;
    if (crunchy) {
      const K = CRUNCHY, bite = Math.max(smoothstep(K.edge[0], K.edge[1], edge), 0.9 * skid), fast = smoothstep(3, 20, v);
      crunch = { gain: K.level * ground * smoothstep(0.5, 9, v) * (K.glide + (1 - K.glide) * bite), cutoff: 1800 + 1400 * bite + 1200 * fast, rate: 0.75 + 0.3 * fast - 0.15 * skid };
      carve.gain = scrape.gain = whistle.gain = 0; wind.gain *= K.wind; wind.cutoff *= K.dark;
    }

    // landing: how fast the board met the snow, across the surface (a landing along the slope is soft)
    let thump = 0;
    if (wasAir && !air) {
      const n = s.normal || { x: 0, y: 1, z: 0 };
      const impact = Math.max(0, -(prevV.x * n.x + prevV.y * n.y + prevV.z * n.z));
      thump = smoothstep(0.4, 6, impact);
      if (thump < 0.03) thump = 0;
    }
    wasAir = air;
    const vel = s.velocity || { x: 0, y: 0, z: 0 };
    prevV = { x: vel.x, y: vel.y, z: vel.z };

    // skating: a step as each push lands (board.js counts them; the first of a run a little firmer)
    let step = 0;
    if (!s.pushing || air) bout = false;
    if (pushesPrev === null) pushesPrev = s.pushes || 0;
    if ((s.pushes || 0) !== pushesPrev) {
      pushesPrev = s.pushes || 0;
      if (s.pushing && !air) { step = bout ? 0.6 + 0.2 * rng() : 0.7; bout = true; }
    }

    // chairlifts: within ~120 m, now and then a creak (more often and louder close by).
    // The distance is refreshed twice a second (it changes slowly).
    liftTimer -= dt;
    if (liftTimer <= 0 && s.position) {
      liftTimer = 0.5;
      let d = Infinity;
      for (const l of lifts) if (l.points?.length > 1) d = Math.min(d, distanceToLine(s.position.x, s.position.z, l.points));
      liftNear = 1 - smoothstep(25, 120, d);
    }
    const creak = liftNear > 0 && rng() < liftNear * 0.25 * dt ? 0.4 + 0.6 * liftNear : 0;

    // bare ground: a dry, gritty scratch of the base; rock: a harsher grind; both grow with speed
    const moving = air ? 0 : smoothstep(0.3, 8, v);
    // the scratch's grains come faster (and a little brighter) the faster you go
    const scratchRate = 0.65 + 0.55 * smoothstep(1, 15, v);
    // (sf.ground is the ground's share with rock's already taken off: board.js lets rock win where both show)
    const grit = { gain: 0.285 * sf.ground * moving, cutoff: 1800 + 2600 * smoothstep(2, 15, v), rate: scratchRate };
    const grind = 0.6 * sf.rock * moving;
    // stones catching the base: often on rock, a pebble now and then on ground
    const rate = (9 * sf.rock + 2.5 * sf.ground) * smoothstep(0.5, 6, v) * (air ? 0 : 1);
    const clack = rate > 0 && rng() < rate * dt ? (sf.rock > 0.5 ? 0.5 : 0.25) + 0.5 * rng() : 0;

    // an ollie loading: the snow squeaks and crunches under the pressed board, rising as it loads; the pop: a snap
    let load = { gain: 0, cutoff: 400 }, pop = 0;
    if (jumpSound) {
      const k = air ? 0 : Math.min(1, Math.max(0, s.jumpLoad || 0));
      load = { gain: 0.32 * Math.pow(k, 1.3) * snowy * (1 - 0.4 * pw), cutoff: 380 + 900 * k };
      if (popsPrev === null) popsPrev = s.pops || 0;
      if ((s.pops || 0) !== popsPrev) { popsPrev = s.pops || 0; pop = 0.45 + 0.55 * Math.max(loadPrev, s.lipPop ? 1 : 0); }
      loadPrev = k;
    }

    return { wind, whistle, carve, scrape, crunch, grit, grind, clack, breeze: crunchy ? 0 : 0.12, thump, step, creak, load, pop };
  }

  return { update, reset };
}
