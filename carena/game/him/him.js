// scratch: the sculpted rider tried on in the running game, on our joints. wearHim(G) once; show('him' | 'now')
import * as THREE from 'three';
const L = new THREE.TextureLoader(), v = 'f2f0203';
export async function wearHim(G, AT = 'him/him-hands/') { const tex = async (n, colour) => { const t = await L.loadAsync(`${AT}${n}.webp?${v}`); if (colour) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.generateMipmaps = true; return t; };
  const F = G.rider.figure, [info, bin, map, normalMap, rough, top] = await Promise.all([fetch(`${AT}him.json?${v}`).then((r) => r.json()), fetch(`${AT}him.bin?${v}`).then((r) => r.arrayBuffer()), tex('colour', true), tex('normal'), tex('rough'), L.loadAsync(`him/board.webp?${v}`)]);
  const arr = (n, T) => new T(bin, info.arrays[n][0], info.arrays[n][1]), g = new THREE.BufferGeometry();
  for (const [n, s] of [['position', 3], ['normal', 3], ['uv', 2], ['skinWeight', 4]]) g.setAttribute(n, new THREE.BufferAttribute(arr(n, Float32Array), s));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(arr('skinIndex', Uint8Array), 4)); g.setIndex(new THREE.BufferAttribute(arr('index', Uint32Array), 1));
  const m = new THREE.MeshStandardMaterial({ map, normalMap, roughnessMap: rough, metalnessMap: rough, roughness: 1, metalness: 1, envMapIntensity: 0.7, side: THREE.DoubleSide }); G.look?.applyAtmosphere?.(m);
  const own = info.own, bones = info.names.map((n) => F.bone(n) || (own && n.startsWith('own-') ? Object.assign(new THREE.Bone(), { name: n }) : null)), one = new THREE.Vector3(1, 1, 1), inv = info.P.map((p, i) => new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion(...info.q[i]), one).invert());
  if (bones.some((b) => !b)) throw new Error('joints missing: ' + info.names.filter((n, i) => !bones[i]));
  const mesh = new THREE.SkinnedMesh(g, m), old = []; F.object3d.traverse((o) => { if (o.isSkinnedMesh) old.push(o); }); mesh.name = 'him'; bones[0].parent.add(mesh); const sk = new THREE.Skeleton(bones, inv); if (own) hands(sk, info, bones[0].parent); mesh.bind(sk, new THREE.Matrix4()); mesh.castShadow = mesh.receiveShadow = true; mesh.frustumCulled = false;
  // the board: the drawing's design on today's board
  let board = null; G.rider.object3d.traverse((o) => { if (!board && o.isMesh && Array.isArray(o.material) && o.material.length === 2 && !o.isSkinnedMesh) board = o; });
  const was = board?.material[0].map; top.colorSpace = THREE.SRGBColorSpace; top.anisotropy = 8;
  const show = (which) => { const on = which === 'him'; mesh.visible = on; for (const o of old) o.visible = !on; if (board) { const b = board.material[0]; b.map = on ? top : was; b.roughness = on ? 0.9 : 0.6; b.envMapIntensity = on ? 0.35 : 1; board.receiveShadow = !on; board.material[0].needsUpdate = true; } };
  show('him'); return { mesh, board, show, material: m };
}
// the gloves' own finger joints: they sit where the sculpted knuckles are, and turn as the game's fingers do, straightened first (the sculpt's are bent)
function hands(sk, info, body) {
  const V = (a) => new THREE.Vector3(...a), I = (n) => info.names.indexOf(n), up = new THREE.Vector3(1, 1, 1), hq = new THREE.Quaternion(), q = new THREE.Quaternion(), r = new THREE.Quaternion(), at = new THREE.Vector3(), d = new THREE.Vector3(), m = new THREE.Matrix4();
  const list = info.own.hands.map((H) => { const h = I(H.hand), k = H.hand.slice(-1), P = V(H.wrist), A = I(H.arm), Q = new THREE.Quaternion(...info.q[h]), back = Q.clone().invert(), local = (p) => V(p).sub(P).applyQuaternion(back); // in the hand's own axes
    return { bone: sk.bones[h], own: sk.bones[H.own], back, arm: sk.bones[A], on: P.clone().sub(V(info.P[A])).applyQuaternion(new THREE.Quaternion(...info.q[A]).invert()), at: new THREE.Vector3(), fingers: H.fingers.map((f) => { const pts = f.pts.map(local), game = [0, 1, 2].map((n) => sk.bones[I(f.name + n + k)]), g = [0, 1, 2].map((n) => local(info.P[I(f.name + n + k)])), want = [g[1].clone().sub(g[0]), g[2].clone().sub(g[1]), g[2].clone().sub(g[1])];
      return { root: pts[0], game, bones: [0, 1, 2].map((n) => sk.bones[f.at + n]), step: [0, 1, 2].map((n) => pts[n + 1].clone().sub(pts[n])), fix: [0, 1, 2].map((n) => { const a = pts[n + 1].clone().sub(pts[n]).normalize(), w = new THREE.Quaternion().setFromUnitVectors(a, want[n].normalize()); return f.name === 'thumb' ? new THREE.Quaternion().slerp(w, 0.45) : w; }), back }; }) }; });
  const update = sk.update.bind(sk);
  sk.update = () => { for (const H of list) { hq.copy(H.bone.quaternion).invert(); H.at.copy(H.on).applyQuaternion(H.arm.quaternion).add(H.arm.position); H.own.matrixWorld.multiplyMatrices(body.matrixWorld, m.compose(H.at, q.copy(H.bone.quaternion).multiply(H.back), up)); for (const f of H.fingers) { at.copy(f.root); for (let n = 0; n < 3; n++) { r.copy(hq).multiply(f.game[n].quaternion).multiply(f.fix[n]); // the finger in the hand
    d.copy(at).applyQuaternion(H.bone.quaternion).add(H.at); q.copy(H.bone.quaternion).multiply(r).multiply(f.back); f.bones[n].matrixWorld.multiplyMatrices(body.matrixWorld, m.compose(d, q, up)); at.add(d.copy(f.step[n]).applyQuaternion(r)); } } } update(); };
}
