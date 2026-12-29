// The light on the riders when the sun is behind cloud. There the light comes from everywhere at once: folds went flat, nothing darkened under an
// arm, black trousers were a hole in the picture, and he stood on the snow without touching it: plastic. This gives back what is left of a grey
// day's light: a little more from above and from the hidden sun's side, his own body in the way of the sky (on himself and on the snow under him),
// cloth that catches the light on its folds, and a broad soft shine on what is hard. It does nothing in the sun or by night.
//
// createCloudLight(THREE, look) -> {
//   set(much)            0..1: how much of it (mountain-weather.js soft), after look.setWeather
//   wear(rider, { under, folds })   puts it on everything he wears and rides, once he is dressed. folds: how much his clothes' folds show; under: what he stands on: [{ of: Object3D, from, to: m along it (z), r: how thick }, x2]
//                        (again, if he gets other clothes later: only what is new is touched, and what he stands on stays)
//   snow(material)       puts his shade on the snow -> the material
//   update(rider, on)    each picture, after he has been placed (rider.js, skier.js; on: whether he is drawn)
//   uniforms
// }
// where he keeps the sky out: from joint to joint, m thick with his clothes on
export const BODY = [['pelvis', 'chest1', 0.16], ['chest1', 'chest2', 0.17], ['neck', 'head', 0.12],
  ...['L', 'R'].flatMap((k) => [['upper' + k, 'fore' + k, 0.062], ['fore' + k, 'hand' + k, 0.055], ['thigh' + k, 'shin' + k, 0.09], ['shin' + k, 'foot' + k, 0.075], ['foot' + k, 'toe' + k, 0.06]])];
const UNDER = 2; // the skis, or the board's two halves
const REACH = 3; // m: no shade of his further off than this
const N = BODY.length + UNDER;

const PARS = /* glsl */`
uniform vec4 uBodyA[ ${N} ]; uniform vec3 uBodyB[ ${N} ]; uniform vec4 uBodyAt; // his parts (w: how thick), his middle (w: how much of all this)
uniform vec3 uSoftKey, uSoftSky, uSoftForm; uniform vec4 uSoftStuff; uniform float uFolds;
// how much of the sky a point still sees past him: 1 all of it
float bodyShade( vec3 p, vec3 n, float dark, float most ) { // (dark: how strong, most: at most that much of it from one part of him)
  vec3 to = uBodyAt.xyz - p;
  if ( uBodyAt.w <= 0.0 || dot( to, to ) > ${(REACH * REACH).toFixed(1)} ) return 1.0;
  float open = 1.0;
  for ( int i = 0; i < ${N}; i ++ ) {
    vec3 along = uBodyB[ i ] - uBodyA[ i ].xyz, d = p - uBodyA[ i ].xyz;
    d = along * clamp( dot( d, along ) / max( dot( along, along ), 1e-6 ), 0.0, 1.0 ) - d;
    float far = max( dot( d, d ), 1e-5 ), r = uBodyA[ i ].w;
    open *= 1.0 - min( most, dark * clamp( dot( d, n ) / sqrt( far ), 0.0, 1.0 ) * min( 1.0, r * r / far ) );
  }
  return mix( 1.0, open, uBodyAt.w );
}`;
const AIR = 'outgoingLight = aerialPerspective( outgoingLight, vWorldPos );'; // look.js puts it in every material: what comes before it is the thing itself
const ON_SNOW = 'outgoingLight *= bodyShade( vWorldPos, inverseTransformDirection( normal, viewMatrix ), uSoftStuff.w, 0.5 );';
const ON_HIM = /* glsl */`
if ( uBodyAt.w > 0.0 ) {
  vec3 fold = inverseTransformDirection( normal, viewMatrix ), body = inverseTransformDirection( nonPerturbedNormal, viewMatrix );
  float toKey = dot( fold, uSoftKey ), toKey0 = dot( body, uSoftKey ), open = bodyShade( vWorldPos, body, uSoftForm.z, 0.8 );
  #ifdef THROUGH_EYES // (eyes.js: no shade from a body that isn't drawn, where his sleeve ends)
  if ( ! gl_FrontFacing ) open = 1.0;
  #ifdef USE_COLOR_ALPHA
  open = mix( 1.0, open, smoothstep( 0.9, 1.0, vColor.a ) );
  #endif
  #endif
  float folds = clamp( 1.0 + uFolds * ( toKey - toKey0 ), 0.4, 1.8 ), form = mix( uSoftForm.x, uSoftForm.y, smoothstep( -0.9, 1.0, toKey0 ) ) * folds;
  float hard = 1.0 - smoothstep( 0.35, 0.6, roughnessFactor ), up = 0.5 + 0.5 * toKey;
  vec3 back = reflect( - inverseTransformDirection( geometryViewDir, viewMatrix ), fold );
  vec3 soft = totalDiffuse * form * open + totalSpecular * mix( 0.35, 1.0, hard ) * open + uSoftSky * open
    * ( ( 1.0 - hard ) * uSoftStuff.x * up * up * up * folds + hard * uSoftStuff.y * smoothstep( uSoftStuff.z, 1.0, dot( back, uSoftKey ) ) );
  outgoingLight = mix( outgoingLight, soft + totalEmissiveRadiance, uBodyAt.w );
}`;

export function createCloudLight(THREE, look) {
  const uniforms = {
    uBodyA: { value: Array.from({ length: N }, () => new THREE.Vector4()) }, uBodyB: { value: Array.from({ length: N }, () => new THREE.Vector3()) }, uBodyAt: { value: new THREE.Vector4() },
    uSoftKey: { value: new THREE.Vector3(0, 1, 0) }, uSoftSky: { value: new THREE.Vector3() },
    uSoftForm: { value: new THREE.Vector3(0.28, 1.6, 1.7) },          // the side away from the light, the side towards it, how dark his own shade is
    uSoftStuff: { value: new THREE.Vector4(0.045, 0.3, 0.7, 2.4) }, // what cloth throws back, what hard things do, how narrow that is, how dark his shade on the snow is
  };
  const done = new Set(), unders = new Map(), p = new THREE.Vector3(); let much = 0;
  function put(material, code, name, folds = 0) {
    if (done.has(material)) return material; done.add(material);
    const before = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      before?.call(material, shader, renderer);
      if (!shader.fragmentShader.includes(AIR)) return; // (nothing of the look's: it is lit another way)
      Object.assign(shader.uniforms, uniforms, { uFolds: { value: folds } });
      shader.fragmentShader = shader.fragmentShader.replace('void main() {', PARS + '\nvoid main() {').replace(AIR, code + '\n' + AIR);
    };
    material.customProgramCacheKey = () => key + '|' + name; material.needsUpdate = true;
    return material;
  }
  return {
    uniforms,
    set(m) {
      much = m; const E = look.info().skyIrradiance, s = look.sunDirection, side = Math.hypot(s.x, s.z) || 1;
      uniforms.uSoftKey.value.set(0.62 * s.x / side, 0.78, 0.62 * s.z / side).normalize();
      uniforms.uSoftSky.value.set(...E).divideScalar(Math.PI);
    },
    wear(rider, { under = unders.get(rider), folds = 1 } = {}) { unders.set(rider, under); rider.object3d.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) if (m.isMeshStandardMaterial) put(m, ON_HIM, 'cloud-him-1', folds); }); },
    snow: (material) => put(material, ON_SNOW, 'cloud-snow-1'),
    update(rider, on = true) {
      const at = uniforms.uBodyAt.value, figure = rider.figure, under = unders.get(rider), A = uniforms.uBodyA.value, B = uniforms.uBodyB.value;
      at.w = figure && under && on ? much : 0; if (at.w <= 0) return;
      BODY.forEach(([a, b, r], i) => { figure.bone(a).getWorldPosition(p); A[i].set(p.x, p.y, p.z, r); figure.bone(b).getWorldPosition(B[i]); });
      under.forEach(({ of, from, to, r }, k) => { of.updateWorldMatrix(true, false); const i = BODY.length + k; p.set(0, 0, from).applyMatrix4(of.matrixWorld); A[i].set(p.x, p.y, p.z, r); B[i].set(0, 0, to).applyMatrix4(of.matrixWorld); });
      at.set(B[0].x, B[0].y, B[0].z, at.w);
    },
  };
}
