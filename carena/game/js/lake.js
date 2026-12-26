// The frozen lake (mountain.html): where it is, and how much faster its wind-packed snow is. Pure JS, no imports.
//
// createLake(lake) -> { at(x, z), softer(soft, x, z) }
//   lake   course.json's: { x, z, turn (degrees, its long side), long, half } (m, half its length and width), or nothing: no lake
//   at     0..1: 1 out on it, 0 from its shore on
//   softer how soft the snow is there, for a place whose snow is `soft` without the lake
const HARD = 0.92;   // of the softness gone out on it: the wind has swept it

export function createLake(lake) {
  if (!lake) return { at: () => 0, softer: (soft) => soft };
  const a = lake.turn * Math.PI / 180, dx = Math.sin(a), dz = -Math.cos(a);
  const at = (x, z) => {
    const u = x - lake.x, v = z - lake.z, r = Math.hypot((u * dx + v * dz) / lake.long, (u * dz - v * dx) / lake.half);
    const t = Math.min(1, Math.max(0, (1.04 - r) / 0.16));
    return t * t * (3 - 2 * t);
  };
  return { at, softer: (soft, x, z) => soft * (1 - HARD * at(x, z)) };
}
