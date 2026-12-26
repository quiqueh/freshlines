// The snow's own relief: what wind and cold leave on it, from wind-cut ridges metres long down to crumbs. Drawn
// once on the graphics card into two tiles that repeat over the mountain, each point knowing
//   its slope (dh/dx, dh/dz), how high the snow towards the sun stands over it (as a slope: the sun is hidden where
//   that beats the sun's own), and how deep it lies in a hollow (the mean of the same, all round).
// All four grow in proportion to the relief's height, so the terrain shader (shaders/snow.glsl.js, SNOW_RELIEF) can
// make it stronger or weaker anywhere. Mipmaps keep it still when far. Our own shapes; no picture files.
//
// createSnowRelief(renderer, { size }) -> { uniforms: { tReliefWide, tReliefFine }, setSun(direction), dispose() }
import * as THREE from 'three';
import { noiseGLSL } from './shaders/snow.glsl.js';

export const TILE = { wide: 48, fine: 6 }; // m, a side (shaders/snow.glsl.js has them too)

const vert = 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }';

// Heights. The wind blows along (3, 4) / 5 in x, z (look.js uWindDir): a whole-numbered direction, so shapes that lie
// along it still meet at the tile's edges. a runs with the wind, b across it, 5 units of each to a tile's side
const heightFrag = /* glsl */`
varying vec2 vUv;
uniform int uFine;
${noiseGLSL}
ivec2 wrapCell(ivec2 c, ivec2 f) { // the same cell, wherever the tile repeats
  int m = 25 * f.x * f.y;
  ivec2 r = ivec2(3 * c.x * f.y - 4 * c.y * f.x, 4 * c.x * f.y + 3 * c.y * f.x);
  return ((r % m) + m) % m;
}
vec2 cornerGrad(ivec2 c, ivec2 f, uint seed) {
  ivec2 w = wrapCell(c, f);
  uint h = pcgHash(uint(w.x) + seed * 7919u ^ pcgHash(uint(w.y) + uint(f.x * 131 + f.y)));
  float a = float(h) * (6.2831853 / 4294967295.0);
  return vec2(cos(a), sin(a));
}
// noise along the wind: f = cells per unit of a and b; about -0.7..0.7
float wn(vec2 ab, int fa, int fb, uint seed) {
  ivec2 f = ivec2(fa, fb);
  vec2 p = ab * vec2(f), i = floor(p), t = p - i, u = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
  ivec2 c = ivec2(i);
  float v00 = dot(cornerGrad(c, f, seed), t), v10 = dot(cornerGrad(c + ivec2(1, 0), f, seed), t - vec2(1.0, 0.0));
  float v01 = dot(cornerGrad(c + ivec2(0, 1), f, seed), t - vec2(0.0, 1.0)), v11 = dot(cornerGrad(c + ivec2(1, 1), f, seed), t - vec2(1.0));
  return mix(mix(v00, v10, u.x), mix(v01, v11, u.x), u.y);
}
// what the wind cuts: a steep face towards it, a long tail behind
float cut(float phase, float face) { float f = fract(phase); return smoothstep(0.0, face, f) * pow(1.0 - f, 1.25); }

float wide(vec2 ab) { // one unit = 9.6 m
  float h = 0.30 * wn(ab, 1, 2, 1u) + 0.12 * wn(ab, 2, 4, 2u);                  // soft drifts
  float bend = 0.95 * wn(ab, 1, 5, 3u) + 0.42 * wn(ab, 3, 11, 4u) + 0.16 * wn(ab, 7, 23, 5u);
  float where = smoothstep(-0.22, 0.30, wn(ab, 1, 1, 6u) + 0.5 * wn(ab, 2, 3, 7u));
  // (in tongues a metre or two wide, some with a sharp face, most with a soft one: whole ridges read as cracks)
  float tongue = smoothstep(-0.12, 0.38, wn(ab, 2, 7, 14u) + 0.45 * wn(ab, 5, 13, 15u)), face = mix(0.16, 0.42, smoothstep(-0.3, 0.2, wn(ab, 2, 5, 16u)));
  h += 0.21 * where * tongue * cut(3.0 * ab.x + 1.5 * bend, face);                       // ridges ~3 m apart
  float bend2 = 0.8 * wn(ab, 3, 9, 8u) + 0.35 * wn(ab, 7, 21, 9u);
  float where2 = smoothstep(-0.12, 0.34, wn(ab, 2, 2, 10u) + 0.4 * wn(ab, 4, 5, 11u));
  h += 0.070 * where2 * (0.35 + 0.65 * tongue) * cut(8.0 * ab.x + 1.7 * bend2, 0.7 * face + 0.08);                     // ...and ~1.2 m
  h += 0.045 * wn(ab, 6, 9, 17u) + 0.036 * wn(ab, 11, 17, 12u) + 0.016 * wn(ab, 25, 31, 13u);                // lumps
  return h;
}
float fine(vec2 ab, vec2 uv) { // one unit = 1.2 m
  float bend = 0.95 * wn(ab, 1, 2, 21u) + 0.42 * wn(ab, 2, 4, 22u) + 0.06 * wn(ab, 7, 9, 32u);
  float where = smoothstep(-0.10, 0.32, wn(ab, 1, 1, 23u) + 0.4 * wn(ab, 2, 3, 24u));
  float h = 0.0078 * where * cut(8.0 * ab.x + 1.2 * bend, 0.38);                 // ripples 15 cm apart
  h += 0.0150 * wn(ab, 4, 5, 25u) + 0.0075 * wn(ab, 9, 11, 26u) + 0.0032 * wn(ab, 23, 25, 27u) + 0.0011 * wn(ab, 61, 67, 28u);
  // crumbs, small and broken, lying together here and there
  const float N = 60.0;
  vec2 q = uv * N, c0 = floor(q);
  float some = 0.03 + 0.30 * smoothstep(0.12, 0.42, wn(ab, 1, 2, 29u) + 0.4 * wn(ab, 3, 4, 30u)), rough = 0.35 * wn(ab, 31, 37, 31u);
  float crumbs = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = c0 + vec2(i, j);
    vec3 r = hash32(mod(c, N) + 53.0);
    if (r.z > some) continue;
    float big = fract(r.z * 917.0), R = mix(0.08, 0.26, big * big);                // of a cell (10 cm)
    vec2 way = vec2(cos(r.x * 6.28), sin(r.x * 6.28)), o = q - c - 0.5 - 0.5 * (r.xy - 0.5);
    float d = length(vec2(dot(o, way), 1.6 * dot(o, vec2(-way.y, way.x)))) / R + rough;
    crumbs = max(crumbs, R * 0.1 * 0.5 * smoothstep(1.0, 0.35, d));
  }
  return h + crumbs;
}
void main() {
  vec2 ab = vec2(3.0 * vUv.x + 4.0 * vUv.y, -4.0 * vUv.x + 3.0 * vUv.y);
  gl_FragColor = vec4(uFine == 1 ? fine(ab, vUv) : wide(ab), 0.0, 0.0, 1.0);
}`;

// The tile the terrain reads: slopes, the way to the sun, hollows
const reliefFrag = /* glsl */`
varying vec2 vUv;
uniform sampler2D tHeight;
uniform float uTexel;   // m
uniform float uSize;    // texels a side
uniform vec2 uSunWay;   // unit, towards the sun, over the ground
float H(vec2 at) { return texture2D(tHeight, at / uSize).r; }   // (at: texels; it repeats)
void main() {
  vec2 at = vUv * uSize;
  float h = H(at);
  vec2 g = vec2(H(at + vec2(1.0, 0.0)) - H(at - vec2(1.0, 0.0)), H(at + vec2(0.0, 1.0)) - H(at - vec2(0.0, 1.0))) / (2.0 * uTexel);
  float sun = 0.0;
  for (int i = 1; i <= 56; i++) { float s = float(i) * (1.0 + float(i) * 0.012); sun = max(sun, (H(at + uSunWay * s) - h) / (s * uTexel)); }
  float round_ = 0.0;
  for (int k = 0; k < 12; k++) {
    float a = float(k) * 0.5235988 + 0.2, up = 0.0;
    vec2 d = vec2(cos(a), sin(a));
    for (int i = 0; i < 7; i++) { float s = 1.5 * pow(1.75, float(i)); up = max(up, (H(at + d * s) - h) / (s * uTexel)); }
    round_ += up / 12.0;
  }
  gl_FragColor = vec4(g, sun, round_);
}`;

export function createSnowRelief(renderer, { size = 1024 } = {}) {
  const target = (type, mips) => new THREE.WebGLRenderTarget(size, size, {
    format: THREE.RGBAFormat, type, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    magFilter: THREE.LinearFilter, minFilter: mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter, generateMipmaps: mips,
    anisotropy: mips ? Math.min(4, renderer.capabilities.getMaxAnisotropy()) : 1,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  const cam = new THREE.Camera();
  // (heights in full floats: a half float is off by up to 0.1 mm here, and the slope is what two texels differ by.
  // Where the card can't draw or smooth those, halves)
  const ext = renderer.extensions, full = ext.has('EXT_color_buffer_float') && ext.has('OES_texture_float_linear');
  const draw = (frag, uniforms, into) => {
    quad.material = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
    const was = renderer.getRenderTarget();
    renderer.setRenderTarget(into);
    renderer.render(quad, cam);
    renderer.setRenderTarget(was);
    quad.material.dispose();
  };
  const tiles = ['wide', 'fine'].map((name) => ({ name, height: target(full ? THREE.FloatType : THREE.HalfFloatType, false), relief: target(THREE.HalfFloatType, true) }));
  for (const t of tiles) draw(heightFrag, { uFine: { value: t.name === 'fine' ? 1 : 0 } }, t.height);

  const way = new THREE.Vector2();
  return {
    uniforms: { tReliefWide: { value: tiles[0].relief.texture }, tReliefFine: { value: tiles[1].relief.texture } },
    setSun(dir) {
      if (Math.hypot(dir.x, dir.z) < 1e-3) return;
      const x = way.x, y = way.y;
      way.set(dir.x, dir.z).normalize();
      if (Math.hypot(x - way.x, y - way.y) < 1e-4) return;
      for (const t of tiles) draw(reliefFrag, { tHeight: { value: t.height.texture }, uTexel: { value: TILE[t.name] / size }, uSize: { value: size }, uSunWay: { value: way } }, t.relief);
    },
    dispose() { for (const t of tiles) { t.height.dispose(); t.relief.dispose(); } quad.geometry.dispose(); },
  };
}
