// GLSL chunks for the terrain look, injected into MeshStandardMaterial via
// onBeforeCompile (see look.js). Everything is procedural: no texture files.
//
// World frame: x = east, y = up, z = south (metres).

// ---------------------------------------------------------------------------
// Noise. Integer hash (pcg) so it stays clean at large world coordinates.
// noised(): 2D gradient noise returning (value, d/dx, d/dy) analytically, so detail
// normals cost one evaluation per octave instead of three.
export const noiseGLSL = /* glsl */`
uint pcgHash(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
uint hashCell(vec2 cell) {
  ivec2 q = ivec2(floor(cell)) + ivec2(4194304);
  return pcgHash(uint(q.x) ^ pcgHash(uint(q.y)));
}
float hash12(vec2 cell) { return float(hashCell(cell)) * (1.0 / 4294967295.0); }
vec2 hash22(vec2 cell) {
  uint h = hashCell(cell);
  uint h2 = pcgHash(h);
  return vec2(float(h), float(h2)) * (2.0 / 4294967295.0) - 1.0;
}
vec3 hash32(vec2 cell) {
  uint h = hashCell(cell), h2 = pcgHash(h), h3 = pcgHash(h2);
  return vec3(float(h), float(h2), float(h3)) * (1.0 / 4294967295.0);
}
vec3 noised(vec2 p) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  vec2 ga = hash22(i), gb = hash22(i + vec2(1.0, 0.0));
  vec2 gc = hash22(i + vec2(0.0, 1.0)), gd = hash22(i + vec2(1.0, 1.0));
  float va = dot(ga, f), vb = dot(gb, f - vec2(1.0, 0.0));
  float vc = dot(gc, f - vec2(0.0, 1.0)), vd = dot(gd, f - vec2(1.0, 1.0));
  float k = va - vb - vc + vd;
  float v = va + u.x * (vb - va) + u.y * (vc - va) + u.x * u.y * k;
  vec2 d = ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd)
         + du * (u.yx * k + vec2(vb, vc) - va);
  return vec3(v, d);
}
float vnoise(vec2 p) { return noised(p).x; }
uniform sampler2D tNoise;       // tileable gradient noise, 32 cells per tile: (value, d/dx, d/dy) (look.js)
// Texture-backed gradient noise: same signal as noised() but one bilinear fetch instead of
// four integer hashes. The tile repeats every 32 cells; octaves use different scales and
// rotations, so the repeat never lines up.
vec3 tnoised(vec2 p) { return textureLod(tNoise, p * (1.0 / 32.0), 0.0).xyz; }
float tvnoise(vec2 p) { return textureLod(tNoise, p * (1.0 / 32.0), 0.0).x; }
// Octave fade: keep a wavelength only while it spans > ~3 pixels (no shimmering).
float octaveFade(float wavelength, float pix) { return smoothstep(3.0, 9.0, wavelength / max(pix, 1e-5)); }
`;

// ---------------------------------------------------------------------------
// Aerial perspective: height-dependent Rayleigh + low haze layer (Mie), integrated
// analytically along the view ray. Asymptotic in-scatter colour = the sky itself at the
// horizon in that direction (sampled from the PMREM environment of the sky), so distant
// ridges fade exactly into the sky behind them.
export const atmosphereParsGLSL = /* glsl */`
uniform vec3 uRayleighBeta;  // 1/m at sea level, per channel
uniform float uRayleighH;    // scale height (m)
uniform float uMieBeta;      // 1/m at uMieH0
uniform float uMieH;         // haze scale height (m)
uniform float uMieH0;        // reference altitude of the haze (valley floor, m)
uniform float uAerialScale;  // overall tuning multiplier
uniform sampler2D tHorizon;  // sky radiance just above the horizon vs azimuth (from look.js, same model as the sky)

float atmOpticalDepth(float H, float h0, float hc, float hf, float d) {
  float k = (hf - hc) / H;
  float f = abs(k) < 1e-3 ? 1.0 - 0.5 * k : (1.0 - exp(-k)) / k;
  return d * exp(-(hc - h0) / H) * f;
}
vec3 atmSkyAt(vec3 dir) {
  float u = atan(dir.z, dir.x) * 0.15915494 + 0.5;
  return textureLod(tHorizon, vec2(u, 0.5), 0.0).rgb;
}
vec3 aerialPerspective(vec3 color, vec3 wp) {
  vec3 v = wp - cameraPosition;
  float d = length(v);
  if (d < 0.5) return color;
  if (d >= 1.0) {
    float tR = atmOpticalDepth(uRayleighH, 0.0, cameraPosition.y, wp.y, d);
    float tM = atmOpticalDepth(uMieH, uMieH0, cameraPosition.y, wp.y, d);
    vec3 T = exp(-(uRayleighBeta * tR + uMieBeta * tM) * uAerialScale);
    color = color * T + atmSkyAt(v / d) * (1.0 - T) + sunHaze(dot(v / d, uSunDirW), 1.0 - exp(-uMieBeta * tM * uAerialScale));
  }
  vec3 rd = v / d;
  if (uCloudLayer.w <= 0.0 && uFogDensity <= 0.0) return color; // clear air
  if (uCloudLayer.w <= 0.0) return weatherFog(color, cameraPosition, rd, d, 0.0, 1.0);
  float top, shade = 1.0;
  if (cameraPosition.y > uCloudLayer.y + CLOUD_BILLOW && rd.y < -1e-3) {
    // looking down onto the cloud: its billowed top where the ray meets it, lit by the sun where it
    // faces it (the finest billows only within ~1.5 km)
    float reach = (uCloudLayer.y - cameraPosition.y) / rd.y;
    if (uSeaOfMist > 0.0) reach = min(reach, d); // (what stands before it meets the mist where it stands, not far behind)
    vec2 e = cameraPosition.xz + rd.xz * reach;
    vec3 b = cloudTopShape(e, distance(e, cameraPosition.xz) < 1500.0);
    top = uCloudLayer.y + b.x;
    vec3 n = normalize(vec3(-b.y, 1.0, -b.z));
    shade = clamp(0.6 + 0.4 * dot(n, uSunDirW) / max(uSunDirW.y, 0.25), 0.55, 1.2);
    if (uSeaOfMist > 0.0) shade = mix(1.0, shade, smoothstep(CLOUD_BILLOW, CLOUD_BILLOW + 90.0, cameraPosition.y - uCloudLayer.y)); // (calmer as you come down to it: lower than that it is one even light)
  } else {
    top = cloudTopHere();
  }
  return weatherFog(color, cameraPosition, rd, d, top, shade);
}
`;

// ---------------------------------------------------------------------------
// Weather fog (look.js setWeather): falling snow everywhere (uFogDensity) and a low cloud sitting on the
// mountain (uCloudLayer: a dense core between base and top, a thin fringe above). Analytic: the length
// of the view ray inside the layer. The cloud's light goes from its shaded base to its sunlit top, taken
// where the ray enters it. Shared by every material (aerialPerspective) and the sky.
export const weatherFogGLSL = /* glsl */`
uniform float uFogDensity;     // 1/m, falling snow
uniform vec3 uFogLight;        // its in-scatter radiance
uniform vec3 uFogSun, uFogSunDir; // ...and more of it towards the sun (0: the same all round)
uniform float uFogThin;        // what shows through it however far (0: nothing): far mountains stay as a pale shape
uniform vec4 uCloudLayer;      // base, top, fringe (m), density (1/m); density 0 = no layer
uniform vec3 uCloudTopLight;   // radiance of the sunlit top of the cloud
uniform vec3 uCloudBaseLight;  // radiance of its shaded base (and of the overcast below it)
uniform vec4 uSunHaze;         // the sun's light caught in the haze (0 without the finish), and how much haze is straight up
// haze throws light mostly onwards: it glows towards the sun (a broad glow, a tighter one in it), hardly at all away from it
vec3 sunHaze(float mu, float haze) {
  float wide = 0.75 / pow(1.25 - mu, 1.5), tight = 0.36 / pow(1.64 - 1.6 * mu, 1.5);
  return uSunHaze.rgb * (0.0637 * wide + 0.0159 * tight) * haze;
}
const float CLOUD_FRINGE = 0.12; // fringe density, share of the core's
// length of the ray (from height y0, rising dy per metre) within heights a..b over its first d metres
float slabLen(float y0, float dy, float d, float a, float b) {
  if (abs(dy) < 1e-5) return (y0 > a && y0 < b) ? d : 0.0;
  float t0 = (a - y0) / dy, t1 = (b - y0) / dy;
  return clamp(max(t0, t1), 0.0, d) - clamp(min(t0, t1), 0.0, d);
}
vec3 weatherFog(vec3 color, vec3 ro, vec3 rd, float d, float top, float topShade) {
  float tau = uFogDensity * d;
  vec3 glow = uFogSun / pow(1.25 - dot(rd, uFogSunDir), 1.5), light = uFogLight + glow;
  if (uCloudLayer.w > 0.0) {
    float base = uCloudLayer.x, fr = uCloudLayer.z;
    float tc = uCloudLayer.w * (slabLen(ro.y, rd.y, d, base, top) + CLOUD_FRINGE * slabLen(ro.y, rd.y, d, top, top + fr));
    vec3 cl = mix(uCloudBaseLight, uCloudTopLight * topShade, smoothstep(base, top + fr, clamp(ro.y, base, top + fr))) + glow;
    light = (tau * light + tc * cl) / max(tau + tc, 1e-6);
    tau += tc;
  }
  float T = mix(exp(-tau), 1.0, uFogThin);
  // (deep in the cloud only its light: a stray non-finite colour, e.g. a tree picture's edge, times 0 is NaN)
  return T < 1e-4 ? light : color * T + light * (1.0 - T);
}
`;

// Varying top of the low cloud (needs noiseGLSL and vWorldPos); the sky uses the plain top.
export const cloudTopGLSL = /* glsl */`
// the billowed top: height above uCloudLayer.y (m) and its slope (d/dx, d/dz); fine: add the small billows
uniform float uSeaOfMist;           // 1: the low cloud lies in the valleys far below you, a calm sea of it
const float CLOUD_BILLOW = 100.0; // the top stays within this of uCloudLayer.y
vec3 cloudTopShape(vec2 xz, bool fine) {
  if (uSeaOfMist > 0.0) { // seen from high over it, out to the horizon: long soft swells, the smaller ones only where they're big enough to see
    float far = distance(xz, cameraPosition.xz), k1 = 1.0 - smoothstep(9000.0, 26000.0, far), k2 = 1.0 - smoothstep(2500.0, 9000.0, far);
    // (from low over it a pixel spans so much of it far out that a swell would show as streaks: each only while it is wider than that)
    float span = 0.0009 * far * far / max(cameraPosition.y - uCloudLayer.y, 1.0), k0 = 1.0 - smoothstep(1000.0, 2600.0, span);
    k1 *= 1.0 - smoothstep(360.0, 900.0, span); k2 *= 1.0 - smoothstep(124.0, 310.0, span);
    vec3 s = tnoised(xz / 2600.0 + 1.7) * k0, t = tnoised(xz / 900.0 + 6.3), u = tnoised(xz / 310.0 + 2.9);
    return vec3(62.0 * s.x + 26.0 * t.x * k1 + 8.0 * u.x * k2, 62.0 / 2600.0 * s.yz + 26.0 / 900.0 * t.yz * k1 + 8.0 / 310.0 * u.yz * k2) * vec3(1.0, 3.2, 3.2);
  }
  vec3 a = tnoised(xz / 420.0 + 3.7), b = tnoised(xz / 110.0 + 9.1);
  vec3 r = vec3(70.0 * a.x + 22.0 * b.x, 70.0 / 420.0 * a.yz + 22.0 / 110.0 * b.yz);
  if (fine) { vec3 c = tnoised(xz / 38.0 + 1.3); r += vec3(6.0 * c.x, 6.0 / 38.0 * c.yz); }
  return r;
}
// the top over a point (the two broad octaves: the fine one only shows seen from above), once per pixel
float gCloudTop = 0.0;
bool gCloudTopSet = false;
float cloudTopHere() {
  if (!gCloudTopSet) {
    vec2 xz = vWorldPos.xz;
    gCloudTop = uCloudLayer.y + (uSeaOfMist > 0.0 ? 62.0 * tvnoise(xz / 2600.0 + 1.7) + 26.0 * tvnoise(xz / 900.0 + 6.3) : 70.0 * tvnoise(xz / 420.0 + 3.7) + 22.0 * tvnoise(xz / 110.0 + 9.1));
    gCloudTopSet = true;
  }
  return gCloudTop;
}
// sunlight left after crossing the cloud above a point (1 = clear)
uniform vec3 uSunDirW;
uniform vec3 uCloudShade; // small clouds high over it, their shade drifting across the mountain: how dark (0: none), and how far they've drifted (x, z, m)
float cloudShade(vec3 wp) {
  if (uCloudShade.x <= 0.0) return 1.0;
  vec2 p = wp.xz + uSunDirW.xz / max(uSunDirW.y, 0.1) * (3900.0 - wp.y) - uCloudShade.yz;
  return 1.0 - uCloudShade.x * smoothstep(0.0, 0.34, tvnoise(p / 520.0 + 2.9) + 0.42 * tvnoise(p / 170.0 + 8.3) - 0.06);
}
float weatherSun(vec3 wp) {
  if (uCloudLayer.w <= 0.0) return cloudShade(wp);
  float fr = uCloudLayer.z;
  if (wp.y > uCloudLayer.y + CLOUD_BILLOW + fr) return cloudShade(wp);     // well above it
  // well below it: deep in shade whatever the billows do
  float top = wp.y < uCloudLayer.y - CLOUD_BILLOW - 200.0 ? uCloudLayer.y : cloudTopHere();
  float core = max(top - max(wp.y, uCloudLayer.x), 0.0);
  float fringe = clamp(top + fr - max(wp.y, top), 0.0, fr);
  return cloudShade(wp) * exp(-uCloudLayer.w * (core + CLOUD_FRINGE * fringe) / max(uSunDirW.y, 0.05)); // (theirs goes on down to the mist, or it would end in a line)
}
`;

// ---------------------------------------------------------------------------
// Uniforms/varyings/functions of the snow surface (fragment, before lighting).
// (SNOW_RELIEF) how the sun shows on snow: its bumps told apart more than on plain matt snow, warm where they face
// it, cool where they hardly do. Each bump against the slope it lies on (as the eye adapts), so a whole hillside
// leaning away from the sun is darker but not gloomy. The terrain's, and for what must match it: the board's channel, crumbs
export const snowSunGLSL = /* glsl */`
uniform float uSnowTone;        // how white the snow is, against a fresh field's
uniform float uSnowBite;        // how much more the sun shows its slopes
uniform vec3 uSnowWarm, uSnowCool;
uniform float uSoftSun;         // under cloud: how much more light comes from the hidden sun's side (0: from all round), so the humps can be read
vec3 snowSun(float facing, float slope) { // this bit of snow, and the slope it's on: 0 edge-on .. 1 straight at the sun
  slope = max(slope, 0.08);
  return mix(uSnowCool, uSnowWarm, smoothstep(0.12, 0.62, facing)) * 1.46
    * pow(max(facing, 0.02) / slope, uSnowBite) * pow(slope / 0.54, slope < 0.54 ? 0.05 : 0.9);
}
`;

export const snowParsGLSL = /* glsl */`
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
uniform sampler2D tMask;        // near grid: R piste, G forest, B rock
uniform sampler2D tPiste;       // near grid, R32F: signed lateral offset from piste centreline (m); with ROCK_WALLS 1 in the cells of a wall instead
uniform vec4 uNearBounds;       // near data bounds: xmin, zmin, xmax, zmax
uniform vec2 uNearSize;         // near grid size (texels)
uniform vec4 uNearRect;         // near rectangle (where near data is used): xmin, zmin, xmax, zmax
uniform float uBlendWidth;
uniform float uWholeMask;        // 1: the package's masks count over the whole near rectangle (resort.json masks.whole); 0: they fade out over a wide band
uniform sampler2D tTerrainShadowNear; // sun visibility over the near rectangle
uniform sampler2D tTerrainShadowFar;  // sun visibility over the far bounds
uniform vec4 uFarBounds;
uniform float uTerrainShadowOn;
uniform vec2 uWindDir;          // unit, direction the wind blows towards (xz)

// Globals filled in main() and read by the lighting functions.
float gWrap = 0.0;
float gSpecScale = 1.0;   // forest canopies and rock: little specular sheen
float gDirectScale = 1.0; // canopy self-shadowing: tree crowns shade each other
float gGlint = 0.0;
vec3 gGlintN = vec3(0.0, 0.0, 1.0);
float gSunOver = 1.0;     // sun left between the snow's own ridges and lumps (SNOW_RELIEF)
float gSnow = 0.0;        // 1 snow .. 0 rock, trees, grass
float gSunSlope = 0.5;    // how much the slope itself faces the sun, without its bumps
float gHollow = 0.0;      // 0 open .. 1 deep in a hollow: less sky reaches it, and bluer
float gTerrainShadow = 1.0;
#define SMOOTH_HILLSHADE // the near shadow map leaves the hillside's shade to gTerrainShadow (look.js installNearShadow)
float gShadowMapW = 1.0;
uniform vec4 uTreeRect;         // where 3D trees stand (trees.js): xmin, zmin, xmax, zmax
uniform vec2 uTreePaint;        // camera distance range over which the painted canopy returns
uniform float uDebugView;       // 0 off, 1 albedo, 2 masks (r piste, g forest, b rock), 3 detail normal, 4 exposure
uniform float uSnowDepth;       // 1 deep mid-winter .. 0 thin cover (look.js); default 0.8
uniform float uCalm;            // 1: smooth snow, the wind's ridges only in patches here and there; 0: ridges wherever the wind reaches
uniform float uFresh;           // fresh snow over everything, pistes too (0 none .. 1 a night's snowfall)
uniform float uPowder;          // loose powder on top of it all: it fills the crust's grain and ripples (0 none, 1 some 5 cm, 1.6 some 8)
vec3 gDebug = vec3(0.0);

float nearBlend(vec2 xz) {
  vec4 e = vec4(xz.x - uNearRect.x, uNearRect.z - xz.x, xz.y - uNearRect.y, uNearRect.w - xz.y);
  float d = min(min(e.x, e.y), min(e.z, e.w));
  return d <= 0.0 ? 0.0 : smoothstep(0.0, uBlendWidth, d);
}
float nearBlendW(vec2 xz, float width) {
  vec4 e = vec4(xz.x - uNearRect.x, uNearRect.z - xz.x, xz.y - uNearRect.y, uNearRect.w - xz.y);
  return clamp(min(min(e.x, e.y), min(e.z, e.w)) / width, 0.0, 1.0);
}
vec2 nearUV(vec2 xz) { return (xz - uNearBounds.xy) / (uNearBounds.zw - uNearBounds.xy); }

// Lateral offset t (m) from the piste centreline, bilinear by hand (R32F, nearest),
// plus its gradient in world xz (unit-ish vector pointing across the piste).
float pisteOffset(vec2 xz, out vec2 grad) {
  vec2 f = nearUV(xz) * uNearSize - 0.5;
  f = clamp(f, vec2(0.0), uNearSize - 1.001);
  ivec2 i = ivec2(floor(f));
  vec2 t = f - vec2(i);
  float a = texelFetch(tPiste, i, 0).r;
  float b = texelFetch(tPiste, i + ivec2(1, 0), 0).r;
  float c = texelFetch(tPiste, i + ivec2(0, 1), 0).r;
  float d = texelFetch(tPiste, i + ivec2(1, 1), 0).r;
  vec2 cell = (uNearBounds.zw - uNearBounds.xy) / uNearSize;
  grad = vec2(mix(b - a, d - c, t.y) / cell.x, mix(c - a, d - b, t.x) / cell.y);
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}

float terrainShadowAt(vec2 xz) {
  if (uTerrainShadowOn < 0.5) return 1.0;
  vec2 uvN = (xz - uNearRect.xy) / (uNearRect.zw - uNearRect.xy);
  if (all(greaterThan(uvN, vec2(0.0))) && all(lessThan(uvN, vec2(1.0)))) return texture(tTerrainShadowNear, uvN).r;
  return texture(tTerrainShadowFar, (xz - uFarBounds.xy) / (uFarBounds.zw - uFarBounds.xy)).r;
}

float snowCombineShadow(float shadowMap) {
  return mix(gTerrainShadow, shadowMap, gShadowMapW);
}

// Anisotropic fBm with analytic gradient: along = world xz turned to the wind, stretched along it.
// Adds an octave's gradient of height (dh/dx, dh/dz) in world units: wavelength (m), amplitude (m), stretch.
void windOctave(vec2 along, float pix, float lambda, float height, float stretch, float shift, inout vec2 g) {
  float fade = octaveFade(lambda / stretch, pix);
  if (fade <= 0.0) return;
  vec3 n = tnoised(vec2(along.x / stretch, along.y) / lambda + shift);
  g += (n.y * uWindDir / stretch + n.z * vec2(-uWindDir.y, uWindDir.x)) * (height * fade / lambda);
}
// (the octaves are written out: read from an array in a loop they cost the graphics chip 15 % of the whole frame)
vec2 windSculpt(vec2 xz, float pix, float amp) {
  vec2 g = vec2(0.0), along = vec2(dot(xz, uWindDir), dot(xz, vec2(-uWindDir.y, uWindDir.x)));
  windOctave(along, pix, 70.0, 1.1, 1.4, 0.0, g);
  windOctave(along, pix, 23.0, 0.50, 1.6, 17.3, g);
#ifdef SNOW_RELIEF
  if (uCalm > 0.0) { // soft forms, some 20 and 8 m long along the wind: what speed is read from
    windOctave(along, pix, 8.0, 0.46 * uCalm, 3.2, 27.1, g);
    windOctave(along, pix, 2.6, 0.095 * uCalm, 4.5, 41.7, g);
  }
#endif
#ifndef SNOW_RELIEF
  windOctave(along, pix, 5.5, 0.085, 2.6, 34.6, g);
  windOctave(along, pix, 1.4, 0.016, 2.0, 51.9, g);
  windOctave(along, pix, 0.33, 0.0035, 1.3, 69.2, g);
  windOctave(along, pix, 0.075, 0.0007, 1.0, 86.5, g);
#endif
  return g * amp;
}

#ifdef SNOW_RELIEF
// the snow's own relief (snow-relief.js): slope x, z; how high the snow towards the sun stands; how deep in a hollow
uniform sampler2D tReliefWide;  // 48 m a side: wind-cut ridges, drifts, lumps
uniform sampler2D tReliefFine;  // 6 m a side: ripples, crust, crumbs
${snowSunGLSL}
float gForm = 0.0;
float gSide = 0.0;
uniform vec3 uSnowBounce;       // sunlight from the snow all round, back into the shade
// the tile laid at two of many places, one fading into the other (pick, 0..1, wanders slowly): no visible repeat.
// Only moved, never turned: what each point knows about the sun holds for one direction
vec4 reliefAt(sampler2D tile, vec2 uv, vec2 dx, vec2 dy, float pick) {
  float k = pick * 9.0, i = floor(k);
  vec2 a = fract(sin(vec2(3.0, 7.0) * i) * 43.7), b = fract(sin(vec2(3.0, 7.0) * (i + 1.0)) * 43.7);
  float t = smoothstep(0.35, 0.65, k - i);
  if (t <= 0.0) return textureGrad(tile, uv + a, dx, dy);
  if (t >= 1.0) return textureGrad(tile, uv + b, dx, dy);
  return mix(textureGrad(tile, uv + a, dx, dy), textureGrad(tile, uv + b, dx, dy), t);
}
#endif

// Rock relief on a plane: big blocks, then ridged cracks and grain. Each octave turned a different way (and
// the caller warps the coordinates), so the noise texture's tiling never shows as repeated ('stamped') patches.
vec2 rockDetail(vec2 xz, float pix, out float hval) {
  vec2 g = vec2(0.0); hval = 0.0;
  float lambda = 16.0, a = 1.6;
  mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  mat2 rot = mat2(1.0);
  for (int k = 0; k < 5; k++) {
    float fade = octaveFade(lambda, pix);
    if (fade <= 0.0) break;
    vec2 q = rot * xz;
    vec3 n = tnoised(q / lambda + float(k) * 7.1);
    // ridged: 1 - |n| gives sharp crests (cracks between blocks)
    float s = n.x < 0.0 ? -1.0 : 1.0;
    hval += (1.0 - abs(n.x)) * a * fade;
    g += -s * (transpose(rot) * n.yz) / lambda * a * fade;
    lambda *= 0.45; a *= 0.42;
    rot = turn * rot;
  }
  return g;
}
#ifdef ROCK_GRANITE
// granite close to: flat as the joint it broke along, its grain, thin cracks (mostly up and down), scales broken off
float gCrack = 0.0;
#ifdef SNOW_LAKE
// a frozen lake (look.js, lake): bare ice where the wind has swept the snow off it, in long streaks, more of it out in the middle
uniform vec4 uLake;      // its middle (x, z), its long side (unit, x, z)
uniform vec2 uLakeSize;  // half its length and width (m)
float lakeIce(vec2 p, float pix) {
  vec2 q = p - uLake.xy;
  float r = length(vec2(dot(q, uLake.zw) / uLakeSize.x, (q.x * uLake.w - q.y * uLake.z) / uLakeSize.y));
  if (r > 1.05) return 0.0;
  vec2 a = uWindDir, b = vec2(-a.y, a.x), w = vec2(dot(p, a), dot(p, b));
  float n = 0.62 * tvnoise(w / vec2(46.0, 15.0) + 2.3) + 0.30 * tvnoise(w / vec2(15.0, 4.2) + 7.7) + 0.16 * tvnoise(w / vec2(4.5, 0.9) + 1.1);
  float edge = max(0.05, 0.5 * pix);
  return smoothstep(-edge, edge, n + 0.56 - 0.30 * uPowder - 0.90 * smoothstep(0.45, 1.0, r));
}
#endif
vec2 cragDetail(vec2 p, float pix, out float hval) {
  vec2 g = vec2(0.0);
  vec3 n = tnoised(p / 4.7 + 3.3), m = tnoised(mat2(0.8, 0.6, -0.6, 0.8) * p / 1.9 + 8.1);
  float f1 = octaveFade(1.9, pix), f2 = octaveFade(0.55, pix), f3 = octaveFade(0.17, pix), f4 = octaveFade(0.05, pix);
  g += n.yz / 4.7 * 0.34 + m.yz * mat2(0.8, 0.6, -0.6, 0.8) / 1.9 * 0.12 * f1;
  // scales: a step where a slab came off
  float edge = smoothstep(0.0, 0.05, abs(n.x - 0.16));
  g += n.yz / 4.7 * (1.0 - edge) * 1.7 * f1;
  vec3 a = tnoised(p / 0.55 + 1.9), b = tnoised(p / 0.17 + 6.4), c = tnoised(p / 0.05 + 2.2);
  g += a.yz / 0.55 * 0.030 * f2 + b.yz / 0.17 * 0.011 * f3 + c.yz / 0.05 * 0.0032 * f4;
  // cracks: long, thin, wandering a little
  vec2 q = p + 0.5 * vec2(n.x, m.x);
  float u = tvnoise(vec2(q.x / 3.1, q.y / 17.0) + 5.0), v = tvnoise(vec2(q.x / 21.0, q.y / 5.3) + 11.0);
  float w = 0.004 + 0.012 * smoothstep(0.0, 0.5, m.x), blur = 0.30 * pix; // (as wide as a hand here, closed there)
  float crack = max((1.0 - smoothstep(w, w * 1.6 + blur, abs(u))) * w / (w + blur) * smoothstep(-0.25, 0.15, tvnoise(p / 6.1 + 1.0)),
                    (1.0 - smoothstep(w, w * 1.6 + 0.6 * blur, abs(v))) * w / (w + 0.6 * blur) * smoothstep(0.0, 0.3, tvnoise(p / 5.3 + 8.0)));
  gCrack = max(gCrack, crack);
  hval = 1.4 + 0.50 * n.x + 0.30 * m.x + 0.26 * a.x * f2 + 0.20 * b.x * f3;
  return g;
}
#ifdef ROCK_STONE
// a picture of stone instead (pipeline/rocks/stone.py; look.js, stone): laid on from three sides, one melting into the next
uniform sampler2D tStone;        // its colour
uniform sampler2D tStoneRelief;  // how it slopes to the right and upwards (0.5: flat), how high
uniform vec3 uStone;             // m a picture covers, how deep its relief is; m it covers on a wall of the mountain
#ifdef SNOW_CRAG
varying vec3 vStone;             // which way a rock faces (x, z), and a number of its own, 0..1
#endif
// the picture at two of many places, one giving way to the other along its cracks (pick wanders slowly): no visible repeat
void stoneSide(vec2 uv, vec2 dx, vec2 dy, float w, inout vec3 colour, inout vec3 relief) {
  if (w <= 0.0) return;
  float k = 6.0 * tvnoise(uv * 0.31 + 4.7) + 20.0, i = floor(k), f = k - i;
  vec2 a = fract(sin(vec2(3.0, 7.0) * i) * 43.7), b = fract(sin(vec2(3.0, 7.0) * (i + 1.0)) * 43.7);
  vec3 ra = f < 0.75 ? textureGrad(tStoneRelief, uv + a, dx, dy).rgb : vec3(0.0), rb = f > 0.25 ? textureGrad(tStoneRelief, uv + b, dx, dy).rgb : vec3(0.0);
  float t = f <= 0.25 ? 0.0 : f >= 0.75 ? 1.0 : smoothstep(0.42, 0.58, f + 0.5 * (rb.z - ra.z) * (1.0 - abs(4.0 * f - 2.0)));
  relief += w * mix(ra, rb, t);
  if (t < 1.0) colour += w * (1.0 - t) * textureGrad(tStone, uv + a, dx, dy).rgb;
  if (t > 0.0) colour += w * t * textureGrad(tStone, uv + b, dx, dy).rgb;
}
// the same relief, only its ledges and steps: what holds snow and what lets it slide (lod: how much of the small is left out)
vec3 stoneLedge(vec2 uv, float w, float lod) {
  if (w <= 0.0) return vec3(0.0);
  float k = 6.0 * tvnoise(uv * 0.31 + 4.7) + 20.0, i = floor(k), f = k - i;
  vec3 a = textureLod(tStoneRelief, uv + fract(sin(vec2(3.0, 7.0) * i) * 43.7), lod).rgb, b = textureLod(tStoneRelief, uv + fract(sin(vec2(3.0, 7.0) * (i + 1.0)) * 43.7), lod).rgb;
  return w * mix(a, b, smoothstep(0.42, 0.58, f + 0.5 * (b.z - a.z) * max(0.0, 1.0 - abs(4.0 * f - 2.0))));
}
// p in pictures, w how much of each side, way another place for the side that faces the other way, own for every rock
void stoneOn(vec3 p, vec3 dx, vec3 dy, vec3 w, vec3 way, vec2 own, inout vec3 colour, inout vec3 slope, inout float high) {
  vec3 r = vec3(0.0); stoneSide(p.zy + own + way.x, dx.zy, dy.zy, w.x, colour, r); slope += vec3(0.0, 2.0 * r.y - w.x, 2.0 * r.x - w.x); high += r.z;
  r = vec3(0.0); stoneSide(p.xz + own.yx + way.y, dx.xz, dy.xz, w.y, colour, r); slope += vec3(2.0 * r.x - w.y, 0.0, 2.0 * r.y - w.y); high += r.z;
  r = vec3(0.0); stoneSide(p.xy + own + 0.5 + way.z, dx.xy, dy.xy, w.z, colour, r); slope += vec3(2.0 * r.x - w.z, 2.0 * r.y - w.z, 0.0); high += r.z;
}
#endif
#endif
`;

// ---------------------------------------------------------------------------
// Snow surface: replaces <normal_fragment_maps>. Sets world-space detail normal,
// albedo (diffuseColor), roughness and the lighting globals.
export const snowSurfaceGLSL = /* glsl */`
{
  vec3 wp = vWorldPos;
  vec3 nG = normalize(vWorldNormal);
  vec3 dpx = dFdx(wp), dpy = dFdy(wp);
  float pix = max(length(dpx), length(dpy)); // metres per pixel
  float camDist = length(wp - cameraPosition);
#ifdef ROCK_STONE
  // the way the face itself looks, its shading left out (from where the camera is: right up to it wp has too few digits for this)
  vec3 facex = dFdx(vViewPosition), facey = dFdy(vViewPosition), face = nG;
  if (nG.y < 0.96) face = (vec4(normalize(cross(facex, facey)), 0.0) * viewMatrix).xyz; // (level snow has no need of it)
#endif

  // ---- masks: near data where available, altitude/slope rules elsewhere ----
  float nLarge = tvnoise(wp.xz / 140.0) + 0.5 * tvnoise(wp.xz / 47.0 + 3.1);
  // near masks fade out over a wide, noisy band so the rectangle edge never shows as a line
  float wNear = nearBlend(wp.xz);
  float wMask = max(smoothstep(0.15, 0.85, nearBlendW(wp.xz, 420.0) + 0.45 * nLarge), uWholeMask * wNear);
  vec4 nm4 = texture(tMask, nearUV(wp.xz));
  vec3 nm = nm4.rgb;
  // exposure (where the snow thins first): near grid from the terrain's shape (terrain-exposure.js);
  // beyond it a rule from slope and aspect (steep and sunny), broken up by noise
  float exposureRule = 0.0, rockRule = 0.0, forestRule = 0.0;
  if (wMask < 1.0) {
    float aspectS = nG.z / max(length(nG.xz), 1e-3);                  // +1 facing south
    exposureRule = 0.15 + 0.4 * smoothstep(0.98, 0.8, nG.y) * max(0.0, aspectS) + 0.12 * nLarge;
    rockRule = smoothstep(0.83, 0.73, nG.y + 0.04 * nLarge + 0.035 * tvnoise(wp.xz / 23.0 + 1.3));
    // Far forest rule (no forest data out there): below a noisy treeline, on moderate
    // slopes, not on flat valley floors/meadows, favouring north-facing slopes, in big patches.
    float aspectN = -nG.z / max(length(nG.xz), 1e-3);                 // +1 facing north
    float fElev = 1.0 - smoothstep(1980.0, 2200.0, wp.y + 90.0 * nLarge);
    float fSlope = smoothstep(0.995, 0.965, nG.y) * (1.0 - smoothstep(0.78, 0.69, nG.y));
    float fLow = 1.0 - smoothstep(1650.0, 1950.0, wp.y);              // Val d'Aran flanks: mostly wooded
    float fProb = fElev * fSlope * (0.55 + 0.45 * aspectN + 0.35 * fLow) + 0.35 * tvnoise(wp.xz / 900.0 + 5.7) + 0.15 * nLarge;
    forestRule = smoothstep(0.38, 0.62, fProb);
  }
  float piste = nm.r * wNear;
  float forest = mix(forestRule, nm.g, wMask);
  float rock = mix(rockRule, nm.b, wMask);
  float exposure = mix(exposureRule, nm4.a, wMask);
#ifdef SNOW_CRAG
  float lain = exposure;
  piste = 0.0; forest = 0.0; rock = 1.12 + 1.2 * (1.0 - smoothstep(0.25, 0.6, nG.y)); exposure = 0.4; // a block of granite (crags.js): all rock, snow only where it's flat on top
#ifdef ROCK_STONE
  if (vStone.z > 1.5) { rock = 0.0; exposure = vStone.z > 2.5 ? lain : 0.15; } // (the snow on it and against it: crag-snow.js)
#endif
#elif defined(ROCK_STONE)
  // too steep for snow to lie on; close by, the face itself says so (at the foot of a wall its shading is still half the snow's below)
  float upright = min(nG.y, mix(abs(face.y), 1.0, smoothstep(0.15, 0.4, pix)));
  float wall = 1.0;
#ifdef ROCK_WALLS
  // (only on a wall: a small steep bit in a slope of snow would be a square of stone; terrain-walls.js)
  vec2 cell = nearUV(wp.xz) * uNearSize - 0.5;
  if (upright < 0.72 && all(greaterThan(cell, vec2(0.0))) && all(lessThan(cell, uNearSize - 1.0))) wall = texelFetch(tPiste, ivec2(cell), 0).r;
#endif
  if (upright < 0.72) rock = max(rock, wall * 1.5 * smoothstep(0.64, 0.50, upright + 0.05 * tvnoise(wp.xz / 5.3 + wp.y / 3.1)));
#endif
  // ragged forest edges and clumps/clearings instead of a flat raster patch
  float clump = 0.0;
  if (forest > 0.01) clump = tvnoise(wp.xz / 19.0) * 0.7 + tvnoise(wp.xz / 6.3 + 9.0) * 0.3;
  forest = smoothstep(0.30, 0.70, forest + 0.55 * clump) * smoothstep(0.02, 0.2, forest);
  forest *= 1.0 - piste;
  // Where 3D trees stand, the ground under them is snowy forest floor; the painted canopy
  // (dark tone, crown bumps) only comes back far away, where the trees are a few pixels.
  float inTrees = step(uTreeRect.x, wp.x) * step(wp.x, uTreeRect.z) * step(uTreeRect.y, wp.z) * step(wp.z, uTreeRect.w);
  float canopyPaint = mix(1.0, smoothstep(uTreePaint.x, uTreePaint.y, camDist), inTrees);
  float forestFloor = forest * (1.0 - canopyPaint);

  vec2 g = vec2(0.0); // detail height gradient (dh/dx, dh/dz)
  float pisteAmt = smoothstep(0.15, 0.6, piste);
  float calm = smoothstep(mix(0.6, 0.35, uCalm), mix(0.85, 0.6, uCalm), nG.y);
#ifdef SNOW_RELIEF
  // where riders have been over it all day the ribs are gone and the snow is loose (never anyone's line)
  float worn = pisteAmt > 0.0 ? smoothstep(0.02, 0.42, tvnoise(wp.xz / 11.0 + 5.5) + 0.45 * tvnoise(wp.xz / 3.3 + 1.7)) * pisteAmt * (1.0 - uFresh) : 0.0;
  float seam = 0.0; // 1 where two groomer passes meet, or at the groomed edge: broken snow
  // the groomed snow ends in a ragged line, with the snow the machine pushed aside in a low bank along it
  if (piste > 0.02 && piste < 0.98 && pix < 1.5) {
    vec2 px = vec2(2.5) / (uNearBounds.zw - uNearBounds.xy), at = nearUV(wp.xz);
    vec2 gm = vec2(texture(tMask, at + vec2(px.x, 0.0)).r - texture(tMask, at - vec2(px.x, 0.0)).r,
                   texture(tMask, at + vec2(0.0, px.y)).r - texture(tMask, at - vec2(0.0, px.y)).r) / 5.0 * wNear;
    vec3 e1 = tnoised(wp.xz / 4.3 + 12.7), e2 = tnoised(wp.xz / 0.9 + 3.9);
    float fine2 = octaveFade(0.9, pix), near = 1.0 - smoothstep(0.5, 1.5, pix);
    float p = piste + (0.16 * e1.x + 0.05 * e2.x * fine2) * near;
    vec2 gp = gm + (0.16 / 4.3 * e1.yz + 0.05 / 0.9 * e2.yz * fine2) * near;
    pisteAmt = mix(pisteAmt, smoothstep(0.36, 0.43, p), near);
    float x = (p - 0.31) / 0.085, bank = exp(-x * x) * near;
    g += -2.0 * x / 0.085 * bank * 0.17 * gp * calm * (1.0 - 0.5 * uFresh);
    seam = 0.8 * bank;
  }
#endif
  // wind ripples lie on gentle slopes; on steep faces they'd be stretched down the fall line into streaks
  // fresh snow: softer, rounder drifts off the pistes, a soft layer over the groomed ones
#ifdef SNOW_RELIEF
  g += windSculpt(wp.xz, pix, mix(mix(1.0, 0.65, uFresh), mix(0.5, 0.55, uFresh), pisteAmt) * calm);
#else
  g += windSculpt(wp.xz, pix, mix(mix(1.0, 0.65, uFresh), mix(0.28, 0.55, uFresh), pisteAmt) * calm);
#endif
#ifdef SNOW_DIG
  vec2 gUnder = g; // the ground without its ribs, ripples and crumbs: what the board presses it back to (dig.js)
#endif

  // ---- piste: lateral offset field gives corduroy parallel to the piste ----
  float passShade = 0.0;
  if (pisteAmt > 0.0 && pix < 2.0) {
    vec2 tGrad;
    float t = pisteOffset(wp.xz, tGrad);
    float tGradLen = max(length(tGrad), 1e-4);
    vec2 across = tGrad / tGradLen;
    // footprint of one pixel in t (chain rule on the screen derivatives taken above, so no
    // derivative is evaluated inside this branch)
    float tPix = max(abs(dot(tGrad, dpx.xz)), abs(dot(tGrad, dpy.xz)));
    // corduroy: ~4.5 cm ribs, normal tilts across the piste
    const float P = 0.045;
    float passW = 4.6;
    float passId = floor(t / passW);
    float ph = hash12(vec2(passId, 7.0));
#ifdef SNOW_RELIEF
    float fadeC = 1.0 - smoothstep(0.14, 0.42, tPix / P);
    const float RIB = 0.13;
#else
    float fadeC = 1.0 - smoothstep(0.07, 0.2, tPix / P);
    const float RIB = 0.055;
#endif
    if (fadeC > 0.0) {
      float s = 6.2831853 * (t / P + ph);
      float rib = cos(s);
      rib = sign(rib) * pow(abs(rib), 0.6); // rounded ribs, sharper grooves
      // ribs are not machine-perfect: amplitude wanders along and across the piste
      float wander = 0.55 + 0.45 * tvnoise(wp.xz / 1.7 + 4.0);
#ifdef SNOW_RELIEF
      wander *= 1.0 - 0.9 * worn;
#endif
      g += across * RIB * wander * rib * fadeC * pisteAmt * (1.0 - 0.85 * uFresh); // fresh snow fills the ribs
    }
    // groomer passes: each ~4.6 m pass a hair brighter or darker than its neighbour
    float fadeP = 1.0 - smoothstep(0.15, 0.4, tPix / passW);
    passShade = (ph - 0.5) * 0.035 * fadeP * pisteAmt * (1.0 - 0.8 * uFresh);
#ifdef SNOW_RELIEF
    // where two passes meet: a loose, low band of crumbs in short pieces (a clean line would look like somebody's track)
    float toSeam = (fract(t / passW + 0.5) - 0.5) * passW;             // m, + past it
    if (abs(toSeam) < 1.0 && tPix < 0.38) {
      toSeam += 0.35 * tvnoise(wp.xz / 1.9 + 2.0);
      float line = 0.22 + 0.10 * tvnoise(wp.xz / 1.1 + 2.0), s2 = toSeam / line;
      float up = exp(-s2 * s2) * smoothstep(0.0, 0.4, tvnoise(wp.xz / 4.6 + 8.0) + 0.5 * tvnoise(wp.xz / 1.4 + 3.0)) * (1.0 - smoothstep(0.3, 1.2, tPix / line));
      g += across * (-2.0 * s2 / line) * up * 0.016 * pisteAmt * (1.0 - uFresh);
      seam = max(seam, up * pisteAmt);
    }
#endif
  }

#ifdef SNOW_RELIEF
  // ---- the snow's own relief, with its own shade: strongest where the wind reaches, low on the groomed snow ----
  if (pix < 3.0 && calm > 0.0) {
    float windy = mix(1.1, 1.8, smoothstep(0.18, 0.6, exposure)) * (1.0 - 0.6 * forest);
    float ampW = calm * mix(windy * mix(1.0, 0.7, uFresh), mix(0.16 + 0.24 * worn, 0.5, uFresh), pisteAmt);
    float ampF = calm * (mix(1.15, 0.42 + 0.33 * worn, pisteAmt) + 0.7 * seam);
    if (uCalm > 0.0) { // the patches lie along the wind, some 40 m long and 15 wide, more of them where it reaches
      vec2 al = vec2(dot(wp.xz, uWindDir), dot(wp.xz, vec2(-uWindDir.y, uWindDir.x)));
      float cut = smoothstep(0.02, 0.42, tvnoise(vec2(al.x / 44.0, al.y / 15.0) + 4.3) + 0.45 * tvnoise(vec2(al.x / 13.0, al.y / 6.0) + 1.9) + 0.35 * (exposure - 0.45));
      ampW *= mix(1.0, 0.09 + 0.66 * cut, uCalm);
      ampF *= mix(1.0, 0.13 + 0.42 * cut, uCalm);
    }
    ampW *= max(0.0, 1.0 - 0.5 * uPowder); ampF *= max(0.08, 1.0 - 0.72 * uPowder);
    vec4 rw = reliefAt(tReliefWide, wp.xz / 48.0, dpx.xz / 48.0, dpy.xz / 48.0, 0.5 + 0.7 * tvnoise(wp.xz / 71.0 + 7.7)) * ampW;
    vec4 rf = pix < 0.12 ? reliefAt(tReliefFine, wp.xz / 6.0, dpx.xz / 6.0, dpy.xz / 6.0, 0.5 + 0.7 * tvnoise(wp.xz / 9.7 + 1.1)) * ampF * (1.0 - smoothstep(0.05, 0.12, pix)) : vec4(0.0);
    vec2 toSun = uSunDirW.xz / max(length(uSunDirW.xz), 1e-3);
    // the sun's height over the ground here, as a slope: hidden where the snow towards it stands higher
    float over = uSunDirW.y / max(length(uSunDirW.xz), 1e-3) + dot(nG.xz / max(nG.y, 0.2) - g, toSun);
    gSunOver = smoothstep(-0.07, 0.07, over - rw.z) * smoothstep(-0.09, 0.09, over - dot(rw.xy, toSun) - rf.z);
    gHollow = 1.0 - 1.0 / (1.0 + 2.2 * (rw.w + rf.w));
    g += rw.xy + rf.xy;
  }
#endif

#ifdef SNOW_DIG
  digSurface(wp.xz, pix, gUnder, g);
#endif

  // ---- forest canopy texture (no trees yet): crowns as bumps, dark tone ----
  if (forest > 0.01) {
    float f1 = octaveFade(7.0, pix), f2 = octaveFade(2.6, pix);
    vec3 c1 = tnoised(wp.xz / 7.0 + 31.0);
    vec3 c2 = tnoised(wp.xz / 2.6 + 11.0);
    g += (c1.yz / 7.0 * 2.2 * f1 + c2.yz / 2.6 * 0.8 * f2) * forest * canopyPaint;
  }

  // ---- rock: two projections (top-down and the upright plane the slope faces most) blended by the
  // surface's facing, so faces of any direction get undistorted relief (no smearing into streaks) ----
  float rockH = 0.0, rn = 0.0;
  vec3 rockP = vec3(0.0);
  // only where rock can show (a trace of the far slope rule on gentle ground never does): saves the
  // three projections over most of the far mountains
  bool rockLive = rock > 0.12 && (nG.y < 0.95 || rock > 0.4);
  // far away (a pixel spans metres) the relief is below a pixel: a coarse tone instead (cheap, and the
  // fine noise sampled that sparsely would only thrash the texture cache)
  bool rockFine = rockLive && pix < 3.0;
  bool stoneHere = false;
  vec3 stone = vec3(0.0);
#ifdef ROCK_STONE
  float stoneHigh = 0.5; // how high its relief stands here: a crack is low
  vec3 shelf = vec3(0.0); // its relief as the snow feels it: without the small, or every pit makes a speck
  stoneHere = rockLive;
  vec3 stoneMean = vec3(0.0);
  if (rockLive) stoneMean = textureLod(tStone, vec2(0.5), 16.0).rgb; // (all of it in one)
#endif
  if (rockLive && !rockFine) {
    rockH = 1.4 + 0.5 * tvnoise(wp.xz / 37.0 + 3.0);
    rn = 0.5 * tvnoise(wp.xz / 19.0 + 7.0);
  }
  if (rockFine) {
    // one gentle warp for the whole pixel, shared by both projections
    vec3 q = wp + 7.0 * vec3(tvnoise(wp.xz / 41.0 + 2.3), tvnoise(wp.xz / 41.0 + 14.2), tvnoise(wp.xz / 41.0 + 8.9));
    bool faceX = abs(nG.x) > abs(nG.z);
    float wy = pow(abs(nG.y), 4.0), ws = pow(faceX ? abs(nG.x) : abs(nG.z), 4.0);
    float sw = wy + ws; wy /= sw; ws /= sw;
    float hY = 0.0, hS = 0.0;
#ifdef ROCK_GRANITE
    q = wp;
    vec2 gY = wy > 0.02 && !stoneHere ? cragDetail(q.xz, pix, hY) : vec2(0.0), gS = ws > 0.02 && !stoneHere ? cragDetail((faceX ? q.zy : q.xy) + 13.7, pix, hS) : vec2(0.0);
#else
    vec2 gY = rockDetail(q.xz, pix, hY);                                      // top-down: (x, z)
    vec2 gS = ws > 0.02 ? rockDetail((faceX ? q.zy : q.xy) + 13.7, pix, hS) : vec2(0.0); // upright plane
#endif
    vec3 pS = faceX ? vec3(0.0, gS.y, gS.x) : vec3(gS.x, gS.y, 0.0);
    rockP = wy * vec3(gY.x, 0.0, gY.y) + ws * pS;
    rockH = wy * hY + ws * hS;
    if (!stoneHere) rn = wy * tvnoise(q.xz / 2.3) + ws * tvnoise((faceX ? q.zy : q.xy) / 2.3);
#ifdef ROCK_STONE
    if (stoneHere) {
      // along the rock's own sides, and from another place in the picture for every rock and side
      vec2 X = vec2(1.0, 0.0), own = vec2(0.0);
#ifdef SNOW_CRAG
      X = normalize(vStone.xy); own = fract(vStone.z * vec2(17.3, 71.9));
#endif
      mat3 to = mat3(X.x, 0.0, -X.y, 0.0, 1.0, 0.0, X.y, 0.0, X.x); // world -> the rock's own frame
      vec3 l = to * wp, lx = to * dpx, ly = to * dpy, ln = to * nG, w3 = pow(abs(ln), vec3(8.0)), slope = vec3(0.0);
      w3 *= 0.002 + smoothstep(0.38, 0.64, abs(to * face)); // (its shading rounds off sooner than its shape: no picture smeared along a face that isn't its own)
      w3 = max(w3 / (w3.x + w3.y + w3.z) - 0.05, 0.0); w3 /= w3.x + w3.y + w3.z;
      float high = 0.0;
#ifdef SNOW_CRAG
      stoneOn(l / uStone.x, lx / uStone.x, ly / uStone.x, w3, step(0.0, ln) * 0.37, own, stone, slope, high);
      rockH = 1.4 + 0.9 * (high - 0.5);
      vec3 p = l / uStone.x, way = step(0.0, ln) * 0.37; float lod = max(3.0, log2(1024.0 * pix / uStone.x)), big = 1.0 - smoothstep(0.10, 0.16, pix); // (further off the cracks are too fine to see)
      vec3 sx = vec3(0.0), sy = sx, sz = sx;
      if (big > 0.0) { sx = stoneLedge(p.zy + own + way.x, w3.x, lod); sy = stoneLedge(p.xz + own.yx + way.y, w3.y, lod); sz = stoneLedge(p.xy + own + 0.5 + way.z, w3.z, lod); }
#else
      // a wall of the mountain: the same stone much larger, for its great joints and ledges, and close to its own size over that
      float big = 1.0 - smoothstep(1.2, 3.0, pix), fine = 1.0 - smoothstep(0.06, 0.24, pix);
      stoneOn(l / uStone.z, lx / uStone.z, ly / uStone.z, w3, step(0.0, ln) * 0.37, own, stone, slope, high);
      stone = mix(stoneMean, stone, big); slope *= big;
      if (fine > 0.0) {
        vec3 c2 = vec3(0.0), s2 = vec3(0.0); float h2 = 0.0;
        stoneOn(l / uStone.x, lx / uStone.x, ly / uStone.x, w3, step(0.0, ln) * 0.37, own, c2, s2, h2);
        stone *= mix(vec3(1.0), c2 / stoneMean, fine); slope += s2 * fine;
      }
      // the snow lies on its ledges, and in patches as wide as a rider is long and more
      vec3 p = l / uStone.z, way = step(0.0, ln) * 0.37; float lod = max(3.5, log2(1024.0 * pix / uStone.z));
      vec3 sx = stoneLedge(p.zy + way.x, w3.x, lod), sy = stoneLedge(p.xz + way.y, w3.y, lod), sz = stoneLedge(p.xy + 0.5 + way.z, w3.z, lod);
      vec2 pY = q.xz, pS = (faceX ? q.zy : q.xy) + 13.7; const mat2 M = mat2(0.8, 0.6, -0.6, 0.8);
      rockH = 1.4 + wy * (0.50 * tvnoise(pY / 4.7 + 3.3) + 0.30 * tvnoise(M * pY / 1.9 + 8.1)) + ws * (0.50 * tvnoise(pS / 4.7 + 3.3) + 0.30 * tvnoise(M * pS / 1.9 + 8.1)) + 0.6 * big * (sx.z + sy.z + sz.z - 0.5);
#endif
      rockP = uStone.y * (slope * to); // (back to the world)
      shelf = uStone.y * big * (vec3(2.0 * (sy.x + sz.x) - w3.y - w3.z, 2.0 * (sx.y + sz.y) - w3.x - w3.z, 2.0 * (sx.x + sy.y) - w3.x - w3.y) * to);
      stoneHigh = mix(0.5, sx.z + sy.z + sz.z, big);
    }
#endif
  }

  vec3 nSnow = normalize(nG + vec3(-g.x, 0.0, -g.y));
  vec3 rockT = rockP - nG * dot(rockP, nG);   // gradient in the tangent plane (no wind ripples: they streak)
  vec3 nRock = normalize(nG - 2.2 * rockT);
  // snow stays on ledges and in the cracks: exposed rock where the detailed surface is steep and proud;
  // a narrow threshold so the snow line is crisp and broken, not a soft blob
  // in winter, rock only shows on steep faces (> ~25–35°): that too moves the snow line, not a fade,
  // so the edge stays crisp where an outcrop flattens out
  float steepRock = smoothstep(0.93, 0.80, nG.y);
  float thinning = 0.8 - uSnowDepth; // > 0: less snow than a good winter day, < 0: more
  // deep snow buries it: deep powder leaves only the steepest, most exposed rock; knee-deep none
  float buried = 2.0 * max(0.0, uSnowDepth - 0.8), gone = 1.0 - smoothstep(1.1, 1.2, uSnowDepth);
  float ledge = nRock.y - nG.y;
#ifdef ROCK_STONE
  if (rockFine) ledge = normalize(nG - 2.2 * (shelf - nG * dot(shelf, nG))).y - nG.y;
#endif
  float rockCover = smoothstep(0.43, 0.57, rock + 0.5 * (rockH - 1.4) - 1.5 * ledge - 0.7 * (1.0 - steepRock) + 0.35 * thinning - buried);
  rockCover *= rockLive ? gone : 0.0;
#ifdef ROCK_STONE
  // and what the wind has blown into it: on the small ledges and in the cracks of a steep face, more of it where the wind
  // comes from, in places more than in others
  if (rockFine && rockCover > 0.0) {
    float into = max(0.0, -dot(nG.xz, uWindDir)), place = tvnoise(wp.xz / 2.9 + wp.y / 1.7 + 11.0);
    float caught = ledge + 0.7 * (0.5 - stoneHigh) + 0.16 * place + 0.12 * into - 0.08 * thinning;
    rockCover *= 1.0 - smoothstep(0.22, 0.32, caught) * smoothstep(-0.25, 0.05, nG.y);
  }
#endif

  // ---- bare ground: where exposure beats the snow depth (wind-scoured crests first, then steep sunny
  // slopes, then the rest as the snow thins); patchy, broken edges; never on pistes or under forest ----
  float groundCover = 0.0, thinSnow = 0.0;
  vec3 nGround = nG;
  float groundTone = 0.0;
  float threshold = uSnowDepth;  // exposure 0.15 on open slopes, ~0.85+ on scoured crests
  // the breakup noise can add at most ~0.4: skip it all where even that can't reach the thin-snow band
  float allowed = (1.0 - pisteAmt) * (1.0 - smoothstep(0.2, 0.6, forest)) * gone * (1.0 - uWholeMask * wNear);
  if (allowed > 0.0 && exposure + 0.4 + 0.08 * nLarge - threshold > -0.14) {
    float fb1 = octaveFade(2.7, pix), fb2 = octaveFade(0.8, pix);
    float brk = 0.55 * tvnoise(wp.xz / 13.0 + 6.1) + 0.3 * tvnoise(wp.xz / 4.1 + 1.9) + 0.15 * fb1 * tvnoise(wp.xz / 1.3 + 4.7);
    float arg = exposure + 0.4 * brk + 0.08 * nLarge - threshold;
    groundCover = smoothstep(0.0, 0.05, arg) * allowed;
    thinSnow = smoothstep(-0.14, 0.0, arg) * allowed;     // the snow just short of it: thin, a little dirty
    if (groundCover > 0.0) {
      // tussocks of flattened grass: bumps at ~0.9 m and ~0.3 m
      float fT = octaveFade(0.3, pix), fB = octaveFade(0.05, pix);
      vec3 t1 = tnoised(wp.xz / 0.9 + 21.0);
      vec3 t2 = tnoised(wp.xz / 0.3 + 5.0);
      vec2 gg = t1.yz / 0.9 * 0.14 * fb2 + t2.yz / 0.3 * 0.035 * fT;
      nGround = normalize(nG + vec3(-gg.x, 0.0, -gg.y));
      // blades combed downhill by the snow that lay on them: fine streaks along the fall line
      float hl = length(nG.xz);
      vec2 down = hl > 1e-3 ? nG.xz / hl : vec2(1.0, 0.0), across = vec2(-down.y, down.x);
      float blades = tvnoise(vec2(dot(wp.xz, down) / 0.4, dot(wp.xz, across) / 0.045) + 3.3);
      groundTone = 0.55 + 0.25 * tvnoise(wp.xz / 4.3 + 2.2) + 0.2 * t1.x + 0.12 * t2.x * fT + 0.3 * blades * fB + 0.1 * nLarge;
      // dark earth and stones between the tussocks, in patches; most where the cover is thinnest (edges)
      groundTone -= 0.6 * smoothstep(0.2, 0.6, tvnoise(wp.xz / 2.9 + 8.3) + 0.35 * (1.0 - t1.x) * 0.5 + 0.3 * (1.0 - groundCover));
      // near the edge, old snow lingers in the hollows between tussocks
      float linger = smoothstep(0.3, 0.05, arg) * smoothstep(0.1, -0.35, t1.x + 0.5 * t2.x * fT);
      groundCover *= 1.0 - linger;
    }
  }

  // ---- albedo / roughness ----
  vec3 snowAlb = mix(vec3(0.84, 0.865, 0.90), vec3(0.86, 0.88, 0.91), pisteAmt);
  snowAlb = mix(snowAlb, vec3(0.90, 0.915, 0.94), 0.8 * uFresh); // new snow: whiter
  snowAlb *= 1.0 + passShade + 0.025 * nLarge;
  vec3 forestAlb = mix(vec3(0.020, 0.030, 0.026), vec3(0.040, 0.048, 0.043), 0.5 + 0.5 * clump);
  // seen from afar a forest after big snowfalls is frosted grey, not dark green: snow on the crowns
  // (with the trees' own snow load: deep powder a little, knee-deep and fresh snow more)
  float crownSnow = 0.18 * smoothstep(0.8, 1.0, uSnowDepth) + 0.3 * smoothstep(1.0, 1.25, uSnowDepth) + 0.1 * uFresh;
  forestAlb = mix(forestAlb, vec3(0.55, 0.57, 0.6), crownSnow * (0.75 + 0.25 * clump));
  float forestDensity = forest * mix(0.92, 0.99, smoothstep(-0.4, 0.5, clump)) * canopyPaint;
  snowAlb *= 1.0 - 0.12 * forestFloor; // needles and bark litter in the snow under the trees
  // granite: mid grey with lighter faces and darker cracks, warm (lichen, iron) in big soft patches
  float rockTone = clamp(0.5 + 0.6 * rn + 0.45 * (rockH - 1.4) + 0.15 * nLarge, 0.0, 1.0);
  vec3 rockAlb = mix(vec3(0.10, 0.098, 0.094), vec3(0.30, 0.29, 0.275), rockTone);
  if (rockCover > 0.0) rockAlb = mix(rockAlb, rockAlb * vec3(1.12, 0.98, 0.82), smoothstep(-0.2, 0.6, tvnoise(wp.xz / 63.0 + 4.4)));
#ifdef ROCK_GRANITE
  if (!stoneHere) {
    // pale granite, darker where the water runs down it, yellow-green lichen in spots on what the sun reaches
    float run = tvnoise(vec2((abs(nG.x) > abs(nG.z) ? wp.z : wp.x) / 0.9, wp.y / 14.0) + 3.0) + 0.5 * tvnoise(vec2((abs(nG.x) > abs(nG.z) ? wp.z : wp.x) / 0.31, wp.y / 9.0) + 7.0);
    float spot = tvnoise(wp.xz / 1.3 + wp.y / 1.7 + 4.0) + 0.6 * tvnoise(wp.xz / 0.33 + wp.y / 0.4 + 9.0) * octaveFade(0.33, pix);
    rockAlb = mix(vec3(0.17, 0.165, 0.16), vec3(0.40, 0.385, 0.365), rockTone) * (1.0 - 0.34 * smoothstep(0.1, 0.65, run) * (1.0 - smoothstep(0.5, 0.9, nG.y))) * (1.0 - 0.72 * gCrack);
    rockAlb = mix(rockAlb, vec3(0.30, 0.29, 0.15), 0.42 * smoothstep(0.42, 0.72, spot));
  }
#ifdef ROCK_STONE
  if (stoneHere && rockCover > 0.0) rockAlb = (rockFine ? stone : stoneMean) * (1.0 + 0.20 * octaveFade(9.0, pix) * tvnoise(wp.xz / 9.0 + wp.y / 7.0 + 2.0) + 0.18 * tvnoise(wp.xz / 71.0 + wp.y / 43.0 + 6.0)); // (far off: its colour, no more)
#ifndef SNOW_CRAG
  if (stoneHere) rockAlb *= mix(vec3(1.0), vec3(0.955, 1.0, 0.965), smoothstep(0.1, 0.5, pix)); // (from afar its rust, a whole hillside of it, looked pink)
#endif
#endif
#endif

  snowAlb *= 1.0 - 0.07 * thinSnow * (1.0 - groundCover);
  // dry winter grass, yellow-brown, with darker earth showing between the tussocks
  float gt = clamp(groundTone, 0.0, 1.0);
  vec3 grassAlb = gt < 0.5 ? mix(vec3(0.10, 0.08, 0.06), vec3(0.24, 0.21, 0.13), gt * 2.0)     // earth -> olive
                           : mix(vec3(0.24, 0.21, 0.13), vec3(0.42, 0.34, 0.20), gt * 2.0 - 1.0); // olive -> straw
#ifdef SNOW_RELIEF
  snowAlb *= uSnowTone;
#endif
#ifdef SNOW_DIG
  snowAlb *= gDigTone;
#endif
  vec3 alb = mix(snowAlb, forestAlb, forestDensity);
  alb = mix(alb, grassAlb, groundCover * (1.0 - forestDensity));
  alb = mix(alb, rockAlb, rockCover);
  float ice = 0.0, frost = 0.0;
#ifdef SNOW_LAKE
  ice = lakeIce(wp.xz, pix) * (1.0 - rockCover);
  if (ice > 0.0) {
    // dark, blue-green and clear, cloudy where air froze into it, with white cracks right across
    float cloudy = smoothstep(-0.1, 0.6, tvnoise(wp.xz / 7.0 + 3.0) + 0.5 * tvnoise(wp.xz / 1.9 + 5.0));
    float cracks = 0.0;
    vec2 q = wp.xz - uLake.xy;
    for (int i = 0; i < 9; i++) { // long, nearly straight, each its own way, here wider and there gone
      float k = float(i), a = 2.4 * k + 0.7 * sin(k * 5.1);
      vec2 n = vec2(cos(a), sin(a));
      float along = dot(q, vec2(-n.y, n.x)), off = dot(q, n) - uLakeSize.y * 0.75 * sin(k * 7.3 + 1.0) + 1.1 * tvnoise(vec2(along / 9.0, k * 3.7)) + 0.25 * tvnoise(vec2(along / 1.7, k * 1.9));
      float wide = (0.035 + 0.05 * abs(sin(k * 3.3))) * (0.5 + smoothstep(-0.3, 0.5, tvnoise(vec2(along / 23.0, k * 5.3 + 2.0))));
      cracks = max(cracks, (1.0 - smoothstep(wide, wide + max(0.05, pix), abs(off))) * min(1.0, 2.0 * wide / max(pix, 0.02)) * smoothstep(-0.35, 0.05, tvnoise(vec2(along / 31.0, k * 2.9 + 6.0))));
    }
    cracks *= 0.75;
    vec3 iceAlb = mix(vec3(0.035, 0.085, 0.105), vec3(0.16, 0.27, 0.31), cloudy);
    // hoar frost and blown snow: fine streaks along the wind; and the pale bubbles frozen in
    vec2 wa = uWindDir, wl = vec2(dot(wp.xz, wa), dot(wp.xz, vec2(-wa.y, wa.x)));
    frost = smoothstep(0.05, 0.75, 0.7 * tvnoise(wl / vec2(3.4, 0.42) + 4.0) + 0.5 * octaveFade(0.25, pix) * tvnoise(wl / vec2(0.9, 0.13) + 1.0) + 0.5 * tvnoise(wl / vec2(13.0, 5.0) + 9.0));
    float bubbles = smoothstep(0.50, 0.62, tvnoise(wp.xz / 0.21 + 3.0)) * smoothstep(0.0, 0.5, tvnoise(wp.xz / 2.6 + 12.0)) * octaveFade(0.2, pix);
    iceAlb = mix(iceAlb, vec3(0.42, 0.52, 0.56), 0.55 * bubbles);
    iceAlb = mix(iceAlb, vec3(0.70, 0.77, 0.82), 0.62 * frost);
    alb = mix(alb, mix(iceAlb, vec3(0.62, 0.72, 0.76), min(1.0, cracks)), ice);
  }
#endif
  diffuseColor.rgb = alb;
  roughnessFactor = mix(mix(0.8, mix(0.7, 0.8, uFresh), pisteAmt), 0.85, max(max(rockCover, forestDensity), groundCover));

  vec3 nW = normalize(mix(mix(nSnow, nGround, groundCover), nRock, rockCover));
#ifdef SNOW_LAKE
  if (ice > 0.0) {
    vec3 r1 = tnoised(wp.xz / 2.3 + 6.0), r2 = tnoised(wp.xz / 0.31 + 2.0);
    vec2 uneven = 0.016 * r1.yz + 0.020 * octaveFade(0.3, pix) * r2.yz;
    roughnessFactor = mix(roughnessFactor, mix(0.20, 0.62, frost), ice);
    nW = normalize(mix(nW, normalize(vec3(0.0, 1.0, 0.0) + 0.25 * vec3(nG.x, 0.0, nG.z) - vec3(uneven.x, 0.0, uneven.y)), ice));
  }
#endif
  normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);

  float snowFrac = (1.0 - rockCover) * (1.0 - forestDensity) * (1.0 - groundCover) * (1.0 - ice);
  gDebug = uDebugView < 1.5 ? alb : uDebugView < 2.5 ? vec3(pisteAmt, max(forestDensity, groundCover * 0.6), rockCover) : uDebugView < 3.5 ? nW * 0.5 + 0.5 : vec3(exposure);
#ifdef SNOW_RELIEF
  gWrap = 0.07 * snowFrac;
  gSunOver = mix(1.0, gSunOver, snowFrac);
  gHollow *= snowFrac;
  gForm = uCalm * snowFrac * (nW.y - nG.y); // how much more sky a fold sees than the slope it lies on: what gives snow its shape in the shade
  gSnow = snowFrac;
  gSide = snowFrac * dot(2.0 * nW.xz - nG.xz, normalize(uSunDirW.xz)); // turned towards the sun's side (more than 0) or away from it; the small shapes count double
  gSunSlope = saturate((dot(nGround, uSunDirW) + gWrap) / (1.0 + gWrap));
#else
  gWrap = 0.22 * snowFrac;
#endif
  gSpecScale = 1.0 - 0.95 * forestDensity - 0.5 * rockCover - 0.6 * groundCover * (1.0 - rockCover);
  gDirectScale = 1.0 - 0.45 * forestDensity;

  // ---- glints: sparse facets in world-space cells, close range only ----
  gGlint = 0.0;
  float cellS = 0.016;
  float wG = 1.0 - smoothstep(0.006, 0.014, pix);
  if (wG > 0.0 && snowFrac > 0.2) {
    vec2 cell = floor(wp.xz / cellS);
    vec3 r = hash32(cell + vec2(311.0, 17.0));
    vec3 r2 = hash32(cell + vec2(-71.0, 905.0));
    // one crystal per cell, drawn as a ~1 pixel point (a lit cell would read as glitter)
    vec2 crystal = (cell + 0.2 + 0.6 * r2.xy) * cellS;
    float spot = 1.0 - smoothstep(0.35 * pix, 0.9 * pix, length(wp.xz - crystal));
    // random facet within ~30° of the surface normal
    float a = r.x * 6.2831853, rr = 0.55 * sqrt(r.y);
    vec3 tA = normalize(cross(nW, vec3(0.0, 0.0, 1.0)));
    vec3 tB = cross(nW, tA);
    vec3 facet = normalize(nW + (cos(a) * tA + sin(a) * tB) * rr);
    gGlintN = normalize((viewMatrix * vec4(facet, 0.0)).xyz);
    gGlint = wG * snowFrac * spot * step(0.5, r2.z); // only some cells hold a reflective crystal
  }

  // ---- shadow: shadow-map near the camera, precomputed terrain visibility beyond ----
  gTerrainShadow = terrainShadowAt(wp.xz);
  gShadowMapW = 0.0;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    vec3 sc = vDirectionalShadowCoord[ 0 ].xyz / vDirectionalShadowCoord[ 0 ].w;
    float edge = min(min(sc.x, 1.0 - sc.x), min(sc.y, 1.0 - sc.y));
    gShadowMapW = smoothstep(0.0, 0.15, edge);
  #endif
}
`;

// ---------------------------------------------------------------------------
// Lighting override: wrap diffuse (snow scatters light below the surface, so the
// terminator is soft) + subtle glints. Inserted after <lights_physical_pars_fragment>.
export const snowLightingGLSL = /* glsl */`
void RE_Direct_Snow( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  float NoL = dot( geometryNormal, directLight.direction );
  float dotNL = saturate( NoL );
  vec3 sunHere = directLight.color * gSunOver;
  vec3 irradiance = dotNL * sunHere;
  reflectedLight.directSpecular += irradiance * gSpecScale * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );
  float wrapped = saturate( ( NoL + gWrap ) / ( 1.0 + gWrap ) );
#ifdef SNOW_RELIEF
  sunHere *= mix( vec3( 1.0 ), snowSun( wrapped, gSunSlope ), gSnow );
#endif
  reflectedLight.directDiffuse += wrapped * gDirectScale * sunHere * BRDF_Lambert( material.diffuseColor );
  if ( gGlint > 0.0 && dotNL > 0.0 ) {
    vec3 H = normalize( directLight.direction + geometryViewDir );
    float NoV = saturate( dot( geometryNormal, geometryViewDir ) );
    float lobe = pow( saturate( dot( gGlintN, H ) ), 700.0 );
    float grazing = mix( 0.35, 1.0, pow( 1.0 - NoV, 2.0 ) );
    reflectedLight.directSpecular += sunHere * lobe * grazing * gGlint * 2.5;
  }
}
#undef RE_Direct
#define RE_Direct RE_Direct_Snow
`;
