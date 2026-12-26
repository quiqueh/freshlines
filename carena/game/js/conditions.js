// The conditions on the mountain: the weather and the snow depth the rider picks on the start or pause
// screen, turned into the numbers the look, the board, the tracks and the sound use. Pure JS: runs in
// Node tests. Resort-agnostic: the low cloud sits relative to the run's own altitudes.
//
// WEATHERS, DEPTHS: the choices, in screen order (id + label)
// pickConditions({ weather, depth }, fallback) -> { weather, depth }   (unknown ids -> fallback / default)
// conditions({ weather, depth }, { runTop, runBottom }) -> {
//   weather, depth,
//   cloud        0..1  cloud cover over the sky: 0 clear sun, 1 a full grey deck (no sun disc, no shadows)
//   haze         x     multiplier on the valley haze (aerosol)
//   fog          1/m   extinction of a fog everywhere (falling snow); 0 = none. Visibility ~ 3 / fog
//   layer        null | { base, top, fringe, density }: low cloud sitting on the mountain (m, 1/m);
//                      above it the sky is clear, inside it you see ~3 / density, below it is overcast
//   flakes       0..1  falling snow around the camera
//   snowDepth    0..   the terrain's uSnowDepth: bare ground, rock, boulders (1.25 knee-deep: all buried)
//   powder       x     how soft and deep the snow off the pistes is, against a good winter day (1)
//   fresh        0..1  fresh snow on the groomed pistes (after or during a snowfall)
//   deep         0..1  knee-deep snow everywhere, pistes too (the board sinks, floats and surfs)
//   treeSnow     x     snow load on the trees' branches (trees.js uSnowAmount; 0.55 a good winter day)
// }

export const WEATHERS = [
  { id: 'sun', label: 'Sun' },
  { id: 'overcast', label: 'Overcast' },
  { id: 'snow', label: 'Snowing' },
  { id: 'fog', label: 'Fog' },
];
export const DEPTHS = [
  { id: 'thin', label: 'Thin' },
  { id: 'good', label: 'Good base' },
  { id: 'deep', label: 'Deep powder' },
  { id: 'knee', label: 'Knee-deep' },
];
export const DEFAULT = { weather: 'sun', depth: 'good' };

// How soft the snow is under the board (tracks, spray, sound, drag): 0 hard groomed piste, 1 a good
// day's snow off the pistes, more in deep powder; knee-deep buries the pistes as deep as the rest.
// piste: the mask's piste amount (0..1) there.
export function softness(c, piste) {
  const onPiste = Math.min(1, Math.max(0, (piste - 0.15) / 0.45));
  const pisteSoft = 0.5 * c.fresh + ((c.deep || 0) * (c.powder - 0.5 * c.fresh));
  return (1 - onPiste) * c.powder + onPiste * pisteSoft;
}

const has = (list, id) => list.some((o) => o.id === id);

export function pickConditions(want = {}, fallback = DEFAULT) {
  const fb = { weather: has(WEATHERS, fallback?.weather) ? fallback.weather : DEFAULT.weather,
    depth: has(DEPTHS, fallback?.depth) ? fallback.depth : DEFAULT.depth };
  return {
    weather: has(WEATHERS, want?.weather) ? want.weather : fb.weather,
    depth: has(DEPTHS, want?.depth) ? want.depth : fb.depth,
  };
}

const WEATHER = {
  sun: { cloud: 0, haze: 1, fog: 0, flakes: 0 },
  overcast: { cloud: 1, haze: 2.2, fog: 0, flakes: 0 },
  snow: { cloud: 1, haze: 2.5, fog: 3 / 450, flakes: 1 },   // ~450 m visibility in falling snow
  fog: { cloud: 0, haze: 1.6, fog: 0, flakes: 0 },          // clear above the low cloud
};
const DEPTH = {
  thin: { snowDepth: 0.35, powder: 0.5 },   // late season: worn, hard, bare patches
  good: { snowDepth: 0.8, powder: 1 },      // a good winter day (the look and ride so far)
  deep: { snowDepth: 1, powder: 1.35 },     // after a big storm
  knee: { snowDepth: 1.25, powder: 1.8 },   // a big dump before the groomers: knee-deep everywhere
};

export function conditions(choice = DEFAULT, { runTop = 2400, runBottom = 1800 } = {}) {
  const { weather, depth } = pickConditions(choice);
  const w = WEATHER[weather], d = DEPTH[depth];
  const span = Math.max(100, runTop - runBottom);
  // the low cloud fills the valley and the lower half of the run: you start in the sun above a sea of
  // cloud and ride down into it (~110 m visibility inside: thick but rideable; a thinner fringe on top)
  const layer = weather === 'fog'
    ? { base: runBottom - 400, top: runBottom + 0.5 * span, fringe: 70, density: 3 / 110 }
    : null;
  const fresh = weather === 'snow' || depth === 'deep' || depth === 'knee' ? 1 : 0;
  // trees: loaded with the snow depth, more just after a snowfall
  const treeSnow = Math.max(0.15, 0.55 + 0.7 * (d.snowDepth - 0.8) + 0.12 * fresh + (depth === 'knee' ? 0.15 : 0));
  return { weather, depth, ...w, layer, ...d, fresh, deep: depth === 'knee' ? 1 : 0, treeSnow };
}
