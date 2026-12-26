// scratch: the drawn look, tried on the rider in the running game. dress(G) once, then set({...})
const U = { uFlat: { value: 1 }, uMid: { value: 1 }, uForm: { value: 0 }, uRim: { value: 0 }, uFine: { value: 1 }, uPuff: { value: 0 }, uSat: { value: 1 }, uDark: { value: 1 } };
const PUFF = { jacket: 1, trousers: 0.7, boots: 0.9, gloves: 0.35, head: 0 };
export const set = (v) => { for (const k in v) U['u' + k[0].toUpperCase() + k.slice(1)].value = v[k]; };
export function dress(G) {
  const F = G.rider.figure, W = F.worn, seen = new Map();
  F.object3d.traverse((o) => { if (!o.isMesh) return; const name = o === W.jacket ? 'jacket' : o === W.trousers ? 'trousers' : 'rest';
    for (const m of [].concat(o.material)) { if (seen.has(m)) continue; seen.set(m, name); const prev = m.onBeforeCompile, key = m.customProgramCacheKey?.() ?? '', puff = name === 'rest' ? 0.35 : PUFF[name];
      m.onBeforeCompile = (s, r) => { prev?.call(m, s, r); Object.assign(s.uniforms, U);
        s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uPuff; varying float vUpness;').replace('#include <morphtarget_vertex>', `#include <morphtarget_vertex>\ntransformed += normalize( objectNormal ) * uPuff * ${puff.toFixed(2)};`).replace('#include <project_vertex>', '#include <project_vertex>\nvUpness = inverseTransformDirection( transformedNormal, viewMatrix ).y;');
        let f = s.fragmentShader; const put = (a, b) => { if (!f.includes(a)) throw new Error('style: ' + a); f = f.replace(a, b); };
        put('#include <common>', '#include <common>\nuniform float uFlat, uMid, uForm, uRim, uFine, uSat, uDark; varying float vUpness;');
        if (f.includes('vec3 clothN = ')) { put('clothN.z = sqrt', 'clothN.xy *= uFine; clothN.z = sqrt'); }
        put('vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;', `
{ vec3 base = max( diffuseColor.rgb, vec3( 0.02 ) ); vec3 L = totalDiffuse / base; float l = max( dot( L, vec3( 0.2126, 0.7152, 0.0722 ) ), 1e-4 ); float t = uMid * pow( l / uMid, uFlat );
  vec3 tone = mix( vec3( 1.0 ), L / l, uFlat ); float form = 1.0 + uForm * ( smoothstep( -0.9, 0.8, vUpness ) - 0.62 );
  float g = dot( base, vec3( 0.2126, 0.7152, 0.0722 ) ); vec3 c = max( mix( vec3( g ), base, uSat ), 0.0 ) * uDark;
  totalDiffuse = c * tone * t * form; float e = 1.0 - saturate( dot( normalize( vNormal ), geometryViewDir ) ); totalDiffuse += c * tone * uMid * uRim * pow( e, 3.0 ) * smoothstep( -0.3, 0.6, vUpness ); totalSpecular *= mix( 0.45, 1.0, uFlat ); }
vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;`);
        s.fragmentShader = f; };
      m.customProgramCacheKey = () => key + '|style2' + puff; m.needsUpdate = true; } });
  return [...seen.values()];
}
// a game character's build: broader shoulders, thicker arms, bigger hands and boots. On the resting shape, before the joints move it
export async function build(G, { shoulder = 1.09, deep = 1.06, arm = 1.14, hand = 1.2, foot = 1.12 } = {}) {
  const F = G.rider.figure, W = F.worn, ease = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  F.object3d.traverse((o) => { if (!o.isSkinnedMesh || o.userData.built) return; o.userData.built = 1; const g = o.geometry, P = g.attributes.position, I = g.attributes.skinIndex, S = g.attributes.skinWeight, sk = o.skeleton, at = {}, names = sk.bones.map((b) => b.name);
    names.forEach((n, i) => { const e = sk.boneInverses[i].elements; at[n] = [-e[12], -e[13], -e[14]]; });
    for (let i = 0; i < P.count; i++) { let x = P.getX(i), y = P.getY(i), z = P.getZ(i), dx = 0, dy = 0, dz = 0;
      for (let j = 0; j < 4; j++) { const w = S.getComponent(i, j); if (w < 0.01) continue; const n = names[I.getComponent(i, j)], a = at[n];
        const side = n.replace(/\d$/, '').at(-1), k = /^(hand|thumb|index|middle|ring|little)/.test(n) ? hand : n.startsWith('foot') || n.startsWith('toe') ? foot : 0;
        if (k) { const b = at[n.startsWith('foot') || n.startsWith('toe') ? n : ('hand' + side)] || a; dx += w * (x - b[0]) * (k - 1); dy += w * (y - b[1]) * (k - 1); dz += w * (z - b[2]) * (k - 1); }
        else if (/^(up|elbow|fore|cuff)/.test(n)) { const low = /^(fore|cuff)/.test(n), a = at[(low ? 'fore' : 'upper') + side], c = at[(low ? 'hand' : 'fore') + side], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], l = v[0] ** 2 + v[1] ** 2 + v[2] ** 2, t = ((x - a[0]) * v[0] + (y - a[1]) * v[1] + (z - a[2]) * v[2]) / l; dx += w * (x - a[0] - v[0] * t) * (arm - 1); dy += w * (y - a[1] - v[1] * t) * (arm - 1); dz += w * (z - a[2] - v[2] * t) * (arm - 1) + w * Math.sign(z) * 0.018; }
        else if (/chest|spine|clav|hood/.test(n)) { const u = ease(1.05, 1.36, y); dz += w * z * (shoulder - 1) * u; dx += w * x * (deep - 1) * u; } }
      P.setXYZ(i, x + dx, y + dy, z + dz); }
    P.needsUpdate = true; });
  return [...new Set(Object.values(F.bone ? F.joints.names : []))];
}
export async function sheet(G, tag, THREE) { const T = new THREE.TextureLoader(), W = G.rider.figure.worn, was = W.jacket.material.map; const [c, n] = await Promise.all(['colour', 'normal'].map((x) => T.loadAsync(`/pipeline/cache/style/style-${tag}-${x}.webp?${Date.now()}`))); c.colorSpace = was.colorSpace; for (const t of [c, n]) { t.flipY = was.flipY; t.wrapS = was.wrapS; t.wrapT = was.wrapT; t.anisotropy = 8; } return () => { for (const m of [W.jacket.material, W.trousers.material]) { m.map = c; m.normalMap = n; } }; }
