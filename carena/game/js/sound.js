// The ride's sound, made in code with Web Audio from noise and, over bare ground, from a scratch texture
// built grain by grain (scratch.js) (no audio files). sound-mix.js says how loud
// and how bright each sound should be; this file plays it. Quiet by design. Resort-agnostic.
//
// createSound({ context, crunchy }) -> {
//   start()            call from a key press or click: browsers only allow sound after one
//   update(levels)     levels from sound-mix.js, every frame (also plays its one-off sounds:
//                      landing thump, skating step, chairlift creak)
//   setMuted(on)       M key (remembered by app.js)
//   setActive(on)      false: fade everything out (intro, pause, finish screen, hidden tab)
//   context, muted, info()
// }
// crunchy: the levels have a `crunch`: the snow grain by grain (scratch.js 'snow')
// context: an AudioContext (default) or an OfflineAudioContext for checks.

import { makeScratch } from './scratch.js';

const MASTER = 0.45;   // overall loudness: quiet and natural
// the scratch texture against the old filtered-noise grit it replaces: the same loudness at the same
// levels (RMS, both rendered with an OfflineAudioContext at 30 km/h)
const GRIT_TRIM = 3.4, CRUNCH_TRIM = 3.4;
// the whistle is a narrow band (bandpass Q 9): ~1/12 of the wind's energy at the same gain, so it gets a lift here
const WHISTLE_TRIM = 3;
const SMOOTH = 0.06;   // s, time constant for level changes (no zipper noise, still quick)

function noiseBuffer(ctx, seconds = 4) {
  const n = Math.floor(ctx.sampleRate * seconds), buf = ctx.createBuffer(1, n, ctx.sampleRate), d = buf.getChannelData(0);
  let seed = 12345;
  for (let i = 0; i < n; i++) { seed = (seed * 1664525 + 1013904223) >>> 0; d[i] = seed / 2147483648 - 1; }
  return buf;
}

// the scratch texture (~35 ms of work): built while the page loads, not on the first key press (which
// also starts the ride); at 48 kHz, the audio resamples it if it runs at another rate
const SCRATCH_RATE = 48000;
let scratchSamples = null;
const getScratch = () => (scratchSamples ??= makeScratch({ kind: 'ground', sampleRate: SCRATCH_RATE, seconds: 3, seed: 11 }).samples);
let snowSamples = null;
const getSnow = () => (snowSamples ??= makeScratch({ kind: 'snow', sampleRate: SCRATCH_RATE, seconds: 5, seed: 23 }).samples);

export function createSound({ context = null, crunchy = false } = {}) {
  let ctx = context, graph = null, muted = false, active = false;
  if (typeof setTimeout === 'function') setTimeout(() => { getScratch(); if (crunchy) getSnow(); }, 0);
  const last = { wind: 0, carve: 0, scrape: 0, breeze: 0, grit: 0, grind: 0 };

  function build() {
    const c = ctx, noise = noiseBuffer(c);
    const src = (rate = 1) => { const s = c.createBufferSource(); s.buffer = noise; s.loop = true; s.playbackRate.value = rate; s.start(0, Math.random() * 3); return s; };
    const filter = (type, f, q = 0.7) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; return b; };
    const gain = (g = 0) => { const n = c.createGain(); n.gain.value = g; return n; };
    // texture: loudness wobbling around 1 by ±depth, from very slow noise (rate: how fast it wanders)
    const wobble = (rate, smooth, depth) => { const g = gain(1); src(rate).connect(filter('lowpass', smooth)).connect(gain(depth)).connect(g.gain); return g; };
    // a sound: noise through filters, a texture, then its level (set every frame)
    const voice = (rate, filters, texture) => {
      const level = gain();
      let n = src(rate);
      for (const f of filters) n = n.connect(f);
      if (texture) n = n.connect(texture);
      n.connect(level).connect(bus);
      return level;
    };

    const master = gain(0); master.connect(c.destination);
    const bus = gain(1); bus.connect(master);

    // wind: low rumble to bright rush, the cutoff follows speed; slow gusts
    const windLP = filter('lowpass', 400, 0.5);
    // (the gusts come from sound-mix.js now: only a little of this wobble left)
    const windG = voice(1, [filter('highpass', 60), windLP], wobble(0.0006, 2, 0.3));
    // whistle: a narrow band of the wind round the helmet, at the top of strong gusts (sound-mix.js)
    const whistleBP = filter('bandpass', 1200, 9);
    const whistleG = voice(1.05, [whistleBP]);
    // breeze: faint, dark, slowly breathing
    const breezeG = voice(0.9, [filter('lowpass', 380, 0.4)], wobble(0.0004, 1, 2));
    // carve: a smooth hiss in the high band, a slight flutter from the snow's texture
    const carveLP = filter('lowpass', 4000, 0.5);
    const carveG = voice(1.1, [filter('highpass', 1400, 0.5), carveLP], wobble(0.004, 30, 0.6));
    // scrape: a band of noise made grainy by fast random loudness (the edge chattering on the snow)
    const scrapeBP = filter('bandpass', 1200, 0.9);
    const scrapeG = voice(0.8, [scrapeBP], wobble(0.02, 60, 2.5));

    // bare ground: the base scratching over dry grass and earth: a scratch texture (scratch.js: thousands of
    // tiny grains, not static), looped, played faster with speed, a lowpass for the brightness
    const grains = (samples) => {
      const buf = c.createBuffer(1, samples.length, SCRATCH_RATE);
      buf.copyToChannel(samples, 0);
      const s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.start(0, Math.random() * 2.5);
      const one = { src: s, lp: filter('lowpass', 7000, 0.5), g: gain() };
      s.connect(one.lp).connect(one.g).connect(bus);
      return one;
    };
    const grit = grains(getScratch()), crunch = crunchy ? grains(getSnow()) : null; // (crunch: an edge in Carena's snow)
    // rock: a harsher grind, lower and rougher, the edge chattering on stone (your call: keep this one)
    const grindG = voice(0.7, [filter('bandpass', 900, 1.4), filter('peaking', 2600, 2.0)], wobble(0.03, 50, 3.0));

    // an ollie loading: snow compressing under the board, a low crunch that rises as it loads
    const loadBP = filter('bandpass', 400, 1.2);
    const loadG = voice(0.6, [loadBP, filter('lowpass', 1800, 0.5)], wobble(0.03, 40, 2.2));

    graph = { master, bus, noise, windLP, windG, whistleBP, whistleG, breezeG, carveLP, carveG, scrapeBP, scrapeG, grit, crunch, grindG, loadBP, loadG };
  }

  function start() {
    if (!ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
    }
    if (!graph) build();
    // not running: suspended (no key or tap yet, a tab left in the background) or, on an iPhone, 'interrupted'
    // (a call, another app's sound): the next key or tap brings it back. (Only 'suspended' was looked for.)
    if (ctx.state !== 'running' && ctx.resume) ctx.resume().catch(() => {});
    applyMaster();
  }

  function applyMaster() {
    if (!graph) return;
    graph.master.gain.setTargetAtTime(muted || !active ? 0 : MASTER, ctx.currentTime, 0.25);
  }

  const set = (param, v, tc = SMOOTH) => param.setTargetAtTime(v, ctx.currentTime, tc);

  // ---------- one-off sounds (each builds a few nodes that end by themselves) ----------
  // a burst of filtered noise with an attack/decay envelope, starting at t
  function burst(t, { type, f, q = 0.7, peak, attack, decay, rate = 1 }) {
    const s = ctx.createBufferSource(); s.buffer = graph.noise; s.playbackRate.value = rate;
    const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q;
    const g = ctx.createGain(); g.gain.value = 0;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.setTargetAtTime(0, t + attack, decay / 3);
    s.connect(b).connect(g).connect(graph.bus);
    s.start(t, Math.random() * 3); s.stop(t + attack + decay * 1.5);
  }
  // landing: a soft, low 'whumpf' of snow taking the weight, and a faint body thud under it
  function thump(k) {
    const t = ctx.currentTime;
    burst(t, { type: 'lowpass', f: 420, q: 0.6, peak: 0.55 * k, attack: 0.008, decay: 0.22, rate: 0.7 });
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(38, t + 0.2);
    g.gain.setValueAtTime(0.22 * k, t); g.gain.setTargetAtTime(0, t + 0.01, 0.06);
    o.connect(g).connect(graph.bus); o.start(t); o.stop(t + 0.35);
  }
  // skating step: a short crunch, three tiny grains of compacting snow
  function step(k) {
    const t = ctx.currentTime;
    for (const [dt, a] of [[0, 1], [0.03, 0.7], [0.065, 0.45]]) {
      burst(t + dt + Math.random() * 0.01, { type: 'bandpass', f: 1700 + Math.random() * 900, q: 1.1, peak: 0.16 * k * a, attack: 0.004, decay: 0.05 });
    }
  }
  // chairlift: a far-off metallic creak (a sheave turning), muffled by distance
  function creak(k) {
    const t = ctx.currentTime, d = 0.5 + Math.random() * 0.5;
    const o = ctx.createOscillator(); o.type = 'sawtooth';
    const f0 = 120 + Math.random() * 60;
    o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f0 * (1.15 + Math.random() * 0.2), t + d);
    const vib = ctx.createOscillator(), vg = ctx.createGain(); vib.frequency.value = 9; vg.gain.value = 5;
    vib.connect(vg).connect(o.frequency);
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 750; bp.Q.value = 5;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.12 * k, t + 0.08); g.gain.setTargetAtTime(0, t + d * 0.6, d / 4);
    o.connect(bp).connect(lp).connect(g).connect(graph.bus);
    o.start(t); vib.start(t); o.stop(t + d * 1.6); vib.stop(t + d * 1.6);
  }

  // the pop: the tail snapping off the snow, a short crisp snap over a soft lift of snow
  function pop(k) {
    const t = ctx.currentTime;
    burst(t, { type: 'bandpass', f: 1900 + Math.random() * 500, q: 1.4, peak: 0.22 * k, attack: 0.002, decay: 0.05 });
    burst(t + 0.01, { type: 'lowpass', f: 600, q: 0.5, peak: 0.2 * k, attack: 0.01, decay: 0.12, rate: 0.8 });
  }

  // a stone catching the base: a short, bright click with a little body
  function clack(k) {
    const t = ctx.currentTime;
    burst(t, { type: 'bandpass', f: 2600 + Math.random() * 1800, q: 3.5, peak: 0.28 * k, attack: 0.001, decay: 0.03 });
    burst(t, { type: 'bandpass', f: 520 + Math.random() * 200, q: 2.0, peak: 0.12 * k, attack: 0.002, decay: 0.05 });
  }

  function update(l) {
    if (!graph || !l) return;
    if (l.clack) clack(l.clack);
    if (l.thump) thump(l.thump);
    if (l.step) step(l.step);
    if (l.creak) creak(l.creak);
    if (l.pop) pop(l.pop);
    if (l.load) { set(graph.loadG.gain, l.load.gain, 0.04); set(graph.loadBP.frequency, l.load.cutoff, 0.08); }
    set(graph.windG.gain, l.wind.gain); set(graph.windLP.frequency, l.wind.cutoff, 0.15);
    if (l.whistle) { set(graph.whistleG.gain, WHISTLE_TRIM * l.whistle.gain, 0.4); set(graph.whistleBP.frequency, l.whistle.freq, 0.8); }
    set(graph.carveG.gain, l.carve.gain); set(graph.carveLP.frequency, l.carve.cutoff, 0.1);
    set(graph.scrapeG.gain, l.scrape.gain, 0.04); set(graph.scrapeBP.frequency, l.scrape.cutoff, 0.1);
    set(graph.breezeG.gain, l.breeze, 0.5);
    if (l.grit) {
      set(graph.grit.g.gain, GRIT_TRIM * l.grit.gain, 0.05);
      set(graph.grit.lp.frequency, 2 * l.grit.cutoff, 0.1);
      set(graph.grit.src.playbackRate, l.grit.rate ?? 1, 0.15);
    }
    if (l.crunch && graph.crunch) {
      set(graph.crunch.g.gain, CRUNCH_TRIM * l.crunch.gain, 0.05);
      set(graph.crunch.lp.frequency, l.crunch.cutoff, 0.1);
      set(graph.crunch.src.playbackRate, l.crunch.rate, 0.15);
    }
    set(graph.grindG.gain, l.grind || 0, 0.05);
    last.wind = l.wind.gain; last.carve = l.carve.gain; last.scrape = l.scrape.gain; last.breeze = l.breeze;
    last.grit = l.grit?.gain || 0; last.grind = l.grind || 0;
  }

  return {
    start, update,
    setMuted(on) { muted = on; applyMaster(); },
    setActive(on) { active = on; applyMaster(); },
    get context() { return ctx; },
    get muted() { return muted; },
    info() { return { state: ctx?.state ?? 'off', muted, active, ...last }; },
  };
}
