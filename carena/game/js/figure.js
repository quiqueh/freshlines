// The new riders' figure: one body and skeleton (assets/figure.glb, made by pipeline/figure), dressed as the snowboarder or
// the skier, every joint placed by figure-joints.js. Clay for now: plain shapes in the right colours (tasks/plan-rider.md).
//
// loadFigure(outfit, look, onProgress, { clothes }) -> Promise<{ object3d, apply(goal, dt), joints, head, bodyCapsules(), setHeadVisible(on), info }>
//   clothes: true: the snowboarder wears the sewn jacket and trousers (assets/clothes.glb) instead of the clay ones: they change with how he
//   stands (figure-clothes.js), their seams, zips and pockets are painted (clothes-colour.webp, clothes-normal.webp) (tasks/plan-rider-real.md, step 2)
//   outfit: 'board' | 'skis'. object3d is in the rider's frame (rider.js): -z the board's nose or the ski tips.
//   The snowboarder faces the toes (+x), as the figure does; the skier faces the tips, so its figure is turned a quarter.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createJoints } from './figure-joints.js';
import { createFits } from './figure-clothes.js';

const FILE = new URL('../assets/figure.glb', import.meta.url).href;
const CLOTHES = new URL('../assets/clothes.glb', import.meta.url).href, PAINT = (n) => new URL(`../assets/clothes-${n}.webp`, import.meta.url).href;
const BLACK = '#19191b';
// part of the file: colour, what it is made of
const OUTFITS = {
  board: { jacket: ['#ef5a1c', 'cloth'], hood: ['#ef5a1c', 'cloth'], trousers: ['#a6977a', 'cloth'], boots: [BLACK, 'cloth'], gloves: [BLACK, 'cloth'],
    face: ['#c68f74', 'cloth'], helmet: ['#1d1d1f', 'hard'], helmetLow: ['#1d1d1f', 'hard'], strap: ['#7a4a38', 'cloth'], frame: [BLACK, 'hard'], lens: ['#ff7a1e', 'glass'] },
  skis: { jacket: ['#1c3f8f', 'cloth'], hoodBig: ['#1c3f8f', 'cloth'], trousersSlim: ['#1b1b1d', 'cloth'], bootsSki: ['#17181a', 'hard'], glovesCuffed: [BLACK, 'cloth'],
    face: ['#c68f74', 'cloth'], helmet: ['#f0501e', 'hard'], helmetLow: [BLACK, 'hard'], strap: [BLACK, 'cloth'], frame: [BLACK, 'hard'], lens: ['#e0461a', 'glass'] },
};
const ON_HEAD = new Set(['face', 'helmet', 'helmetLow', 'strap', 'frame', 'lens']);
const STUFF = { cloth: { roughness: 0.78 }, hard: { roughness: 0.34 }, glass: { roughness: 0.12, metalness: 0.75 } };

let file = null; // both outfits are in one file: read once
const read = (gltf, to = {}) => { gltf.scene.traverse((o) => { if (o.isSkinnedMesh) { to[o.name.replace(/^part_/, '')] = o.geometry; to.skeleton ||= o.skeleton; } }); return to; };
async function loadClothes() {
  const paint = new THREE.TextureLoader(), [gltf, map, normalMap] = await Promise.all([new GLTFLoader().loadAsync(CLOTHES), paint.loadAsync(PAINT('colour')), paint.loadAsync(PAINT('normal'))]);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = normalMap.anisotropy = 8;
  const parts = read(gltf);
  // (in the file the directions' changes are halved: a direction can turn right round)
  for (const g of [parts.jacket, parts.trousers]) g.morphAttributes.normal = g.morphAttributes.normal.map((a) => { const b = new Float32Array(a.count * 3); for (let i = 0; i < a.count; i++) for (let j = 0; j < 3; j++) b[i * 3 + j] = 2 * a.getComponent(i, j); return new THREE.BufferAttribute(b, 3); });
  // clothes with a cloth's own surface (paint.py with creases): the painted sheet is `wide` metres; its threads come from a small square laid over and over
  const wide = gltf.userData.wide, weave = wide ? await paint.loadAsync(PAINT('weave')) : null;
  if (weave) { weave.wrapS = weave.wrapT = THREE.RepeatWrapping; weave.anisotropy = 4; }
  return { ...parts, map, normalMap, fits: gltf.userData.fits, weave, wide };
}
const THREADS = 0.051; // m, what the square of threads covers
/** cloth: its threads, hollows that lie darker (the normal map's blue), fibres that catch the light where it turns away, and no shine */
function clothSurface(material, { weave, wide }) {
  material.roughness = 0.95; material.envMapIntensity = 0.55;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uWeave = { value: weave }; shader.uniforms.uThreads = { value: wide / THREADS };
    const put = (from, to) => { if (!shader.fragmentShader.includes(from)) throw new Error(`figure.js: three changed: ${from}`); shader.fragmentShader = shader.fragmentShader.replace(from, to); };
    put('#include <common>', '#include <common>\nuniform sampler2D uWeave; uniform float uThreads; float clothOpen = 1.0; vec3 clothThread = vec3( 0.5 );');
    put('#include <map_fragment>', '#include <map_fragment>\nclothOpen = texture2D( normalMap, vNormalMapUv ).b; clothThread = texture2D( uWeave, vMapUv * uThreads ).rgb;\ndiffuseColor.rgb *= mix( 0.80, 1.18, clothThread.b ) * mix( 0.72, 1.0, clothOpen );');
    put('#include <normal_fragment_maps>', `vec3 clothN = vec3( texture2D( normalMap, vNormalMapUv ).xy * 2.0 - 1.0, 0.0 );
clothN.z = sqrt( max( 1.0 - dot( clothN.xy, clothN.xy ), 0.05 ) ); clothN.xy += ( clothThread.xy * 2.0 - 1.0 ) * 0.5;
normal = normalize( tbn * clothN );`);
    put('#include <aomap_fragment>', `float clothEdge = 1.0 - saturate( dot( normal, geometryViewDir ) ); clothEdge *= clothEdge * clothEdge;
reflectedLight.directDiffuse *= 1.0 + 0.9 * clothEdge; reflectedLight.indirectDiffuse *= ( 1.0 + 0.7 * clothEdge ) * mix( 0.8, 1.0, clothOpen );
#include <aomap_fragment>`);
  };
  material.customProgramCacheKey = () => 'cloth-surface-v1';
}
export async function loadFigure(outfit, look, onProgress, { clothes = false } = {}) {
  file ||= new GLTFLoader().loadAsync(FILE, onProgress && ((e) => { if (e.lengthComputable && e.total) onProgress(Math.min(0.99, e.loaded / e.total)); }));
  const gltf = await file.catch((e) => { file = null; throw e; });
  onProgress?.(1);
  const src = read(gltf), skeleton = src.skeleton, wear = { ...OUTFITS[outfit] };
  const sewn = clothes && outfit === 'board' ? await loadClothes() : null;
  if (sewn) { src.boots = sewn.boots; src.gloves = sewn.gloves ?? src.gloves; for (const n of ['jacket', 'hood', 'trousers']) delete wear[n]; }
  // the skeleton as it stands: where each joint is, from the file's own numbers
  const rest = {}, m = new THREE.Matrix4(), v = new THREE.Vector3();
  skeleton.bones.forEach((b, i) => { m.copy(skeleton.boneInverses[i]).invert(); v.setFromMatrixPosition(m); rest[b.name] = { parent: b.parent?.isBone ? b.parent.name : null, at: [v.x, v.y, v.z] }; });
  const joints = createJoints(rest), holder = new THREE.Group(), body = new THREE.Group();
  holder.name = 'figure'; holder.add(body); if (outfit === 'skis') body.rotation.y = Math.PI / 2;
  // every joint placed by itself: no chain of parents to work through again
  const bones = joints.names.map((n) => { const b = new THREE.Bone(); b.name = n; body.add(b); return b; });
  const sk = new THREE.Skeleton(bones, joints.names.map((n) => new THREE.Matrix4().makeTranslation(...rest[n].at.map((x) => -x))));

  // one mesh for the body and one for the head, each a few materials
  const meshes = [false, true].map((head) => {
    const parts = Object.entries(wear).filter(([n]) => ON_HEAD.has(n) === head), kinds = [...new Set(parts.map(([, [, k]]) => k))];
    parts.sort((a, b) => kinds.indexOf(a[1][1]) - kinds.indexOf(b[1][1]));
    const count = parts.reduce((s, [n]) => s + src[n].attributes.position.count, 0), geo = new THREE.BufferGeometry(), idx = [];
    const A = { position: [new Float32Array(count * 3), 3], normal: [new Float32Array(count * 3), 3], color: [new Float32Array(count * 3), 3], skinIndex: [new Uint8Array(count * 4), 4], skinWeight: [new Float32Array(count * 4), 4] };
    let at = 0; const c = new THREE.Color();
    for (const [n, [colour, kind]] of parts) {
      const g = src[n], k = g.attributes.position.count, start = idx.length; c.set(colour);
      for (const a of ['position', 'normal', 'skinIndex', 'skinWeight']) { const [to, size] = A[a], from = g.attributes[a]; for (let i = 0; i < k; i++) for (let j = 0; j < size; j++) to[(at + i) * size + j] = from.getComponent(i, j); }
      for (let i = 0; i < k; i++) A.color[0].set([c.r, c.g, c.b], (at + i) * 3);
      for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + at);
      const last = geo.groups.at(-1), mi = kinds.indexOf(kind); if (last?.materialIndex === mi) last.count += idx.length - start; else geo.addGroup(start, idx.length - start, mi);
      at += k;
    }
    for (const [a, [arr, size]] of Object.entries(A)) geo.setAttribute(a, a === 'skinIndex' ? new THREE.Uint16BufferAttribute(arr, size) : new THREE.BufferAttribute(arr, size));
    geo.setIndex(idx);
    const mats = kinds.map((k) => { const x = new THREE.MeshStandardMaterial({ vertexColors: true, envMapIntensity: 0.7, ...STUFF[k] }); return look?.applyAtmosphere ? look.applyAtmosphere(x) : x; });
    const mesh = new THREE.SkinnedMesh(geo, mats); mesh.bind(sk, new THREE.Matrix4()); mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; body.add(mesh);
    return mesh;
  });

  // the sewn clothes: a mesh each, the gliding fit its shape, the others how it changes
  const worn = {}, fits = sewn && createFits(sewn.fits, joints.names);
  if (sewn) {
    const cloth = new THREE.MeshStandardMaterial({ map: sewn.map, normalMap: sewn.normalMap, roughness: 0.74, envMapIntensity: 0.7, side: THREE.DoubleSide }), legs = cloth.clone(); legs.side = THREE.FrontSide; for (const x of [cloth, legs]) { if (sewn.weave) clothSurface(x, sewn); look?.applyAtmosphere?.(x); } // (nobody sees inside the trousers)
    for (const n of ['jacket', 'trousers']) { const mesh = worn[n] = new THREE.SkinnedMesh(sewn[n], n === 'jacket' ? cloth : legs); mesh.bind(sk, new THREE.Matrix4()); mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false; body.add(mesh); }
  }
  function apply(goal, dt = 0) {
    joints.solve(goal, dt);
    for (let i = 0; i < bones.length; i++) { bones[i].position.fromArray(joints.p, i * 3); bones[i].quaternion.fromArray(joints.q, i * 4); }
    if (fits) { const mix = fits.update(joints.p, joints.q, dt); for (const n in worn) for (let i = 1; i < fits.names.length; i++) worn[n].morphTargetInfluences[i - 1] = mix[n][i]; }
  }
  const bone = (n) => bones[joints.index[n]];
  // round the trunk and arms, for the camera to stay out of, the cloth and what the wide view cuts off close to it (view-stabilizer.js keepClear), in the world
  const caps = [['chest1', 'chest2', 0.36], ['chest2', 'head', 0.30], ...['L', 'R'].flatMap((k) => [['upper' + k, 'fore' + k, 0.27], ['fore' + k, 'hand' + k, 0.25]])].map(([from, to, r]) => ({ from: bone(from), to: bone(to), r, a: new THREE.Vector3(), b: new THREE.Vector3() }));
  return {
    object3d: holder, apply, joints, worn, head: bone('head'), bone,
    bodyCapsules() { for (const c of caps) { c.from.getWorldPosition(c.a); c.to.getWorldPosition(c.b); } return caps; },
    // through the eyes: the head isn't drawn, but its shadow stays
    setHeadVisible(on) { for (const x of meshes[1].material) x.colorWrite = x.depthWrite = on; },
    info: { joints: bones.length, triangles: [...meshes, ...Object.values(worn)].reduce((s, x) => s + x.geometry.index.count / 3, 0) },
  };
}
