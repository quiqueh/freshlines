// Carena's snowboarder: sculpted from his drawing (tasks/plan-rider-real.md), on the joints of the figure he takes the place of. He moves as it does
// (rider.js, figure-ride.js): this only dresses him, as carena-skier.js does the skier.
//
// fetchRider() -> his files, a promise (assets/carena-rider/, 4.0 MB: him.json, him.bin, colour, normal, rough: as the skier's;
//                       made by pipeline/cache/figure/sculpt/build.sh). Ask for them early
// wearRider(rider, look, files, wind)   once the mountain's board, bindings and boots are on (carena-gear.js wearBoard): his own boots go, his trousers over the new ones.
//                                       wind: cloth-wind.js, moves his clothes. A promise; if his files don't come, the figure stays as it was
import { fetchSculpt, putOnJoints, softLight } from './carena-skier.js';

export function fetchRider() {
  const files = fetchSculpt(new URL('../assets/carena-rider/', import.meta.url).href);
  files.catch(() => { /* said by wearRider */ });
  return files;
}

export async function wearRider(rider, look, files, wind = null) {
  try {
    const his = await files;
    if (!rider.figure) throw new Error('no joints to put him on');
    softLight(putOnJoints(rider.figure, look, his, { name: 'carena snowboarder', wind, change: rider.over }).material);
  } catch (err) { console.warn('the snowboarder as before:', err.message); }
}
