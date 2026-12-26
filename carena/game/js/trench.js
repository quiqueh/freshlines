// The hollow the board leaves in soft snow: a U-shaped channel you can see into, near the camera.
// Resort-agnostic. tracks.js feeds it the same points as the painted groove (track-place.js).
//
// The terrain can't be cut, so the hole is drawn (needs a stencil buffer): after everything opaque, a
// strip lying on the snow along the track marks where the snow is what's visible there (so the rider's
// legs, in front, stay), the depth is reset there, then the channel is drawn into that opening only:
// walls and floor below the surface, lit like
// snow, the wall facing away from the sun in shade, the lip's shadow on the floor worked out from the
// sun's height, the bottom darker (less sky reaches it). Only within NEAR of the camera; beyond it
// the painted groove carries on.
//
// Test build (?spray=0 keeps the old trench): the hybrid look. Its lips are ragged, not cut; a berm of the snow
// the board pushed aside runs along both sides, lit like the snow (bright on the sun's side, shaded behind),
// overhanging the edge a little; crumbs of snow lie scattered beside it; only the upper walls are rough, the floor
// is smooth (the base pressed it).
//
// createTrench({ terrain, look, maxPoints, hybrid }) -> { object3d, add(point, slot, join), clear(), near, onStencil }
//   onStencil(cb): cb(false) once if the renderer has no stencil buffer (then nothing is drawn)
import * as THREE from 'three';

const K = 9;              // vertices across the channel
const LIFT = 0.035;       // m: lips just above the snow, like the painted strip
export const NEAR = 130;  // m: the hollow is drawn this close to the camera
const RECENT = 700;       // track points (~0.5 m apart) that can be that close
export const MIN_DEPTH = 0.04; // m: shallower than this stays a painted groove

// depth profile across (c -1..1): soft, rounded walls (powder slumps), a rounded floor; and dd/dc
const prof = (c) => Math.pow(Math.max(0, 1 - c * c), 0.6);
const profSlope = (c) => (-1.2 * c) * Math.pow(Math.max(0.03, 1 - c * c), -0.4);

// cheap value noise for the lips (GLSL), so the opening's edge is ragged the same way every frame
const RAG_GLSL = /* glsl */`
float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(tHash(i), tHash(i + vec2(1, 0)), f.x), mix(tHash(i + vec2(0, 1)), tHash(i + vec2(1, 1)), f.x), f.y); }`;
const hash2 = (x, z) => { const v = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return v - Math.floor(v); };

export function createTrench({ terrain, look, maxPoints, hybrid = false }) {
  // ---------- the opening: a strip on the snow that resets the depth ----------
  const mPos = new Float32Array(maxPoints * 2 * 3), mCtr = new Float32Array(maxPoints * 2 * 4), mC = new Float32Array(maxPoints * 2);
  const mIdx = new Uint32Array(maxPoints * 6);
  const mGeo = new THREE.BufferGeometry();
  const mPosA = new THREE.BufferAttribute(mPos, 3).setUsage(THREE.DynamicDrawUsage);
  const mCtrA = new THREE.BufferAttribute(mCtr, 4).setUsage(THREE.DynamicDrawUsage);
  const mIdxA = new THREE.BufferAttribute(mIdx, 1).setUsage(THREE.DynamicDrawUsage);
  const mCA = new THREE.BufferAttribute(mC, 1);
  for (let i = 0; i < maxPoints; i++) { mC[i * 2] = -1; mC[i * 2 + 1] = 1; } // across: one lip, the other
  mGeo.setAttribute('position', mPosA); mGeo.setAttribute('aCtr', mCtrA); mGeo.setAttribute('aC', mCA); mGeo.setIndex(mIdxA);
  mGeo.setDrawRange(0, 0);
  const STENCIL = 0x5a;
  const maskShader = (clearDepth) => ({
    vertexShader: /* glsl */`
      attribute vec4 aCtr; attribute float aC; varying float vDist, vDepth, vC; varying vec2 vW;
      void main() {
        vDist = distance(aCtr.xyz, cameraPosition); vDepth = aCtr.w; vC = aC;
        vec4 wp = modelMatrix * vec4(position, 1.0); vW = wp.xz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      varying float vDist, vDepth, vC; varying vec2 vW;
      ${RAG_GLSL}
      void main() {
        if (vDepth < ${MIN_DEPTH.toFixed(3)} || vDist > ${NEAR.toFixed(1)}) discard;
        // (hybrid) ragged lips: the edge of the hole wanders in by up to a third of the half width, in small bites
        ${hybrid ? 'if (abs(vC) > 1.0 - 0.34 * (0.6 * tNoise(vW * 3.1) + 0.4 * tNoise(vW * 9.7))) discard;' : ''}
        ${clearDepth ? 'gl_FragDepth = 1.0;' : ''}
        gl_FragColor = vec4(0.0);
      }`,
    colorWrite: false, transparent: true, side: THREE.DoubleSide,
    stencilWrite: true, stencilRef: STENCIL,
  });
  // 1: mark the opening where the snow is what's visible (depth tested, nothing written but stencil)
  const markMat = new THREE.ShaderMaterial({ ...maskShader(false), depthTest: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    stencilFunc: THREE.AlwaysStencilFunc, stencilZPass: THREE.ReplaceStencilOp });
  // 2: reset the depth there, so the channel below the surface can be seen
  const openMat = new THREE.ShaderMaterial({ ...maskShader(true), depthTest: true, depthFunc: THREE.AlwaysDepth, depthWrite: true,
    stencilFunc: THREE.EqualStencilFunc, stencilZPass: THREE.KeepStencilOp });
  const mark = new THREE.Mesh(mGeo, markMat), open = new THREE.Mesh(mGeo, openMat);
  mark.renderOrder = 1; open.renderOrder = 1.1; // transparent pass: after everything opaque
  mark.frustumCulled = open.frustumCulled = false;
  mark.name = 'trench-mark'; open.name = 'trench-open';

  // ---------- the channel ----------
  const V = maxPoints * K;
  const pos = new Float32Array(V * 3), nor = new Float32Array(V * 3), tr = new Float32Array(V * 4);
  const ctr = new Float32Array(V * 4), lift = new Float32Array(V * 3), across = new Float32Array(V * 2);
  const idx = new Uint32Array(maxPoints * (K - 1) * 6);
  const geo = new THREE.BufferGeometry();
  const A = (arr, n) => new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
  const posA = A(pos, 3), norA = A(nor, 3), trA = A(tr, 4), ctrA = A(ctr, 4), liftA = A(lift, 3), acA = A(across, 2), idxA = A(idx, 1);
  geo.setAttribute('position', posA); geo.setAttribute('normal', norA); geo.setAttribute('aTr', trA);
  geo.setAttribute('aCtr', ctrA); geo.setAttribute('aLift', liftA); geo.setAttribute('aAcross', acA);
  geo.setIndex(idxA);
  geo.setDrawRange(0, 0);

  // both sides: drawn from inside whichever way the strip turned; lit with its own normals (below)
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, side: THREE.DoubleSide });
  mat.color.setRGB(0.85, 0.87, 0.905, THREE.LinearSRGBColorSpace); // the snow's albedo (shaders/snow.glsl.js)
  const uSunW = { value: look.sunDirection }, uBounce = { value: new THREE.Vector3() };
  // (hybrid) the sun where the rider is: 0 in the terrain's shadow (a ridge between you and the sun), which the
  // shadow map doesn't reach; tracks.js passes the spray's measure (spray.js sunVisible)
  const uSunVis = { value: 1 };
  // (hybrid) how shaded the snow around is (0 sunlit .. 1 in shade); the scene's environment light assumes sunlit
  // snow all round, so in shade the berm's and crumbs' tilted faces would catch a bright ground that isn't there
  const uShade = { value: 0 };
  const SHADOW_INC = '#include <shadowmap_vertex>';
  const DIR_INFO_LINE = 'getDirectionalLightInfo( directionalLight, directLight );';
  // lit like the snow around it (look.js snowLike; nothing with ?surface=0)
  const uSunSlope = { value: 0.5 }; // how much the slope the board is on faces the sun
  const like = look.snowLike, likeSun = like ? ' directLight.color *= snowSun( saturate( dot( geometryNormal, directLight.direction ) ), uSunSlope );' : '', likeTone = like ? '\n  diffuseColor.rgb *= uSnowTone;' : '';
  const beSnow = (shader) => { if (like) { Object.assign(shader.uniforms, like.uniforms); shader.uniforms.uSunSlope = uSunSlope; shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uSunSlope;\n' + like.glsl); } };
  mat.onBeforeCompile = (shader) => {
    beSnow(shader);
    shader.uniforms.uSunW = uSunW; shader.uniforms.uBounce = uBounce; shader.uniforms.uSunVis = uSunVis;
    // the sun's shadow map is looked up from the snow surface above the channel (the surface itself
    // shadows everything under it)
    const shadowChunk = THREE.ShaderChunk.shadowmap_vertex;
    if (!shadowChunk.includes('worldPosition')) throw new Error('trench.js: three shadowmap_vertex changed');
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aTr; attribute vec4 aCtr; attribute vec3 aLift; attribute vec2 aAcross;
varying vec4 vTr; varying float vTDist, vTD; varying vec3 vUp; varying vec2 vAcross;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vTr = aTr; vTDist = distance(aCtr.xyz, cameraPosition); vTD = aCtr.w; vAcross = aAcross;
vUp = normalize(aLift + vec3(0.0, 1e-4, 0.0));`)
      .replace(SHADOW_INC, '#if defined( USE_SHADOWMAP )\n{ vec4 liftedWorld = worldPosition + vec4(aLift, 0.0);\n' +
        shadowChunk.replaceAll('worldPosition', 'liftedWorld') + '\n}\n#endif');
    const lights = THREE.ShaderChunk.lights_fragment_begin;
    if (!lights.includes(DIR_INFO_LINE)) throw new Error('trench.js: three lights_fragment_begin changed');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 uSunW; uniform vec3 uBounce; uniform float uSunVis;
varying vec4 vTr; varying float vTDist, vTD; varying vec3 vUp; varying vec2 vAcross;
// sun on a point of the channel: the lip on the sun's side shades it when the sun is low across it
float trenchSun() {
  float c = vTr.x, h = vTr.y * vTr.z, hw = vTr.w;   // across (-1..1), m below the lips, half width
  vec3 s = normalize(vec3(vAcross.x, 0.0, vAcross.y));
  float a = dot(uSunW, s), up = dot(uSunW, vUp);
  if (up <= 0.0) return 0.0;
  float dx = hw * (1.0 - c * sign(a));               // across to the lip towards the sun
  return smoothstep(-0.02, 0.02, dx * up / max(abs(a), 1e-3) - h);
}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
if (vTD < ${MIN_DEPTH.toFixed(3)} || vTDist > ${NEAR.toFixed(1)}) discard; // exactly where the opening is
`)
      .replace('#include <lights_fragment_begin>', lights.replace(DIR_INFO_LINE, DIR_INFO_LINE + '\n\t\tdirectLight.color *= trenchSun()' + (hybrid ? ' * uSunVis;' : ';') + likeSun))
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize( vNormal );')
      // powder walls are lumpy, not cut: small clumps in the normal and a little in the tone
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  vec3 q1 = noised(vWorldPos.xz * 5.0 ${hybrid ? '' : '+ vWorldPos.y * 3.0'}), q2 = noised(vWorldPos.xz * 13.0 ${hybrid ? '+ 4.1' : '- vWorldPos.y * 7.0 + 4.1'});
  vec2 g = ${hybrid ? '0.3 * q1.yz + 0.16 * q2.yz' : '0.22 * q1.yz + 0.12 * q2.yz'};
  ${hybrid ? '// (hybrid) only the upper walls crumble; lower down it is pressed smooth by the base\n  float rough = 1.0 - 0.85 * smoothstep(0.45, 0.85, vTr.y); g *= rough;' : 'float rough = 1.0;'}
  normal = normalize(normal - (viewMatrix * vec4(g.x, 0.0, g.y, 0.0)).xyz);
  diffuseColor.rgb *= 1.0 + rough * (0.06 * q1.x - 0.05);${likeTone}
}`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
// inside a hollow less of the sky reaches, but the sunlit snow across it bounces light in (snow walls
// in shade glow, they don't go dark)
{ float ao = mix(0.9, ${hybrid ? '0.5' : '0.6'}, vTr.y * vTr.y * (3.0 - 2.0 * vTr.y)); reflectedLight.indirectDiffuse *= ao; reflectedLight.indirectSpecular *= ao;
  reflectedLight.indirectDiffuse += diffuseColor.rgb * uBounce * (1.0 - trenchSun()) * (0.4 + 0.6 * vTr.y); }`);
  };
  mat.customProgramCacheKey = () => 'baqueira-trench-v8' + (hybrid ? '-hybrid' : '') + (like ? '-relief' : '');
  look.applyAtmosphere?.(mat);
  const interior = new THREE.Mesh(geo, mat);
  interior.frustumCulled = false;
  interior.renderOrder = 1.5;  // after the opening, before the painted groove and the spray
  interior.receiveShadow = true;
  // light bounced in from the sunlit snow around (a share of the sun's)
  interior.onBeforeRender = () => { uBounce.value.set(look.sun.color.r, look.sun.color.g, look.sun.color.b).multiplyScalar(look.sun.intensity * 0.05); };
  interior.name = 'trench';
  // drawn in the transparent pass (after the opening) but solid
  mat.transparent = true; mat.depthWrite = true;
  // ...and only inside the opening
  Object.assign(mat, { stencilWrite: true, stencilRef: STENCIL, stencilFunc: THREE.EqualStencilFunc,
    stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp });

  const group = new THREE.Group();
  group.name = 'trench';
  group.add(mark, open, interior);

  // ---------- hybrid: the berm of pushed-aside snow along both lips, and crumbs beside it ----------
  // berm: 4 points across each side, from just inside the lip (overhanging it) over a crest and down
  const BC = [0.8, 1.15, 1.7, 2.5], BH = [0, 1, 0.5, 0];
  const BV = maxPoints * 8;
  const BA = [1, 1, 0.55, 0]; // the outer slope fades into the snow around (no band edge)
  const bPos = new Float32Array(BV * 3), bNor = new Float32Array(BV * 3), bCtr = new Float32Array(BV * 4), bAl = new Float32Array(BV);
  for (let i = 0; i < BV; i++) bAl[i] = BA[i % 4];
  const bIdx = new Uint32Array(maxPoints * 36);
  const bGeo = new THREE.BufferGeometry();
  const bPosA = A(bPos, 3), bNorA = A(bNor, 3), bCtrA = A(bCtr, 4), bIdxA = A(bIdx, 1);
  bGeo.setAttribute('position', bPosA); bGeo.setAttribute('normal', bNorA); bGeo.setAttribute('aCtr', bCtrA);
  bGeo.setAttribute('aBA', new THREE.BufferAttribute(bAl, 1)); bGeo.setIndex(bIdxA);
  bGeo.setDrawRange(0, 0);
  // powder snow, lumpy: the same albedo and clumpy normals as the channel; only near, where it's deep enough
  const snowMat = (instanced) => {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, side: instanced ? THREE.FrontSide : THREE.DoubleSide });
    m.color.setRGB(0.85, 0.87, 0.905, THREE.LinearSRGBColorSpace);
    m.onBeforeCompile = (shader) => {
      beSnow(shader);
      shader.uniforms.uSunVis = uSunVis; shader.uniforms.uShade = uShade;
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uSunVis, uShade;')
        // in shade: the sky light the slope itself gets (straight up), a little less on faces turned away from it
        .replace('#include <lights_fragment_end>', `#ifdef USE_ENVMAP
{ vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
  vec3 eUp = getIBLIrradiance(upV) * (0.75 + 0.25 * max(0.0, dot(geometryNormal, upV)));
  iblIrradiance = mix(iblIrradiance, eUp, uShade); radiance *= 1.0 - 0.7 * uShade; }
#endif
#include <lights_fragment_end>`)
        .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(DIR_INFO_LINE, DIR_INFO_LINE + '\n\t\tdirectLight.color *= uSunVis;' + likeSun));
      if (!instanced) {
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nattribute vec4 aCtr; attribute float aBA; varying float vBD, vBDist, vBA;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBD = aCtr.w; vBDist = distance(aCtr.xyz, cameraPosition); vBA = aBA;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying float vBD, vBDist, vBA;')
          .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
if (vBD < ${MIN_DEPTH.toFixed(3)} || vBDist > ${NEAR.toFixed(1)}) discard;`)
          .replace('#include <alphatest_fragment>', '#include <alphatest_fragment>\ndiffuseColor.a *= vBA;')
          // its own normals whichever side is seen (from above it's the back face: flipped, they'd point into
          // the snow and catch the environment's bright underside, a glowing band in shade)
          .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize( vNormal );');
      }
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
  vec3 q1 = noised(vWorldPos.xz * 6.0), q2 = noised(vWorldPos.xz * 15.0 + 2.3);
  vec2 g = 0.35 * q1.yz + 0.18 * q2.yz;
  normal = normalize(normal - (viewMatrix * vec4(g.x, 0.0, g.y, 0.0)).xyz);
  diffuseColor.rgb *= 0.96 + 0.05 * q1.x;${likeTone}
}`);
    };
    m.customProgramCacheKey = () => 'baqueira-berm-v4' + (instanced ? '-i' : '') + (like ? '-relief' : '');
    if (!instanced) { m.transparent = true; m.depthWrite = true; }
    look.applyAtmosphere?.(m);
    return m;
  };
  const berm = new THREE.Mesh(bGeo, snowMat(false));
  // casts nothing: on hard snow the strip is there but not drawn (MIN_DEPTH, in its shader only), and its shadow showed
  berm.frustumCulled = false; berm.receiveShadow = true; berm.name = 'trench-berm';
  berm.renderOrder = 0.9; // transparent pass, before the opening: where it overhangs the lip, no hole is cut
  // crumbs: small lumps of snow lying beside the berm
  const CRUMBS = 4000;
  const crumbGeo = new THREE.IcosahedronGeometry(1, 1); // rounded lumps, not faceted gems
  const crumbs = new THREE.InstancedMesh(crumbGeo, snowMat(true), CRUMBS);
  crumbs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  crumbs.count = 0; crumbs.frustumCulled = false; crumbs.receiveShadow = true; crumbs.castShadow = true; crumbs.name = 'trench-crumbs';
  let crumbN = 0;
  const cm = new THREE.Matrix4(), cq = new THREE.Quaternion(), ce = new THREE.Euler(), cpos = new THREE.Vector3(), cs = new THREE.Vector3();
  if (hybrid) group.add(berm, crumbs);

  function addBerm(p, slot, join, hw, D, rawD) {
    const sx = p.sx, sz = p.sz, n = { x: p.nx, y: p.ny, z: p.nz };
    for (let side = 0; side < 2; side++) {
      const sg = side ? 1 : -1;
      // ragged: the berm's height and reach wander along the line, each side its own way
      const w1 = 0.5 + 0.5 * Math.sin(p.x * 1.9 + p.z * 1.3 + side * 2.1) * Math.sin(p.x * 0.7 - p.z * 2.2 + side);
      const H = rawD * (0.2 + 0.4 * w1), reach = 0.8 + 0.5 * w1;
      for (let k = 0; k < 4; k++) {
        const i = slot * 8 + side * 4 + k, c = sg * (BC[0] + (BC[k] - BC[0]) * reach);
        const x = p.x + sx * hw * c, z = p.z + sz * hw * c, y = terrain.heightAt(x, z), h = LIFT + H * BH[k];
        bPos[i * 3] = x + n.x * h; bPos[i * 3 + 1] = y + n.y * h; bPos[i * 3 + 2] = z + n.z * h;
        // normal: tilted by the berm's slope across (towards the trench on the inner face, away on the outer)
        const k0 = Math.max(0, k - 1), k1 = Math.min(3, k + 1);
        const slope = (H * (BH[k1] - BH[k0])) / Math.max(0.03, hw * reach * (BC[k1] - BC[k0]));
        let nx = n.x - sx * sg * slope, ny = n.y, nz = n.z - sz * sg * slope;
        const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
        bNor[i * 3] = nx; bNor[i * 3 + 1] = ny; bNor[i * 3 + 2] = nz;
        bCtr[i * 4] = p.x; bCtr[i * 4 + 1] = p.y; bCtr[i * 4 + 2] = p.z; bCtr[i * 4 + 3] = rawD;
      }
    }
    const prev = (slot - 1 + maxPoints) % maxPoints, o = slot * 36;
    for (let side = 0; side < 2; side++) for (let k = 0; k < 3; k++) {
      const q = o + (side * 3 + k) * 6;
      if (!join) { bIdx.fill(0, q, q + 6); continue; }
      const a = prev * 8 + side * 4 + k, b = a + 1, c = slot * 8 + side * 4 + k, d = c + 1;
      if (side) { bIdx[q] = a; bIdx[q + 1] = c; bIdx[q + 2] = b; bIdx[q + 3] = b; bIdx[q + 4] = c; bIdx[q + 5] = d; }
      else { bIdx[q] = a; bIdx[q + 1] = b; bIdx[q + 2] = c; bIdx[q + 3] = b; bIdx[q + 4] = d; bIdx[q + 5] = c; }
    }
    for (const [attr, w] of [[bPosA, 3], [bNorA, 3], [bCtrA, 4]]) { attr.addUpdateRange(slot * 8 * w, 8 * w); attr.needsUpdate = true; }
    bIdxA.addUpdateRange(o, 36); bIdxA.needsUpdate = true;
    // crumbs: now and then a few lumps beside the berm, bigger in deeper snow
    if (rawD < MIN_DEPTH) return;
    for (let side = 0; side < 2; side++) {
      const r0 = hash2(p.x * 3.1 + side, p.z * 2.7);
      if (r0 > 0.45) continue;
      const nC = 1 + Math.floor(hash2(p.z, p.x + side) * 2.2);
      for (let j = 0; j < nC; j++) {
        const r1 = hash2(p.x + j * 7.3 + side, p.z - j * 3.1), r2 = hash2(p.z + j * 1.7, p.x + side * 5.3), r3 = hash2(r1 * 91, r2 * 37);
        const c = (side ? 1 : -1) * (1.3 + 2.6 * r1 * r1);  // most near the berm, a few thrown further
        const along = (r2 - 0.5) * 1.2;
        const x = p.x + sx * hw * c - sz * along, z = p.z + sz * hw * c + sx * along;
        const sc = (0.012 + 0.04 * r3 * r3) * (0.7 + 3 * rawD);     // mostly small, now and then a bigger lump
        cpos.set(x, terrain.heightAt(x, z) - sc * 0.15, z);           // half sunk where it fell
        cq.setFromEuler(ce.set(r1 * 6.3, r2 * 6.3, r3 * 6.3));
        cs.set(sc, sc * (0.35 + 0.3 * r1), sc * (0.6 + 0.8 * r2));
        crumbs.setMatrixAt(crumbN % CRUMBS, cm.compose(cpos, cq, cs));
        crumbN++;
      }
    }
    crumbs.count = Math.min(crumbN, CRUMBS);
    crumbs.instanceMatrix.needsUpdate = true;
  }
  // no stencil buffer: the opening would clear the depth over everything; draw nothing instead
  let stencilCb = null, checked = false;
  mark.onBeforeRender = (r) => {
    if (checked) return;
    checked = true;
    const into = r.getRenderTarget(); // the finish's picture (finish.js), or the canvas
    if (!(into ? into.stencilBuffer : r.getContext().getContextAttributes().stencil)) { group.visible = false; stencilCb?.(false); }
  };

  let used = 0;
  function add(p, slot, join) {
    // not machine-cut: width and depth wander a little along the track
    const wob = Math.sin(p.x * 1.7 + p.z * 2.3) * 0.6 + Math.sin(p.x * 4.1 - p.z * 3.7) * 0.4;
    uSunSlope.value = Math.max(0, p.nx * look.sunDirection.x + p.ny * look.sunDirection.y + p.nz * look.sunDirection.z);
    const rawD = p.depth || 0; // the opening and the channel decide where to draw on this (not the wobble)
    // (hybrid) the depth hardly wanders: the base presses an even floor (the lips are ragged instead)
    const hw = (p.width / 2) * (1 + 0.1 * wob), D = rawD * (1 + (hybrid ? 0.03 : 0.15) * wob);
    const sx = p.sx, sz = p.sz, n = { x: p.nx, y: p.ny, z: p.nz };
    // opening: the two lips
    for (let k = 0; k < 2; k++) {
      const c = k ? 1 : -1, i = slot * 2 + k;
      const x = p.x + sx * hw * c, z = p.z + sz * hw * c, y = terrain.heightAt(x, z);
      mPos[i * 3] = x + n.x * LIFT; mPos[i * 3 + 1] = y + n.y * LIFT; mPos[i * 3 + 2] = z + n.z * LIFT;
      mCtr[i * 4] = p.x; mCtr[i * 4 + 1] = p.y; mCtr[i * 4 + 2] = p.z; mCtr[i * 4 + 3] = rawD;
    }
    // channel: K points across, down from the lips
    for (let k = 0; k < K; k++) {
      const c = -1 + (2 * k) / (K - 1), i = slot * K + k;
      const x = p.x + sx * hw * c, z = p.z + sz * hw * c, y = terrain.heightAt(x, z);
      const d = D * prof(c); // the floor is smooth: the board's flat base pressed it
      pos[i * 3] = x + n.x * (LIFT - d); pos[i * 3 + 1] = y + n.y * (LIFT - d); pos[i * 3 + 2] = z + n.z * (LIFT - d);
      // normal: tilted across by the wall's slope (inwards, up the walls)
      const g = Math.max(-6, Math.min(6, (D * profSlope(c)) / Math.max(hw, 0.05)));
      let nx = n.x + sx * g, ny = n.y, nz = n.z + sz * g;
      const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
      nor[i * 3] = nx; nor[i * 3 + 1] = ny; nor[i * 3 + 2] = nz;
      tr[i * 4] = c; tr[i * 4 + 1] = D > 0 ? d / D : 0; tr[i * 4 + 2] = D; tr[i * 4 + 3] = hw;
      ctr[i * 4] = p.x; ctr[i * 4 + 1] = p.y; ctr[i * 4 + 2] = p.z; ctr[i * 4 + 3] = rawD;
      lift[i * 3] = n.x * (d + 0.05); lift[i * 3 + 1] = n.y * (d + 0.05); lift[i * 3 + 2] = n.z * (d + 0.05);
      across[i * 2] = sx; across[i * 2 + 1] = sz;
    }
    const prev = (slot - 1 + maxPoints) % maxPoints;
    // opening quad
    const mo = slot * 6;
    if (join) {
      const a = prev * 2, b = prev * 2 + 1, c = slot * 2, d = slot * 2 + 1;
      mIdx[mo] = a; mIdx[mo + 1] = c; mIdx[mo + 2] = b; mIdx[mo + 3] = b; mIdx[mo + 4] = c; mIdx[mo + 5] = d;
    } else mIdx.fill(0, mo, mo + 6);
    // channel quads, facing up into the channel (the walls are seen from inside)
    const o = slot * (K - 1) * 6;
    for (let k = 0; k < K - 1; k++) {
      const q = o + k * 6;
      if (!join) { idx.fill(0, q, q + 6); continue; }
      const a = prev * K + k, b = prev * K + k + 1, c = slot * K + k, d = slot * K + k + 1;
      idx[q] = a; idx[q + 1] = b; idx[q + 2] = c; idx[q + 3] = b; idx[q + 4] = d; idx[q + 5] = c;
    }
    mPosA.addUpdateRange(slot * 6, 6); mCtrA.addUpdateRange(slot * 8, 8); mIdxA.addUpdateRange(mo, 6);
    for (const [attr, w] of [[posA, 3], [norA, 3], [trA, 4], [ctrA, 4], [liftA, 3], [acA, 2]]) { attr.addUpdateRange(slot * K * w, K * w); attr.needsUpdate = true; }
    idxA.addUpdateRange(o, (K - 1) * 6); idxA.needsUpdate = true;
    mPosA.needsUpdate = mCtrA.needsUpdate = mIdxA.needsUpdate = true;
    // only the latest stretch can be within NEAR: draw the last RECENT points (contiguous in the ring
    // except just after it wraps, when the older end is far behind anyway)
    used = Math.min(used + 1, maxPoints);
    const first = Math.max(0, slot - RECENT + 1), count = Math.min(used, slot + 1 - first);
    mGeo.setDrawRange(first * 6, count * 6);
    geo.setDrawRange(first * (K - 1) * 6, count * (K - 1) * 6);
    if (hybrid) { addBerm(p, slot, join, hw, D, rawD); bGeo.setDrawRange(first * 36, count * 36); }
  }
  function clear() { used = 0; mGeo.setDrawRange(0, 0); geo.setDrawRange(0, 0); bGeo.setDrawRange(0, 0); crumbN = 0; crumbs.count = 0; }

  // (hybrid) light around: vis = the sun at the snow here (0 in a ridge's shadow), onSnow = how much sun the slope
  // gets against flat snow (0 facing away from a low sun). The sky and bounced light these meshes get from the
  // scene's environment assume sunlit snow all round; facing away from the sun or in shade there's far less
  let lightK = 1;
  function setLight(vis, onSnow) {
    uSunVis.value = vis;
    const lit = vis * Math.min(1, Math.max(0, onSnow));
    uShade.value = 1 - lit;
    lightK = lit; // the bounce is sunlit snow's: in shade there's none (the sky's light is the environment's)
  }
  const bounceOf = interior.onBeforeRender;
  interior.onBeforeRender = (...a) => { bounceOf(...a); if (hybrid) uBounce.value.multiplyScalar(lightK); };

  return { object3d: group, add, clear, near: NEAR, onStencil(cb) { stencilCb = cb; }, setLight };
}
