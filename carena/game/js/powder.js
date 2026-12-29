// The snow the board throws up, drawn as powder (?cloud=0 for the streaks of spray.js): fine loose grains, and a soft cloud
// of dust that hangs, drifts with the wind, thins into wisps and catches the sun. Resort-agnostic. How much, from where and
// for how long comes from powder-place.js (pure, tested).
//
// createPowder({ terrain, look, softAt, few, plume }) -> { object3d, update(state, dt, gate), reset(), stats(), snowSunVisibility }
//   gate: false where there is no snow to throw (bare ground, rock, in the air); few: a phone, a smaller cloud
//   plume: the arcade game's, a tall white curtain in every hard turn (powder-place.js); it goes thin where it would hide the rider
//
// Each bit is written once, when it leaves the board; the graphics chip works out where it is from then on.
//   grains  specks of a few mm, drawn as long as they move in 1/220 s past the camera; one smaller than a pixel covers less
//           of it instead of being drawn bigger, so far off they are a mist, not dots. A few glint as they turn
//   cloud   wisps drawn once at the start (nothing downloaded); lit from the sun's side, bluer away from it, glowing against
//           the sun, its shadow on the snow; they fade into the snow under them, and right in front of the eye
// Light in the scene's own units (look.info()), as white against the snow as the look draws it, tone mapped with the rest;
// in bad weather the sun is lost in the low cloud, and the fog lies between it and the eye, as for everything else.
import * as THREE from 'three';
import { makeNoiseField, sampleNoise } from './noise.js';
import { noiseGLSL, weatherFogGLSL, cloudTopGLSL } from './shaders/snow.glsl.js';
import { createSnowLight } from './snow-light.js';
import { createPowderLogic, AIR, AIR_PLUME, GRAIN, PUFF } from './powder-place.js';

const GRAINS = 16000, PUFFS = 240, FEW_GRAINS = 7000, FEW_PUFFS = 90; // most in the air at once
const PLUME_GRAINS = 12000, PLUME_PUFFS = 640;        // ...with a plume
const WIND = 0.7;                                   // m/s near the snow
const f = (x) => x.toFixed(4);

// where a bit is, t s after it left: flyAt() of powder-place.js
const flyGLSL = (kind, air) => /* glsl */`
uniform vec2 uWind; uniform float uTime;
vec3 fly(vec3 p, vec3 v, float t) {
  const float k = ${f(air[kind].drag)}, g = ${f(air[kind].fall)};
  vec2 w = uWind * ${f(air[kind].wind)}; float e = (1.0 - exp(-k * t)) / k;
  return vec3(p.x + w.x * t + (v.x - w.x) * e, p.y + (v.y + g / k) * e - g / k * t, p.z + w.y * t + (v.z - w.y) * e);
}`;
// a piece of the cloud: where, how far on in its life, m from its middle to its edge, how much it covers
const puffGLSL = (air) => /* glsl */`
attribute vec4 aFrom, aGo, aLook, aSnow;
uniform float uNext, uCount; // the piece to be replaced next, of how many
${flyGLSL(PUFF, air)}
vec3 puffAt(float t, out float age, out float R, out float thin) {
  float seed = aLook.w; age = t / aGo.w; R = 0.5 * mix(aLook.x, aLook.y, 1.0 - exp(-2.6 * t)) * (1.0 + 0.25 * age);
  vec3 p = fly(aFrom.xyz, aGo.xyz, t);
  // eddies push it about once it has slowed
  p += R * 0.35 * smoothstep(0.2, 1.5, t) * vec3(sin(1.1 * t + seed * 40.0), 0.5 * sin(0.9 * t + seed * 71.0), sin(1.3 * t + seed * 23.0));
  p.y += max(0.0, 0.42 * R - (p.y - aSnow.x - dot(aSnow.yz, p.xz - aFrom.xz))); // it lies on the snow, it doesn't sink in
  thin = aLook.z * pow(0.5 * aLook.x / R, 0.5) * smoothstep(0.0, 0.05, t) * pow(1.0 - age, 1.2); // as much snow, over more and more air
  thin *= smoothstep(0.0, 0.2, mod(float(gl_InstanceID) - uNext + uCount, uCount) / uCount); // gone before its place is taken
  return p;
}`;
const lightGLSL = /* glsl */`
uniform vec3 uSun, uSunC, uSkyC; uniform float uSnowTone;
const float SPI = 3.14159265; const vec3 WHITE = vec3(0.90, 0.92, 0.95);
// light scattered on through loose snow, mostly the way it was going: it glows when you look towards the sun
float onward(float c, float g) { return (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5) / (4.0 * SPI); }`;

// (plume) how much of a bit is left where it comes between the eye and the rider: little, or your own snow would hide you. p: where; R: m to its edge
const clearGLSL = /* glsl */`
uniform vec3 uRider; // the middle of the body
float clearOf(vec3 p, float R) {
  vec3 q = (viewMatrix * vec4(p, 1.0)).xyz, him = (viewMatrix * vec4(uRider, 1.0)).xyz;
  if (him.z > -0.5) return 1.0;
  float k = q.z / him.z, off = length(q.xy - him.xy * k), body = 0.8 * k; // (seen at the bit's own distance)
  return 1.0 - 0.85 * smoothstep(-0.2, 0.5, q.z - him.z) * (1.0 - smoothstep(body + 0.15 * R, body + 0.85 * R + 0.1, off));
}`;

// the light that reaches a bit, and the fog in front of it (vertex shader). uSnowTone: how white the look draws the snow
const mistGLSL = (foggy) => /* glsl */`
${foggy ? `vec3 vWorldPos;\n${noiseGLSL}${weatherFogGLSL}${cloudTopGLSL}` : ''}
void lightAt(vec3 p, out vec3 sun, out vec3 sky) {
  sun = uSunC; sky = uSkyC;
  ${foggy ? 'vWorldPos = p; float left = weatherSun(p); sun *= left; sky = mix(SPI * uCloudBaseLight, sky, left);' : ''}
  float bright = smoothstep(0.0, 2.0, sun.g); // in the sun it is brighter than the snow under it; in shade and under cloud, as the snow
  sun *= 0.68; sky *= mix(min(1.7 * uSnowTone, 1.08), 0.68, bright);
}
// how much of it comes through (a), and the fog's own light (rgb)
vec4 mistAt(vec3 p) {
  ${foggy ? `if (uFogDensity <= 0.0 && uCloudLayer.w <= 0.0) return vec4(0.0, 0.0, 0.0, 1.0);
  vec3 v = p - cameraPosition; float d = max(length(v), 0.01), top = uCloudLayer.w > 0.0 ? cloudTopHere() : 0.0;
  vec3 l = weatherFog(vec3(0.0), cameraPosition, v / d, d, top, 1.0);
  return vec4(l, weatherFog(vec3(1.0), cameraPosition, v / d, d, top, 1.0).g - l.g);` : 'return vec4(0.0, 0.0, 0.0, 1.0);'}
}`;

// four wisps in one picture: r how thick, gb which way it bulges, a a finer pattern it thins out by
let wisps = null;
function wispTexture() {
  if (wisps) return wisps;
  const N = 128, S = N * 2, noise = makeNoiseField(128, 16), d = new Float32Array(S * S), out = new Uint8Array(S * S * 4);
  const fbm = (x, y, n) => { let s = 0, a = 0.5; for (let i = 0; i < n; i++, a *= 0.5, x = x * 2.03 + 5.1, y = y * 2.03 + 9.7) s += a * sampleNoise(noise, x, y); return s; };
  const at = (x, y) => Math.min(N - 1, Math.max(0, x)) + Math.min(N - 1, Math.max(0, y)) * S;
  for (let c = 0; c < 4; c++) {
    const o = (c % 2) * N + (c >> 1) * N * S, ox = c * 3.7, oy = c * 5.3;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = (x + 0.5) / N * 2 - 1, v = (y + 0.5) / N * 2 - 1;
      const wx = fbm(u * 1.1 + ox, v * 1.1 + oy, 3), wy = fbm(u * 1.1 + ox + 7.7, v * 1.1 + oy + 2.2, 3); // drawn out along eddies
      const r = Math.hypot(u + 0.75 * wx, v + 0.75 * wy), n = fbm(u * 2.1 + 1.6 * wx + oy, v * 2.1 + 1.6 * wy + ox, 5);
      const edge = Math.max(0, 1 - Math.hypot(u, v)), t = Math.max(0, 1 - r * 1.15) * 1.15 + 0.95 * n * Math.min(1, edge * 3);
      d[o + x + y * S] = Math.min(1, Math.max(0, t)) * Math.min(1, edge * 5);
      out[(o + x + y * S) * 4 + 3] = 255 * Math.min(1, Math.max(0, 0.5 + 1.1 * fbm(u * 4.3 + wx + ox, v * 4.3 + wy + oy, 4)));
    }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      let gx = 0, gy = 0; const R = 5; // (bulges, not every thread)
      for (let k = 1; k <= R; k += 2) { gx += d[o + at(x + k, y)] - d[o + at(x - k, y)]; gy += d[o + at(x, y + k)] - d[o + at(x, y - k)]; }
      const i = (o + x + y * S) * 4; out[i] = 255 * d[o + x + y * S];
      out[i + 1] = 255 * Math.min(1, Math.max(0, 0.5 - gx * 0.55)); out[i + 2] = 255 * Math.min(1, Math.max(0, 0.5 - gy * 0.55));
    }
  }
  wisps = new THREE.DataTexture(out, S, S, THREE.RGBAFormat);
  wisps.magFilter = THREE.LinearFilter; wisps.minFilter = THREE.LinearMipmapLinearFilter; wisps.generateMipmaps = true; wisps.needsUpdate = true;
  return wisps;
}

export function createPowder({ terrain, look, softAt = null, few = false, plume = false, powder = null }) {
  const AIRS = plume ? AIR_PLUME : AIR, most = plume && !few ? [PLUME_GRAINS, PLUME_PUFFS] : few ? [FEW_GRAINS, FEW_PUFFS] : [GRAINS, PUFFS];
  const w = look?.terrainUniforms?.uWindDir?.value ?? { x: 0.6, y: 0.8 }, wind = { x: w.x * WIND, z: w.y * WIND };
  const logic = createPowderLogic({ softAt, wind, plume, powder });
  const shared = {
    uTime: { value: 0 }, uWind: { value: new THREE.Vector2(wind.x, wind.z) }, uSun: { value: look?.sunDirection ?? new THREE.Vector3(0, 1, 0) },
    uSunC: { value: new THREE.Vector3(3, 3, 3) }, uSkyC: { value: new THREE.Vector3(1, 1.1, 1.3) }, uNext: { value: 0 }, uCount: { value: most[1] }, ...(plume ? { uRider: { value: new THREE.Vector3() } } : {}),
  };
  const light = createSnowLight({ terrain, look, sun: shared.uSunC.value, sky: shared.uSkyC.value });
  const air = look?.atmosphereUniforms, mist = mistGLSL(!!air);
  Object.assign(shared, air, { uSnowTone: look?.snowLike?.uniforms.uSnowTone ?? { value: 0.9 } });

  // one quad for each bit, its numbers in a ring: the newest takes the oldest one's place
  const ring = (count, attrs) => {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
    geo.setIndex([0, 1, 2, 2, 1, 3]); geo.instanceCount = count;
    const list = attrs.map((name) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage); geo.setAttribute(name, a); return a; });
    let next = 0, fresh = 0;
    return {
      geo, get next() { return next; },
      add(...values) { values.forEach((v, i) => list[i].array.set(v, next * 4)); next = (next + 1) % count; fresh = Math.min(count, fresh + 1); },
      send() { // only what is new
        if (!fresh) return;
        const from = next - fresh;
        for (const a of list) {
          if (from >= 0) a.addUpdateRange(from * 4, fresh * 4); else { a.addUpdateRange(0, next * 4); a.addUpdateRange((count + from) * 4, -from * 4); }
          a.needsUpdate = true;
        }
        fresh = 0;
      },
      clear() { for (const a of list) { a.array.fill(0); a.clearUpdateRanges(); a.needsUpdate = true; } next = fresh = 0; },
      alive: (now) => { let n = 0; for (let i = 0; i < count; i++) if (now - list[0].array[i * 4 + 3] < list[1].array[i * 4 + 3]) n++; return n; },
    };
  };
  const grains = ring(most[0], ['aFrom', 'aGo', 'aLook']);          // x y z born | vx vy vz life | size seed . .
  const puffs = ring(most[1], ['aFrom', 'aGo', 'aLook', 'aSnow']); // ... | size grown thick seed | the snow under it: y, slope x, slope z

  const grainMat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uRes: { value: new THREE.Vector2(1, 1) }, uScale: { value: 600 }, uCamV: { value: new THREE.Vector3() } },
    vertexShader: /* glsl */`
      attribute vec4 aFrom, aGo, aLook;
      uniform vec2 uRes; uniform float uScale; uniform vec3 uCamV;
      varying vec4 vQ, vC; // along, across, half the streak, half the width (pixels); its light and how much it covers
      ${flyGLSL(GRAIN, AIRS)}
      ${lightGLSL}
      ${mist}${plume ? clearGLSL : ''}
      void main() {
        float t = uTime - aFrom.w, seed = aLook.y;
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vQ = vec4(0.0); vC = vec4(0.0);
        if (t < 0.0 || t >= aGo.w || aGo.w <= 0.0) return;
        vec3 p = fly(aFrom.xyz, aGo.xyz, t);
        vec4 c0 = projectionMatrix * viewMatrix * vec4(p, 1.0);
        if (c0.w < 0.25) return;
        // as long as it moves while a shutter is open, as the camera sees it
        vec3 v = (p - fly(aFrom.xyz, aGo.xyz, max(t - 0.01, 0.0))) / max(min(t, 0.01), 1e-4) - uCamV;
        vec4 c1 = projectionMatrix * viewMatrix * vec4(p - v / ${plume ? '480.0' : '220.0'}, 1.0);
        vec2 s0 = c0.xy / c0.w * uRes * 0.5, dir = c1.w > 0.25 ? s0 - c1.xy / c1.w * uRes * 0.5 : vec2(0.0);
        float wide = aLook.x * uScale / c0.w, w = max(wide, 1.3), len = length(dir), l = min(len, 3.0 + 1.6 * w);
        vec2 ax = len > 0.01 ? dir / len : vec2(1.0, 0.0), ay = vec2(-ax.y, ax.x);
        float hw = 0.5 * w + 0.5, hl = hw + 0.5 * l;
        gl_Position = vec4((s0 - ax * 0.5 * l + ax * position.x * hl + ay * position.y * hw) / (uRes * 0.5) * c0.w, c0.z, c0.w);
        vQ = vec4(position.x * hl, position.y * hw, 0.5 * l, 0.5 * w);
        // smaller than a pixel, it covers that much less of it; and a streak spreads one grain over its length
        float cover = min(1.0, wide * wide / (w * w) * 1.6) * w / (w + 0.55 * l);
        vec3 view = normalize(p - cameraPosition);
        // the sunlit share of it seen from here (1 with the sun behind you, a third side-on), and what goes through it
        float ca = clamp(dot(uSun, -view), -1.0, 1.0), al = acos(ca), lit = (sin(al) + (SPI - al) * ca) / SPI;
        vec3 sun, sky; lightAt(p, sun, sky); vec4 fog = mistAt(p);
        vec3 c = WHITE * (sun * (0.35 + 0.65 * lit) * (0.75 + 0.5 * seed) * 1.25 + sky * 1.1) / SPI + sun * onward(-ca, 0.6) * 0.45;
        // a flat side catches the sun for an instant as it tumbles
        float turn = sin(uTime * (9.0 + 23.0 * fract(seed * 7.3)) + seed * 91.0);
        float glint = smoothstep(0.985, 1.0, turn) * step(0.72, fract(seed * 13.7));
        glint *= w / (w + 1.5 * l); // (a point of light: drawn out, it would be a dash)
        c += sun * glint * 0.6; cover = min(1.0, cover * (1.0 + 1.5 * glint)) * (1.0 - 0.6 * smoothstep(1.8, 4.5, w));
        ${plume ? 'c *= 1.9 * (0.75 + 0.6 * fract(seed * 31.0)); cover *= clearOf(p, 0.2);' : ''}
        vC = vec4(c * fog.a + fog.rgb, cover * smoothstep(0.6, 3.6, c0.w) * (1.0 - smoothstep(0.75, 1.0, t / 1.6)));
      }`,
    fragmentShader: /* glsl */`
      varying vec4 vQ, vC;
      void main() {
        float r = length(vec2(max(abs(vQ.x) - vQ.z, 0.0), vQ.y));
        gl_FragColor = vec4(vC.rgb, vC.a * (1.0 - smoothstep(vQ.w - 0.5, vQ.w + 0.5, r)));
        if (gl_FragColor.a < 0.004) discard;
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false,
  });

  const puffMat = new THREE.ShaderMaterial({
    uniforms: { ...shared, tWisps: { value: wispTexture() } },
    vertexShader: /* glsl */`
      varying vec2 vUv; varying vec4 vS, vSunQ, vMist; varying vec3 vSun, vSky;${plume ? ' varying float vOwn;' : ''}
      ${puffGLSL(AIRS)}
      ${lightGLSL}
      ${mist}${plume ? clearGLSL : ''}
      void main() {
        float t = uTime - aFrom.w, seed = aLook.w;
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vUv = vec2(0.0); vS = vSunQ = vMist = vec4(0.0); vSun = vSky = vec3(0.0);${plume ? ' vOwn = 1.0;' : ''}
        if (t < 0.0 || t >= aGo.w || aGo.w <= 0.0) return;
        float age, R, thin; vec3 p = puffAt(t, age, R, thin); vec2 slope = aSnow.yz;
        float d = distance(p, cameraPosition), near = ${plume ? 'smoothstep(0.7 + 0.35 * R, 1.8 + 0.9 * R, d)' : 'smoothstep(0.6 + 0.6 * R, 2.2 + 1.6 * R, d)'};
        if (near <= 0.0) return;${plume ? '\n        near *= clearOf(p, R);' : ''}
        // facing the eye, turned its own way and slowly turning; drawn out along its flight while it is fast
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]), to = cross(right, up);
        vec3 v = aGo.xyz * exp(-${f(AIRS[PUFF].drag)} * t); vec2 vs = vec2(dot(v, right), dot(v, up)); float fast = length(vs);
        float own = seed * 6.2832 + (fract(seed * 17.0) - 0.5) * 0.7 * t, c = cos(own), s = sin(own);
        vec2 q = position.xy, turned = vec2(c * q.x - s * q.y, s * q.x + c * q.y), dir = fast > 0.05 ? vs / fast : vec2(1.0, 0.0);
        float pull = min(0.16 * fast, 1.1);
        turned += dir * dot(turned, dir) * pull;
        vec3 at = p + (right * turned.x + up * turned.y) * R;
        gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
        float cell = floor(fract(seed * 5.7) * 4.0);
        vUv = (vec2(mod(cell, 2.0), floor(cell * 0.5)) + 0.5 + 0.496 * q) * 0.5;
        vS = vec4(at.y - (aSnow.x + dot(slope, at.xz - aFrom.xz)), 0.22 * R + 0.03, thin * near / (1.0 + 0.25 * pull), age);
        // the sun as the wisp's own picture lies
        vec3 sun = vec3(dot(uSun, right), dot(uSun, up), dot(uSun, to));
        vSunQ = vec4(c * sun.x + s * sun.y, -s * sun.x + c * sun.y, sun.z, onward(dot(normalize(p - cameraPosition), uSun), 0.55));
        lightAt(p, vSun, vSky); vMist = mistAt(p);${plume ? ' vOwn = 0.86 + 0.28 * fract(seed * 31.7);' : ''}
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D tWisps;
      varying vec2 vUv; varying vec4 vS, vSunQ, vMist; varying vec3 vSun, vSky;${plume ? ' varying float vOwn;' : ''}
      ${lightGLSL}
      void main() {
        vec4 w = texture2D(tWisps, vUv);
        // it breaks up into wisps as it ages, from its thin parts inwards; and it fades into the snow
        float a = smoothstep(0.0, 0.75, w.r - (0.15 + 0.75 * vS.w) * (1.0 - w.a) * 0.9) * vS.z * smoothstep(-0.2, 1.0, vS.x / vS.y);
        if (a < 0.004) discard;
        vec2 b = (w.gb - 0.5) * 2.0; vec3 n = normalize(vec3(b * 1.3, 0.75));
        // lit from the sun's side, light seeping through the rest; low down and in its thick parts less of it arrives
        float lit = smoothstep(-0.9, 1.0, dot(n, vSunQ.xyz)), deep = w.r * (0.55 + 0.45 * (1.0 - smoothstep(0.0, 0.6, vS.x)));
        vec3 c = WHITE * (vSun * mix(0.22, 1.75, lit) * (1.0 - 0.45 * deep) + vSky * (1.2 - 0.3 * deep)) / SPI + vSun * vSunQ.w * 0.55 * (1.0 - 0.5 * deep);
        ${plume ? `// a plume is thick: the light goes round in it, so its dark side is never black; white on top and towards the sun, bluer
        // in its folds and near the snow, each piece a little different, and its thin edges glow against the sun
        float bulge = 0.5 + 0.5 * dot(normalize(vec3(b * 2.2, 0.6)), normalize(vSunQ.xyz + vec3(0.0, 0.0, 0.35))), high = smoothstep(0.0, 1.5, vS.x);
        c = WHITE * (vSun * mix(0.62, 2.0, bulge * bulge) * mix(0.72, 1.05, high) + vSky * mix(1.7, 2.1, high)) / SPI * vOwn * vec3(0.98, 1.02, 1.08) + vSun * vSunQ.w * (0.8 - 0.6 * w.r);` : ''}
        gl_FragColor = vec4(c * vMist.a + vMist.rgb, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false,
  });

  // the cloud's own shadow: each piece's, soft, lying on the snow where the sun puts it (it only darkens, as the track does)
  const shadeMat = new THREE.ShaderMaterial({
    uniforms: shared,
    vertexShader: /* glsl */`
      varying vec2 vQ; varying float vA;
      ${puffGLSL(AIRS)}
      ${lightGLSL}
      ${mist}
      void main() {
        float t = uTime - aFrom.w;
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vQ = vec2(0.0); vA = 0.0;
        if (t < 0.0 || t >= aGo.w || aGo.w <= 0.0) return;
        float age, R, thin; vec3 p = puffAt(t, age, R, thin), n = normalize(vec3(-aSnow.y, 1.0, -aSnow.z));
        float down = dot(uSun, n); if (down < 0.08) return;
        vec3 at = p - uSun * dot(p - vec3(aFrom.x, aSnow.x, aFrom.z), n) / down;
        vec3 side = normalize(cross(n, uSun)), away = cross(side, n); // longer the lower the sun
        float wide = 1.2 * R + 0.35; // (wider than a small piece is: many of them make one soft shadow, not a row of spots)
        at += (side * position.x + away * position.y / max(down, 0.3)) * wide + n * 0.04;
        gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0); vQ = position.xy;
        vec3 sunC, skyC; lightAt(p, sunC, skyC); float sun = dot(sunC, vec3(0.33)) * down, sky = dot(skyC, vec3(0.33));
        vA = 0.6 * thin * (R * R / (wide * wide)) * sun / (sun + sky);
      }`,
    fragmentShader: /* glsl */`
      varying vec2 vQ; varying float vA;
      void main() {
        float r = dot(vQ, vQ), a = vA * max(0.0, 1.0 - r) * exp(-1.5 * r);
        gl_FragColor = vec4(vec3(1.0) - a * vec3(1.0, 0.82, 0.55), 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true,
    side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, toneMapped: false,
  });

  const shade = new THREE.Mesh(puffs.geo, shadeMat), cloud = new THREE.Mesh(puffs.geo, puffMat), specks = new THREE.Mesh(grains.geo, grainMat), group = new THREE.Group();
  group.name = 'spray'; shade.name = 'powder-shade'; cloud.name = 'powder-cloud'; specks.name = 'powder-grains';
  shade.renderOrder = 2.5; cloud.renderOrder = 3; specks.renderOrder = 3.1;
  for (const m of [shade, cloud, specks]) { m.frustumCulled = false; group.add(m); }
  // how the camera moves (for the streaks): from picture to picture; a cut to another view is not a move
  const was = new THREE.Vector3(), moved = new THREE.Vector3(), size = new THREE.Vector2(); let wasAt = -1;
  specks.onBeforeRender = (r, _s, cam) => {
    const U = grainMat.uniforms; r.getDrawingBufferSize(size); U.uRes.value.copy(size); U.uScale.value = size.y * 0.5 * cam.projectionMatrix.elements[5];
    const now = shared.uTime.value, dt = now - wasAt;
    if (dt <= 0) return;
    moved.setFromMatrixPosition(cam.matrixWorld).sub(was).divideScalar(dt);
    if (moved.length() > 60 || dt > 0.2) moved.set(0, 0, 0);
    U.uCamV.value.lerp(moved, 0.5); was.setFromMatrixPosition(cam.matrixWorld); wasAt = now;
  };

  const n = { x: 0, y: 1, z: 0 }, under = { y: 0, nx: 0, ny: 1, nz: 0 };
  let time = 0;
  const born = (b) => {
    const at = time - b.ago;
    if (b.kind === GRAIN) grains.add([b.x, b.y, b.z, at], [b.vx, b.vy, b.vz, b.life], [b.size, b.seed, 0, 0]);
    else puffs.add([b.x, b.y, b.z, at], [b.vx, b.vy, b.vz, b.life], [b.size, b.grown, b.thick, b.seed], [b.gy, b.sx, b.sz, 0]);
  };
  function update(s, dt, gate = true) {
    time += dt; shared.uTime.value = time;
    light.update(s.position, dt);
    if (plume) { const e = s.edgeAngle || 0, up = 0.8 * Math.cos(e), out = 0.8 * Math.sin(e), p = s.position, m = s.normal; shared.uRider.value.set(p.x + m.x * up + Math.cos(s.heading) * out, p.y + m.y * up, p.z + m.z * up + Math.sin(s.heading) * out); }
    if (gate) { const p = s.position; terrain.normalAt(p.x, p.z, n); under.y = terrain.heightAt(p.x, p.z); under.nx = n.x; under.ny = n.y; under.nz = n.z; }
    logic.step(s, dt, gate ? under : null, born);
    grains.send(); puffs.send(); shared.uNext.value = puffs.next;
  }
  function reset() { logic.reset(); grains.clear(); puffs.clear(); light.reset(); time = 0; wasAt = -1; shared.uTime.value = 0; }

  return { object3d: group, update, relight: (s) => light.now(s.position), reset, stats: () => ({ grains: grains.alive(time), puffs: puffs.alive(time) }), get snowSunVisibility() { return light.snowSunVisibility; } };
}
