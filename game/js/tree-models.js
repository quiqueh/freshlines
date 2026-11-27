// Tree models: the slimmed fir pack built by pipeline/build_trees.py (game/assets/trees/).
//
// loadTreeModels(base) -> Promise<{ trees, textures, credit }>
//   trees: [{ name, height, width, lods: [{ bark: BufferGeometry, needles: BufferGeometry }] }]
//     (lods[0] most detailed; trunk base at the origin, y up, metres as modelled)
//   textures: { needles (sRGB, alpha = needle cut-out), needlesNormal, bark (sRGB), barkNormal }
import * as THREE from 'three';

const Q = 32767;

function dequant(src, comps, stride, lo, hi) {
  const n = src.length / stride, out = new Float32Array(n * comps);
  for (let i = 0; i < n; i++) for (let c = 0; c < comps; c++) {
    out[i * comps + c] = lo[c] + (src[i * stride + c] + Q) / (2 * Q) * (hi[c] - lo[c]);
  }
  return out;
}

function partGeometry(buf, d) {
  const v = d.vertices;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(dequant(new Int16Array(buf, d.position, v * 4), 3, 4, d.posMin, d.posMax), 3));
  // int8 x4 normals (padded to 4 bytes) -> floats, so the geometry can be rescaled
  const n8 = new Int8Array(buf, d.normal, v * 4), nf = new Float32Array(v * 3);
  for (let i = 0; i < v; i++) for (let c = 0; c < 3; c++) nf[i * 3 + c] = Math.max(-1, n8[i * 4 + c] / 127);
  g.setAttribute('normal', new THREE.BufferAttribute(nf, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(dequant(new Int16Array(buf, d.uv, v * 2), 2, 2, d.uvMin, d.uvMax), 2));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(buf, d.index, d.indices), 1));
  g.computeBoundingSphere();
  return g;
}

export async function loadTreeModels(base = new URL('../assets/trees/', import.meta.url).href) {
  const [manifest, buf] = await Promise.all([
    fetch(base + 'firs.json').then((r) => r.json()),
    fetch(base + 'firs.bin').then((r) => r.arrayBuffer()),
  ]);
  const loader = new THREE.TextureLoader();
  const tex = async (file, srgb, repeat) => {
    const t = await loader.loadAsync(base + file);
    t.flipY = false; // glTF uv convention
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 8;
    if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.needsUpdate = true;
    return t;
  };
  const T = manifest.textures;
  const [needles, needlesNormal, bark, barkNormal] = await Promise.all([
    tex(T.needles, true, false), tex(T.needlesNormal, false, false), tex(T.bark, true, true), tex(T.barkNormal, false, true),
  ]);
  const trees = manifest.trees.map((t) => ({
    name: t.name, height: t.height, width: t.width,
    lods: t.lods.map((l) => ({ bark: partGeometry(buf, l.bark), needles: partGeometry(buf, l.needles) })),
  }));
  return { trees, textures: { needles, needlesNormal, bark, barkNormal }, credit: manifest.credit };
}
