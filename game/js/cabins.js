// Gondola cabins going round their loops (lift-loop.js, detachable): an eight-seat cabin as at La Molina
// (a Gangloff): rounded silver body, smoked glass all round the top, a dark waist line, two slanted vents and a
// black disc with white stripes on the front and back, its number in white, hung from a curved arm under the
// grip. Drawn as instanced meshes, updated every frame. Resort-agnostic (any gondola gets the same cabin).
//
// createCabins({ loops, look }) -> { object3d, update(time, camera), stats }
//   loops: createLiftLoop(..., { detach }) per gondola (section); the cabins are numbered on from one loop to
//   the next, from 1. time: seconds (any clock).
// Cabin frame: origin at the grip on the cable, +z the way it goes, +x its right (the outside of the loop:
// the arm bows out that way, and the door is on that side), y up. It swings about the grip (lift-loop swing).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// sizes, m
const W = 2.1, D = 1.8, R = 0.42;      // body across (x) and along (z), corner radius
const GRIP = 1.75;                    // grip down to the roof
const LOW = 0.87, WAIST = 0.07, GLASS = 0.93, ROOF = 0.12, SKIRT = 0.08;
const H = SKIRT + LOW + WAIST + GLASS + ROOF;
const YB = -GRIP - H;                 // bottom of the cabin, below the grip
export const CABIN = { width: W, depth: D, height: H, bottom: YB };
const NEAR = 450, FAR = 4000;         // m: full cabin up to NEAR, two boxes to FAR, nothing beyond
const ATLAS = { cols: 8, rows: 16 };  // cabin numbers 1..128

// a rounded rectangle (x across, z along) extruded up from y0 by h; `taper` scales the top in x and z
function roundedBlock(w, d, r, y0, h, { taper = 1, segs = 4 } = {}) {
  const s = new THREE.Shape(), x = w / 2, z = d / 2;
  s.moveTo(-x + r, -z); s.lineTo(x - r, -z); s.quadraticCurveTo(x, -z, x, -z + r);
  s.lineTo(x, z - r); s.quadraticCurveTo(x, z, x - r, z); s.lineTo(-x + r, z);
  s.quadraticCurveTo(-x, z, -x, z - r); s.lineTo(-x, -z + r); s.quadraticCurveTo(-x, -z, -x + r, -z);
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: segs });
  g.rotateX(-Math.PI / 2); // shape xy -> xz (shape y becomes -z), extruded up +y
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) / h, k = 1 + (taper - 1) * t;
    p.setXYZ(i, p.getX(i) * k, y0 + p.getY(i), p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g.index ? g.toNonIndexed() : g;
}
const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed();
const quad = (w, h, x, y, z, back) => { const g = new THREE.PlaneGeometry(w, h); if (back) g.rotateY(Math.PI); return g.translate(x, y, z).toNonIndexed(); };
const keep = (g) => { g.deleteAttribute('uv'); return g; }; // parts without a texture: positions + normals only

function cabinParts() {
  let y = YB;
  const skirt = keep(roundedBlock(W - 0.08, D - 0.08, R - 0.04, y, SKIRT)); y += SKIRT;
  const low = keep(roundedBlock(W, D, R, y, LOW)); const yLow = y; y += LOW;
  const waist = keep(roundedBlock(W + 0.03, D + 0.03, R + 0.015, y, WAIST)); y += WAIST;
  const glass = keep(roundedBlock(W - 0.02, D - 0.02, R, y, GLASS, { taper: 0.93 })); y += GLASS;
  const tw = (W - 0.02) * 0.93, td = (D - 0.02) * 0.93;
  const roof = keep(roundedBlock(tw + 0.04, td + 0.04, R * 0.9, y, ROOF, { taper: 0.9 })); y += ROOF;
  // on the roof: a frame where the arm is bolted on
  const frame = [box(1.3, 0.1, 0.14, 0, y + 0.05, 0.32), box(1.3, 0.1, 0.14, 0, y + 0.05, -0.32), box(0.2, 0.12, 0.8, 0, y + 0.06, 0)].map(keep);
  // the door on the right (+x): its seams down the side, and a frame round its window
  const fx = W / 2 + 0.005;
  const door = [
    box(0.03, LOW + WAIST + GLASS - 0.1, 0.04, fx, yLow + (LOW + WAIST + GLASS) / 2, 0.42),
    box(0.03, LOW + WAIST + GLASS - 0.1, 0.04, fx, yLow + (LOW + WAIST + GLASS) / 2, -0.42),
  ].map(keep);
  // front and back: two slanted vents of three bars, top left and right of the lower panel
  const vents = [];
  for (const zs of [1, -1]) for (const xs of [1, -1]) for (let k = 0; k < 3; k++) {
    const g = new THREE.BoxGeometry(0.3 - k * 0.03, 0.045, 0.03).toNonIndexed();
    g.translate(xs * (0.585 + k * 0.012), yLow + LOW - 0.1 - k * 0.075, zs * (D / 2 + 0.012));
    vents.push(keep(g));
  }
  // the disc (texture) and the number (atlas), on both ends
  const dz = D / 2 + 0.006, discY = yLow + 0.4;
  const disc = mergeGeometries([quad(0.64, 0.64, 0.06, discY, dz, false), quad(0.64, 0.64, -0.06, discY, -dz, true)]);
  const number = mergeGeometries([quad(0.32, 0.08, -0.5, yLow + 0.14, dz, false), quad(0.32, 0.08, 0.5, yLow + 0.14, -dz, true)]);
  // the arm: up from the roof frame, bowing out to the right, back in over the middle to the grip
  const roofTop = y + 0.1;
  const curve = new THREE.CatmullRomCurve3([
    [0, roofTop], [0.15, roofTop + 0.28], [0.5, roofTop + 0.65], [0.6, roofTop + 1.05], [0.5, -0.32], [0.22, -0.1], [0, 0],
  ].map(([x, yy]) => new THREE.Vector3(x, yy, 0)));
  const arm = [keep(new THREE.TubeGeometry(curve, 24, 0.07, 6, false).toNonIndexed()),
    keep(box(0.16, 0.2, 0.55, 0, 0.02, 0)), keep(box(0.1, 0.1, 0.3, 0.12, 0.14, 0))]; // the grip on the cable
  return {
    metal: mergeGeometries([low, roof]),
    glass,
    dark: mergeGeometries([skirt, waist, ...frame, ...door, ...vents]),
    steel: mergeGeometries(arm),
    disc, number,
    farMetal: keep(box(W, LOW + SKIRT, D, 0, YB + (LOW + SKIRT) / 2, 0)),
    farGlass: keep(box(W * 0.95, GLASS + WAIST + ROOF, D * 0.95, 0, YB + LOW + SKIRT + (GLASS + WAIST + ROOF) / 2, 0)),
  };
}

// the disc: black, three white stripes slanting up to the right across its left half (no lettering)
function discTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#141517'; g.beginPath(); g.arc(128, 128, 124, 0, Math.PI * 2); g.fill();
  g.save(); g.beginPath(); g.arc(128, 128, 124, 0, Math.PI * 2); g.clip();
  g.fillStyle = '#f2f2ef';
  for (let k = 0; k < 3; k++) { // parallelograms, slanting up to the right
    const x = 44 + k * 30;
    g.beginPath(); g.moveTo(x, 168); g.lineTo(x + 16, 168); g.lineTo(x + 58, 92); g.lineTo(x + 42, 92); g.closePath(); g.fill();
  }
  g.fillRect(150, 160, 62, 8); // a short line under the stripes, where the name would be
  g.restore();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
// numbers 1..128 in white italics, left-aligned in cells of 128 x 32 px
function numberAtlas() {
  const c = document.createElement('canvas'); c.width = 128 * ATLAS.cols; c.height = 32 * ATLAS.rows;
  const g = c.getContext('2d');
  g.fillStyle = '#f4f4f2'; g.font = 'italic bold 26px "Helvetica Neue", Arial, sans-serif'; g.textBaseline = 'middle';
  for (let n = 0; n < ATLAS.cols * ATLAS.rows; n++) g.fillText(String(n + 1), (n % ATLAS.cols) * 128 + 6, Math.floor(n / ATLAS.cols) * 32 + 17);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

export function createCabins({ loops, look }) {
  const group = new THREE.Group();
  group.name = 'gondola-cabins';
  const total = loops.reduce((n, l) => n + l.count, 0);
  const atm = (m) => (look?.applyAtmosphere ? look.applyAtmosphere(m) : m);
  const std = (o) => atm(new THREE.MeshStandardMaterial(o));
  const M = {
    metal: std({ color: 0x969a9e, metalness: 0.6, roughness: 0.32 }),
    glass: std({ color: 0x222427, metalness: 0.1, roughness: 0.06 }),
    dark: std({ color: 0x1e2023, roughness: 0.6 }),
    steel: std({ color: 0x8b9096, metalness: 0.6, roughness: 0.42 }),
    disc: std({ map: discTexture(), roughness: 0.45, alphaTest: 0.5 }),
  };
  // the number: one atlas, each cabin its own cell (an instance attribute moves the texture coordinates)
  const numMat = new THREE.MeshStandardMaterial({ map: numberAtlas(), roughness: 0.5, alphaTest: 0.5 });
  numMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aCell;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>
  vMapUv = vec2((mod(aCell, ${ATLAS.cols}.0) + vMapUv.x) / ${ATLAS.cols}.0, 1.0 - (floor(aCell / ${ATLAS.cols}.0) + 1.0 - vMapUv.y) / ${ATLAS.rows}.0);`);
  };
  numMat.customProgramCacheKey = () => 'cabin-number';
  M.number = atm(numMat);

  const G = cabinParts();
  const inst = (geo, mat, name, shadow = true) => {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, total));
    m.name = name; m.castShadow = shadow; m.receiveShadow = true;
    m.frustumCulled = false; // spread over the resort; culled per cabin below
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(m);
    return m;
  };
  const near = ['metal', 'glass', 'dark', 'steel', 'disc', 'number'].map((k) => inst(G[k], M[k], `cabin-${k}`, k !== 'disc' && k !== 'number'));
  const cells = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, total)), 1);
  cells.setUsage(THREE.DynamicDrawUsage);
  near[5].geometry.setAttribute('aCell', cells);
  const far = [inst(G.farMetal, M.metal, 'cabin-far-metal', false), inst(G.farGlass, M.glass, 'cabin-far-glass', false)];

  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), sphere = new THREE.Sphere(new THREE.Vector3(), 3);
  const c = {}, stats = { cabins: total, drawn: 0, far: 0 };
  const first = []; let n0 = 0; for (const l of loops) { first.push(n0); n0 += l.count; } // numbered on along the line

  function update(time, camera) {
    let nn = 0, nf = 0;
    if (camera) {
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    }
    const cp = camera?.position;
    loops.forEach((loop, li) => {
      for (let i = 0; i < loop.count; i++) {
        loop.chair(i, time, c, false);
        let d = 0;
        if (camera) {
          d = Math.hypot(c.x - cp.x, c.y - cp.y, c.z - cp.z);
          if (d > FAR || !frustum.intersectsSphere(sphere.set(sphere.center.set(c.x, c.y + YB / 2, c.z), 3))) continue;
        }
        const close = d <= NEAR;
        if (close) loop.swing(c, i, time);
        m.compose(p.set(c.x, c.y, c.z), q.setFromEuler(e.set(c.pitch, c.yaw, c.roll, 'YZX')), one);
        if (close) {
          for (const mesh of near) mesh.setMatrixAt(nn, m);
          cells.setX(nn, (first[li] + i) % (ATLAS.cols * ATLAS.rows));
          nn++;
        } else {
          for (const mesh of far) mesh.setMatrixAt(nf, m);
          nf++;
        }
      }
    });
    for (const mesh of near) { mesh.count = nn; mesh.instanceMatrix.needsUpdate = true; }
    for (const mesh of far) { mesh.count = nf; mesh.instanceMatrix.needsUpdate = true; }
    cells.needsUpdate = true;
    stats.drawn = nn; stats.far = nf;
  }
  update(0);
  return { object3d: group, update, stats };
}
