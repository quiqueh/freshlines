// Scratch texture: a few seconds of a base or skis scratching over bare ground (dry earth and grass), or of an edge
// crunching through snow, built grain by grain (no audio files). Pure JS, no imports: runs in Node tests; sound.js loops the result.
//
// A real scratch is not smooth noise but a fast, irregular train of tiny separate impacts: grit catching
// and breaking off. Here each grain is a short, sharply decaying ring at its own pitch; they come in
// clusters (stick and slip: the rate itself wanders every few hundredths of a second), mostly small with
// now and then a big one; a quiet low body runs under them. Everything wraps round the end of the buffer,
// so it loops without a seam.
//
// makeScratch({ kind, sampleRate, seconds, seed }) -> { samples: Float32Array, grains }
//   kind 'ground': dry earth and grass: dense, fine, bright grains over a soft low brush
//   kind 'snow': an edge in soft snow: fewer, rounder, lower grains in stronger bunches, a crunch and not a hiss
//   (rock keeps its own sound in sound.js: your call, after hearing both)
//   samples: RMS ~ RMS (below), never past +-PEAK

export const RMS = 0.12;      // leaves room for the sharp grains (crest ~8); sound.js sets the real loudness
export const PEAK = 0.95;

const KINDS = {
  ground: {
    rate: 2600,                 // grains per second, on average
    cluster: 0.85,              // how much the rate wanders (0 = steady)
    hop: [0.012, 0.035],        // s between changes of the rate (stick-slip rhythm)
    pitch: [1800, 7000],        // Hz, each grain's ring
    decay: [0.00012, 0.0006],   // s, how fast a grain dies away
    noisy: 0.5,                 // share of each grain that is a click of noise rather than a ring
    big: 0.02,                  // share of grains that are big
    chips: 0,                   // share of grains that are low chips
    body: { level: 0.22, cutoff: 260 },
  },
  snow: {
    rate: 700, cluster: 0.95, hop: [0.02, 0.07],
    pitch: [700, 3600], decay: [0.0003, 0.0014], noisy: 0.6,
    big: 0.05, chips: 0,
    body: { level: 0.2, cutoff: 500 },
  },
};

function rngFrom(seed) {      // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const between = (r, [a, b]) => a + (b - a) * r();
const logBetween = (r, [a, b]) => a * Math.pow(b / a, r());

export function makeScratch({ kind = 'ground', sampleRate = 48000, seconds = 3, seed = 1 } = {}) {
  const K = KINDS[kind];
  if (!K) throw new Error(`makeScratch: unknown kind ${kind}`);
  const r = rngFrom(seed);
  const n = Math.max(1, Math.round(seconds * sampleRate));
  const out = new Float32Array(n);

  // the wandering rate: random keys every hop seconds, eased between, wrapping round the loop
  const keys = [];
  for (let t = 0; t < seconds;) { keys.push({ t, v: r() }); t += between(r, K.hop); }
  // ...worked out once per sample (0..1)
  const cluster = new Float32Array(n);
  for (let i = 0, k = 0; i < n; i++) {
    const t = i / sampleRate;
    while (k + 1 < keys.length && keys[k + 1].t <= t) k++;
    const a = keys[k], b = keys[(k + 1) % keys.length];
    const tb = k + 1 < keys.length ? b.t : seconds;
    const u = (t - a.t) / Math.max(1e-6, tb - a.t), e = u * u * (3 - 2 * u);
    cluster[i] = a.v + (b.v - a.v) * e;
  }
  const clusterAt = (t) => cluster[Math.min(n - 1, Math.max(0, Math.floor(t * sampleRate)))];
  const rateAt = (t) => K.rate * Math.max(0.05, 1 + K.cluster * (2 * clusterAt(t) - 1) * 1.2);

  // grains: arrivals of a Poisson process at the wandering rate
  let grains = 0;
  for (let t = -Math.log(1 - r()) / rateAt(0); t < seconds; t += -Math.log(1 - r()) / rateAt(t)) {
    grains++;
    const chip = r() < (K.chips || 0);
    const f = chip ? logBetween(r, K.chipPitch) : logBetween(r, K.pitch);
    const tau = chip ? between(r, K.chipDecay) : logBetween(r, K.decay);
    // loudness: mostly small, now and then a big one
    let a = (0.25 + 0.75 * Math.pow(r(), 1.5)) * (r() < K.big ? 2 : 1) * (chip ? 1.4 : 1);
    a *= r() < 0.5 ? 1 : -1;
    const w = 2 * Math.PI * f / sampleRate, ph = r() * 2 * Math.PI, noisy = chip ? 0.1 : K.noisy;
    const len = Math.min(n, Math.ceil(tau * 6 * sampleRate));
    const start = Math.floor(t * sampleRate);
    let click = 0, env = 1;
    const fall = Math.exp(-1 / (tau * sampleRate));
    for (let j = 0; j < len; j++, env *= fall) {
      click = 0.5 * click + (r() * 2 - 1);                     // a little smoothed noise for the click
      out[(start + j) % n] += a * env * ((1 - noisy) * Math.sin(ph + w * j) + noisy * 0.6 * click);
    }
  }

  // the body: low noise through two one-pole lowpasses, swelling with the clusters (run twice round the
  // loop so the filter's state is continuous across the seam)
  const body = new Float32Array(n);
  const k = 1 - Math.exp(-2 * Math.PI * K.body.cutoff / sampleRate);
  let y1 = 0, y2 = 0;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < n; i++) {
      y1 += k * ((r() * 2 - 1) - y1); y2 += k * (y1 - y2);
      if (pass) body[i] = y2;
    }
  }
  let bodyRms = 0;
  for (let i = 0; i < n; i++) bodyRms += body[i] * body[i];
  bodyRms = Math.sqrt(bodyRms / n) || 1;
  let grainRms = 0;
  for (let i = 0; i < n; i++) grainRms += out[i] * out[i];
  grainRms = Math.sqrt(grainRms / n) || 1;
  for (let i = 0; i < n; i++) {
    const swell = 0.5 + cluster[i];
    out[i] = out[i] / grainRms + K.body.level * swell * body[i] / bodyRms;
  }

  // no DC (a one-pole highpass, also run round the loop twice), then to the target loudness, never past PEAK
  const hp = 1 - Math.exp(-2 * Math.PI * 40 / sampleRate);
  let lowS = 0;
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) { lowS += hp * (out[i] - lowS); if (pass) out[i] -= lowS; }
  let rms = 0, peak = 0;
  for (let i = 0; i < n; i++) { rms += out[i] * out[i]; peak = Math.max(peak, Math.abs(out[i])); }
  rms = Math.sqrt(rms / n) || 1;
  const g = Math.min(RMS / rms, PEAK / (peak || 1));
  for (let i = 0; i < n; i++) out[i] *= g;
  return { samples: out, grains };
}
