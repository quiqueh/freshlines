// The light on the snow that flies where the rider is: the scene's sun and sky, the sun cut where the terrain shades the
// spot (a ridge, a slope turned away). For spray.js and powder.js. Resort-agnostic.
//
// createSnowLight({ terrain, look, sun, sky }) -> { update(position, dt), reset(), snowSunVisibility }
//   sun, sky: vectors it keeps up to date (irradiance, the scene's own units)
//   snowSunVisibility: 0..1, the same at the snow itself (the trench and its berm)
export function createSnowLight({ terrain, look, sun, sky }) {
  let timer = 0, sunVis = 1, snowVis = 1;
  function sunVisible(p, lift = 1) {
    const s = look?.sunDirection;
    if (!s || s.y <= 0.01) return 0;
    const h = Math.hypot(s.x, s.z) || 1e-6, slope = s.y / h;
    for (let d = 8; d < 3000; d *= 1.18) {
      const x = p.x + s.x / h * d, z = p.z + s.z / h * d;
      if (terrain.heightAt(x, z) > p.y + lift + slope * d) return 0;
    }
    return 1;
  }
  function update(p, dt) {
    timer -= dt;
    if (timer > 0 || !look?.info) return;
    timer = 0.25;
    const info = look.info();
    sunVis += (sunVisible(p) - sunVis) * 0.5;
    snowVis += (sunVisible(p, 0.05) - snowVis) * 0.5;
    const sc = info.sunRGB || [3, 3, 3], sk = info.skyIrradiance || [1, 1, 1];
    sun.set(sc[0] * sunVis, sc[1] * sunVis, sc[2] * sunVis);
    sky.set(sk[0], sk[1], sk[2]);
  }
  /** the light has just changed (another weather): all of it now, not little by little */
  function now(p) { sunVis = sunVisible(p); snowVis = sunVisible(p, 0.05); timer = 0; update(p, 0); }
  return { update, now, reset() { timer = 0; }, get snowSunVisibility() { return snowVis; } };
}
