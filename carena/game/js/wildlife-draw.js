// Draws the birds and animals: every kind in one go, each one bent at its own joints. Resort-agnostic. Shapes: pipeline/animals.
//
// loadAnimals() -> Promise<{ kind: { geometry, joints: [{ name, parent, at }] } }>   (assets/animals.glb, read once)
// createHerd({ geometry, joints }, look, { most }) -> { object3d, bones, count, send(), dispose() }
//   bones   Float32Array: one after another, 12 numbers a joint (bird-flight.js `bones` writes them); set count, then send()
// What is drawn here leaves 0 in the picture's alpha: the finish (finish.js) doesn't smear it, as it moves by itself.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const FILE = new URL('../assets/animals.glb', import.meta.url).href;
let file = null;
export async function loadAnimals() {
  file ||= new GLTFLoader().loadAsync(FILE);
  const gltf = await file.catch((e) => { file = null; throw e; }), out = {};
  gltf.scene.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const bones = o.skeleton.bones, m = new THREE.Matrix4(), v = new THREE.Vector3();
    const joints = bones.map((b, i) => { v.setFromMatrixPosition(m.copy(o.skeleton.boneInverses[i]).invert()); return { name: b.name.slice(b.name.indexOf('_') + 1), parent: bones.indexOf(b.parent), at: [v.x, v.y, v.z] }; });
    out[o.name.replace(/^part_/, '')] = { geometry: o.geometry, joints };
  });
  return out;
}

const PARS = /* glsl */`
uniform highp sampler2D tBones; uniform int uJoints;
attribute vec4 aJoint, aHold;
mat4 boneAt(float j) {
  int x = (int(j + 0.5)) * 3;
  vec4 a = texelFetch(tBones, ivec2(x, gl_InstanceID), 0), b = texelFetch(tBones, ivec2(x + 1, gl_InstanceID), 0), c = texelFetch(tBones, ivec2(x + 2, gl_InstanceID), 0);
  return mat4(a.x, b.x, c.x, 0.0, a.y, b.y, c.y, 0.0, a.z, b.z, c.z, 0.0, a.w, b.w, c.w, 1.0);
}
mat4 held() { return aHold.x * boneAt(aJoint.x) + aHold.y * boneAt(aJoint.y) + aHold.z * boneAt(aJoint.z) + aHold.w * boneAt(aJoint.w); }`;

export function createHerd({ geometry, joints }, look, { most = 16, roughness = 0.5, near = true, through = 0 } = {}) { // through: how much light comes through white feathers
  const bones = new Float32Array(joints.length * 12 * most), tBones = new THREE.DataTexture(bones, joints.length * 3, most, THREE.RGBAFormat, THREE.FloatType);
  tBones.needsUpdate = true;
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(geometry.index); g.setAttribute('position', geometry.attributes.position); g.setAttribute('normal', geometry.attributes.normal); g.setAttribute('color', geometry.attributes.color);
  g.setAttribute('aJoint', geometry.attributes.skinIndex); g.setAttribute('aHold', geometry.attributes.skinWeight);
  g.instanceCount = 0;
  const uniforms = { tBones: { value: tBones }, uJoints: { value: joints.length } };
  const bend = (shader, normal) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${PARS}`)
      .replace('#include <begin_vertex>', `${normal ? '' : 'mat4 mHeld = held();'}\nvec3 transformed = (mHeld * vec4(position, 1.0)).xyz;`)
      .replace('#include <beginnormal_vertex>', 'mat4 mHeld = held();\nvec3 objectNormal = normalize(mat3(mHeld) * normal);');
  };
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness, envMapIntensity: 0.7 });
  material.onBeforeCompile = (shader) => {
    bend(shader, true);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <color_fragment>', 'diffuseColor.rgb *= pow(vColor.rgb, vec3(2.2));')
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n  gl_FragColor.a = 0.0;');
    if (through) shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n  totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.95, 0.88) * ${through.toFixed(3)};`);
  };
  material.customProgramCacheKey = () => `herd${through}`;
  look?.applyAtmosphere?.(material);
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depth.onBeforeCompile = (shader) => bend(shader, false);
  depth.customProgramCacheKey = () => 'herd-depth';
  const mesh = new THREE.Mesh(g, material);
  mesh.customDepthMaterial = depth;
  mesh.castShadow = near; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.visible = false;
  return {
    object3d: mesh, bones, joints, size: joints.length * 12, most,
    set count(n) { g.instanceCount = Math.min(n, most); mesh.visible = n > 0; }, get count() { return g.instanceCount; },
    send() { if (g.instanceCount) tBones.needsUpdate = true; },
    dispose() { g.dispose(); material.dispose(); depth.dispose(); tBones.dispose(); },
  };
}
