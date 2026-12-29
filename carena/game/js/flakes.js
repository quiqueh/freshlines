// Falling snow for Carena, new (Freshlines' is snowfall.js, dots that sway each on its own). What makes it look real:
//   the wind carries it, all of it together, in gusts (snow-air.js), and eddies of the air swirl neighbours the same way;
//   a big flake falls faster and flutters round as it comes down; it comes in veils, thick here and thin there, that the wind moves along;
//   each is drawn as far as it goes past the eye while the shutter is open (its own way less the camera's), so at speed it is a fine
//   line towards you and standing still a flake; it covers no more for that: the longer the line, the fainter;
//   they are as big as real ones, some mm: one smaller than a pixel covers less of it, so far off they are a haze and not dots;
//   the rider goes through it: it parts round him, is drawn along behind him and whirls there;
//   right in front of the eye they are big, soft and nearly nothing, out of focus;
//   and they have the light of the air round them: white against rocks and pines, a little dark against the sky.
// All of it on the graphics chip: boxes of flakes that go with the camera, each flake wrapped round it. Resort-agnostic.
//
// createFlakes({ look, renderer, few }) -> { object3d, setRate(0..1), update(camera, air, dt, rider) }
//   few: a phone; air: snow-air.js; dt 0: held still; rider: { at: the middle of him, v: m/s, both {x, y, z} }
import * as THREE from 'three';
import { SIZE, FALL } from './snow-air.js';

const BOXES = [[11, 9, 0.24], [30, 20, 0.44], [84, 44, 0.32]]; // m across, m high, share of the flakes: thick round you, and far out
const COUNT = 34000, FEW = 26000;
const SHUTTER = 1 / 75;                                        // s
const LIGHT = [4.6, 2.9, 2.3];                                 // uLook
const n = (x) => x.toFixed(5);

const vert = /* glsl */`
attribute vec4 aSeed;               // xyz: its place in the box, w: what else is its own
uniform vec3 uCam, uCamV;           // where the camera is and how it goes (m, m/s)
uniform vec3 uBody, uGo;            // the rider too
uniform vec2 uWind, uDrift, uRes;
uniform float uTime, uRate, uScale; // uScale: pixels a metre covers, 1 m away
uniform vec3 uAir, uLook;           // the air's light; how much a flake covers, how bright it is before the ground, before the sky
varying vec2 vAt; varying vec3 vLook; varying vec4 vC;
float h1(float x) { return fract(sin(x * 91.17) * 4375.85); }
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
// how the air swirls it aside (m): two sizes of eddy, made so that the air neither gathers nor empties anywhere; and its own flutter
vec3 swirl(vec3 p, float t, float r, float big) {
  vec3 a = p * 0.62 + vec3(0.0, 0.5 * t, 0.0), b = p.yzx * 1.75 + 1.9 * t;
  vec3 s = 0.42 * vec3(sin(a.z + 0.9 * t) + cos(a.y), 0.6 * (sin(a.x + 0.7 * t) + cos(a.z)), sin(a.y) + cos(a.x + 0.8 * t));
  s += 0.10 * vec3(sin(b.y) + cos(b.x), sin(b.z) + cos(b.y), sin(b.x) + cos(b.z));
  float w = t * mix(7.0, 11.0, h1(r + 0.3)) + r * 60.0;
  return s + mix(0.006, 0.055, big) * vec3(cos(w), 0.35 * sin(2.0 * w), sin(w));
}
// where the rider's going through it has put it: parted round him, drawn along behind him for some metres, and whirling there
vec3 stir(vec3 p, vec3 body, float r) {
  vec3 d = p - body; float v = length(uGo); if (dot(d, d) > 64.0) return p;
  vec3 way = uGo / max(v, 0.1); float on = dot(d, way), fast = min(v / 14.0, 1.4); vec3 off = d - way * on; float o2 = dot(off, off);
  float trail = fast * exp(-o2 / 0.75) * smoothstep(0.7, -0.5, on) * exp(min(on, 0.0) / 2.6);
  p += d / max(length(d), 0.05) * 0.2 * exp(-dot(d * vec3(1.0, 0.6, 1.0), d) / 0.55);
  return p + way * 1.1 * trail + 0.38 * trail * vec3(sin(3.1 * on + r * 40.0), cos(2.3 * on + r * 23.0), sin(2.7 * on + r * 71.0));
}
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vAt = vec2(0.0); vLook = vec3(1.0); vC = vec4(0.0);
  float r = aSeed.w, r1 = h1(r), r2 = h1(r + 1.7), r3 = h1(r + 3.1);
  vec2 box = r1 < ${n(BOXES[0][2])} ? vec2(${n(BOXES[0][0])}, ${n(BOXES[0][1])}) : r1 < ${n(BOXES[0][2] + BOXES[1][2])} ? vec2(${n(BOXES[1][0])}, ${n(BOXES[1][1])}) : vec2(${n(BOXES[2][0])}, ${n(BOXES[2][1])});
  vec3 B = box.xyx;
  float big = pow(r2, ${n(SIZE.most)}), size = mix(${n(SIZE.small)}, ${n(SIZE.big)}, big), fall = (${n(FALL.slowest)} + ${n(FALL.more)} * size) * mix(0.85, 1.15, r3);
  // where the wind has carried it, wrapped round the camera
  vec3 p = aSeed.xyz * B + vec3(uDrift.x, -fall * uTime, uDrift.y), rel = mod(p - uCam, B) - 0.5 * B;
  if ((viewMatrix * vec4(uCam + rel, 1.0)).z > 1.2) return;                // (behind the eye)
  vec3 at = uCam + rel, go = vec3(uWind.x, -fall, uWind.y), was = at - go * ${n(SHUTTER)};
  at += swirl(at, uTime, r, big); was += swirl(was, uTime - ${n(SHUTTER)}, r, big);
  at = stir(at, uBody, r); was = stir(was, uBody - uGo * ${n(SHUTTER)}, r);
  // thick and thin veils, that go with the wind
  vec2 lie = (uCam + rel).xz - uDrift; float veil = 0.30 + 1.15 * smoothstep(0.22, 0.80, 0.65 * noise(lie / 13.0) + 0.35 * noise(lie / 4.7 + 9.0));
  float there = smoothstep(0.0, 0.18, uRate * veil - 0.8 * h1(r + 5.3));
  vec2 e = abs(rel.xz) / (0.5 * B.x); float edge = (1.0 - smoothstep(0.72, 1.0, max(e.x, e.y))) * (1.0 - smoothstep(0.75, 1.0, abs(rel.y) / (0.5 * B.y)));
  if (there * edge < 0.01) return;
  // its line across the picture, from where it was when the shutter opened to where it is; the camera's own turning draws none
  vec3 a = (viewMatrix * vec4(at, 1.0)).xyz, b = mat3(viewMatrix) * (was - uCam + uCamV * ${n(SHUTTER)});
  const float NEAR = 0.22;
  if (a.z > -NEAR && b.z > -NEAR) return;
  if (b.z > -NEAR) b = mix(a, b, (a.z + NEAR) / (a.z - b.z)); else if (a.z > -NEAR) a = mix(b, a, (b.z + NEAR) / (b.z - a.z));
  vec4 A = projectionMatrix * vec4(a, 1.0), Z = projectionMatrix * vec4(b, 1.0);
  vec2 pa = A.xy / A.w * uRes * 0.5, pb = Z.xy / Z.w * uRes * 0.5, way = pa - pb; float len = length(way), depth = 0.5 * (A.w + Z.w);
  // it turns as it falls, flat: now its face, now its edge
  float face = mix(0.55, 1.0, abs(cos(uTime * mix(2.0, 5.0, r3) + r * 90.0)));
  float px = size * uScale / depth, soft = 0.0075 * uScale * abs(1.0 / depth - 1.0 / 7.0), wide = sqrt(px * px + 1.2 * 1.2 + soft * soft);
  vec2 u = len > 0.05 ? way / len : vec2(0.0, 1.0), side = vec2(-u.y, u.x);
  float half_ = 0.5 * wide + 1.0;
  vAt = vec2(position.x * (0.5 * len + half_), position.y * half_);
  vec2 q = 0.5 * (pa + pb) + u * vAt.x + side * vAt.y;
  vLook = vec3(0.5 * len, 0.5 * wide, r);
  gl_Position = vec4(q / (uRes * 0.5) * A.w, A.z / A.w * A.w, A.w);
  // as much snow as it is, spread over what it is drawn on
  float cover = min(1.0, uLook.x * face * px * px / (wide * (wide + 1.25 * len)));
  float up = normalize(at - uCam).y;
  vC = vec4(uAir * mix(uLook.y, uLook.z, smoothstep(0.06, 0.5, up)) * mix(0.88, 1.12, r3), cover * there * edge * smoothstep(0.25, 0.9, depth));
}`;

const frag = /* glsl */`
varying vec2 vAt; varying vec3 vLook; varying vec4 vC;
void main() {
  // across the line, and round its ends; a big slow one has the ragged outline of a clump
  vec2 q = vec2(max(abs(vAt.x) - vLook.x, 0.0), vAt.y);
  float R = vLook.y, d = length(q), t = atan(vAt.y, vAt.x);
  float ragged = smoothstep(2.5, 6.0, R) * (1.0 - smoothstep(0.3, 1.5, vLook.x / R));
  R *= 1.0 - ragged * (0.16 + 0.14 * sin(3.0 * t + vLook.z * 50.0) + 0.10 * sin(7.0 * t + vLook.z * 170.0));
  float a = vC.a * (1.0 - smoothstep(R * 0.1, R + 0.6, d)) * (1.0 - smoothstep(0.45, 1.05, abs(vAt.x) / (vLook.x + R + 0.6)) * smoothstep(0.5, 2.0, vLook.x / R)); // (soft, and a line thins out at its ends)
  if (a < 0.004) discard;
  gl_FragColor = vec4(vC.rgb, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createFlakes({ look, renderer, few = false }) {
  const count = few ? FEW : COUNT, seeds = new Float32Array(count * 4);
  let s = 12345;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < seeds.length; i++) seeds[i] = rnd();
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  g.instanceCount = count;
  const U = {
    uCam: { value: new THREE.Vector3() }, uCamV: { value: new THREE.Vector3() }, uBody: { value: new THREE.Vector3(0, -1e4, 0) }, uGo: { value: new THREE.Vector3() }, uWind: { value: new THREE.Vector2() }, uDrift: { value: new THREE.Vector2() }, uRes: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 }, uRate: { value: 0 }, uScale: { value: 700 }, uAir: look.atmosphereUniforms.uFogLight, uLook: { value: new THREE.Vector3(...LIGHT) },
  };
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    vertexShader: vert, fragmentShader: frag, uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    // (they have their own line already: the picture's alpha tells the finish not to draw them out once more)
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  }));
  mesh.name = 'flakes'; mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 4;
  const was = new THREE.Vector3(), step = new THREE.Vector3();
  let rate = 0, placed = false;
  return {
    object3d: mesh, uniforms: U,
    setRate(r) { rate = r; mesh.visible = r > 0; },
    update(camera, air, dt, rider) {
      const at = step.setFromMatrixPosition(camera.matrixWorld);
      U.uCam.value.copy(at);
      renderer.getDrawingBufferSize(U.uRes.value);
      U.uScale.value = camera.projectionMatrix.elements[5] * U.uRes.value.y * 0.5;
      U.uRate.value = rate * (0.62 + 0.55 * air.spell);
      U.uWind.value.set(air.wind.x, air.wind.z); U.uDrift.value.set(air.drift.x, air.drift.z);
      if (rider) { U.uBody.value.copy(rider.at); U.uGo.value.copy(rider.v); }
      if (!(dt > 0)) return; // (held: the lines stay)
      U.uTime.value += dt;
      const go = at.sub(was); // (a jump to another place is no movement)
      if (!placed || go.length() > 90 * Math.max(dt, 1 / 60)) U.uCamV.value.set(0, 0, 0); else U.uCamV.value.lerp(go.divideScalar(dt), 1 - Math.exp(-14 * dt));
      was.copy(U.uCam.value); placed = true;
    },
  };
}
