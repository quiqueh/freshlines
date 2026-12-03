// Lookdev: fly camera over the real terrain to judge the look.
// WASD move, mouse drag look, Q up / E down, Shift fast.
// 1 Ticolet start, 2 Pla de Beret looking at the Dossau ridge, 3 high wide view.
// 4 in the forest by lower Ticolet.  G: trees on/off.
// T / Shift+T: time of day ±30 min.  ` : debug readout.
// URL params (for repeatable screenshots): ?resort=<id> (default baqueira), ?view=1..4&time=HH:MM&date=YYYY-MM-DD&trees=0&weather=&depth=
import * as THREE from 'three';
import { loadResort, createTerrain } from './terrain.js';
import { createLook } from './look.js';
import { zonedTime, formatLocalTime } from './solar.js';
import { createTrees } from './trees.js';
import { createMarkers } from './markers.js';
import { createBoulders } from './boulders.js';
import { makeNoiseField } from './noise.js';
import { conditions } from './conditions.js';
import { createSnowfall } from './snowfall.js';

const params = new URLSearchParams(location.search);
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, +(params.get('pr') || 2)));
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.5, 30000);

const resort = await loadResort(`../resorts/${/^[a-z0-9_-]+$/.test(params.get('resort') || '') ? params.get('resort') : 'baqueira'}/`);
const M = resort.manifest;
document.getElementById('credits').textContent = M.attribution.join(' · ');

const [y, mo, d] = (params.get('date') || '2027-02-15').split('-').map(Number);
const [hh, mm] = (params.get('time') || '11:30').split(':').map(Number);
let date = zonedTime(y, mo, d, hh, mm, M.timezone);

const look = createLook({ renderer, scene, resort, date });
if (params.has('snow')) look.terrainUniforms.uSnowDepth.value = Math.min(1, Math.max(0, +params.get('snow') || 0)); // preview snow depth
const terrain = createTerrain(resort, look);
scene.add(terrain.object3d);
// ?weather=sun|overcast|snow|fog&depth=thin|good|deep (conditions.js); ?snow= still overrides the depth
const cond = conditions({ weather: params.get('weather'), depth: params.get('depth') },
  { runTop: terrain.heightAt(M.run.start.x, M.run.start.z), runBottom: terrain.heightAt(M.run.finish.x, M.run.finish.z) });
look.setWeather(cond);
if (!params.has('snow')) look.terrainUniforms.uSnowDepth.value = cond.snowDepth;
look.terrainUniforms.uFresh.value = cond.fresh;
const snowfall = createSnowfall({ look, renderer });
snowfall.setRate(cond.flakes);
scene.add(snowfall.object3d);
const trees = await createTrees({ resort, terrain, look, renderer, noise: makeNoiseField(256, 32) });
trees.setSnow(cond.treeSnow);
scene.add(trees.object3d);
document.getElementById('credits').textContent += ' · ' + trees.credit;
const markers = createMarkers({ resort, terrain, look });
scene.add(markers.object3d);
const boulders = createBoulders({ terrain, look, keepOut: markers.solids });
scene.add(boulders.object3d);
function setTrees(on) { trees.setVisible(on); look.setTreeArea(on ? trees.area : null); }
setTrees(params.get('trees') !== '0');
camera.far = terrain.horizonDistance;
camera.updateProjectionMatrix();

// ---------- camera ----------
const DEG = Math.PI / 180;
let yaw = 0, pitch = 0; // yaw: heading, 0 = north (-z), clockwise
function applyRotation() {
  camera.rotation.set(pitch, -yaw, 0, 'YXZ');
}
function place(x, z, eye, headingDeg, pitchDeg, absoluteY) {
  camera.position.set(x, absoluteY ?? terrain.heightAt(x, z) + eye, z);
  yaw = headingDeg * DEG; pitch = pitchDeg * DEG;
  applyRotation();
}
const s = M.run.start, f = M.run.finish;
const views = {
  1: () => place(s.x, s.z, 1.7, s.heading_deg, -7),
  // from the finish, look up towards the top of the Dossau chair / run start
  2: () => place(f.x, f.z, 1.7, Math.atan2(s.x - f.x, -(s.z - f.z)) / DEG, 6),
  // 3,300 m above the south-west of the area, looking NNE across Beret to the border ridge
  // (side light at midday, so the relief reads)
  3: () => place(-2600, 3200, 0, 30, -9, 3300),
  // on lower Ticolet's edge, looking north-west into the forest above Pla de Beret
  4: () => place(-250, 125, 1.7, 333, 3),
};
(views[params.get('view')] || views[1])();

// ---------- input ----------
const keys = new Set();
addEventListener('keydown', (e) => {
  if (e.repeat && !/^Key[WASDQE]$|^Shift/.test(e.code)) return;
  keys.add(e.code);
  if (views[e.key]) views[e.key]();
  if (e.code === 'KeyT') {
    date = new Date(date.getTime() + (e.shiftKey ? -1 : 1) * 30 * 60000);
    look.setDate(date);
  }
  if (e.code === 'KeyG') setTrees(!trees.object3d.visible);
  if (e.code === 'Backquote' || e.key === '`' || e.key === 'º') debugEl.style.display = debugEl.style.display === 'block' ? 'none' : 'block';
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
const canvas = renderer.domElement;
canvas.addEventListener('pointerdown', (e) => canvas.setPointerCapture(e.pointerId));
canvas.addEventListener('pointermove', (e) => {
  if (!canvas.hasPointerCapture(e.pointerId)) return;
  yaw += e.movementX * 0.0035;
  pitch = Math.max(-1.5, Math.min(1.5, pitch - e.movementY * 0.0035));
  applyRotation();
});

const _f = new THREE.Vector3(), _r = new THREE.Vector3();
function fly(dt) {
  const fast = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const speed = fast ? 250 : 18;
  camera.getWorldDirection(_f);
  _r.crossVectors(_f, camera.up).normalize();
  const v = new THREE.Vector3();
  if (keys.has('KeyW')) v.add(_f);
  if (keys.has('KeyS')) v.sub(_f);
  if (keys.has('KeyD')) v.add(_r);
  if (keys.has('KeyA')) v.sub(_r);
  if (keys.has('KeyQ')) v.y += 1;
  if (keys.has('KeyE')) v.y -= 1;
  if (v.lengthSq() > 0) camera.position.addScaledVector(v.normalize(), speed * dt);
  const ground = terrain.heightAt(camera.position.x, camera.position.z) + 0.6;
  if (camera.position.y < ground) camera.position.y = ground;
}

// ---------- debug readout ----------
const debugEl = document.getElementById('debug');
let fpsAvg = 60, last = performance.now(), dbgTimer = 0;
function writeDebug() {
  const i = renderer.info.render, p = camera.position;
  const li = look.info();
  debugEl.textContent =
    `fps ${fpsAvg.toFixed(0)}\n` +
    `draw calls ${i.calls}  triangles ${(i.triangles / 1e6).toFixed(2)} M\n` +
    `terrain ${terrain.stats.tiles} meshes, ${(terrain.stats.vertices / 1e6).toFixed(2)} M verts\n` +
    `sun elev ${li.elevation.toFixed(1)}°  az ${li.azimuth.toFixed(1)}°  ${formatLocalTime(date, M.timezone)}\n` +
    `trees ${trees.count} (${trees.stats().nearTrees} near)\n` +
    `cam ${p.x.toFixed(0)} ${p.y.toFixed(0)} ${p.z.toFixed(0)}  hdg ${(((yaw / DEG) % 360) + 360) % 360 | 0}°`;
}

addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  fpsAvg += (1 / Math.max(dt, 1e-3) - fpsAvg) * 0.05;
  fly(dt);
  markers.update(performance.now() / 1000, camera);
  boulders.update(camera);
  trees.update(camera);
  look.update(camera, dt);
  snowfall.update(camera, now / 1000);
  renderer.render(scene, camera);
  dbgTimer += dt;
  if (debugEl.style.display === 'block' && dbgTimer > 0.25) { dbgTimer = 0; writeDebug(); }
});

// for console inspection / scripted screenshots
window.lookdev = {
  THREE, renderer, scene, camera, look, terrain, resort, views, place, trees, setTrees, markers, boulders, snowfall,
  setTime(h, m) { date = zonedTime(y, mo, d, h, m, M.timezone); look.setDate(date); },
  get fps() { return fpsAvg; },
};
