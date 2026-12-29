// Carena's skier: sculpted from his drawing as the snowboarder is (tasks/plan-skier.md), on the same joints, on mountain skis.
// He moves as Freshlines' new skier does, but turns like the skier in the carving video (skier.js, figure-ski.js): this only dresses him.
//
// createCarenaSkier(look, { gravity, powder, carve, ground, wind }) -> what createSkier gives (wind: cloth-wind.js, moves his clothes); ready: once he is dressed (it fails if his files don't come); skis: the two of them, from then on
// His files (assets/carena-skier/, 4.3 MB): him.json (joints, finger joints, where each list starts in him.bin), him.bin (the mesh),
// colour, normal, rough (green rough, blue metal), made by pipeline/cache/skier/sculpt/build.sh; and ski-top.webp, the picture on his skis (carena-gear.js)
import * as THREE from 'three';
import { createSkier } from './skier.js';
import { SKI, gear, skiMesh } from './carena-gear.js';

const HERE = new URL('../assets/carena-skier/', import.meta.url).href;

export function createCarenaSkier(look, { gravity, powder, carve = true, ground, wind = null } = {}) {
  const skier = createSkier(look, { fresh: true, gravity, powder, carve, ground }), files = fetchFiles(look), skis = [];
  files.catch(() => { /* said by ready */ });
  const ready = skier.ready.then(async () => {
    if (!skier.figure) throw new Error('no joints to put him on');
    skis.push(...dress(skier, look, await files, wind));
  });
  return Object.assign(Object.create(skier), { ready, skis });
}

// a sculpted rider's own five files, from his folder (the snowboarder's too: carena-rider.js)
export async function fetchSculpt(from) {
  const get = async (name) => { const r = await fetch(from + name); if (!r.ok) throw new Error(`${name}: ${r.status}`); return r; };
  const loader = new THREE.TextureLoader(), picture = async (name, colour) => { const t = await loader.loadAsync(from + name); if (colour) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  const [info, bin, map, normalMap, rough] = await Promise.all([get('him.json').then((r) => r.json()), get('him.bin').then((r) => r.arrayBuffer()), picture('colour.webp', true), picture('normal.webp'), picture('rough.webp')]);
  return { info, bin, map, normalMap, rough };
}
async function fetchFiles(look) {
  const [files, top, binding] = await Promise.all([fetchSculpt(HERE), new THREE.TextureLoader().loadAsync(HERE + 'ski-top.webp'), gear('ski-binding', look)]);
  top.colorSpace = THREE.SRGBColorSpace; top.anisotropy = 8;
  return { ...files, top, binding };
}

// him in place of the figure's own body, on its joints -> his mesh. change(shape, material, kind, info): what is done to him before he is drawn (kind: per point 0 jacket, 1 trousers, 2 head, 3 gloves, 4 boots)
export function putOnJoints(F, look, { info, bin, map, normalMap, rough }, { name, wind, stiffLegs, change }) {
  const one = new THREE.Vector3(1, 1, 1);
  const list = (n, T) => new T(bin, info.arrays[n][0], info.arrays[n][1]), g = new THREE.BufferGeometry();
  for (const [n, size] of [['position', 3], ['normal', 3], ['uv', 2], ['skinWeight', 4]]) g.setAttribute(n, new THREE.BufferAttribute(list(n, Float32Array), size));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(list('skinIndex', Uint8Array), 4));
  g.setIndex(new THREE.BufferAttribute(list('index', Uint32Array), 1));
  const material = new THREE.MeshStandardMaterial({ map, normalMap, roughnessMap: rough, metalnessMap: rough, roughness: 1, metalness: 1, envMapIntensity: 0.7, side: THREE.DoubleSide });
  look?.applyAtmosphere?.(material);
  const kind = list('kind', Uint8Array); change?.(g, material, kind, info);
  const bones = info.names.map((n) => { const b = F.bone(n) || (n.startsWith('own-') ? Object.assign(new THREE.Bone(), { name: n }) : null); if (!b) throw new Error('no such joint: ' + n); return b; });
  const body = bones[0].parent, skeleton = new THREE.Skeleton(bones, info.P.map((p, i) => new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion(...info.q[i]), one).invert()));
  const mesh = new THREE.SkinnedMesh(g, material);
  mesh.name = name; mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
  // Freshlines' body goes, he comes
  const old = []; F.object3d.traverse((o) => { if (o.isSkinnedMesh) old.push(o); });
  for (const o of old) { o.removeFromParent(); o.geometry.dispose(); }
  body.add(mesh); ownFingers(skeleton, info, body); mesh.bind(skeleton, new THREE.Matrix4());
  wind?.wear(mesh, kind, { stiffLegs });
  return mesh;
}

function dress(skier, look, { top, binding, ...files }, wind) {
  putOnJoints(skier.figure, look, files, { name: 'carena skier', wind, stiffLegs: 0.21 }); // (the trouser legs hide the boots' shafts up to there)
  // and the mountain skis in place of Freshlines'
  const holders = skier.object3d.children.filter((c) => c.isGroup && c.children.some((m) => m.isMesh && Array.isArray(m.material)));
  holders.forEach((holder, k) => {
    for (const c of [...holder.children]) { c.removeFromParent(); c.geometry.dispose(); }
    const on = k ? binding.clone() : binding; on.position.y = SKI.mid; holder.add(skiMesh(k, look, top), on);
  });
  const all = new Set(); skier.object3d.traverse((o) => { if (o.isMesh) for (const m of [].concat(o.material)) all.add(m); });
  all.forEach(softLight);
  return holders;
}

// ---------- the light on him, as on the drawing: soft from light to shade, a pale rim; the snowboarder's too ----------
const LIGHT = { flat: 0.65, mid: 0.62, form: 0.3, rim: 0.5 };
export function softLight(material) {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey(), N = Object.fromEntries(Object.entries(LIGHT).map(([k, x]) => [k, x.toFixed(3)]));
  material.onBeforeCompile = (shader, renderer) => {
    before?.call(material, shader, renderer);
    const put = (part, from, to) => { if (!shader[part].includes(from)) throw new Error(`carena-skier.js: three changed: ${from}`); shader[part] = shader[part].replace(from, to); };
    put('vertexShader', '#include <common>', '#include <common>\nvarying float vUpness;');
    put('vertexShader', '#include <project_vertex>', '#include <project_vertex>\nvUpness = inverseTransformDirection( transformedNormal, viewMatrix ).y;');
    put('fragmentShader', '#include <common>', '#include <common>\nvarying float vUpness;');
    put('fragmentShader', 'vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;', `
{ vec3 base = max( diffuseColor.rgb, vec3( 0.02 ) ), L = totalDiffuse / base; float l = max( dot( L, vec3( 0.2126, 0.7152, 0.0722 ) ), 1e-4 );
  vec3 tone = base * mix( vec3( 1.0 ), L / l, ${N.flat} ); float edge = 1.0 - saturate( dot( normalize( vNormal ), geometryViewDir ) );
  totalDiffuse = tone * ${N.mid} * ( pow( l / ${N.mid}, ${N.flat} ) * ( 1.0 + ${N.form} * ( smoothstep( -0.9, 0.8, vUpness ) - 0.62 ) ) + ${N.rim} * pow( edge, 3.0 ) * smoothstep( -0.3, 0.6, vUpness ) );
  totalSpecular *= mix( 0.45, 1.0, ${N.flat} ); }
vec3 outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;`);
  };
  material.customProgramCacheKey = () => key + '|carena-soft-1';
  material.needsUpdate = true;
}

// ---------- the gloves' own finger joints: where the sculpted knuckles are, turning as the figure's fingers do (straightened first: the sculpted ones are bent) ----------
function ownFingers(skeleton, info, body) {
  const V = (a) => new THREE.Vector3(...a), Q = (a) => new THREE.Quaternion(...a), I = (n) => info.names.indexOf(n), one = new THREE.Vector3(1, 1, 1);
  const inHand = new THREE.Quaternion(), q = new THREE.Quaternion(), turn = new THREE.Quaternion(), at = new THREE.Vector3(), d = new THREE.Vector3(), m = new THREE.Matrix4();
  const hands = info.own.hands.map((H) => {
    const h = I(H.hand), k = H.hand.slice(-1), wrist = V(H.wrist), A = I(H.arm), back = Q(info.q[h]).invert(), local = (p) => V(p).sub(wrist).applyQuaternion(back); // in the hand's own axes
    const fingers = H.fingers.map((f) => {
      const pts = f.pts.map(local), game = [0, 1, 2].map((n) => skeleton.bones[I(f.name + n + k)]), to = [0, 1, 2].map((n) => local(info.P[I(f.name + n + k)])), want = [[1, 0], [2, 1], [2, 1]].map(([a, b]) => to[a].clone().sub(to[b]).normalize());
      const step = [0, 1, 2].map((n) => pts[n + 1].clone().sub(pts[n])), fix = step.map((s, n) => { const w = new THREE.Quaternion().setFromUnitVectors(s.clone().normalize(), want[n]); return f.name === 'thumb' ? new THREE.Quaternion().slerp(w, 0.45) : w; });
      return { root: pts[0], game, bones: [0, 1, 2].map((n) => skeleton.bones[f.at + n]), step, fix };
    });
    return { bone: skeleton.bones[h], own: skeleton.bones[H.own], back, arm: skeleton.bones[A], on: wrist.clone().sub(V(info.P[A])).applyQuaternion(Q(info.q[A]).invert()), at: new THREE.Vector3(), fingers };
  });
  const update = skeleton.update.bind(skeleton);
  skeleton.update = () => {
    for (const H of hands) {
      inHand.copy(H.bone.quaternion).invert(); H.at.copy(H.on).applyQuaternion(H.arm.quaternion).add(H.arm.position);
      H.own.matrixWorld.multiplyMatrices(body.matrixWorld, m.compose(H.at, q.copy(H.bone.quaternion).multiply(H.back), one));
      for (const f of H.fingers) {
        at.copy(f.root);
        for (let n = 0; n < 3; n++) {
          turn.copy(inHand).multiply(f.game[n].quaternion).multiply(f.fix[n]); // the finger in the hand
          d.copy(at).applyQuaternion(H.bone.quaternion).add(H.at); q.copy(H.bone.quaternion).multiply(turn).multiply(H.back);
          f.bones[n].matrixWorld.multiplyMatrices(body.matrixWorld, m.compose(d, q, one)); at.add(d.copy(f.step[n]).applyQuaternion(turn));
        }
      }
    }
    update();
  };
}
