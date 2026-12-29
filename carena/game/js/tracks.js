// Board tracks in the snow and snow spray. Resort-agnostic; what to leave comes from
// track-place.js (pure, tested), this draws it.
//
// createTracks({ terrain, look, softAt, few, plume }) ->   (few: a phone: a smaller cloud; plume: powder.js)
//   { object3d, update(state, dt), ahead(points, near), relight(state), reset(), setSkis(on, ski), stats }   (ski: where this skier's lines begin, if not where they all do)
//   ahead: dig.js's own
//   setSkis(true): a carve leaves two thin lines (the strip's shade drawn as a pair), not one board cut
//
// Track: one strip along the whole run (ring of MAX_POINTS points, ~0.5 m apart). It is drawn
// multiplied over the snow (it can only darken), a few cm above it with a depth offset so it
// never flickers into the terrain. Across the strip (u 0..1) a profile shades it:
//   carve   a narrow cut: the wall facing away from the sun in soft, slightly blue shade
//   skid    a wide, soft scrape, slightly darker berms at both sides, streaks along it
//   powder  deeper and softer, more shade
// Shading fades with distance (haze lifts it, and a sub-pixel line would only shimmer).
//
// Spray: a pool of soft round particles, thrown off the edge (carves) or fanned out (skids),
// rising, slowing and falling within a second.
import * as THREE from 'three';
import { createTrackLogic } from './track-place.js';
import { SKI_TRACE } from './figure-ski.js';
import { createTrench, NEAR as TRENCH_NEAR, MIN_DEPTH as TRENCH_MIN } from './trench.js';
import { createDig, digFadeGLSL } from './dig.js';
import { createSpray } from './spray.js';
import { createPowder } from './powder.js';
import { FEATURES } from './features.js';

const MAX_POINTS = 6000;
const LIFT = 0.035;          // m above the snow along its normal
const MAX_SPRAY = 640;

export function createTracks({ terrain, look, softAt = null, few = false, plume = false, powder = null }) { // powder(x, z): m of loose powder on top (dig-place.js, powder-place.js)
  const group = new THREE.Group();
  group.name = 'tracks';
  const pisteAt = (x, z) => terrain.maskAt(x, z).piste;
  let logic = createTrackLogic({ pisteAt, softAt });

  // ---------- track strip ----------
  const pos = new Float32Array(MAX_POINTS * 2 * 3);
  const attr = new Float32Array(MAX_POINTS * 2 * 4); // u, v (m along), skid, powder
  const sideA = new Float32Array(MAX_POINTS * 2 * 2); // across-vector (x, z), for the sun-facing wall
  const depthA = new Float32Array(MAX_POINTS * 2);    // trough depth (m): where it's a hollow, trench.js draws it
  const apartA = new Float32Array(MAX_POINTS * 2);    // skis: m from the strip's middle to each of the two lines
  const index = new Uint32Array(MAX_POINTS * 6);
  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const aAttr = new THREE.BufferAttribute(attr, 4).setUsage(THREE.DynamicDrawUsage);
  const sAttr = new THREE.BufferAttribute(sideA, 2).setUsage(THREE.DynamicDrawUsage);
  const dAttr = new THREE.BufferAttribute(depthA, 1).setUsage(THREE.DynamicDrawUsage);
  const apAttr = new THREE.BufferAttribute(apartA, 1).setUsage(THREE.DynamicDrawUsage);
  const idxAttr = new THREE.BufferAttribute(index, 1).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('aTrack', aAttr);
  geo.setAttribute('aSide', sAttr);
  geo.setAttribute('aDepth', dAttr);
  geo.setAttribute('aApart', apAttr);
  geo.setIndex(idxAttr);
  geo.setDrawRange(0, 0);

  const mat = new THREE.ShaderMaterial({
    uniforms: { uSun: { value: look?.sunDirection ?? new THREE.Vector3(0, 1, 0) }, uTrench: { value: 1 }, uTwin: { value: 0 }, uNow: { value: 0 } },
    vertexShader: /* glsl */`
      attribute vec4 aTrack; attribute vec2 aSide; attribute float aDepth; attribute float aApart;
      varying vec4 vT; varying vec2 vSide; varying float vDist; varying float vDepth; varying float vApart;
      void main() {
        vT = aTrack; vSide = aSide; vDepth = aDepth; vApart = aApart;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vDist = distance(wp.xyz, cameraPosition);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uSun; uniform float uTrench; uniform float uTwin; uniform float uNow;
      varying vec4 vT; varying vec2 vSide; varying float vDist; varying float vDepth; varying float vApart;
      ${FEATURES.dig ? digFadeGLSL : ''}
      float hash(float n) { return fract(sin(n) * 43758.5453); }
      void main() {
        float u = vT.x, along = vT.y, skid = vT.z, powder = vT.w;
        float c0 = u * 2.0 - 1.0;                      // -1 .. 1 across the strip
        // skis: the carve's cut is two thin lines, each where its ski runs on the snow (vApart m from the
        // middle: close together riding flat, far apart leaning into a carve), whatever the strip's width (it
        // widens in a skid; vSide carries the width in its length); c is measured within each line. A skid is
        // still one wide scrape. The two shades blend, never the layouts
        float halfW = 0.5 * max(length(vSide), 0.2);
        float c = uTwin > 0.5 ? (c0 - sign(c0) * vApart / halfW) / (0.055 / halfW) : c0;
        // which wall of the cut faces the sun: the strip's side vector against the sun (horizontal)
        float sunSide = dot(normalize(vSide), normalize(uSun.xz + 1e-4));
        // carve: narrow V; the wall away from the sun in shade, a dark line at the bottom
        float wall = smoothstep(0.0, 1.0, abs(c)) ;
        float away = step(0.0, c * sunSide);          // 1 on the wall facing away from the sun
        // a light touch: a groove in bright snow reads as a pale grey line, not ink
        float carveShade = (1.0 - abs(c)) * 0.05 + away * (1.0 - wall) * 0.06 + exp(-c * c * 40.0) * 0.03;
        // skid: soft scrape, berms at the sides, faint streaks along the travel
        // a few soft, irregular streaks along the travel, not a regular comb
        carveShade *= (1.0 - smoothstep(0.8, 1.0, abs(c)));        // each cut's soft edges
        c = c0;                                         // the scrape spans the whole strip
        float streak = 0.5 + 0.5 * sin(c * (9.0 + 5.0 * hash(floor(along * 0.25))) + hash(floor(along * 0.5) + 7.0) * 6.28);
        float skidShade = 0.015 + 0.03 * smoothstep(0.6, 0.95, abs(c)) + 0.012 * streak * (1.0 - abs(c));
        skidShade *= 1.0 - smoothstep(0.8, 1.0, abs(c));
        float shade = mix(carveShade, skidShade, skid) * mix(1.0, 1.6, min(powder, 1.8)); // knee-deep: a deep trench
        // soft edges across, and fade with distance
        ${FEATURES.spray ? 'shade *= mix(1.0, 1.5, smoothstep(40.0, 250.0, vDist)); // a thin line far off still reads' : ''}
        shade *= 1.0 - smoothstep(200.0, 600.0, vDist);
        ${FEATURES.dig ? '// near the camera the snow itself is dug (dig.js)\n        if (uTrench > 0.5) shade *= 1.0 - digFade(vDist, uTwin > 0.5 ? 0.05 : halfW) * digKept(uNow - along);' : ''}
        // near the camera a real hollow (trench.js) takes the place of the painted groove
        if (${FEATURES.dig ? 'false' : 'uTrench > 0.5'} && vDepth >= ${TRENCH_MIN.toFixed(3)} && vDist < ${TRENCH_NEAR.toFixed(1)}) discard;
        // shade in snow is blue: take more red than blue away
        gl_FragColor = vec4(vec3(1.0) - clamp(shade, 0.0, 0.2) * vec3(1.0, 0.82, 0.55), 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true,
    side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  // the hollow itself in soft snow, near the camera (trench.js)
  // ...or, everywhere near, the snow really dug by the board (dig.js; ?dig=0 for the hollow)
  const ski = FEATURES.newRider ? SKI_TRACE : null; // the new skier's traces begin at the tails
  const dig = FEATURES.dig ? createDig({ terrain, look, ski, powder, softAt: softAt ?? ((x, z) => 1 - pisteAt(x, z)) }) : null;
  const trench = dig ? null : createTrench({ terrain, look, maxPoints: MAX_POINTS, hybrid: FEATURES.spray });
  group.add((dig ?? trench).object3d);
  (dig ?? trench).onStencil(() => { mat.uniforms.uTrench.value = 0; }); // no stencil buffer: the painted groove everywhere

  const strip = new THREE.Mesh(geo, mat);
  strip.frustumCulled = false;
  strip.renderOrder = 2; // after the terrain and trees
  strip.name = 'track';
  group.add(strip);

  let n = 0, along = 0, lastPt = null;
  function addPoint(p) {
    const slot = n % MAX_POINTS;
    if (lastPt && !p.gap) along += Math.hypot(p.x - lastPt.x, p.z - lastPt.z);
    mat.uniforms.uNow.value = along;
    const hw = p.width / 2, y = terrain.heightAt(p.x, p.z);
    for (let k = 0; k < 2; k++) {
      const sgn = k === 0 ? -1 : 1, i = slot * 2 + k;
      const x = p.x + p.sx * hw * sgn, z = p.z + p.sz * hw * sgn;
      const yy = terrain.heightAt(x, z);
      pos[i * 3] = x + p.nx * LIFT; pos[i * 3 + 1] = (Number.isFinite(yy) ? yy : y) + p.ny * LIFT; pos[i * 3 + 2] = z + p.nz * LIFT;
      attr[i * 4] = k; attr[i * 4 + 1] = along; attr[i * 4 + 2] = p.skid; attr[i * 4 + 3] = p.powder;
      sideA[i * 2] = p.sx * p.width; sideA[i * 2 + 1] = p.sz * p.width; // direction (normalized in the shader) and width
      depthA[i] = p.depth || 0;
      apartA[i] = p.apart || 0;
    }
    // quad from the previous slot to this one, unless this point starts a new line
    const prev = (slot - 1 + MAX_POINTS) % MAX_POINTS, o = slot * 6;
    if (n > 0 && !p.gap) {
      const a = prev * 2, b = prev * 2 + 1, c = slot * 2, d = slot * 2 + 1;
      index[o] = a; index[o + 1] = c; index[o + 2] = b; index[o + 3] = b; index[o + 4] = c; index[o + 5] = d;
    } else index.fill(0, o, o + 6);
    // upload only what changed
    posAttr.addUpdateRange(slot * 6, 6); posAttr.needsUpdate = true;
    aAttr.addUpdateRange(slot * 8, 8); aAttr.needsUpdate = true;
    sAttr.addUpdateRange(slot * 4, 4); sAttr.needsUpdate = true;
    dAttr.addUpdateRange(slot * 2, 2); dAttr.needsUpdate = true;
    apAttr.addUpdateRange(slot * 2, 2); apAttr.needsUpdate = true;
    trench?.add(p, slot, n > 0 && !p.gap);
    idxAttr.addUpdateRange(o, 6); idxAttr.needsUpdate = true;
    n++;
    geo.setDrawRange(0, Math.min(n, MAX_POINTS) * 6);
    lastPt = p;
  }

  // ---------- spray ----------
  const sp = {
    pos: new Float32Array(MAX_SPRAY * 3), vel: new Float32Array(MAX_SPRAY * 3),
    age: new Float32Array(MAX_SPRAY).fill(1e9), life: new Float32Array(MAX_SPRAY), size: new Float32Array(MAX_SPRAY),
  };
  const spGeo = new THREE.BufferGeometry();
  const spPos = new THREE.BufferAttribute(sp.pos, 3).setUsage(THREE.DynamicDrawUsage);
  const spLook = new THREE.BufferAttribute(new Float32Array(MAX_SPRAY * 2), 2).setUsage(THREE.DynamicDrawUsage); // size, alpha
  spGeo.setAttribute('position', spPos);
  spGeo.setAttribute('aLook', spLook);
  const spMat = new THREE.ShaderMaterial({
    uniforms: { uScale: { value: 600 } },
    vertexShader: /* glsl */`
      attribute vec2 aLook; uniform float uScale; varying float vA;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = aLook.x * uScale / max(-mv.z, 0.1);
        vA = aLook.y;
      }`,
    fragmentShader: /* glsl */`
      varying float vA;
      void main() {
        vec2 q = gl_PointCoord * 2.0 - 1.0;
        float r = dot(q, q);
        if (r > 1.0) discard;
        gl_FragColor = vec4(vec3(0.93, 0.95, 0.98), vA * (1.0 - r) * (1.0 - r));
      }`,
    transparent: true, depthWrite: false,
  });
  const spray = new THREE.Points(spGeo, spMat);
  spray.frustumCulled = false;
  spray.renderOrder = 3;
  // point size in pixels for a size in metres: half the drawing height times the projection's y scale
  const _sz = new THREE.Vector2();
  spray.onBeforeRender = (r, _s, cam) => { spMat.uniforms.uScale.value = r.getDrawingBufferSize(_sz).y * 0.5 * cam.projectionMatrix.elements[5]; };
  spray.name = 'spray';
  group.add(spray);
  // the powder (powder.js; ?cloud=0 for the loose spray before it, spray.js; ?spray=0 keeps this one)
  const spray2 = FEATURES.spray ? (FEATURES.cloud ? createPowder({ terrain, look, softAt, few, plume, powder }) : createSpray({ terrain, look, softAt })) : null;
  if (spray2) { spray.visible = false; group.add(spray2.object3d); }

  let next = 0, owed = 0, rnd = 1;
  const r01 = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
  function emit(s, kind) {
    const i = next; next = (next + 1) % MAX_SPRAY;
    const v = s.velocity, vh = Math.hypot(v.x, v.z) || 1;
    const sx = -v.z / vh, sz = v.x / vh; // right of travel
    // snow leaves on the outside of the turn: away from the engaged edge's side of the board
    const rx = Math.cos(s.heading), rz = Math.sin(s.heading), side = -Math.sign(s.edgeAngle || 1);
    const p = s.position, along = (r01() - 0.5) * 1.2;
    const nx = Math.sin(s.heading), nz = -Math.cos(s.heading);
    sp.pos[i * 3] = p.x + nx * along + rx * 0.15 * side; sp.pos[i * 3 + 1] = p.y + 0.05; sp.pos[i * 3 + 2] = p.z + nz * along + rz * 0.15 * side;
    const out = kind === 'skid' ? 2.5 + 3 * r01() : 1 + 1.5 * r01();
    const ox = kind === 'skid' ? sx * Math.sign(sx * v.x + sz * v.z + 1e-6) : rx * side, oz = kind === 'skid' ? sz : rz * side;
    // knee-deep: every turn throws a plume, higher, bigger and slower to settle
    const deep = s.surface?.deep || 0;
    sp.vel[i * 3] = v.x * 0.35 + ox * out + (r01() - 0.5); sp.vel[i * 3 + 1] = (1 + 2 * r01()) * (1 + 1.3 * deep); sp.vel[i * 3 + 2] = v.z * 0.35 + oz * out + (r01() - 0.5);
    sp.age[i] = 0; sp.life[i] = (0.5 + 0.5 * r01()) * (1 + 1.0 * deep);
    sp.size[i] = (kind === 'skid' ? 0.25 + 0.25 * r01() : 0.15 + 0.15 * r01()) * (1 + 2.2 * deep);
  }

  // the trench's light: in a ridge's shadow, or on a slope facing away from a low sun, it's darker too
  function lightTrench(s) {
    const sd = look?.sunDirection, n = s.normal;
    const onSnow = sd && n ? (n.x * sd.x + n.y * sd.y + n.z * sd.z) / Math.max(0.1, sd.y) : 1;
    trench?.setLight(spray2.snowSunVisibility, onSnow);
  }
  /** another weather while the ride is held: the cloud in the air and the trench are lit by it at once */
  function relight(s) { if (spray2) { spray2.relight(s); lightTrench(s); } }
  function update(s, dt) {
    const r = logic.step(s, dt);
    if (r.point) addPoint(r.point);
    dig?.update(s);
    if (spray2) {
      const sf = s.surface, vh = Math.hypot(s.velocity.x, s.velocity.z);
      spray2.update(s, dt, !s.airborne && vh > 0.3 && !(sf && Math.max(sf.ground, sf.rock) > 0.5));
      lightTrench(s);
      return;
    }
    owed += (r.spray.carve + r.spray.skid) * dt;
    while (owed >= 1) { emit(s, r.spray.skid > r.spray.carve ? 'skid' : 'carve'); owed -= 1; }
    const look2 = spLook.array;
    for (let i = 0; i < MAX_SPRAY; i++) {
      if (sp.age[i] > sp.life[i]) { look2[i * 2 + 1] = 0; continue; }
      sp.age[i] += dt;
      const t = sp.age[i] / sp.life[i], drag = Math.exp(-3 * dt);
      sp.vel[i * 3] *= drag; sp.vel[i * 3 + 2] *= drag; sp.vel[i * 3 + 1] = sp.vel[i * 3 + 1] * drag - 6 * dt;
      sp.pos[i * 3] += sp.vel[i * 3] * dt; sp.pos[i * 3 + 1] += sp.vel[i * 3 + 1] * dt; sp.pos[i * 3 + 2] += sp.vel[i * 3 + 2] * dt;
      look2[i * 2] = sp.size[i] * (1 + 1.5 * t);
      look2[i * 2 + 1] = 0.55 * (1 - t);
    }
    spPos.needsUpdate = true; spLook.needsUpdate = true;
  }

  function setSkis(on, own = ski) {
    logic = createTrackLogic({ pisteAt, softAt, skis: on, ski: own });
    mat.uniforms.uTwin.value = on ? 1 : 0;
    dig?.setSkis(on, own);
    reset();
  }

  function reset() {
    logic.reset();
    n = 0; along = 0; lastPt = null;
    geo.setDrawRange(0, 0);
    (dig ?? trench).clear();
    sp.age.fill(1e9); spLook.array.fill(0); spLook.needsUpdate = true; owed = 0;
    spray2?.reset();
  }

  return { object3d: group, update, ahead: (points, near) => dig?.ahead(points, near), relight, reset, setSkis, stats: () => ({ points: n, active: spray2 ? spray2.stats() : sp.age.filter((a, i) => a <= sp.life[i]).length }) };
}
