// The finish: the frame is drawn into a picture of its own first, then put on the screen the way film would show it:
//   a soft glow round what's really bright (the sun, sun on snow), an exposure that follows the view as an eye does
//   (slowly, and only a little), a gentle film contrast (real white, shadows leaning blue), grain as fine as a pixel.
// The haze that goes with it is the light's (look.js `haze`), so phones have that part too.
//
// The scene is drawn there exactly as it would be on the canvas: the same contrast curve in each material, the same
// blending, 4 samples a pixel at edges (three treats a target marked isXRRenderTarget as a screen: tone mapping and
// output colours apply, so the shaders compiled for the canvas are the ones used here too).
//
// createFinish(renderer, { smear, rush }) -> {
//   smear (s, default 0: none): what passes close by is drawn out along its way across the picture, as a shutter open
//   that long would: near things much, far ones not at all, turning the view never, the middle never, nor the rider
//   (`still`: where they are in the world, set before each picture), nor what moves by itself and says so: it leaves 0 in
//   the picture's alpha (birds that fly along with you: wildlife-draw.js)
//   rush: over 75 km/h it is drawn out longer, and nearer the middle (FILM.rush)
//   render(scene, camera, dt, sun)  draw the scene, finished, on the canvas (its size follows the canvas); sun: 1 clear .. 0 cloud
//   plain(scene, camera)       the same without any finish: the picture as it is (the map)
//   film                       its settings, live (FILM below)
//   eye                        a picture of one point: its exposure now, and where that's going (stops)
// }
import * as THREE from 'three';

const FILM = {
  glow: 0.32,          // how much of the glow is laid over the picture
  glowFrom: 0.9,       // brightness (0..1 on screen) where things start to glow; all of it at 1
  contrast: [1.18, 1.6], // below and above the middle (`pivot`); less the less sun there is, none under cloud
  pivot: 0.82,         // a little above sunlit snow: that stays about where it is
  colour: 0.9,         // contrast makes colours louder: this much of them is kept
  shadowTint: [-0.004, 0.003, 0.014], lightTint: [0.008, 0.002, -0.008],
  grain: 0.016,
  calm: [0.26, 0.62],  // (only with a smear) how far from the middle it begins and is whole, in heights of the picture
  longest: 0.11, taps: 6, // the longest it draws anything out, in heights of the picture; from how many looks at it
  rush: { from: 21, full: 35, shutter: 1.8, longest: 0.2, calm: [0.17, 0.46], taps: 10 }, // (`rush`) and on, for who goes faster: m/s from, till; the shutter open so many times as long, and so on
  // the eye: brightness of a usual view down a run, how far it goes after others (0 not at all .. 1 all the way),
  // its limits, and how long it takes (s)
  usual: 0.62, follow: 0.3, least: 0.9, most: 1.18, slow: 1.1,
};
// how much a shade v (0..1 on screen) moves for each stop of exposure, in the look's own contrast curve (look.js
// LOOK.relief.agxLook: another curve there needs another fit; finish.test.js says when): v (a + b v + c v2 + d v3 + e v4)
export const PER_STOP = [1.2993, -5.1344, 10.6194, -10.4208, 3.7164];

const vert = /* glsl */`varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
// the same, with the eye's exposure (in stops) for the whole picture
const eyeVert = /* glsl */`uniform sampler2D tEye; varying vec2 vUv; varying float vStops; void main() { vUv = position.xy * 0.5 + 0.5; vStops = texture2D(tEye, vec2(0.5)).r; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const exposeGLSL = /* glsl */`
varying float vStops;
vec3 perStop(vec3 v) { return v * (${PER_STOP[0]} + v * (${PER_STOP[1]} + v * (${PER_STOP[2]} + v * (${PER_STOP[3]} + v * ${PER_STOP[4]})))); }
vec3 expose(vec3 c) { return clamp(c + vStops * perStop(c + 0.5 * vStops * perStop(c)), 0.0, 1.0); }`;
// what glows, at a quarter of the size; alpha: how bright the view is, without the eye's own share
const brightFrag = /* glsl */`
uniform sampler2D tFrom; uniform vec2 uPx; uniform float uGlowFrom;
varying vec2 vUv;
${exposeGLSL}
vec4 tap(vec2 o) {
  const vec3 LUM = vec3(0.2126, 0.7152, 0.0722);
  vec3 c = texture2D(tFrom, vUv + o * uPx).rgb, e = expose(c);
  return vec4(e * smoothstep(uGlowFrom, 1.0, dot(e, LUM)), dot(c, LUM));
}
void main() { gl_FragColor = 0.25 * (tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0))); }`;
const downFrag = /* glsl */`
uniform sampler2D tFrom; uniform vec2 uPx;
varying vec2 vUv;
void main() {
  gl_FragColor = 0.5 * texture2D(tFrom, vUv) + 0.125 * (texture2D(tFrom, vUv - uPx) + texture2D(tFrom, vUv + uPx)
    + texture2D(tFrom, vUv + vec2(uPx.x, -uPx.y)) + texture2D(tFrom, vUv + vec2(-uPx.x, uPx.y)));
}`;
// the eye: how bright the view is, from the smallest picture, and an exposure (stops) that goes part of the way after
// it. One point, kept on the graphics chip: reading it back here made the page wait for every frame under way
const eyeFrag = /* glsl */`
uniform sampler2D tFrom, tWas; uniform float uUsual, uFollow, uLeast, uMost, uStep;
void main() {
  float sum = 0.0;
  for (int j = 0; j < 16; j++) for (int i = 0; i < 24; i++) sum += texture2D(tFrom, (vec2(i, j) + 0.5) / vec2(24.0, 16.0)).a;
  float want = clamp(uFollow * 2.2 * log2(uUsual / max(0.02, sum / 384.0)), uLeast, uMost);
  gl_FragColor = vec4(mix(texture2D(tWas, vec2(0.5)).r, want, uStep), want, 0.0, 1.0);
}`;
const upFrag = /* glsl */`
uniform sampler2D tFrom, tFine; uniform vec2 uPx;
varying vec2 vUv;
void main() {
  vec2 h = uPx * 0.5;
  vec4 wide = (texture2D(tFrom, vUv + vec2(-uPx.x, 0.0)) + texture2D(tFrom, vUv + vec2(uPx.x, 0.0)) + texture2D(tFrom, vUv + vec2(0.0, -uPx.y)) + texture2D(tFrom, vUv + vec2(0.0, uPx.y))) / 12.0
    + (texture2D(tFrom, vUv - h) + texture2D(tFrom, vUv + h) + texture2D(tFrom, vUv + vec2(h.x, -h.y)) + texture2D(tFrom, vUv + vec2(-h.x, h.y))) / 6.0;
  gl_FragColor = mix(texture2D(tFine, vUv), wide, 0.62);
}`;
const filmFrag = /* glsl */`
uniform sampler2D tPicture, tGlow;
uniform float uGlow, uPivot, uColour, uGrain, uSeed;
uniform vec2 uContrast;
uniform vec3 uShadowTint, uLightTint;
varying vec2 vUv;
${exposeGLSL}
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
#ifdef SMEAR
uniform sampler2D tDepth;
uniform vec3 uMove;   // how far the camera goes while the shutter is open, in its own axes (m)
uniform vec4 uLens;   // half the picture's width and height at 1 m, near, far
uniform vec3 uStill;  // the rider: where in the picture, and how far round them nothing smears (in heights of it)
uniform float uOwn;   // m: nothing nearer than this smears (through the rider's eyes: their own hands and skis; 0: all of it does)
uniform float uLongest; // nothing is drawn out further than this, in heights of the picture
uniform vec2 uCalm;   // from the middle, in heights of the picture: up to here nothing, from there on all of it
float away(vec2 uv) { float d = texture2D(tDepth, uv).r; return uLens.z * uLens.w / (uLens.w - d * (uLens.w - uLens.z)); }
vec3 smeared() {
  vec2 from = (vUv - vec2(0.5, 0.45)) * vec2(uLens.x / uLens.y, 1.0);
  float some = smoothstep(uCalm.x, uCalm.y, length(from)) * smoothstep(uStill.z, uStill.z * 1.5 + 1e-4, length((vUv - uStill.xy) * vec2(uLens.x / uLens.y, 1.0)));
  vec4 own = texture2D(tPicture, vUv);
  vec3 here = own.rgb;
  some *= own.a;
  if (some <= 0.0 || dot(uMove, uMove) < 1e-6) return here;
  float z = min(away(vUv), away(vUv + 0.014 * normalize(from))); // (the edge of a near thing smears with it)
  if (uOwn > 0.0) some *= smoothstep(uOwn, uOwn * 1.3, z);
  vec3 p = vec3((vUv * 2.0 - 1.0) * uLens.xy * z, -z) + uMove;              // where it was when the shutter opened
  vec2 way = (p.xy / (uLens.xy * max(0.3, -p.z)) * 0.5 + 0.5 - vUv) * some;
  float l = length(way * vec2(uLens.x / uLens.y, 1.0));
  if (l < 0.0015) return here;
  way *= min(1.0, uLongest / l);
  float t = hash(gl_FragCoord.xy + uSeed + 13.1);
  vec4 sum = vec4(0.0); // (of what moves by itself nothing is spread)
  for (int i = 0; i < SMEAR; i++) { vec4 c = texture2D(tPicture, clamp(vUv + way * ((float(i) + t) / float(SMEAR) - 0.35), vec2(0.001), vec2(0.999))); sum += vec4(c.rgb * c.a, c.a); }
  return sum.a > 0.01 ? sum.rgb / sum.a : here;
}
#endif
void main() {
  #ifdef SMEAR
  vec3 c = expose(smeared());
  #else
  vec3 c = expose(texture2D(tPicture, vUv).rgb);
  #endif
  c = 1.0 - (1.0 - c) * (1.0 - uGlow * texture2D(tGlow, vUv).rgb);  // light over light: never past white
  c = mix(uPivot * pow(c / uPivot, vec3(uContrast.x)), 1.0 - (1.0 - uPivot) * pow(max(1.0 - c, 0.0) / (1.0 - uPivot), vec3(uContrast.y)), step(uPivot, c));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uColour);
  c += uShadowTint * (1.0 - l) * (1.0 - l) + uLightTint * l * l;
  float n = hash(gl_FragCoord.xy + uSeed) + hash(gl_FragCoord.xy + uSeed + 71.7) - 1.0; // more in the middle, none in white
  gl_FragColor = vec4(c + n * uGrain * (0.35 + 2.6 * l * (1.0 - l)), 1.0);
}`;

export function createFinish(renderer, { smear = 0, rush = false } = {}) {
  const picture = new THREE.WebGLRenderTarget(4, 4, {
    samples: 4, depthBuffer: true, stencilBuffer: true, resolveDepthBuffer: false, resolveStencilBuffer: false, // (the trench's stencil)
    colorSpace: THREE.SRGBColorSpace, internalFormat: 'RGBA8', // finished colours, stored as they are
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false,
  });
  picture.isXRRenderTarget = true;
  if (smear) {
    picture.resolveDepthBuffer = true;
    picture.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedInt248Type, undefined, undefined, undefined, THREE.NearestFilter, THREE.NearestFilter, undefined, THREE.DepthStencilFormat);
  }
  // the glow: 1/4 of the size down to 1/32, and back up
  const small = () => new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
  const down = [small(), small(), small(), small()], up = [small(), small(), small()];
  // the eye, now and a frame ago (it starts at 0 stops)
  const point = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  let eye = point(), eyeWas = point();

  // one triangle over the whole target
  const cam = new THREE.Camera(), one = new THREE.Scene();
  const tri = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3)));
  tri.frustumCulled = false;
  one.add(tri);
  const pass = (fragmentShader, uniforms) => new THREE.ShaderMaterial({ vertexShader: uniforms.tEye ? eyeVert : vert, fragmentShader, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
  const run = (material, into) => { tri.material = material; renderer.setRenderTarget(into); renderer.render(one, cam); };
  const px = (t) => new THREE.Vector2(1 / t.width, 1 / t.height);

  const copy = pass(/* glsl */`uniform sampler2D tPicture; varying vec2 vUv; void main() { gl_FragColor = vec4(texture2D(tPicture, vUv).rgb, 1.0); }`, { tPicture: { value: picture.texture } });
  const bright = pass(brightFrag, { tFrom: { value: picture.texture }, uPx: { value: new THREE.Vector2() }, uGlowFrom: { value: FILM.glowFrom }, tEye: { value: null } });
  const downs = [1, 2, 3].map((i) => pass(downFrag, { tFrom: { value: down[i - 1].texture }, uPx: { value: new THREE.Vector2() } }));
  const ups = [0, 1, 2].map((i) => pass(upFrag, { tFrom: { value: (i === 2 ? down[3] : up[i + 1]).texture }, tFine: { value: down[i].texture }, uPx: { value: new THREE.Vector2() } }));
  const look = pass(eyeFrag, { tFrom: { value: down[3].texture }, tWas: { value: null }, uUsual: { value: 0 }, uFollow: { value: 0 }, uLeast: { value: 0 }, uMost: { value: 0 }, uStep: { value: 0 } });
  const film = pass(filmFrag, {
    tEye: { value: null }, tPicture: { value: picture.texture }, tGlow: { value: up[0].texture },
    uGlow: { value: 0 }, uPivot: { value: 0 }, uColour: { value: 1 }, uGrain: { value: 0 }, uSeed: { value: 0 }, uContrast: { value: new THREE.Vector2() },
    uShadowTint: { value: new THREE.Vector3() }, uLightTint: { value: new THREE.Vector3() },
    ...(smear ? { tDepth: { value: picture.depthTexture }, uMove: { value: new THREE.Vector3() }, uLens: { value: new THREE.Vector4() }, uStill: { value: new THREE.Vector3() }, uOwn: { value: 0 }, uLongest: { value: FILM.longest }, uCalm: { value: new THREE.Vector2(...FILM.calm) } } : {}),
  });
  if (smear) film.defines = { SMEAR: rush ? FILM.rush.taps : FILM.taps };

  const size = new THREE.Vector2();
  function fit() {
    renderer.getDrawingBufferSize(size);
    if (picture.width === size.x && picture.height === size.y) return;
    picture.setSize(size.x, size.y);
    if (picture.depthTexture) { picture.depthTexture.image.width = size.x; picture.depthTexture.image.height = size.y; picture.depthTexture.needsUpdate = true; }
    down.forEach((t, i) => { const k = 4 << i, w = Math.max(1, Math.round(size.x / k)), h = Math.max(1, Math.round(size.y / k)); t.setSize(w, h); up[i]?.setSize(w, h); });
    bright.uniforms.uPx.value.copy(px(picture));
    downs.forEach((m, i) => m.uniforms.uPx.value.copy(px(down[i])));
    ups.forEach((m, i) => m.uniforms.uPx.value.copy(px(down[i + 1])));
  }
  function draw(scene, camera) {
    fit();
    renderer.info.autoReset = false; // (the readout counts the whole frame, not its last triangle)
    renderer.info.reset();
    renderer.setRenderTarget(picture);
    renderer.render(scene, camera);
  }

  // (the grain holds still while the view does: a paused picture is a still picture)
  const was = new THREE.Matrix4();
  function plain(scene, camera) {
    draw(scene, camera);
    run(copy, null);
  }
  // the camera's own speed (m/s), steadied; a jump to another place is none
  const at = new THREE.Vector3(), goes = new THREE.Vector3(), step = new THREE.Vector3(), toView = new THREE.Matrix3();
  const still = new THREE.Vector3(); // the middle of the rider in the world (all 0: nobody): the smear leaves them alone
  let placed = false;
  function moved(camera, dt) {
    const p = step.setFromMatrixPosition(camera.matrixWorld), here = { x: p.x, y: p.y, z: p.z };
    p.sub(at);
    if (!placed || !(dt > 0) || p.length() > 90 * Math.max(dt, 1 / 60)) goes.set(0, 0, 0); else goes.lerp(p.divideScalar(dt), 1 - Math.exp(-14 * dt));
    at.set(here.x, here.y, here.z); placed = true;
    const u = film.uniforms, e = camera.projectionMatrix.elements, { lerp } = THREE.MathUtils, r = rush ? THREE.MathUtils.smoothstep(goes.length(), FILM.rush.from, FILM.rush.full) : 0;
    // (slow, there is nothing to smear: it comes in from 25 to 60 km/h)
    u.uMove.value.copy(goes).applyMatrix3(toView.setFromMatrix4(camera.matrixWorldInverse)).multiplyScalar(smear * THREE.MathUtils.smoothstep(goes.length(), 7, 17) * (1 + (FILM.rush.shutter - 1) * r));
    u.uLongest.value = lerp(FILM.longest, FILM.rush.longest, r); u.uCalm.value.set(lerp(FILM.calm[0], FILM.rush.calm[0], r), lerp(FILM.calm[1], FILM.rush.calm[1], r));
    u.uLens.value.set(1 / e[0], 1 / e[5], camera.near, camera.far);
    step.copy(still).applyMatrix4(camera.matrixWorldInverse);
    if (still.lengthSq() && step.z < -0.5) u.uStill.value.set(0.5 - step.x * e[0] / step.z / 2, 0.5 - step.y * e[5] / step.z / 2, -1.3 * e[5] / step.z / 2); else u.uStill.value.set(0, 0, 0);
  }
  function render(scene, camera, dt = 1 / 60, sun = 1) {
    draw(scene, camera);
    if (smear) moved(camera, dt);
    bright.uniforms.uGlowFrom.value = FILM.glowFrom;
    bright.uniforms.tEye.value = eye.texture;
    run(bright, down[0]);
    downs.forEach((m, i) => run(m, down[i + 1]));
    [eye, eyeWas] = [eyeWas, eye];
    const e = look.uniforms;
    e.tWas.value = eyeWas.texture; e.uUsual.value = FILM.usual; e.uFollow.value = FILM.follow; e.uStep.value = 1 - Math.exp(-dt / FILM.slow);
    e.uLeast.value = Math.log2(1 + (FILM.least - 1) * sun); e.uMost.value = Math.log2(FILM.most);
    run(look, eye);
    for (let i = 2; i >= 0; i--) run(ups[i], up[i]);
    const u = film.uniforms;
    u.tEye.value = eye.texture;
    u.uGlow.value = FILM.glow; u.uPivot.value = FILM.pivot; u.uColour.value = 1 + (FILM.colour - 1) * sun; u.uGrain.value = FILM.grain; u.uContrast.value.set(...FILM.contrast.map((k) => 1 + (k - 1) * sun));
    u.uShadowTint.value.set(...FILM.shadowTint); u.uLightTint.value.set(...FILM.lightTint);
    if (!was.equals(camera.matrixWorld)) { was.copy(camera.matrixWorld); u.uSeed.value = (u.uSeed.value + 37.17) % 971; }
    run(film, null);
  }
  return { render, plain, still, own(m) { if (smear) film.uniforms.uOwn.value = m; }, picture, film: FILM, get eye() { return eye; } };
}
