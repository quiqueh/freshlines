// The mountain's five weathers (the menu's Weather row; tasks/plan-menu-rows.md): how each looks and what falls from the sky.
// You ride the same in all of them. Only numbers: look.js makes the light of them (setWeather says what each is), flakes.js the
// falling snow, finish.js the film. Pure JS, imports only the night's: runs in Node tests.
//
// SKIES[id] -> {
//   sky        for look.setWeather: cloud, deck, side, exposure, haze, fog, mist, moon, streaks, shade (the sea of mist in the valleys is mountain.js')
//   flakes     0..1 falling snow
//   snowWarm, snowCool   the snow in the sun and turned away from it, by colour
//   loose   the snow that streams past at full speed (snow-rush.js), by colour: as the snow it comes from
//   film       for finish.js, over the day's own; null: the day's as it is
//   soft       0..1 a grey day's light on the riders (cloud-light.js)
//   animals    whether there are birds and animals
// }
import { NIGHT } from './night.js';

const DAY = { flakes: 0, soft: 0, loose: [1, 1, 1], snowWarm: [0.985, 1.0, 1.04], snowCool: [0.72, 0.93, 1.30], film: null, animals: true }; // (white in the sun, not cream: this low the light itself is warm)
// the air's own light (look.js setWeather, mist): pale all round when it snows; a mist the sun comes through, so it glows towards it
const SNOW_AIR = { light: [1.75, 1.77, 1.80], sun: [0.03, 0.03, 0.03], thin: 0, shade: [1.42, 1.45, 1.47], shadeSun: 1, ground: [1.1, 1.1, 1.1] };
const LIGHT_MIST = { light: [1.56, 1.59, 1.63], sun: [0.62, 0.58, 0.50], thin: 0.04, shadows: 0.35, shade: [0.62, 0.68, 0.78], shadeSun: 1.2, ground: [0.4, 0.45, 0.5] };
export const SKIES = {
  sun: { ...DAY, sky: { cloud: 0, haze: 1, fog: 0, streaks: 0.8, shade: 0.72 } },
  // grey, no sun and no shadows; a little more light from the side where the sun is hidden, or the humps couldn't be read
  overcast: { ...DAY, sky: { cloud: 1, deck: 1, side: 2.2, exposure: 1.12, haze: 5, fog: 0 }, soft: 1, snowWarm: [1, 1, 1], snowCool: [0.94, 0.98, 1.06] },
  snowing: { ...DAY, sky: { cloud: 1, side: 2.0, haze: 2.5, fog: 3 / 450, mist: SNOW_AIR }, soft: 1, flakes: 1, snowWarm: [1, 1, 1], snowCool: [0.94, 0.98, 1.06] },
  fog: { ...DAY, sky: { cloud: 0.36, haze: 1.5, fog: 1 / 420, mist: LIGHT_MIST }, soft: 0.5, snowWarm: [0.975, 1.0, 1.06] },
  night: { ...DAY, sky: { cloud: 0, haze: 1, fog: 0, moon: NIGHT.moon, streaks: NIGHT.streaks, shade: NIGHT.cloudShade }, snowWarm: NIGHT.snowWarm, snowCool: NIGHT.snowCool, loose: [0.5, 0.68, 1.04], film: NIGHT.film, animals: false },
};
