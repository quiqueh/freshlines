// Single-scattering atmosphere (Rayleigh + Mie), ray-marched per sky pixel.
// The same model is mirrored in JS (look.js) to get the sun's transmittance and the sky's
// irradiance, so sun, sky, environment light and aerial perspective all agree.
//
// Units: radiance relative to the top-of-atmosphere sun irradiance uSunE (per channel,
// white-balanced in look.js). Distances in metres. Planet centre at (0, -R, 0) below the
// world origin; altitude = world y.

export const ATMOSPHERE = {
  planetR: 6371e3,
  atmosR: 6471e3,
  rayleigh: [5.8e-6, 13.5e-6, 33.1e-6], // scattering at sea level (680/550/450 nm)
  rayleighH: 8000,
  mie: 2e-5,                            // sea-level aerosol; at 2,000 m this is clear alpine air
  mieH: 1200,
  mieG: 0.78,
  mieExt: 1.11,                          // extinction / scattering for aerosols
};

import { weatherFogGLSL } from './snow.glsl.js';

// overcast sky: zenith-to-horizon falloff (see overcastSky); look.js uses the same number
export const OVERCAST_A = 0.6;

export const atmosphereFnGLSL = /* glsl */`
uniform vec3 uRayleigh;
uniform float uRayleighH;
uniform float uMie;
uniform float uMieH;
uniform float uMieG;
uniform float uMieExt;
uniform float uPlanetR;
uniform float uAtmosR;

vec2 raySphere(vec3 r0, vec3 rd, float sr) {
  float b = 2.0 * dot(rd, r0);
  float c = dot(r0, r0) - sr * sr;
  float d = b * b - 4.0 * c;
  if (d < 0.0) return vec2(1e9, -1e9);
  float s = sqrt(d);
  return vec2((-b - s) * 0.5, (-b + s) * 0.5);
}

// In-scattered radiance along rd from r0 (relative to planet centre) to the top of the
// atmosphere, for a unit sun; also returns the view-ray transmittance.
vec3 atmosphereScatter(vec3 r0, vec3 rd, vec3 sunDir, out vec3 viewT) {
  const int N = 14, M = 6;
  vec2 p = raySphere(r0, rd, uAtmosR);
  float tMax = p.y;
  vec2 g = raySphere(r0, rd, uPlanetR);
  if (g.x > 0.0) tMax = min(tMax, g.x);
  float t0 = max(p.x, 0.0);
  float ds = (tMax - t0) / float(N);
  float mu = dot(rd, sunDir);
  float mu2 = mu * mu;
  float pR = 0.0596831 * (1.0 + mu2);
  float gg = uMieG * uMieG;
  float pM = 0.1193662 * ((1.0 - gg) * (1.0 + mu2)) / ((2.0 + gg) * pow(1.0 + gg - 2.0 * uMieG * mu, 1.5));
  vec3 sumR = vec3(0.0), sumM = vec3(0.0);
  float odR = 0.0, odM = 0.0;
  for (int i = 0; i < N; i++) {
    vec3 pos = r0 + rd * (t0 + ds * (float(i) + 0.5));
    float h = length(pos) - uPlanetR;
    float dR = exp(-h / uRayleighH) * ds, dM = exp(-h / uMieH) * ds;
    odR += dR; odM += dM;
    float sl = raySphere(pos, sunDir, uAtmosR).y;
    float js = sl / float(M);
    float jR = 0.0, jM = 0.0;
    for (int j = 0; j < M; j++) {
      float jh = length(pos + sunDir * js * (float(j) + 0.5)) - uPlanetR;
      jR += exp(-jh / uRayleighH) * js;
      jM += exp(-jh / uMieH) * js;
    }
    vec3 att = exp(-(uRayleigh * (odR + jR) + uMie * uMieExt * (odM + jM)));
    sumR += dR * att; sumM += dM * att;
  }
  viewT = exp(-(uRayleigh * odR + uMie * uMieExt * odM));
  return pR * uRayleigh * sumR + pM * uMie * sumM;
}
`;

export const skyVertGLSL = /* glsl */`
varying vec3 vWorldPosition;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPosition = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
  gl_Position.z = gl_Position.w; // on the far plane
}`;

export const skyFragGLSL = /* glsl */`
uniform vec3 uSunDir;
uniform vec3 uSunE;       // top-of-atmosphere sun irradiance (white-balanced)
uniform float uObserverH; // metres
uniform float uDisc;      // 1 = draw the solar disc
uniform float uMultiScatter;
uniform vec3 uSkyAmbient;  // mean single-scattered sky radiance for a unit sun (from JS)
uniform float uCloud;      // 0 clear .. 1 a full grey deck (weather)
uniform float uHighCloud;  // thin streaks of cloud high up in a clear sky: 0 none .. 1
uniform vec3 uOvercastZ;   // zenith radiance of the deck (absolute, from JS); CIE overcast falloff to the horizon
varying vec3 vWorldPosition;
${weatherFogGLSL}
// overcast sky: L = Lz (1 + a sin h) / (1 + a) (CIE overcast has a = 2; a gentler 0.6 keeps the horizon
// close to the snow's brightness, the white-out look), a little brighter towards the hidden sun, with
// the soft undulations of the cloud base (value-noise fBm on a plane above, fading to the horizon)
const float OC_A = ${OVERCAST_A.toFixed(2)};
float ocHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float ocNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(ocHash(i), ocHash(i + vec2(1.0, 0.0)), f.x), mix(ocHash(i + vec2(0.0, 1.0)), ocHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
vec3 overcastSky(vec3 rd, vec3 sunDir, vec3 Lz) {
  float up = max(rd.y, 0.0);
  float glow = 0.25 * pow(max(dot(rd, sunDir), 0.0), 6.0) * max(sunDir.y, 0.0);
  vec2 p = rd.xz / max(rd.y, 0.04) * 0.9;
  float n = (0.5 * ocNoise(p) + 0.25 * ocNoise(p * 2.03 + 7.1) + 0.125 * ocNoise(p * 4.01 + 3.7)) / 0.875;
  float tex = 1.0 + 0.3 * (n - 0.5) * smoothstep(0.03, 0.35, up);
  return Lz * (1.0 + OC_A * up) / (1.0 + OC_A) * (1.0 + glow) * tex;
}
// high cloud: long soft streaks the wind combs out, thinner towards the horizon, brighter towards the sun
vec3 highCloud(vec3 L, vec3 rd) {
  vec2 p = rd.xz / max(rd.y + 0.10, 0.10) * 1.15, along = vec2(0.82 * p.x + 0.57 * p.y, -0.57 * p.x + 0.82 * p.y);
  along += 0.55 * vec2(ocNoise(along * 0.9 + 3.1), ocNoise(along * 0.9 + 17.4));
  float n = 0.50 * ocNoise(along * vec2(0.7, 2.6)) + 0.27 * ocNoise(along * vec2(1.9, 7.3) + 5.2) + 0.15 * ocNoise(along * vec2(4.6, 17.0) + 1.7) + 0.08 * ocNoise(along * vec2(11.0, 39.0) + 9.2);
  float c = uHighCloud * smoothstep(0.42, 0.78, n) * smoothstep(0.015, 0.16, rd.y);
  return mix(L, uCloudTopLight * (0.92 + 0.9 * pow(max(dot(rd, uSunDir), 0.0), 10.0)), c);
}
${atmosphereFnGLSL}
void main() {
  vec3 rd = normalize(vWorldPosition - cameraPosition);
  rd = normalize(vec3(rd.x, max(rd.y, 0.012), rd.z)); // below the horizon: horizon colour (terrain covers it)
  vec3 r0 = vec3(0.0, uPlanetR + max(uObserverH, 1.0), 0.0);
  vec3 T;
  // multiple scattering, crudely: an isotropic, sky-coloured source filling the path
  // (single scattering alone leaves the horizon too dark and too yellow)
  vec3 L = (atmosphereScatter(r0, rd, uSunDir, T) + uMultiScatter * uSkyAmbient * (1.0 - T)) * uSunE;
  if (uDisc > 0.0) {
    float c = dot(rd, uSunDir);
    const float cosR = 0.99998889; // 0.27° angular radius
    if (c > cosR) {
      float x2 = (1.0 - c) / (1.0 - cosR); // (radius fraction)^2
      float limb = 0.6 + 0.4 * sqrt(max(0.0, 1.0 - x2)); // limb darkening
      // disc radiance = E / solid angle (6.8e-5 sr), scaled down: it only needs to clip to white
      L += uSunE * T * limb * 2000.0 * (1.0 - uCloud);
    }
  }
  if (uDisc > 0.0) {
    // (as on the mountains: snow.glsl.js), and the glare round the sun itself, some 2 and 6 degrees of it
    float mu = dot(rd, uSunDir);
    L += sunHaze(mu, 1.0 - exp(-uSunHaze.w / max(rd.y, 0.03))) + uSunHaze.rgb * (0.1 * exp((mu - 1.0) * 180.0) + 0.4 * exp((mu - 1.0) * 1500.0));
  }
  if (uHighCloud > 0.0 && uDisc > 0.0) L = highCloud(L, rd);
  if (uCloud > 0.0) L = mix(L, overcastSky(rd, uSunDir, uOvercastZ), uCloud);
  // falling snow, low cloud (the sky beyond: far enough for the layer to show from below it)
  L = weatherFog(L, vec3(0.0, uObserverH, 0.0), rd, 3000.0 / max(rd.y, 1e-3), uCloudLayer.y, 1.0);
  if (uFogThin > 0.0 && uDisc > 0.0) { // a mist is never one flat grey: thicker and thinner in soft banks
    vec2 p = vec2(atan(rd.z, rd.x) * 2.6, rd.y * 5.0);
    L *= (0.88 + 0.26 * (0.62 * ocNoise(p) + 0.38 * ocNoise(p * 2.3 + 5.2))) * mix(vec3(0.95, 0.985, 1.05), vec3(1.05, 1.0, 0.93), ocNoise(p * 0.8 + 11.3));
  }
  gl_FragColor = vec4(L, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
