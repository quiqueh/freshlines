// Loose snow that streams past low over the snow when you ride really fast (Carena, over 75 km/h): grains the wind has lifted, in wisps, each drawn as far as it goes
// past the eye while the shutter is open. The only thing near you that shows the speed on a phone, where nothing is smeared (finish.js). Resort-agnostic.
// The line across the picture is made as flakes.js makes it; here they are fewer, small, and keep to the ground: a slab of air over the snow under the camera.
//
// createSnowRush({ look, renderer, few }) -> { object3d, uniforms, setTint([r, g, b]), update(camera, air, dt, speed, terrain) }
//   few: a phone; air: snow-air.js (its wind); dt 0: held still; speed: the rider's, m/s; terrain: { heightAt(x, z), normalAt(x, z) }
import * as THREE from 'three';

export const RUSH = {
  from: 21, full: 35,      // m/s: the first ones, all of them
  count: 3600, few: 2600,
  box: 17, ahead: 5,       // m across, round a point so far ahead of the camera
  high: 1.2, low: 3.2,     // m over the snow at most; how rare the high ones are
  size: [0.003, 0.008],    // m
  shutter: 1 / 60,         // s
  cover: 13, plain: 22, bright: 2.8,  // how much of what's behind them they hide (plain: a phone, with no smear beside them); of the air's light
  shade: [0.5, 0.55],      // on sunny snow white grains can't be seen, what shows is the shade they throw: this share of them, the lowest, is that; how dark (of `cover`)
};
const n = (x) => x.toFixed(5);

const vert = /* glsl */`
attribute vec4 aSeed;                // xz: its place in the box, y: how high, w: what else is its own
uniform vec3 uCam, uCamV, uAt, uN, uMid; // the camera and how it goes; the snow under it; the middle of the box
uniform vec2 uWind, uDrift, uRes;
uniform float uTime, uRush, uScale, uCover, uBright; uniform vec2 uShade; uniform vec3 uTint; uniform vec4 uBend; // the way you go (x, z), and how the ground bends away along it from the slope under you: m = z s + w s2
uniform vec3 uAir;
varying vec2 vAt; varying vec2 vLook; varying vec4 vC;
float h1(float x) { return fract(sin(x * 91.17) * 4375.85); }
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vAt = vec2(0.0); vLook = vec2(1.0); vC = vec4(0.0);
  float r = aSeed.w, r1 = h1(r), r2 = h1(r + 1.7), r3 = h1(r + 8.9);
  const float B = ${n(RUSH.box)};
  vec2 p = aSeed.xz * B + uDrift * 1.6, rel = mod(p - uMid.xz, B) - 0.5 * B, xz = uMid.xz + rel;
  // in wisps: thick here and nothing there, and the wind takes them along
  vec2 lie = xz - uDrift * 1.6; float wisp = smoothstep(0.38, 0.74, 0.6 * noise(lie / 4.2) + 0.4 * noise(lie / 1.6 + 7.0));
  float there = smoothstep(0.0, 0.25, uRush * (0.12 + 1.2 * wisp) - h1(r + 5.3));
  float edge = 1.0 - smoothstep(0.70, 1.0, 2.0 * length(rel) / B);
  if (there * edge < 0.01) return;
  float dark = step(r3, uShade.x); // (a shade lies on the snow)
  float high = 0.03 + ${n(RUSH.high)} * pow(aSeed.y, ${n(RUSH.low)}) + 0.05 * sin(uTime * mix(3.0, 7.0, r1) + r * 50.0);
  high = mix(high, 0.03, dark);
  vec3 at = vec3(xz.x, uAt.y - (uN.x * (xz.x - uAt.x) + uN.z * (xz.y - uAt.z)) / uN.y + high, xz.y);
  float on = dot(xz - uAt.xz, uBend.xy); at.y += on * (uBend.z + uBend.w * on);
  // from where it was when the shutter opened to where it is
  vec3 was = at - vec3(uWind.x, 0.0, uWind.y) * 1.6 * ${n(RUSH.shutter)};
  vec3 a = (viewMatrix * vec4(at, 1.0)).xyz, b = mat3(viewMatrix) * (was - uCam + uCamV * ${n(RUSH.shutter)});
  const float NEAR = 0.3;
  if (a.z > -NEAR && b.z > -NEAR) return;
  if (b.z > -NEAR) b = mix(a, b, (a.z + NEAR) / (a.z - b.z)); else if (a.z > -NEAR) a = mix(b, a, (b.z + NEAR) / (b.z - a.z));
  vec4 A = projectionMatrix * vec4(a, 1.0), Z = projectionMatrix * vec4(b, 1.0);
  vec2 pa = A.xy / A.w * uRes * 0.5, pb = Z.xy / Z.w * uRes * 0.5, way = pa - pb; float len = length(way), depth = 0.5 * (A.w + Z.w);
  float px = mix(${n(RUSH.size[0])}, ${n(RUSH.size[1])}, r2 * r2) * mix(1.0, 1.5, dark) * uScale / depth, wide = sqrt(px * px + 2.4);
  vec2 u = len > 0.05 ? way / len : vec2(0.0, 1.0), side = vec2(-u.y, u.x);
  float half_ = 0.5 * wide + 1.0;
  vAt = vec2(position.x * (0.5 * len + half_), position.y * half_);
  vec2 q = 0.5 * (pa + pb) + u * vAt.x + side * vAt.y;
  vLook = vec2(0.5 * len, 0.5 * wide);
  gl_Position = vec4(q / (uRes * 0.5) * A.w, A.z, A.w);
  // the longer the line the fainter; but less so than real grains, or nothing would be seen of them on snow
  float cover = min(0.6, uCover * px * px / (wide * (wide + 0.16 * len)));
  vC = vec4(uAir * uTint * mix(vec3(uBright * mix(0.9, 1.15, r1)), vec3(0.62, 0.78, 1.05), dark), cover * mix(1.0, uShade.y, dark) * there * edge * smoothstep(0.4, 1.3, depth));
}`;

const frag = /* glsl */`
varying vec2 vAt; varying vec2 vLook; varying vec4 vC;
void main() {
  float R = vLook.y, d = length(vec2(max(abs(vAt.x) - vLook.x, 0.0), vAt.y));
  float a = vC.a * (1.0 - smoothstep(R * 0.1, R + 0.6, d)) * (1.0 - smoothstep(0.35, 1.05, abs(vAt.x) / (vLook.x + R + 0.6)) * smoothstep(0.5, 2.0, vLook.x / R)); // (a line thins out at its ends)
  if (a < 0.004) discard;
  gl_FragColor = vec4(vC.rgb, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createSnowRush({ look, renderer, few = false }) {
  const count = few ? RUSH.few : RUSH.count, seeds = new Float32Array(count * 4);
  let s = 4321;
  for (let i = 0; i < seeds.length; i++) seeds[i] = (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  g.instanceCount = count;
  const V3 = () => ({ value: new THREE.Vector3() }), V2 = () => ({ value: new THREE.Vector2() });
  const U = { uCam: V3(), uCamV: V3(), uAt: V3(), uN: { value: new THREE.Vector3(0, 1, 0) }, uBend: { value: new THREE.Vector4() }, uMid: V3(), uWind: V2(), uDrift: V2(), uRes: V2(), uTime: { value: 0 }, uRush: { value: 0 }, uScale: { value: 700 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uCover: { value: few ? RUSH.plain : RUSH.cover }, uBright: { value: RUSH.bright }, uShade: { value: new THREE.Vector2(...RUSH.shade) }, uAir: look.atmosphereUniforms.uFogLight };
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    vertexShader: vert, fragmentShader: frag, uniforms: U, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    // (a line already: the picture's alpha tells the finish not to draw it out once more)
    blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
  }));
  mesh.name = 'snow-rush'; mesh.frustumCulled = false; mesh.visible = false; mesh.renderOrder = 4;
  const was = new THREE.Vector3(), step = new THREE.Vector3();
  let placed = false;
  return {
    object3d: mesh, uniforms: U,
    setTint(c) { U.uTint.value.set(...c); },
    update(camera, air, dt, speed, terrain) {
      const at = step.setFromMatrixPosition(camera.matrixWorld);
      U.uCam.value.copy(at);
      if (dt > 0) {
        U.uTime.value += dt;
        const go = at.sub(was); // (a jump to another place is no movement)
        if (!placed || go.length() > 90 * Math.max(dt, 1 / 60)) U.uCamV.value.set(0, 0, 0); else U.uCamV.value.lerp(go.divideScalar(dt), 1 - Math.exp(-14 * dt));
        U.uRush.value += (THREE.MathUtils.smoothstep(speed, RUSH.from, RUSH.full) - U.uRush.value) * (1 - Math.exp(-dt / 0.4));
        was.copy(U.uCam.value); placed = true;
      }
      mesh.visible = U.uRush.value > 0.01;
      if (!mesh.visible) return;
      const v = U.uCamV.value, l = Math.hypot(v.x, v.z) || 1, wx = v.x / l, wz = v.z / l, { x, z } = U.uCam.value;
      U.uMid.value.set(x + wx * RUSH.ahead, 0, z + wz * RUSH.ahead);
      // the snow under the camera, and at two places on the way: past an edge they go down with it, and don't hang in the air
      const y = terrain.heightAt(x, z), N = U.uN.value.copy(terrain.normalAt(x, z)), slope = -(N.x * wx + N.z * wz) / N.y, far = RUSH.ahead + RUSH.box / 2, half = far / 2;
      const a = terrain.heightAt(x + wx * half, z + wz * half) - y - slope * half, b = terrain.heightAt(x + wx * far, z + wz * far) - y - slope * far;
      U.uAt.value.set(x, y, z); U.uBend.value.set(wx, wz, (4 * a - b) / far, (2 * b - 4 * a) / (far * far));
      U.uWind.value.set(air.wind.x, air.wind.z); U.uDrift.value.set(air.drift.x, air.drift.z);
      renderer.getDrawingBufferSize(U.uRes.value);
      U.uScale.value = camera.projectionMatrix.elements[5] * U.uRes.value.y * 0.5;
    },
  };
}
