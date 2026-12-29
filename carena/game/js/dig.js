// The board really digs the snow near you: a strip of finely divided snow along your own line, sunk where the base
// and the edge press and raised where the snow is pushed aside. It is the terrain's own material (look.js
// snowMaterial), so where it is flat it can't be told from the ground. Resort-agnostic; what the board does to the
// snow comes from dig-place.js (pure, tested).
//
// The terrain is 5 m triangles and can't be cut, so the strip takes its place (needs a stencil buffer):
//   1 hold   before the terrain: the strip's outline, flat on the ground and a touch nearer, so the ground isn't drawn there
//   2 mark   after the terrain: where the outline is still the nearest thing (not behind a tree or a crest)
//   3 open   there, the depth is reset
//   4 snow   the strip itself, with its walls and lips
//   5 fill   where that left nothing (the cut sinks out of sight behind a crest): the untouched ground, so that nothing behind the hill shows
// Everything else (you, your board, people) is drawn after it and stands in the cut. Far off the strip is thinner than
// the picture can show: it flattens out and the painted line (tracks.js) takes over.
//
// createDig({ terrain, look, softAt, skis, ski }) ->   (ski: where the skis' traces begin, dig-place.js)
//    { object3d, update(state), ahead(points, near), clear(), setSkis(on), onStencil(cb) }
//    ahead: how the snow opens at the board itself, seen from right above it (eyes-snow.js); after each update, or it is as without: points as
//           dig-place.js has them, from the board's middle on (at most AHEAD), the last one where the cut ends; near: how much nearer to the eye they count (0..1 of all the depth)
import * as THREE from 'three';
import { noiseGLSL } from './shaders/snow.glsl.js';
import { createDigLogic, LIP_REACH, RAGGED, AHEAD } from './dig-place.js';

const ROWS = 220, HEAD = ROWS, NOSE = ROWS + 1, ALL = ROWS + AHEAD;  // points kept (0.4 m apart: 88 m), and those that move with the board: two, or as many as ahead() gives
const STEP = 0.4;                                 // m
const TEXELS = 5;                                 // per point
const FAR = 80;                                   // m: nothing dug beyond this
const PER_M = 900;                                // a cut fades out this many half widths away (then two or three pixels wide)
const ORDER = { hold: -10, ground: -0.5, mark: -0.4, open: -0.3, snow: -0.2, fill: -0.15 }; // (trees are drawn at -4 .. -1, the rest at 0)
const STENCIL = 0x5b;

const f = (x) => x.toFixed(3);
/** GLSL: how much of the cut is left at this distance from the eye, and this many m of riding ago (1 .. 0 where the painted line has taken over). */
export const digFadeGLSL = /* glsl */`
float digFade(float dist, float half_) { return 1.0 - smoothstep(0.5, 1.0, dist / min(${f(FAR)}, ${f(PER_M)} * half_)); }
float digKept(float ago) { return 1.0 - smoothstep(${f(ROWS * STEP - 20)}, ${f(ROWS * STEP - 4)}, ago); }`;

// where a point of the strip is, on the untouched ground
const placeGLSL = /* glsl */`
uniform highp sampler2D tDig; uniform int uDigLast; uniform float uDigNow, uDigNear;
varying vec4 vDig;   // half width, depth, height of the pushed-up snow to the left, to the right
varying vec4 vDigK;  // lean of the floor, raggedness, width of the lips, scrape
varying vec4 vDigX;  // m across, m along, m to each ski's cut, how much is left (distance)
varying vec2 vDigS;  // across, in the world
${digFadeGLSL}
invariant gl_Position;
vec3 digBase, digN; float digNear; // (digNear: how much nearer it counts, only at the board itself)
// between two points; at either end exactly that point's own numbers, so that neighbours share their edge (no hairline)
vec4 abs3(vec4 v) { return vec4(v.xy, abs(v.z), v.w); }
vec4 between(vec4 a, vec4 b, float t) { return t <= 0.0 ? a : t >= 1.0 ? b : mix(a, b, t); }
bool digPlace(float over) { // over: this much past the edge
  int b = gl_InstanceID, a = b == ${HEAD} ? uDigLast : b > ${HEAD} ? b - 1 : (b + ${ROWS - 1}) % ${ROWS};
  vec4 a4 = texelFetch(tDig, ivec2(4, a), 0), b4 = texelFetch(tDig, ivec2(4, b), 0);
  digBase = vec3(0.0); digN = vec3(0.0, 1.0, 0.0); digNear = b < ${HEAD} ? 0.0 : b == ${HEAD} ? position.y * uDigNear : uDigNear;
  vec4 a0 = texelFetch(tDig, ivec2(0, a), 0), b0 = texelFetch(tDig, ivec2(0, b), 0);
  vec4 a2 = texelFetch(tDig, ivec2(2, a), 0), b2 = texelFetch(tDig, ivec2(2, b), 0);
  if (b4.w <= 0.0 || a < 0) return false; // starts a line
  if (max(digFade(distance(a0.xyz, cameraPosition), a2.x), digFade(distance(b0.xyz, cameraPosition), b2.x)) <= 0.0) return false; // (both ends: else the next stretch would stand open)
  vec4 a1 = texelFetch(tDig, ivec2(1, a), 0), b1 = texelFetch(tDig, ivec2(1, b), 0);
  vec4 a3 = texelFetch(tDig, ivec2(3, a), 0), b3 = texelFetch(tDig, ivec2(3, b), 0); // (z, the lips' width, is negative where a line ends)
  float t = position.y, t2 = t * t, t3 = t2 * t, L = distance(a0.xz, b0.xz);
  // a curve through the points, along the travel at each
  vec2 c = (2.0 * t3 - 3.0 * t2 + 1.0) * a0.xz + (t3 - 2.0 * t2 + t) * L * vec2(a1.y, -a1.x) + (3.0 * t2 - 2.0 * t3) * b0.xz + (t3 - t2) * L * vec2(b1.y, -b1.x);
  vec4 m0 = between(a0, b0, t), m1 = between(a1, b1, t), m4 = between(vec4(a4.xyz, abs(a4.w)), b4, t);
  vec2 S = normalize(m1.xy);
  vec2 past = vec2(S.y, -S.x) * (b3.z < 0.0 && t > 0.999 ? over : a4.w < 0.0 && t < 0.001 ? -over : 0.0); // (a line's two ends)
  c += past;
  vDig = between(a2, b2, t); vDigK = between(abs3(a3), abs3(b3), t);
  float apart = m4.z, reach = m4.w;
  // across: most of the vertices where the walls are; skis: half of them for each
  float q = position.x, sg = 1.0, in_ = ${f(RAGGED)} * vDig.x;
  if (apart > 0.0) { sg = q < 0.0 ? -1.0 : 1.0; q = 2.0 * abs(q) - 1.0; }
  float aq = abs(q), out_ = max(reach - apart, in_), x = aq < 0.6 ? aq / 0.6 * in_ : mix(in_, out_, (aq - 0.6) / 0.4);
  x = sg * (apart + sign(q) * (apart > 0.0 && q < 0.0 ? min(x, apart) : x)); // (each ski's half ends in the middle)
  x += sign(x) * (abs(x) > reach - 1e-4 ? over : 0.0);
  // the ground there: level with the terrain in the middle and at both edges
  float u = x / max(reach, 1e-3); vec2 h = m1.zw; // (past the edge too it follows the slope)
  digBase = vec3(c.x + S.x * x, m0.y + 0.5 * (h.y - h.x) * u + 0.5 * (h.y + h.x) * u * u, c.y + S.y * x);
  vec2 n = m4.xy; digN = vec3(n.x, sqrt(max(0.01, 1.0 - dot(n, n))), n.y);
  digBase.y -= dot(n, past) / digN.y;
  vDigS = S; float eye = distance(digBase, cameraPosition);
  vDigX = vec4(x, m0.w, apart, digFade(eye, vDig.x) * digKept(uDigNow - m0.w) * smoothstep(0.6, 1.2, eye)); // (nor right against the eye, where a heap would be cut open)
  return true;
}`;

// the shape across, m over the untouched snow; the same in the vertices (the real shape) and the pixels (its light)
const shapeGLSL = /* glsl */`
float gDigFine = 1.0; // less of the finest lumps where they are smaller than the picture can show (else the wall is a dotted line)
float digH(float x, vec2 xz, bool detail, out float pressed, out float heaped) {
  float sg = 1.0, xg = x;
  if (vDigX.z > 0.0) { sg = x < 0.0 ? -1.0 : 1.0; xg = abs(x) - vDigX.z; }
  float n0 = tvnoise(xz / 1.1 + 7.9), n1 = tvnoise(xz / 0.31 + 3.3), n2 = detail ? tvnoise(xz / 0.10 + 1.7) : 0.0, rag = vDigK.y, w0 = vDig.x;
  n2 *= gDigFine * clamp(0.55 + 1.3 * n0 + 0.9 * n1, 0.0, 1.5); // crumbled here, clean there: even all along, it reads as a zip
  // the walls wander: a hand's width over a metre, a finger's over a few centimetres
  float w = w0 + clamp(rag * (min(0.30 * w0, 0.07) * n0 + min(0.30 * w0, 0.045) * n1 + min(0.18 * w0, 0.014) * n2), -0.4 * w0, 0.22 * w0);
  float u = xg / w, lean = vDigK.x * sg;
  pressed = (1.0 - smoothstep(mix(0.58, 0.8, abs(lean)), 1.03, abs(u))) * smoothstep(0.0, 0.0035, vDig.y); // (a line starts and ends as no line at all)
  float level = 1.0 - 0.9 * abs(lean) * clamp(0.5 - 0.5 * u * sign(lean), 0.0, 1.0); // deepest at the edge that cuts
  float q = (abs(xg) - w) / vDigK.z;
  heaped = smoothstep(-0.8, 0.25, q) * (1.0 - smoothstep(0.25, ${f(LIP_REACH - 0.35)}, q));
  float heap = (xg * sg > 0.0 ? vDig.w : vDig.z) * clamp(0.6 + (0.1 + 0.9 * rag) * (1.6 * n0 + 1.9 * n1 + 1.1 * n2), 0.0, 1.8);
  // the floor is pressed, not planed: it dips a little along the way, and soft snow gives unevenly
  return (heaped * heap - pressed * (vDig.y * level * (1.0 + 0.22 * n0 + 0.14 * n1) + rag * (0.008 * n1 + 0.0035 * n2))) * vDigX.w;
}`;

// what the cut does to the snow's surface there: called by shaders/snow.glsl.js (SNOW_DIG), which has the ground's own
// slope with (g) and without (under) its ribs, ripples and crumbs
const surfaceGLSL = /* glsl */`
varying vec4 vDig, vDigK, vDigX; varying vec2 vDigS;
float gDigTone = 1.0;
${shapeGLSL}
void digSurface(vec2 xz, float pix, vec2 under, inout vec2 g) {
  if (vDigX.w <= 0.0) return;
  gDigFine = octaveFade(0.10, pix);
  vec2 S = normalize(vDigS), T = vec2(S.y, -S.x);
  float x = vDigX.x, e = clamp(0.5 * pix, 0.004, 0.3 * vDig.x), pr, he, a, b;
  float h = digH(x, xz, true, pr, he), hs = digH(x + e, xz + S * e, true, a, b), ht = digH(x, xz + T * e, true, a, b);
  float top = max(vDig.z, vDig.w), cover = max(pr, he * smoothstep(0.001, 0.008, top)) * vDigX.w;
  // pressed snow loses the ground's ribs and ripples; the pushed-up snow is crumbs
  vec2 dug = S * ((hs - h) / e) + T * ((ht - h) / e);
  // a wall seen edge-on is thinner than a pixel: its shade would be a row of dots, so there the snow beside it wins
  float edgeOn = 1.0 - smoothstep(0.03, 0.28, dot(normalize(vec3(-dug.x, 1.0, -dug.y)), normalize(cameraPosition - vWorldPos)));
  dug *= 1.0 - 0.75 * edgeOn;
  g = mix(g, under, 0.85 * cover) + dug;
  // the walls broke off in lumps (by height as well: seen from above, a wall is only a line)
  float steep = min(length(dug), 4.0) * octaveFade(0.05, pix);
  if (steep > 0.3) { vec3 l = tnoised(vec2(vDigX.y / 0.07, h / 0.035 + x / 0.09)); g += (S * l.z + T * l.y) * 0.16 * steep * clamp(0.6 + 1.6 * tvnoise(vec2(vDigX.y / 0.55, x / 0.3)), 0.0, 1.4); }
  float loose = he * smoothstep(0.002, 0.02, top) * vDigX.w, f1 = octaveFade(0.055, pix), f2 = octaveFade(0.021, pix);
  if (loose > 0.0 && f1 > 0.0) g += loose * (0.30 * f1 * tnoised(xz / 0.055 + 9.1).yz + 0.16 * f2 * tnoised(xz / 0.021 + 5.3).yz);
  // the floor: scratched along the travel, here more and there less, most by a skid on hard snow
  float scratched = pr * vDigX.w * mix(0.35, 1.0, vDigK.w);
  if (scratched > 0.0) {
    float some = 0.35 + 1.1 * max(0.0, tvnoise(vec2(x / 0.23, vDigX.y / 1.7) + 4.4) + 0.25), wob = x + 0.012 * tvnoise(vec2(vDigX.y / 0.6, x / 0.4));
    g += S * scratched * some * (0.055 * octaveFade(0.035, pix) * tnoised(vec2(wob / 0.035, vDigX.y / 0.9)).y + 0.05 * octaveFade(0.12, pix) * tnoised(vec2(wob / 0.12, vDigX.y / 2.3) + 2.7).y);
    // crumbs that fell back in
    vec3 c = tnoised(xz / 0.042 + 6.6); g += scratched * octaveFade(0.042, pix) * 0.5 * smoothstep(0.30, 0.46, c.x + 0.25 * tvnoise(xz / 0.6)) * c.yz;
  }
  // the sun: hidden where the snow towards it, across the cut, stands higher than its rays
  vec3 N = normalize(vWorldNormal), A = normalize(vec3(S.x, -(N.x * S.x + N.z * S.y) / N.y, S.y));
  float across = dot(uSunDirW, A), up = dot(uSunDirW, N), lit = 1.0;
  if (abs(across) > 0.02) {
    float rise = max(up, 0.02) / abs(across), dir = sign(across), reach = min(2.0 * vDig.x + ${f(LIP_REACH)} * vDigK.z, (vDig.y + 1.5 * top) / rise), h1 = max(h, digH(x, xz, false, a, b)); // (the heaps towards the sun are taken without their finest lumps: so is this one)
    for (int i = 1; i <= 7; i++) {
      float d = reach * pow(float(i) / 7.0, 1.3), over = h1 + d * rise - digH(x + dir * d, xz + S * (dir * d), false, a, b);
      lit = min(lit, smoothstep(-0.20, 0.16, over / d));
    }
  }
  gSunOver = mix(gSunOver, 1.0, cover) * mix(lit, 1.0, 0.75 * edgeOn);
  // less of the sky reaches the bottom of a cut
  float below = max(0.0, 0.6 * top * vDigX.w - h) / max(vDig.x, 0.03);
  gHollow = max(gHollow * (1.0 - cover), 1.0 - 1.0 / (1.0 + 1.1 * below * smoothstep(0.0, 0.3, pr)));
  gDigTone = 1.0 - (0.035 * pr - 0.012 * loose) * vDigX.w;
}`;

export function createDig({ terrain, look, softAt, skis = false, ski = null, powder = null }) {
  let logic = createDigLogic({ softAt, skis, ski, spacing: STEP, powder });
  const data = new Float32Array(TEXELS * 4 * ALL);
  const tex = new THREE.DataTexture(data, TEXELS, ALL, THREE.RGBAFormat, THREE.FloatType);
  tex.needsUpdate = true;
  const uniforms = { tDig: { value: tex }, uDigLast: { value: -1 }, uDigNow: { value: 0 }, uDigNear: { value: 0 } };

  // one stretch between two points, drawn once for each
  const grid = (nx, nt) => {
    const geo = new THREE.InstancedBufferGeometry(), pos = [], idx = [];
    for (let j = 0; j <= nt; j++) for (let i = 0; i <= nx; i++) pos.push(-1 + (2 * i) / nx, j / nt, 0);
    for (let j = 0; j < nt; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1; idx.push(a, b, c, b, c + 1, c); }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx); geo.instanceCount = ALL;
    return geo;
  };
  const fine = grid(28, 6), outline = grid(4, 6);

  // the outline, straight towards the eye: the same pixels, a little nearer than the ground (its triangles' creases stay under it)
  const outlineGLSL = /* glsl */`
vec4 digOutline() {
  vec4 v = viewMatrix * vec4(digBase, 1.0);
  float d = length(v.xyz); v.xyz *= 1.0 - min(0.5, (0.03 + 0.005 * d) / d);
  return projectionMatrix * v;
}`;
  const holdShader = (open) => ({
    uniforms,
    vertexShader: `${placeGLSL}
      ${outlineGLSL}
      void main() { gl_Position = digPlace(0.0) ? digOutline() : vec4(2.0, 2.0, 2.0, 1.0); }`,
    fragmentShader: `void main() { ${open ? 'gl_FragDepth = 1.0;' : ''} gl_FragColor = vec4(0.0); }`,
    colorWrite: false, side: THREE.DoubleSide,
  });
  const hold = new THREE.Mesh(outline, new THREE.ShaderMaterial({ ...holdShader(false), depthWrite: true }));
  const mark = new THREE.Mesh(outline, new THREE.ShaderMaterial({ ...holdShader(false), depthWrite: false, depthFunc: THREE.LessEqualDepth,
    stencilWrite: true, stencilRef: STENCIL, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp }));
  const open = new THREE.Mesh(outline, new THREE.ShaderMaterial({ ...holdShader(true), depthWrite: true, depthFunc: THREE.AlwaysDepth,
    stencilWrite: true, stencilRef: STENCIL, stencilFunc: THREE.EqualStencilFunc }));

  const mat = terrain.snowLike({
    key: 'dig-v1', uniforms, define: 'SNOW_DIG', fragment: surfaceGLSL,
    vertex: (v) => v
      .replace('#include <common>', `#include <common>\n${noiseGLSL}\n${placeGLSL}\n${shapeGLSL}`)
      .replace('#include <beginnormal_vertex>', 'bool digOn = digPlace(0.02);\nvec3 objectNormal = digN;')
      .replace('#include <begin_vertex>', 'gDigFine = 1.0 - smoothstep(6.0, 16.0, distance(digBase, cameraPosition));\nvec3 transformed = digBase;')
      // lit, shaded and textured where the ground was; drawn where it is now
      .replace('#include <project_vertex>', `#include <project_vertex>
float digA, digB;
gl_Position = digOn ? projectionMatrix * viewMatrix * vec4(digBase + digN * digH(vDigX.x, digBase.xz, true, digA, digB), 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
if (digOn) gl_Position.z -= 2.0 * digNear * gl_Position.w;`),
  });
  // (where it is drawn the mark goes: what is still marked afterwards is empty)
  Object.assign(mat, { side: THREE.DoubleSide, stencilWrite: true, stencilRef: 0, stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
  const snow = new THREE.Mesh(fine, mat);
  const rest = terrain.snowLike({
    key: 'dig-fill-v1', uniforms, define: 'SNOW_DIG', fragment: surfaceGLSL,
    vertex: (v) => v
      .replace('#include <common>', `#include <common>\n${placeGLSL}\n${outlineGLSL}`)
      .replace('#include <beginnormal_vertex>', 'bool digOn = digPlace(0.0);\nvDigX.w = 0.0;\nvec3 objectNormal = digN;')
      .replace('#include <begin_vertex>', 'vec3 transformed = digBase;')
      .replace('#include <project_vertex>', '#include <project_vertex>\ngl_Position = digOn ? digOutline() : vec4(2.0, 2.0, 2.0, 1.0);'),
  });
  Object.assign(rest, { side: THREE.DoubleSide, stencilWrite: true, stencilRef: STENCIL, stencilFunc: THREE.EqualStencilFunc });
  const fill = new THREE.Mesh(outline, rest);
  snow.receiveShadow = fill.receiveShadow = true;

  const group = new THREE.Group();
  group.name = 'dig';
  for (const [m, name] of [[hold, 'hold'], [mark, 'mark'], [open, 'open'], [snow, 'snow'], [fill, 'fill']]) { m.name = `dig-${name}`; m.renderOrder = ORDER[name]; m.frustumCulled = false; group.add(m); }
  // the ground after the trees, as before, and before everything else, so that the rest is drawn over the cut
  terrain.object3d.traverse((o) => { if (o.isMesh) o.renderOrder = ORDER.ground; });

  // no stencil buffer: nothing to cut with; the painted line everywhere
  let stencilCb = null, checked = false;
  mark.onBeforeRender = (r) => {
    if (checked) return;
    checked = true;
    const into = r.getRenderTarget();
    if (!(into ? into.stencilBuffer : r.getContext().getContextAttributes().stencil)) { group.visible = false; stencilCb?.(false); }
  };

  const n = { x: 0, y: 1, z: 0 };
  function write(row, p, along, joined, ends = false) {
    const o = row * TEXELS * 4, y = terrain.heightAt(p.x, p.z), at = (side) => terrain.heightAt(p.x + p.sx * p.reach * side, p.z + p.sz * p.reach * side) - y;
    terrain.normalAt(p.x, p.z, n);
    data.set([p.x, y, p.z, along, p.sx, p.sz, at(-1), at(1), p.half, p.depth, p.left, p.right, p.tilt, p.rag, ends ? -p.lip : p.lip, p.scrape, n.x, n.z, p.apart, joined ? p.reach : -p.reach], o);
  }
  const hide = (row) => { data[row * TEXELS * 4 + 19] = -1; };
  let next = 0, last = -1, along = 0, lastPt = null, live = false, kept = false;
  function keep(p, joined) {
    if (lastPt && joined) along += Math.hypot(p.x - lastPt.x, p.z - lastPt.z);
    write(next, p, along, joined);
    last = next; next = (next + 1) % ROWS; lastPt = p;
    hide(next); // the oldest point: the one before it is gone
    uniforms.uDigLast.value = last;
  }

  function update(state) {
    const r = logic.step(state);
    if (!r.down) {
      if (live) { // it ends here: the last point has no depth
        const o = last * TEXELS * 4; data[o + 9] = data[o + 10] = data[o + 11] = 0; data[o + 14] = -Math.abs(data[o + 14]);
        for (let i = HEAD; i < ALL; i++) hide(i); live = false; lastPt = null; tex.needsUpdate = true;
      }
      return;
    }
    if (r.start) keep(r.start, false);
    if (r.keep) keep(r.keep, true); kept = !!r.keep;
    const at = along + Math.hypot(r.head.x - lastPt.x, r.head.z - lastPt.z);
    uniforms.uDigNow.value = at; write(HEAD, r.head, at, true); write(NOSE, r.nose, at + 0.6, true, true);
    for (let i = NOSE + 1; i < ALL; i++) hide(i);
    live = true; tex.needsUpdate = true; uniforms.uDigNear.value = 0;
  }
  function ahead(points, near = 0) {
    if (!live || points.length < 2) return;
    const at = uniforms.uDigNow.value, from = points[0];
    if (kept) { write(last, from, along, true); lastPt = from; } // (what stays behind goes on from it without a step)
    points.forEach((p, i) => write(HEAD + i, p, at + Math.hypot(p.x - from.x, p.z - from.z), true, i === points.length - 1));
    for (let i = HEAD + points.length; i < ALL; i++) hide(i);
    uniforms.uDigNear.value = near;
  }
  function clear() {
    logic.reset(); for (let i = 0; i < ALL; i++) hide(i);
    next = 0; last = -1; along = 0; lastPt = null; live = false; uniforms.uDigLast.value = -1; tex.needsUpdate = true;
  }
  clear();
  return { object3d: group, update, ahead, clear, setSkis(on, own = ski) { logic = createDigLogic({ softAt, skis: on, ski: own, spacing: STEP, powder }); clear(); }, onStencil(cb) { stencilCb = cb; } };
}
