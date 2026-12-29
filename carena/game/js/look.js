// The look: real sun, sky, environment light, shadows, aerial perspective, snow material.
//
// createLook({ renderer, scene, resort, date, nearShadow, relief, haze }) -> {   (relief: the snow's own shapes and shade, snow-relief.js; haze: the finish's)
//   setDate(date), setWeather(conditions), date, sunDirection (THREE.Vector3, towards the sun), sunElevation, sunAzimuth,
//   update(camera, dt)          call every frame before render (sky + sun shadow box follow the camera)
//   snowMaterial(params)        terrain material (terrain.js calls it)
//   applyAtmosphere(material)   same aerial perspective for any MeshStandard/Physical material
//   attachTerrain(info)         terrain.js registers its height textures for the terrain-shadow pass
//   sun (DirectionalLight), sky (Mesh), info(), terrainUniforms (uDebugView: 1 albedo, 2 masks, 3 normals, 4 exposure; uSnowDepth, uFresh)
// }
// It also sets the renderer's tone mapping (AgX + look), exposure and shadow map type.
// Camera: near 0.5 m and far >= terrain.horizonDistance (~23 km) work without z-fighting.
//
// Light units: one single-scattering atmosphere model (shaders/sky.glsl.js, mirrored in JS
// here) gives the sky radiance, the sun's transmittance (colour + intensity at the resort)
// and the sky irradiance. Sun/sky ratio and colours are therefore consistent at every hour.
// A global white balance (camera "daylight") makes a 45° sun neutral.
import * as THREE from 'three';
import { solarPosition, sunDirection as sunDirFromAngles, zonedTime } from './solar.js';
import { makeNoiseField } from './noise.js';
import { noiseGLSL, atmosphereParsGLSL, weatherFogGLSL, cloudTopGLSL, snowParsGLSL, snowSurfaceGLSL, snowLightingGLSL, snowSunGLSL } from './shaders/snow.glsl.js';
import { createSnowRelief } from './snow-relief.js';
import { ATMOSPHERE, OVERCAST_A, skyVertGLSL, skyFragGLSL } from './shaders/sky.glsl.js';

// ---- tuning (see report for why) ----
const LOOK = {
  exposure: 1.4,
  agxLook: { power: 1.45, saturation: 1.08 }, // AgX + mild contrast look (AgX alone is flat; see installAgxLook)
  sunE: 10,                // top-of-atmosphere sun irradiance (arbitrary scale, exposure compensates)
  multiScatter: 3.0,       // crude lift for missing multiple scattering in the sky/environment
  envAltitude: 2200,       // m, observer altitude for the environment light
  groundAlbedo: 0.72,      // what the env "sees" below the horizon: mostly snow, some forest/rock
  // aerial perspective (per metre)
  rayleighBeta: [5.8e-6, 13.5e-6, 33.1e-6],
  rayleighH: 8000,
  mieBeta: 1.6e-5,
  mieH: 1100,
  mieH0: 1000,             // haze referenced to the valley floor (Val d'Aran ~1,000 m)
  aerialScale: 1.0,
  shadow: { half: 700, mapSize: 4096, distance: 5000, bias: -0.00015, normalBias: 0.6 },
  // the second map, sharp, around the camera and the rider (?near=0 leaves it out): 50 m wide, 2.4 cm a texel
  // (its mapSize is half the wide one's). Bias in metres, tiny: the board lies on the snow, and a bigger one eats
  // the lowest centimetres of its shadow (the snow can't shade itself: the terrain isn't in this map).
  // With it the wide map is redrawn every few frames only, or at once when the view jumps
  nearShadow: { half: 25, ahead: 16, bias: 0.012, normalBias: 0.004, wideEvery: 3, wideJump: 15 },
  terrainShadowSize: 2048,     // far sun-visibility texture: ~10 m/texel over ±10 km
  // overcast deck: its light on the ground as a share of a clear day's (sun + sky) at the same hour.
  // Below the real ~25%: the eye (and a camera) adapts; we keep one exposure for every weather.
  overcastShare: 0.65,
  overcastTint: [0.97, 1.0, 1.05],
  // with the snow's relief (snow-relief.js): the snow a little below white and its slopes told apart more, on a curve
  // that reaches real white (without it nothing gets past 225 of 255, and all sunlit snow is squeezed in just under)
  relief: { tone: 0.35, bite: 1.5, warm: [1.055, 1.0, 0.92], cool: [0.78, 0.94, 1.22], bounce: 0.05, exposure: 1.1, agxLook: { power: 1.5, saturation: 1.0, slope: 1.068 } },
  // the finish (?finish=0 without): more haze in the valleys on a clear day, and the sun caught in it
  finish: { haze: 3.2, sunInHaze: [0.86, 0.83, 0.64] },
};

// =====================================================================================
// Atmosphere in JS: exact mirror of shaders/sky.glsl.js (same step counts), used for the
// sun's colour/intensity at the resort and for the sky irradiance (environment ground).
// =====================================================================================
const A = ATMOSPHERE;
function raySphereJS(o, d, R) {
  const b = 2 * (o[0] * d[0] + o[1] * d[1] + o[2] * d[2]);
  const c = o[0] * o[0] + o[1] * o[1] + o[2] * o[2] - R * R;
  const disc = b * b - 4 * c;
  if (disc < 0) return [1e9, -1e9];
  const sq = Math.sqrt(disc);
  return [(-b - sq) / 2, (-b + sq) / 2];
}
function opticalDepthJS(pos, dir, steps) {
  const len = raySphereJS(pos, dir, A.atmosR)[1], ds = len / steps;
  let r = 0, m = 0;
  for (let j = 0; j < steps; j++) {
    const t = ds * (j + 0.5);
    const h = Math.hypot(pos[0] + dir[0] * t, pos[1] + dir[1] * t, pos[2] + dir[2] * t) - A.planetR;
    r += Math.exp(-h / A.rayleighH) * ds; m += Math.exp(-h / A.mieH) * ds;
  }
  return [r, m];
}
/** Transmittance from altitude h (m) to space along dir (unit {x,y,z}). */
function transmittanceJS(h, dir) {
  const [r, m] = opticalDepthJS([0, A.planetR + h, 0], [dir.x, dir.y, dir.z], 32);
  return A.rayleigh.map((b) => Math.exp(-(b * r + A.mie * A.mieExt * m)));
}
/** Single-scattered sky radiance for a unit sun (mirror of atmosphereScatter + MS lift). */
function skyRadianceJS(h, d, sun, ms, ambient) {
  const N = 14, M = 6;
  const r0 = [0, A.planetR + Math.max(h, 1), 0], rd = [d.x, Math.max(d.y, 0.012), d.z];
  const l = Math.hypot(...rd); rd[0] /= l; rd[1] /= l; rd[2] /= l;
  const p = raySphereJS(r0, rd, A.atmosR);
  let tMax = p[1];
  const g = raySphereJS(r0, rd, A.planetR);
  if (g[0] > 0) tMax = Math.min(tMax, g[0]);
  const t0 = Math.max(p[0], 0), ds = (tMax - t0) / N;
  const mu = rd[0] * sun.x + rd[1] * sun.y + rd[2] * sun.z, mu2 = mu * mu;
  const pR = 0.0596831 * (1 + mu2), gg = A.mieG * A.mieG;
  const pM = 0.1193662 * ((1 - gg) * (1 + mu2)) / ((2 + gg) * Math.pow(1 + gg - 2 * A.mieG * mu, 1.5));
  const sumR = [0, 0, 0], sumM = [0, 0, 0];
  let odR = 0, odM = 0;
  const sd = [sun.x, sun.y, sun.z];
  for (let i = 0; i < N; i++) {
    const t = t0 + ds * (i + 0.5);
    const pos = [r0[0] + rd[0] * t, r0[1] + rd[1] * t, r0[2] + rd[2] * t];
    const hh = Math.hypot(...pos) - A.planetR;
    const dR = Math.exp(-hh / A.rayleighH) * ds, dM = Math.exp(-hh / A.mieH) * ds;
    odR += dR; odM += dM;
    const [jR, jM] = opticalDepthJS(pos, sd, M);
    for (let k = 0; k < 3; k++) {
      const att = Math.exp(-(A.rayleigh[k] * (odR + jR) + A.mie * A.mieExt * (odM + jM)));
      sumR[k] += dR * att; sumM[k] += dM * att;
    }
  }
  return [0, 1, 2].map((k) => {
    const T = Math.exp(-(A.rayleigh[k] * odR + A.mie * A.mieExt * odM));
    return pR * A.rayleigh[k] * sumR[k] + pM * A.mie * sumM[k] + (ms ? ms * ambient[k] * (1 - T) : 0);
  });
}
/** Cosine-weighted sky irradiance on a horizontal surface for a unit sun. */
function skyIrradianceJS(h, sun, ms, ambient) {
  const E = [0, 0, 0], NT = 8, NP = 16;
  for (let i = 0; i < NT; i++) {
    const th = (i + 0.5) / NT * Math.PI / 2;
    const dw = Math.sin(th) * (Math.PI / 2 / NT) * (2 * Math.PI / NP);
    for (let j = 0; j < NP; j++) {
      const ph = (j + 0.5) / NP * 2 * Math.PI;
      const L = skyRadianceJS(h, { x: Math.sin(th) * Math.cos(ph), y: Math.cos(th), z: Math.sin(th) * Math.sin(ph) }, sun, ms, ambient);
      for (let k = 0; k < 3; k++) E[k] += L[k] * Math.cos(th) * dw;
    }
  }
  return E;
}
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

// =====================================================================================
// Terrain sun-visibility pass (GPU): marches the height field towards the sun for every
// texel. Gives cast shadows of ridges far beyond the shadow-map box, soft by the sun's
// angular size. Recomputed on setDate only.
// =====================================================================================
const terrainShadowFrag = /* glsl */`
uniform sampler2D tNearH;
uniform sampler2D tFarH;
uniform vec4 uNearBounds;
uniform vec4 uNearRect;
uniform vec4 uFarBounds;
uniform vec4 uOutBounds;
uniform vec3 uSunDir;
uniform float uMaxH;
uniform float uStep0;
varying vec2 vUv;
float H(vec2 xz) {
  vec2 r = (xz - uNearRect.xy) / (uNearRect.zw - uNearRect.xy);
  if (all(greaterThanEqual(r, vec2(0.0))) && all(lessThanEqual(r, vec2(1.0))))
    return texture2D(tNearH, (xz - uNearBounds.xy) / (uNearBounds.zw - uNearBounds.xy)).r;
  return texture2D(tFarH, (xz - uFarBounds.xy) / (uFarBounds.zw - uFarBounds.xy)).r;
}
void main() {
  vec2 xz = mix(uOutBounds.xy, uOutBounds.zw, vUv);
  if (uSunDir.y <= 0.0) { gl_FragColor = vec4(0.0); return; }
  float horiz = max(length(uSunDir.xz), 1e-4);
  vec2 d = uSunDir.xz / horiz;
  float rise = uSunDir.y / horiz;            // metres up per horizontal metre
  float cos2 = 1.0 / (1.0 + rise * rise);    // cos^2(elevation)
  float h0 = H(xz) + 1.0;
  const float SUN_R = 0.0060;                // sun angular radius (0.27°) widened a bit for the 25 m data
  float vis = 1.0;
  float s = uStep0;
  for (int i = 0; i < 170; i++) {
    vec2 p = xz + d * s;
    if (any(lessThan(p, uFarBounds.xy)) || any(greaterThan(p, uFarBounds.zw))) break;
    float rayH = h0 + s * rise;
    if (rayH > uMaxH + 5.0) break;
    float clearance = (rayH - H(p)) * cos2 / (s * SUN_R); // in sun radii
    vis = min(vis, clearance);
    s = s * 1.045 + uStep0 * 0.25;
  }
  float v = smoothstep(-1.0, 1.0, vis);
  gl_FragColor = vec4(v, v, v, 1.0);
}`;
const fullscreenVert = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// =====================================================================================

export function createLook({ renderer, scene, resort, date, shadowMapSize, nearShadow = true, relief = true, haze = false, granite = false, stone = null, lake = null } = {}) {
  const manifest = resort?.manifest ?? resort;
  const { lat, lon } = manifest.origin;
  const tz = manifest.timezone || 'UTC';

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  installAgxLook(relief ? LOOK.relief.agxLook : LOOK.agxLook);
  renderer.toneMapping = THREE.CustomToneMapping;
  renderer.toneMappingExposure = relief ? LOOK.relief.exposure : LOOK.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  // ---- weather fog (falling snow, low cloud): shared by the sky and every material ----
  const fogUniforms = {
    uFogDensity: { value: 0 },
    uFogLight: { value: new THREE.Vector3() },
    uFogSun: { value: new THREE.Vector3() }, uFogSunDir: { value: new THREE.Vector3(0, 1, 0) }, uFogThin: { value: 0 },
    uCloudLayer: { value: new THREE.Vector4(0, 0, 0, 0) },
    uCloudTopLight: { value: new THREE.Vector3() },
    uCloudBaseLight: { value: new THREE.Vector3() },
    uSunHaze: { value: new THREE.Vector4(0, 0, 0, 0) },
  };

  // ---- sky (visible) ----
  const skyUniforms = {
    ...fogUniforms,
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunE: { value: new THREE.Vector3(1, 1, 1) },
    uMultiScatter: { value: LOOK.multiScatter },
    uSkyAmbient: { value: new THREE.Vector3(0.01, 0.02, 0.04) },
    uRayleigh: { value: new THREE.Vector3(...A.rayleigh) },
    uRayleighH: { value: A.rayleighH },
    uMie: { value: A.mie },
    uMieH: { value: A.mieH },
    uMieG: { value: A.mieG },
    uMieExt: { value: A.mieExt },
    uPlanetR: { value: A.planetR },
    uAtmosR: { value: A.atmosR },
    uCloud: { value: 0 },
    uHighCloud: { value: 0 },
    uMoon: { value: new THREE.Vector4(0, 1, 0, 0) }, uMoonFace: { value: new THREE.Vector3() }, uStars: { value: 0 }, // (a night: setWeather moon)
    uDeck: { value: 0 },
    uOvercastZ: { value: new THREE.Vector3() },
  };
  const sky = makeSky(skyUniforms, 1, 2000);
  sky.scale.setScalar(1000);
  sky.renderOrder = 1e6; // drawn last: only pixels the terrain leaves uncovered pay for it
  sky.frustumCulled = false;
  scene.add(sky);

  // ---- sun ----
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  sun.castShadow = true;
  const S = { ...LOOK.shadow, mapSize: shadowMapSize || LOOK.shadow.mapSize }; // phones: smaller (app.js)
  sun.shadow.mapSize.set(S.mapSize, S.mapSize);
  Object.assign(sun.shadow.camera, { left: -S.half, right: S.half, top: S.half, bottom: -S.half, near: 10, far: S.distance + 4000 });
  sun.shadow.bias = S.bias;
  sun.shadow.normalBias = S.normalBias;
  scene.add(sun, sun.target);
  // the near map hangs on a second, black light (three draws one shadow map per light); the shaders shine the
  // first light only and read both maps for it (installNearShadow)
  let sunNear = null, sunDepths = null;
  const SN = LOOK.nearShadow;
  if (nearShadow) {
    installNearShadow();
    sunNear = new THREE.DirectionalLight(0x000000, 0);
    sunNear.name = 'sun-near';
    sunNear.castShadow = true;
    const sh = sunNear.shadow, cam = sun.shadow.camera;
    sh.mapSize.setScalar(S.mapSize / 2);
    Object.assign(sh.camera, { left: -SN.half, right: SN.half, top: SN.half, bottom: -SN.half, near: cam.near, far: cam.far });
    sh.bias = -SN.bias / (cam.far - cam.near);
    sh.normalBias = SN.normalBias;
    sun.shadow.autoUpdate = false; // redrawn when update() says so
    scene.add(sunNear, sunNear.target); // after the sun: three keeps the order
    // each map as three would make it, but with its depth in a texture the graphics chip can compare by itself (installNearShadow sunSoft)
    const depthOf = (light) => {
      const sh = light.shadow, size = Math.min(sh.mapSize.x, renderer.capabilities.maxTextureSize), depth = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
      depth.compareFunction = THREE.LessEqualCompare;
      depth.minFilter = depth.magFilter = THREE.LinearFilter;
      sh.map = new THREE.WebGLRenderTarget(size, size, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthTexture: depth });
      sh.camera.updateProjectionMatrix();
      return depth;
    };
    sunDepths = { tSunWide: { value: depthOf(sun) }, tSunNear: { value: depthOf(sunNear) } };
  }

  // ---- environment: sky without disc + snow-lit ground hemisphere -> PMREM ----
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = makeSky(skyUniforms, 0, LOOK.envAltitude);
  envSky.scale.setScalar(20);
  envScene.add(envSky);
  const groundMat = new THREE.MeshBasicMaterial({ color: 0x888888, side: THREE.BackSide });
  const ground = new THREE.Mesh(new THREE.SphereGeometry(30, 32, 8, 0, Math.PI * 2, Math.PI / 2 + 0.002, Math.PI / 2), groundMat);
  envScene.add(ground);
  function useEnv(below) {
    const e = below && state.envBelow ? state.envBelow : state.envAbove;
    state.envSide = below;
    scene.environment = e.rt.texture;
    horizonData.set(e.horizon);
    horizonTex.needsUpdate = true;
  }

  // ---- horizon colour lookup (aerial perspective) ----
  const HORIZON_N = 128;
  const horizonData = new Float32Array(HORIZON_N * 4);
  const horizonTex = new THREE.DataTexture(horizonData, HORIZON_N, 1, THREE.RGBAFormat, THREE.FloatType);
  horizonTex.wrapS = THREE.RepeatWrapping;
  horizonTex.magFilter = horizonTex.minFilter = renderer.extensions.has('OES_texture_float_linear') ? THREE.LinearFilter : THREE.NearestFilter;

  // ---- shared uniforms ----
  const atmosphereUniforms = {
    uRayleighBeta: { value: new THREE.Vector3(...LOOK.rayleighBeta) },
    uRayleighH: { value: LOOK.rayleighH },
    uMieBeta: { value: LOOK.mieBeta },
    uMieH: { value: LOOK.mieH },
    uMieH0: { value: LOOK.mieH0 },
    uAerialScale: { value: LOOK.aerialScale },
    tHorizon: { value: horizonTex },
    ...fogUniforms,
    uSunDirW: { value: null }, // = sunDirection, set below
    uCloudShade: { value: new THREE.Vector3() },
    uSeaOfMist: { value: 0 },
    tNoise: { value: null },   // = the terrain's noise texture, set below (the cloud's billows use it)
    ...sunDepths,
  };
  const placeholder = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  placeholder.needsUpdate = true;
  const terrainUniforms = {
    tTerrainShadowNear: { value: placeholder },
    tTerrainShadowFar: { value: placeholder },
    uFarBounds: { value: new THREE.Vector4(-1, -1, 1, 1) },
    uTerrainShadowOn: { value: 0 },
    uWindDir: { value: new THREE.Vector2(0.6, 0.8).normalize() }, // NW wind blowing towards SE
    uDebugView: { value: 0 },
    // snow depth: 1 = deep mid-winter, 0 = thin late-season cover; ground shows where exposure beats it
    // (default: a good winter day; the weather / snow-depth setting will drive it; ?snow= previews)
    uSnowDepth: { value: 0.8 },
    uFresh: { value: 0 }, // fresh snow (conditions.js fresh)
    uPowder: { value: 0 }, // loose powder over it (the mountain)
    uCalm: { value: 0 },  // smooth snow, wind ridges only in patches (the gully)
    tNoise: { value: makeNoiseTexture(256, 32) },
    // where 3D trees stand (xmin, zmin, xmax, zmax; empty = none) and the camera distances over
    // which the painted canopy tone comes back as the trees get too small to carry it
    uTreeRect: { value: new THREE.Vector4(0, 0, 0, 0) },
    uTreePaint: { value: new THREE.Vector2(2000, 4000) },
  };
  if (granite && stone) Object.assign(terrainUniforms, { // crags.js loadStone
    tStone: { value: stone.colour }, tStoneRelief: { value: stone.relief }, uStone: { value: new THREE.Vector3(stone.size, stone.deep, stone.wall) },
  });
  if (lake) { // { x, z, turn, long, half } as lake.js
    const a = lake.turn * Math.PI / 180;
    terrainUniforms.uLake = { value: new THREE.Vector4(lake.x, lake.z, Math.sin(a), -Math.cos(a)) };
    terrainUniforms.uLakeSize = { value: new THREE.Vector2(lake.long, lake.half) };
  }
  const snowRelief = relief ? createSnowRelief(renderer, { size: shadowMapSize && shadowMapSize < 4096 ? 512 : 1024 }) : null; // (phones: smaller)
  if (snowRelief) Object.assign(terrainUniforms, snowRelief.uniforms, { uSnowTone: { value: LOOK.relief.tone }, uSnowBite: { value: LOOK.relief.bite }, uSnowWarm: { value: new THREE.Vector3(...LOOK.relief.warm) }, uSnowCool: { value: new THREE.Vector3(...LOOK.relief.cool) }, uSnowBounce: { value: new THREE.Vector3() }, uSoftSun: { value: 0 } });

  // White balance: a 45° sun at the resort is neutral; low sun turns warm, shade stays blue.
  const T45 = transmittanceJS(LOOK.envAltitude, sunDirFromAngles(45, 180));
  const wb = T45.map((t) => T45[1] / t);
  const sunTOA = wb.map((w) => w * LOOK.sunE);

  const state = {
    weather: { cloud: 0, haze: 1, fog: 0, layer: null, exposure: 1 },
    date: null, elevation: 0, azimuth: 0, skyE: [0, 0, 0], sunE: 0,
    terrain: null, shadowRTs: null,
  };
  const sunDirection = new THREE.Vector3(0, 1, 0);
  const wideAt = new THREE.Vector3(1e9, 0, 0); // where the wide shadow map was last drawn (with the near one on)
  let wideAge = 0;                             // frames since
  atmosphereUniforms.uSunDirW.value = sunDirection;
  atmosphereUniforms.tNoise = terrainUniforms.tNoise;

  function setDate(d) {
    state.date = d;
    const moon = state.weather.moon; // by night all of this is the moon's: the sun's place, its light and the sky it makes
    const sp = moon ? { elevation: moon.up, azimuth: moon.from } : solarPosition(d, lat, lon);
    const TOA = moon ? sunTOA.map((e, i) => e * moon.light[i]) : sunTOA, skyTOA = moon ? TOA.map((e, i) => e * moon.sky[i]) : TOA;
    state.skyTOA = skyTOA;
    renderer.toneMappingExposure = (relief ? LOOK.relief.exposure : LOOK.exposure) * (moon?.exposure ?? state.weather.exposure);
    state.elevation = sp.elevation;
    state.azimuth = sp.azimuth;
    const v = sunDirFromAngles(sp.elevation, sp.azimuth);
    sunDirection.set(v.x, v.y, v.z);
    skyUniforms.uSunDir.value.copy(sunDirection);
    snowRelief?.setSun(sunDirection);
    skyUniforms.uSunE.value.set(...skyTOA);
    if (moon) {
      const at = sunDirFromAngles(moon.seen, moon.from);
      skyUniforms.uMoon.value.set(at.x, at.y, at.z, moon.size * Math.PI / 180);
      skyUniforms.uMoonFace.value.set(...moon.face).divideScalar(moon.exposure);
    } else skyUniforms.uMoon.value.w = 0;
    skyUniforms.uStars.value = moon ? moon.stars / moon.exposure : 0;

    // sunlight at the resort = TOA sun × transmittance of this model
    const T = transmittanceJS(LOOK.envAltitude, sunDirection);
    const horizonFade = THREE.MathUtils.smoothstep(sp.elevation, -0.8, 1.5);
    const gold = state.weather.mist?.gold; // (a sun as warm as a lower one's)
    const sunRGB = T.map((t, i) => t * TOA[i] * horizonFade * (gold ? gold[i] : 1));
    const m = Math.max(...sunRGB, 1e-6);
    // cloud cover: the deck takes the direct sun (and its shadows) away, and becomes the sky
    const cloud = state.weather.cloud, clear = (1 - cloud) * (1 - cloud);
    sun.color.setRGB(sunRGB[0] / m, sunRGB[1] / m, sunRGB[2] / m, THREE.LinearSRGBColorSpace);
    sun.intensity = sunRGB.every((c) => c <= 1e-6) || cloud > 0.999 ? 0 : m * clear;
    sun.shadow.intensity = (1 - cloud) * (state.weather.mist?.shadows ?? 1);
    if (sunNear) sunNear.shadow.intensity = sun.shadow.intensity;
    wideAt.set(1e9, 0, 0); // the sun moved: redraw the wide shadow map
    state.sunE = sun.intensity;
    state.sunRGB = sunRGB.map((c) => c * clear);
    if (snowRelief) terrainUniforms.uSnowTone.value = 1 + (LOOK.relief.tone - 1) * clear; // under cloud there is no sun to leave room for
    terrainUniforms.uSnowBounce?.value.set(...state.sunRGB).multiplyScalar(LOOK.relief.bounce * Math.max(0, sunDirection.y));

    // environment: sky without disc + ground hemisphere lit by sun and sky
    const E1 = skyIrradianceJS(LOOK.envAltitude, sunDirection, 0, null); // single scattering, unit sun
    const ambient = E1.map((e) => e / Math.PI);
    skyUniforms.uSkyAmbient.value.set(...ambient);
    const Eclear = skyIrradianceJS(LOOK.envAltitude, sunDirection, LOOK.multiScatter, ambient).map((e, i) => e * skyTOA[i] * (moon?.shade[i] ?? 1));
    const sinE = Math.max(0, sunDirection.y);
    // the deck (sky.glsl.js overcastSky): horizontal irradiance 2 pi Lz (1/2 + a/3) / (1 + a), a share of
    // the clear day's light
    const tint = LOOK.overcastTint, tl = lum(tint);
    const Eoc = LOOK.overcastShare * (lum(sunRGB) * sinE + lum(Eclear));
    const ocE = 2 * Math.PI * (0.5 + OVERCAST_A / 3) / (1 + OVERCAST_A); // irradiance per unit Lz
    const Lz = tint.map((t) => (t / tl) * Eoc / ocE);
    skyUniforms.uOvercastZ.value.set(...Lz);
    state.skyE = Eclear.map((e, i) => e * (1 - cloud) + ocE * Lz[i] * cloud);
    state.overcastZ = Lz;
    const W = state.weather, M = W.mist; // mist: one with its own colours (the gully), see setWeather
    const mie = LOOK.mieBeta * W.haze * (haze ? 1 + (LOOK.finish.haze - 1) * clear : 1);
    atmosphereUniforms.uMieBeta.value = mie;
    if (haze) fogUniforms.uSunHaze.value.set(...state.sunRGB.map((c, i) => c * (moon?.haze ?? LOOK.finish.sunInHaze)[i]), mie * LOOK.mieH * Math.exp(-(LOOK.envAltitude - LOOK.mieH0) / LOOK.mieH));

    // weather fog: falling snow takes the overcast horizon's light; the low cloud goes from that (its
    // base) to a sunlit top
    const ocHorizon = Lz.map((l) => l * (1 + OVERCAST_A * 0.035) / (1 + OVERCAST_A));
    fogUniforms.uFogDensity.value = W.fog;
    fogUniforms.uFogLight.value.set(...ocHorizon.map((l, i) => l * 1.05 * (M ? M.light[i] : 1)));
    fogUniforms.uFogSun.value.set(...(M ? M.sun.map((k, i) => k * state.sunRGB[i] * 0.048) : [0, 0, 0]));
    fogUniforms.uFogSunDir.value.copy(sunDirection);
    fogUniforms.uFogThin.value = M ? M.thin : 0;
    if (snowRelief) { terrainUniforms.uSnowWarm.value.set(...(M?.warm ?? LOOK.relief.warm)); terrainUniforms.uSnowCool.value.set(...(M?.cool ?? LOOK.relief.cool)); }
    if (M) state.skyE = ocHorizon.map((l, i) => Math.PI * (l * M.shade[i] + 1.333 * M.shadeSun * fogUniforms.uFogSun.value.getComponent(i))); // (the glow's mean, all round)
    if (W.layer) fogUniforms.uCloudLayer.value.set(W.layer.base, W.layer.top, W.layer.fringe, W.layer.density);
    else fogUniforms.uCloudLayer.value.set(0, 0, 0, 0);
    // (under a deck of cloud it is as grey as the rest)
    fogUniforms.uCloudTopLight.value.set(...sunRGB.map((c, i) => 0.85 * (c * clear * sinE + (Eclear[i] * (1 - cloud) + ocE * Lz[i] * cloud) / (moon?.shade[i] ?? 1)) / Math.PI * (moon?.mist[i] ?? 1)));
    fogUniforms.uCloudBaseLight.value.set(...ocHorizon.map((l) => l * 0.9));
    if (M) for (const u of [fogUniforms.uCloudTopLight, fogUniforms.uCloudBaseLight]) u.value.copy(fogUniforms.uFogLight.value); // (the mist below you and the mist round you are the same mist)

    // environment light + horizon colour (aerial perspective) for the sky we're under; with a low cloud
    // a second, overcast set for below it (update() swaps them as the camera crosses the cloud's top)
    const clearHorizon = new Float32Array(HORIZON_N * 3);
    for (let i = 0; i < HORIZON_N; i++) {
      const a = ((i + 0.5) / HORIZON_N - 0.5) * 2 * Math.PI; // atan(z, x)
      const L = skyRadianceJS(LOOK.envAltitude, { x: Math.cos(a), y: 0.035, z: Math.sin(a) }, sunDirection, LOOK.multiScatter, ambient);
      for (let k = 0; k < 3; k++) clearHorizon[i * 3 + k] = L[k] * skyTOA[k];
    }
    const g = LOOK.groundAlbedo / Math.PI;
    const envFor = (c) => {
      const cl = (1 - c) * (1 - c);
      const E = Eclear.map((e, i) => e * (1 - c) + ocE * Lz[i] * c);
      skyUniforms.uCloud.value = c;
      groundMat.color.setRGB(...[0, 1, 2].map((i) => g * (sunRGB[i] * cl * sinE + E[i]) * (M ? M.ground[i] : 1)), THREE.LinearSRGBColorSpace);
      const mistLight = fogUniforms.uFogLight.value.clone(), mistSun = fogUniforms.uFogSun.value.clone();
      if (M) { // what lights the shade isn't the mist you look at: cooler and darker, and stronger from the sun's side, so the snow keeps its shape in it
        fogUniforms.uFogLight.value.set(...ocHorizon.map((l, i) => l * M.shade[i]));
        fogUniforms.uFogSun.value.multiplyScalar(M.shadeSun);
      }
      const horizon = new Float32Array(HORIZON_N * 4);
      for (let i = 0; i < HORIZON_N; i++) {
        for (let k = 0; k < 3; k++) horizon[i * 4 + k] = clearHorizon[i * 3 + k] * (1 - c) + ocHorizon[k] * c;
        horizon[i * 4 + 3] = 1;
      }
      if (moon) skyUniforms.uSunE.value.set(...skyTOA.map((e, i) => e * moon.shade[i])); // (more of the sky in the shade than you see)
      const rt = pmrem.fromScene(envScene, 0, 0.1, 100);
      skyUniforms.uSunE.value.set(...skyTOA);
      fogUniforms.uFogLight.value.copy(mistLight); fogUniforms.uFogSun.value.copy(mistSun);
      return { rt, horizon };
    };
    state.envAbove?.rt.dispose();
    state.envBelow?.rt.dispose();
    state.envAbove = envFor(cloud);
    state.envBelow = W.layer ? envFor(1) : null;
    skyUniforms.uCloud.value = cloud;
    useEnv(false);

    renderTerrainShadows();
  }

  // ---- terrain visibility pass ----
  let shadowPass = null;
  function attachTerrain(info) {
    // info: { nearHeightTex, farHeightTex, nearBounds, nearRect, farBounds, maxHeight, nearRectSize:[w,h] }
    state.terrain = info;
    const mk = (w, h) => new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, depthBuffer: false });
    const s = LOOK.terrainShadowSize;
    state.shadowRTs = { near: mk(info.nearRectSize[0], info.nearRectSize[1]), far: mk(s, s) };
    shadowPass = {
      scene: new THREE.Scene(),
      camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1),
      material: new THREE.ShaderMaterial({
        vertexShader: fullscreenVert, fragmentShader: terrainShadowFrag,
        uniforms: {
          tNearH: { value: info.nearHeightTex }, tFarH: { value: info.farHeightTex },
          uNearBounds: { value: info.nearBounds }, uNearRect: { value: info.nearRect }, uFarBounds: { value: info.farBounds },
          uOutBounds: { value: new THREE.Vector4() }, uSunDir: { value: sunDirection }, uMaxH: { value: info.maxHeight }, uStep0: { value: 10 },
        },
        depthTest: false, depthWrite: false,
      }),
    };
    shadowPass.scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), shadowPass.material));
    terrainUniforms.tTerrainShadowNear.value = state.shadowRTs.near.texture;
    terrainUniforms.tTerrainShadowFar.value = state.shadowRTs.far.texture;
    terrainUniforms.uFarBounds.value.copy(info.farBounds);
    terrainUniforms.uTerrainShadowOn.value = 1;
    if (state.date) renderTerrainShadows();
  }
  function renderTerrainShadows() {
    if (!shadowPass) return;
    const u = shadowPass.material.uniforms;
    const prevRT = renderer.getRenderTarget();
    const prevTM = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    u.uOutBounds.value.copy(state.terrain.farBounds); u.uStep0.value = 20;
    renderer.setRenderTarget(state.shadowRTs.far); renderer.render(shadowPass.scene, shadowPass.camera);
    u.uOutBounds.value.copy(state.terrain.nearRect); u.uStep0.value = 5;
    renderer.setRenderTarget(state.shadowRTs.near); renderer.render(shadowPass.scene, shadowPass.camera);
    renderer.setRenderTarget(prevRT);
    renderer.toneMapping = prevTM;
  }

  // ---- per frame ----
  const _fwd = new THREE.Vector3(), _c = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  function update(camera, dt = 0) {
    const shade = atmosphereUniforms.uCloudShade.value;
    if (shade.x > 0) { shade.y += 5.5 * dt; shade.z += 3.0 * dt; } // m/s, the high clouds' drift
    // the canvas always has alpha (three), and the trees' cut-out pictures leave partial alpha at their
    // edges: over a black backdrop those pixels show exactly what was drawn, not the page behind (set at
    // the first frame, so the page colour still shows while loading)
    if (!state.backdrop) { renderer.domElement.style.background = '#000'; state.backdrop = true; }
    const layer = state.weather.layer;
    if (layer && (camera.position.y < layer.top) !== state.envSide) useEnv(camera.position.y < layer.top);
    sky.position.copy(camera.position);
    sky.material.uniforms.uObserverH.value = camera.position.y;
    camera.getWorldDirection(_fwd); _fwd.y = 0;
    if (_fwd.lengthSq() < 1e-6) _fwd.set(0, 0, -1);
    _fwd.normalize();
    _x.crossVectors(UP, sunDirection);
    if (_x.lengthSq() < 1e-8) _x.set(1, 0, 0);
    _x.normalize();
    _y.crossVectors(sunDirection, _x).normalize();
    aimShadow(sun, camera, S.half * 0.4, (2 * S.half) / S.mapSize);
    if (sunNear) {
      aimShadow(sunNear, camera, SN.ahead, (2 * SN.half) / sunNear.shadow.mapSize.x);
      if (++wideAge >= SN.wideEvery || wideAt.distanceTo(sun.target.position) > SN.wideJump) {
        sun.shadow.needsUpdate = true;
        wideAge = 0;
        wideAt.copy(sun.target.position);
      }
    }
  }
  // a light's shadow box: centred a little ahead of the camera, snapped to shadow texels so
  // shadow edges don't crawl as the camera moves
  function aimShadow(light, camera, ahead, texel) {
    _c.copy(camera.position).addScaledVector(_fwd, ahead);
    const ax = _c.dot(_x), ay = _c.dot(_y);
    _c.addScaledVector(_x, Math.round(ax / texel) * texel - ax).addScaledVector(_y, Math.round(ay / texel) * texel - ay);
    light.target.position.copy(_c);
    light.position.copy(_c).addScaledVector(sunDirection, S.distance);
    light.target.updateMatrixWorld();
  }

  // ---- materials ----
  const DIR_INFO_LINE = 'getDirectionalLightInfo( directionalLight, directLight );';
  function patchCommon(shader, withSnow) {
    Object.assign(shader.uniforms, atmosphereUniforms);
    let v = shader.vertexShader;
    v = v.replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;\nvarying vec3 vWorldNormal;');
    // instanced meshes (trees): include the instance transform
    const lit = shader.fragmentShader.includes('#include <envmap_physical_pars_fragment>');
    v = v.replace('#include <worldpos_vertex>', lit
      ? '#include <worldpos_vertex>\n#ifdef USE_INSTANCING\nvWorldPos = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;\nvWorldNormal = normalize( mat3( modelMatrix ) * mat3( instanceMatrix ) * objectNormal );\n#else\nvWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\nvWorldNormal = normalize( mat3( modelMatrix ) * objectNormal );\n#endif'
      : '#include <worldpos_vertex>\n#ifdef USE_INSTANCING\nvWorldPos = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;\n#else\nvWorldPos = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\n#endif');
    shader.vertexShader = v;
    let f = shader.fragmentShader;
    f = f.replace('#include <common>', '#include <common>\n' + (sunDepths ? '#define SUN_DEPTHS\n' : '') + noiseGLSL + (withSnow ? '' : 'varying vec3 vWorldPos;\n'));
    const pars = weatherFogGLSL + cloudTopGLSL + atmosphereParsGLSL;
    f = f.includes('#include <envmap_physical_pars_fragment>')
      ? f.replace('#include <envmap_physical_pars_fragment>', '#include <envmap_physical_pars_fragment>\n' + pars)
      : f.replace('#include <fog_pars_fragment>', '#include <fog_pars_fragment>\n' + pars); // unlit (lines)
    // direct sun: dimmed by the low cloud above the point (weather)
    // (materials that expand the chunk themselves, like the tree impostors, are patched in place)
    if (f.includes('#include <lights_fragment_begin>')) {
      const chunk = THREE.ShaderChunk.lights_fragment_begin;
      if (!chunk.includes(DIR_INFO_LINE)) throw new Error('look.js: three lights_fragment_begin changed; update DIR_INFO_LINE');
      f = f.replace('#include <lights_fragment_begin>', chunk);
    }
    f = f.replace(DIR_INFO_LINE, DIR_INFO_LINE + '\n\t\tdirectLight.color *= weatherSun( vWorldPos );');
    f = f.replace('#include <opaque_fragment>', 'outgoingLight = aerialPerspective( outgoingLight, vWorldPos );\n#include <opaque_fragment>');
    shader.fragmentShader = f;
  }

  /**
   * Terrain material. params: { maskTexture, pisteTexture, nearBounds: Vector4(xmin,zmin,xmax,zmax),
   * nearSize: Vector2, nearRect: Vector4, blendWidth, walls (pisteTexture tells the walls instead) }
   * also (dig.js): the same snow on something else's shape: { key, define, uniforms, vertex(shader text), fragment (GLSL) }
   */
  function snowMaterial(params, also = null) {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0 });
    const own = {
      tMask: { value: params.maskTexture },
      tPiste: { value: params.pisteTexture },
      uNearBounds: { value: params.nearBounds },
      uNearSize: { value: params.nearSize },
      uNearRect: { value: params.nearRect },
      uBlendWidth: { value: params.blendWidth },
      uWholeMask: { value: params.wholeMask ? 1 : 0 },
    };
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, own, terrainUniforms, also?.uniforms);
      if (also) shader.vertexShader = also.vertex(shader.vertexShader);
      // snow pars first, so patchCommon's noise lands above them (they use it)
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + (snowRelief ? '#define SNOW_RELIEF\n' : '') + (also ? `#define ${also.define}\n` : '') + (granite ? '#define ROCK_GRANITE\n' : '') + (granite && stone ? '#define ROCK_STONE\n' : '') + (params.walls ? '#define ROCK_WALLS\n' : '') + (lake ? '#define SNOW_LAKE\n' : '') + snowParsGLSL);
      patchCommon(shader, true);
      let f = shader.fragmentShader;
      f = f.replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>\n' + snowLightingGLSL + (also ? also.fragment : ''));
      f = f.replace('#include <normal_fragment_maps>', snowSurfaceGLSL);
      f = f.replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor *= gSpecScale;\nmaterial.specularF90 *= gSpecScale;');
      if (snowRelief) f = f.replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse += material.diffuseColor * RECIPROCAL_PI * uSnowBounce * gSnow;\nreflectedLight.indirectDiffuse *= mix( vec3( 1.0 ), vec3( 0.30, 0.42, 0.62 ), gHollow ) * clamp( 1.0 + 2.6 * gForm, 0.55, 1.6 ) * clamp( 1.0 + uSoftSun * gSide, 0.45, 1.75 );\nreflectedLight.indirectSpecular *= 1.0 - gHollow;');
      f = f.replace('#include <opaque_fragment>', 'if ( uDebugView > 0.5 ) outgoingLight = gDebug;\n#include <opaque_fragment>');
      const SHADOW_LINE = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0;';
      if (!f.includes(SHADOW_LINE)) throw new Error('look.js: three lights_fragment_begin changed; update SHADOW_LINE');
      f = f.replace(SHADOW_LINE, (
        'directLight.color *= snowCombineShadow( ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] ) : 1.0 );'));
      shader.fragmentShader = f;
    };
    mat.customProgramCacheKey = () => 'baqueira-snow-v1' + (snowRelief ? '-relief' : '') + (also ? '|' + also.key : '') + (granite ? '|granite' : '') + (granite && stone ? '|stone' : '') + (params.walls ? '|walls' : '') + (lake ? '|lake' : '');
    return mat;
  }

  /** Add the same aerial perspective and weather fog to any material (trees, rider, lifts, cables…). */
  function applyAtmosphere(material) {
    const prev = material.onBeforeCompile;
    material.onBeforeCompile = (shader, r) => { prev?.call(material, shader, r); patchCommon(shader, false); };
    const key = material.customProgramCacheKey?.() ?? '';
    material.customProgramCacheKey = () => key + '|baqueira-atm-v1';
    material.needsUpdate = true;
    return material;
  }

  function skyAt(dir) {
    const amb = skyUniforms.uSkyAmbient.value, c = state.weather.cloud, Lz = state.overcastZ;
    return skyRadianceJS(LOOK.envAltitude, dir, sunDirection, LOOK.multiScatter, [amb.x, amb.y, amb.z])
      .map((v, i) => v * state.skyTOA[i] * (1 - c) + Lz[i] * (1 + OVERCAST_A * Math.max(0, dir.y)) / (1 + OVERCAST_A) * c);
  }
  /** Run fn with no weather fog (falling snow, low cloud): the piste map shows the mountain. */
  function clearAir(fn) {
    const d = fogUniforms.uFogDensity.value, w = fogUniforms.uCloudLayer.value.w;
    fogUniforms.uFogDensity.value = 0; fogUniforms.uCloudLayer.value.w = 0;
    try { return fn(); } finally { fogUniforms.uFogDensity.value = d; fogUniforms.uCloudLayer.value.w = w; }
  }
  /** Weather (conditions.js): cloud, haze, fog, layer; mist: null, or a fog with its own colours, each [r, g, b]:
   *  { light: its colour (times the overcast horizon's), sun: how much it glows towards the sun, thin: what shows through it however far,
   *    shade: the light in the shade (times the same), shadeSun: x stronger from the sun's side, ground: the snow's light from below,
   *  streaks: thin high clouds in a clear sky, 0..1; shade: how dark their shade lies on the mountain, 0..1, in patches that drift.
   *    shadows: how dark the trees' shadows lie (the mountain's own shade isn't touched); gold: the sun's own colour, times this; warm, cool: LOOK.relief's };
   *  under cloud: deck: 0..1, how much of its shape the cloud shows; side: how much more light comes from the hidden sun's side, so the ground can be read;
   *  exposure: how bright the whole picture is, times this;
   *  moon: null, or a night under a full moon (night.js says what's in it). Rebuilds the light for the current hour. */
  function setWeather(w) {
    state.weather = { cloud: w.cloud ?? 0, haze: w.haze ?? 1, fog: w.fog ?? 0, layer: w.layer ?? null, mist: w.mist ?? null, moon: w.moon ?? null, exposure: w.exposure ?? 1 };
    skyUniforms.uHighCloud.value = w.streaks ?? 0;
    skyUniforms.uDeck.value = w.deck ?? 0;
    if (snowRelief) terrainUniforms.uSoftSun.value = w.side ?? 0;
    atmosphereUniforms.uCloudShade.value.x = w.shade ?? 0;
    atmosphereUniforms.uSeaOfMist.value = w.layer?.sea ? 1 : 0;
    if (state.date) setDate(state.date);
  }
  function info() {
    const moon = state.weather.moon, loose = (c) => (moon ? c.map((v, i) => v * moon.loose[i]) : c); // (the snow that flies, as blue as the snow that lies)
    const away = { x: -sunDirection.x, y: 0.02, z: -sunDirection.z };
    return {
      skyHorizonAway: skyAt(away), skyZenith: skyAt({ x: 0, y: 1, z: 0 }),
      snowSunlitFlat: lum(state.sunRGB) * Math.max(0, sunDirection.y) * 0.86 / Math.PI,
      elevation: state.elevation, azimuth: state.azimuth,
      sunIntensity: state.sunE, skyIrradiance: loose(state.skyE),
      sunToSky: (lum(state.sunRGB) * Math.max(0, sunDirection.y)) / Math.max(1e-6, lum(state.skyE)),
      sunRGB: loose(state.sunRGB),
    };
  }

  setDate(date ?? zonedTime(2027, 2, 15, 11, 30, tz));

  return {
    setDate, setWeather, clearAir, sunDirection, update, snowMaterial, applyAtmosphere, attachTerrain, info,
    /** trees.js: rect {xmin,xmax,zmin,zmax} where 3D trees stand, or null. */
    setTreeArea(r) { terrainUniforms.uTreeRect.value.set(r ? r.xmin : 0, r ? r.zmin : 0, r ? r.xmax : 0, r ? r.zmax : 0); },
    sun, sunNear, sky, tune: LOOK, atmosphereUniforms, terrainUniforms,
    /** how much sun there is where the camera is: 1 a clear sky .. 0 under cloud */
    get sunShare() { return state.weather.layer && state.envSide ? 0 : 1 - state.weather.cloud; },
    /** for other things made of snow, to match the terrain's (null without the relief): uniforms and GLSL snowSun(facing). */
    snowLike: snowRelief ? { glsl: snowSunGLSL, uniforms: Object.fromEntries(['uSnowTone', 'uSnowBite', 'uSnowWarm', 'uSnowCool'].map((k) => [k, terrainUniforms[k]])) } : null,
    stone: !!(granite && stone), // its rocks are a picture of stone (terrain.js: then the walls are told from the snow)
    floatLinear: renderer.extensions.has('OES_texture_float_linear'),
    get date() { return state.date; },
    get sunElevation() { return state.elevation; },
    get sunAzimuth() { return state.azimuth; },
    get timeZone() { return tz; },
  };
}

// Tileable 2D gradient noise (noise.js, shared with forest.js) baked into an RGBA16F texture:
// value, d/dx, d/dy per unit of noise space. Procedural, built at startup.
function makeNoiseTexture(size, cells) {
  const f = makeNoiseField(size, cells);
  const data = new Uint16Array(size * size * 4), h = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = h(f.value[i]); data[i * 4 + 1] = h(f.dx[i]); data[i * 4 + 2] = h(f.dy[i]); data[i * 4 + 3] = h(1);
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

// AgX with a "look": an ASC-CDL power/saturation applied in AgX's log-encoded space, the
// mechanism Blender uses for its AgX looks. Keeps AgX's highlight handling (snow keeps its
// detail, hues don't skew towards cyan/yellow when bright) with natural contrast.
function installAgxLook({ power, saturation, slope = 1 }) {
  const chunk = THREE.ShaderChunk.tonemapping_pars_fragment;
  const CUSTOM = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
  const CURVE = 'color = agxDefaultContrastApprox( color );';
  if (!chunk.includes(CUSTOM)) return; // already installed
  const start = chunk.indexOf('vec3 AgXToneMapping( vec3 color ) {');
  const end = chunk.indexOf('}', chunk.indexOf('return color;', start)) + 1;
  let agx = chunk.slice(start, end).replace('vec3 AgXToneMapping(', 'vec3 CustomToneMapping(');
  if (!agx.includes(CURVE)) throw new Error('look.js: three AgX chunk changed');
  agx = agx.replace(CURVE, CURVE + `
	color = pow( max( color * ${slope.toFixed(4)}, 0.0 ), vec3( ${power.toFixed(4)} ) );
	float agxLuma = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
	color = agxLuma + ${saturation.toFixed(4)} * ( color - agxLuma );`);
  THREE.ShaderChunk.tonemapping_pars_fragment = chunk.replace(CUSTOM, agx);
}

// The near shadow map (createLook nearShadow). Every material that takes the sun's shadow gets it: three's
// getShadow, asked for the sun's wide map, answers with the near one where that covers (a soft change over the
// outer tenth of its box), and only the first light, the sun, shines. A material through patchCommon has both maps' depths
// (SUN_DEPTHS) and looks them up the quick way.
// The terrain isn't in the near map (terrain.js): so sharp, the shade on a slope the sun just grazes would show the
// mesh's own triangles. There the snow takes its hillside shade from the terrain's sun visibility, which is smooth
// (SMOOTH_HILLSHADE, shaders/snow.glsl.js), and everything else from the wide map, whose bias is too big for a rider to shade itself.
function installNearShadow() {
  const C = THREE.ShaderChunk, GET = 'float getShadow( sampler2D', LOOP = 'i < NUM_DIR_LIGHTS;';
  if (C.shadowmap_pars_fragment.includes('getShadowMap(')) return; // already installed
  if (!C.shadowmap_pars_fragment.includes(GET) || !C.lights_fragment_begin.includes(LOOP)) throw new Error('look.js: three shadow chunks changed; update installNearShadow');
  C.lights_fragment_begin = C.lights_fragment_begin.replace(LOOP, 'i < 1;');
  C.shadowmap_pars_fragment = C.shadowmap_pars_fragment.replace(GET, 'float getShadowMap( sampler2D') + /* glsl */`
#ifdef USE_SHADOWMAP
#if defined( SUN_DEPTHS ) && NUM_DIR_LIGHT_SHADOWS > 1
uniform highp sampler2DShadow tSunWide, tSunNear;
// three's soft edge (3 x 3 points of the map, blended) from 4 looks instead of 16: the chip compares and blends 2 x 2 points in each
float sunSoft( highp sampler2DShadow depths, vec2 size, float intensity, float bias, vec4 coord ) {
	vec3 p = coord.xyz / coord.w;
	p.z += bias;
	if ( min( p.x, p.y ) < 0.0 || max( max( p.x, p.y ), p.z ) > 1.0 ) return 1.0;
	vec2 at = p.xy * size + 0.5, f = fract( at ), n = at - f, w0 = 2.0 - f, w1 = 1.0 + f;
	vec2 a = ( n - 1.5 + 1.0 / w0 ) / size, b = ( n + 0.5 + f / w1 ) / size;
	float lit = w0.y * ( w0.x * textureLod( depths, vec3( a, p.z ), 0.0 ) + w1.x * textureLod( depths, vec3( b.x, a.y, p.z ), 0.0 ) )
		+ w1.y * ( w0.x * textureLod( depths, vec3( a.x, b.y, p.z ), 0.0 ) + w1.x * textureLod( depths, vec3( b, p.z ), 0.0 ) );
	return mix( 1.0, lit / 9.0, intensity );
}
#define SUN_WIDE( map, size, intensity, bias, radius, coord ) sunSoft( tSunWide, size, intensity, bias, coord )
#define SUN_NEAR( map, size, intensity, bias, radius, coord ) sunSoft( tSunNear, size, intensity, bias, coord )
#else
#define SUN_WIDE getShadowMap
#define SUN_NEAR getShadowMap
#endif
float getShadow( sampler2D wideMap, vec2 size, float intensity, float bias, float radius, vec4 coord ) {
	float near = 0.0, shadow = 1.0;
	#if NUM_DIR_LIGHT_SHADOWS > 1
		vec2 inside = min( vDirectionalShadowCoord[ 1 ].xy, 1.0 - vDirectionalShadowCoord[ 1 ].xy );
		near = smoothstep( 0.0, 0.1, min( inside.x, inside.y ) );
		if ( near > 0.0 ) {
			DirectionalLightShadow n = directionalLightShadows[ 1 ];
			shadow = SUN_NEAR( directionalShadowMap[ 1 ], n.shadowMapSize, n.shadowIntensity, n.shadowBias, n.shadowRadius, vDirectionalShadowCoord[ 1 ] );
		}
	#endif
	#ifdef SMOOTH_HILLSHADE
		shadow *= mix( 1.0, gTerrainShadow, intensity );
		if ( near == 1.0 ) return shadow;
	#endif
	float wide = SUN_WIDE( wideMap, size, intensity, bias, radius, coord );
	#ifndef SMOOTH_HILLSHADE
		shadow = min( shadow, wide );
	#endif
	return mix( wide, shadow, near );
}
#endif
`;
}

function makeSky(sharedUniforms, disc, observerH) {
  const material = new THREE.ShaderMaterial({
    name: 'AtmosphereSky',
    uniforms: { ...sharedUniforms, uDisc: { value: disc }, uObserverH: { value: observerH } },
    vertexShader: skyVertGLSL,
    fragmentShader: skyFragGLSL,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const sky = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
  sky.name = 'sky';
  return sky;
}
