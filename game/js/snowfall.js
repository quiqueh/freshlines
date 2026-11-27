// Falling snow: flakes in a box that travels with the camera (each wraps round it), drifting with the
// wind and swaying as they fall. All motion is in the vertex shader; the CPU only sets a few uniforms.
// Flakes take the light of the snowing sky (look's fog light), fade at the box edges so nothing pops,
// and get dimmer (not smaller than a pixel) far away. Resort-agnostic.
//
// createSnowfall({ look, renderer, count }) -> { object3d, setRate(0..1), update(camera, time) }   (count: flakes, phones fewer)
import * as THREE from 'three';

const DEFAULT_COUNT = 32000;
// two boxes round the camera: most flakes close (the ones you notice), the rest further out
const NEAR_BOX = new THREE.Vector3(26, 18, 26), FAR_BOX = new THREE.Vector3(70, 36, 70); // m
const NEAR_SHARE = 0.6;

const vert = /* glsl */`
attribute vec4 aSeed;                // xyz: place in the box (0..1), w: this flake's own randomness
uniform vec3 uCam;
uniform float uTime, uRate, uPxPerM;
uniform vec3 uNearBox, uFarBox;
uniform vec2 uWind;
varying float vAlpha;
void main() {
  float r = aSeed.w;
  vec3 uBox = fract(r * 17.31) < ${NEAR_SHARE.toFixed(2)} ? uNearBox : uFarBox;
  vec3 p = aSeed.xyz * uBox;
  p.y -= uTime * mix(0.7, 1.3, r);                                  // falling, ~1 m/s
  p.xz += uWind * uTime * mix(0.8, 1.2, fract(r * 7.13));            // carried by the wind
  p.x += 0.35 * sin(uTime * mix(0.9, 1.6, fract(r * 3.7)) + r * 40.0); // swaying
  p.z += 0.35 * cos(uTime * mix(0.8, 1.4, fract(r * 5.3)) + r * 30.0);
  vec3 rel = mod(p - uCam, uBox) - 0.5 * uBox;                      // wrapped round the camera
  vec4 mv = viewMatrix * vec4(uCam + rel, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = max(-mv.z, 0.05);
  float px = mix(0.025, 0.045, fract(r * 11.1)) * uPxPerM / depth;  // flake (with its blur) 2-5 cm
  gl_PointSize = clamp(px, 1.5, 16.0);
  float edge = (1.0 - smoothstep(0.5 * uBox.x - 8.0, 0.5 * uBox.x, length(rel.xz))) * (1.0 - smoothstep(0.5 * uBox.y - 5.0, 0.5 * uBox.y, abs(rel.y)));
  vAlpha = (r < uRate ? 1.0 : 0.0) * edge * smoothstep(0.25, 0.8, length(rel)) * min(1.0, px * px);
}`;

const frag = /* glsl */`
uniform vec3 uLight;
varying float vAlpha;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float a = vAlpha * (1.0 - smoothstep(0.2, 0.5, length(d)));
  if (a < 0.01) discard;
  gl_FragColor = vec4(uLight, a * 0.9);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createSnowfall({ look, renderer, count: COUNT = DEFAULT_COUNT }) {
  const seeds = new Float32Array(COUNT * 4);
  let s = 12345;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < COUNT * 4; i++) seeds[i] = rnd();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(COUNT * 3), 3)); // unused, sets the count
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 4));
  const fogLight = look.atmosphereUniforms.uFogLight.value;
  const uniforms = {
    uCam: { value: new THREE.Vector3() },
    uTime: { value: 0 },
    uRate: { value: 0 },
    uPxPerM: { value: 500 },
    uNearBox: { value: NEAR_BOX },
    uFarBox: { value: FAR_BOX },
    uWind: { value: look.terrainUniforms.uWindDir.value.clone().multiplyScalar(1.6) }, // m/s, with the wind
    uLight: { value: new THREE.Vector3() },
  };
  const mat = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms, transparent: true, depthWrite: false });
  const points = new THREE.Points(g, mat);
  points.name = 'snowfall';
  points.frustumCulled = false;
  points.visible = false;
  const size = new THREE.Vector2();

  return {
    object3d: points,
    setRate(r) { uniforms.uRate.value = r; points.visible = r > 0; },
    update(camera, time) {
      if (!points.visible) return;
      uniforms.uCam.value.copy(camera.position);
      uniforms.uTime.value = time;
      renderer.getDrawingBufferSize(size);
      uniforms.uPxPerM.value = camera.projectionMatrix.elements[5] * size.y * 0.5; // pixels per metre at 1 m
      uniforms.uLight.value.copy(fogLight).multiplyScalar(1.7);                // a little brighter than the air
    },
  };
}
