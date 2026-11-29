// Board test page: procedural slope + board physics + input + chase camera.
// Keys: ←/→ or A/D edge, ↓/S brake, ↑/W push, Space ollie, Shift crouch, R reset, F fall, ` debug readout.
// ?flat: practice field for pushing instead of the slope (see flatHeight below).
// ?ski: ride on skis (skis.js) as the skier (skier.js; brake: snowplough when slow, hockey stop fast).
// ?park: a plain 16° slope with snowpark kickers (park-shapes.js): S on the left lane, M on the right, two of each.
//   ` readout adds the last jump: air time, distance, speed at the lip, how hard the landing was, and the trick.
import * as THREE from 'three';
import { createBoard } from './board.js';
import { createSkis } from './skis.js';
import { createInput } from './input.js';
import { createRider } from './rider.js';
import { createSkier } from './skier.js';
import { createPark, KICKERS } from './park-shapes.js';
import { trickName } from './trick-view.js';

// ---------- procedural slope (falls to the north, -z) ----------
// ~25% average grade with long undulations, two rollers across the run and gently
// raised sides, so there is room to carve across.
const LENGTH = 1500, HALF_WIDTH = 150;
const FLAT = new URLSearchParams(location.search).has('flat');
const SKI = new URLSearchParams(location.search).has('ski');
const PARK = new URLSearchParams(location.search).has('park');
// Practice field, ahead of the start (north, -z): 100 m flat, a gentle 3% rise (should skate up),
// 60 m plateau, a 15% wall (should not), then flat on top. Slightly dished sides keep you centred.
function flatHeight(x, z) {
  const d = -z; // metres ahead of the start
  let h = 0;
  if (d > 100) h += 0.03 * (Math.min(d, 200) - 100);  // 3 m up over 100 m
  if (d > 260) h += 0.15 * (Math.min(d, 320) - 260);  // 9 m up over 60 m
  return h + 0.0003 * x * x;
}
// Park: 16° (the pitch of La Pleta's pipe stretch), gently raised sides; kickers built on it
const PARK_GRADE = Math.tan(16 * Math.PI / 180);
const PARK_FEATURES = [
  { type: 'kicker', size: 'S', x: -6, z: -32, heading_deg: 0 },
  { type: 'kicker', size: 'M', x: 6, z: -46, heading_deg: 0 },
  { type: 'kicker', size: 'S', x: -6, z: -150, heading_deg: 0 },
  { type: 'kicker', size: 'M', x: 6, z: -190, heading_deg: 0 },
];
function heightAt(x, z) {
  if (FLAT) return flatHeight(x, z);
  if (PARK) return PARK_GRADE * z + 0.0006 * x * x;
  let h = 0.25 * z;                                     // base grade
  h += 7 * Math.sin(z / 180);                           // grade varies ~21–29%
  h += 0.6 * Math.sin(z / 37 + 0.5 * Math.sin(x / 53)); // long swells
  h += 0.4 * Math.sin(x / 29) * Math.cos(z / 41);
  h += 0.0006 * x * x;                                  // raised sides
  for (const z0 of [-320, -820]) h += 2.6 * Math.exp(-(((z - z0) / 11) ** 2)); // rollers
  return h;
}
function normalAt(x, z) {
  const e = 0.2;
  const hx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
  const hz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
  const l = Math.hypot(hx, 1, hz);
  return { x: -hx / l, y: 1 / l, z: -hz / l };
}
// the ground the board rides: the slope itself, or the park built on it (heightAt stays the bare slope)
const park = PARK ? createPark({ base: heightAt, features: PARK_FEATURES }) : null;
const terrain = park || { heightAt, normalAt };
const START = { x: 0, z: 0, heading_deg: 0 };

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xcfd8e3);
scene.fog = new THREE.Fog(0xcfd8e3, 60, 520);
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 3000);

scene.add(new THREE.HemisphereLight(0xdfe8f5, 0x8a96a8, 1.3));
const sun = new THREE.DirectionalLight(0xfff4e6, 2.0);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 80 });
scene.add(sun, sun.target);

// terrain mesh
{
  const zTop = 40, zBottom = -LENGTH;
  const geo = new THREE.PlaneGeometry(HALF_WIDTH * 2, zTop - zBottom, 160, 520);
  geo.rotateX(-Math.PI / 2); // (x, y) -> (x, 0, -y)
  geo.translate(0, 0, (zTop + zBottom) / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.9 }));
  mesh.receiveShadow = true;
  scene.add(mesh);
}

// park features: a 25 cm mesh over each (the slope's mesh is far too coarse for a lip), drawn over the
// slope where they meet it; a painted line across each lip, as on a real kicker
if (park) {
  const snow = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.9,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  const lipPaint = new THREE.MeshStandardMaterial({ color: 0x2a5bd7, roughness: 0.8,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  const STEP = 0.25, n = { x: 0, y: 1, z: 0 };
  for (const f of park.features) {
    const b = f.bbox;
    const nx = Math.ceil((b.xmax - b.xmin) / STEP), nz = Math.ceil((b.zmax - b.zmin) / STEP);
    const geo = new THREE.PlaneGeometry(nx * STEP, nz * STEP, nx, nz);
    geo.rotateX(-Math.PI / 2);
    geo.translate(b.xmin + nx * STEP / 2, 0, b.zmin + nz * STEP / 2);
    const pos = geo.attributes.position, nrm = geo.attributes.normal;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      pos.setY(i, park.heightAt(x, z));
      park.normalAt(x, z, n);
      nrm.setXYZ(i, n.x, n.y, n.z);
    }
    const mesh = new THREE.Mesh(geo, snow);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    scene.add(mesh);
    if (f.type === 'kicker') {
      const K = KICKERS[f.f.size], g = f.geometry;
      const strip = new THREE.PlaneGeometry(K.width, 0.18, 8, 1);
      strip.rotateX(-Math.PI / 2);
      const sp = strip.attributes.position;
      const yaw = Math.atan2(g.dir.x, -g.dir.z);
      for (let i = 0; i < sp.count; i++) {
        // lay the strip on the snow just before the lip
        const lx = sp.getX(i), lz = sp.getZ(i) + 0.12;
        const x = g.lip.x + lx * Math.cos(yaw) - lz * Math.sin(yaw), z = g.lip.z + lx * Math.sin(yaw) + lz * Math.cos(yaw);
        sp.setXYZ(i, x, park.heightAt(x, z) + 0.004, z);
      }
      strip.computeVertexNormals();
      scene.add(new THREE.Mesh(strip, lipPaint));
    }
  }
}

// marker poles for speed perception: every 20 m, alternating colours, two lines each side
{
  const poleGeo = new THREE.CylinderGeometry(0.04, 0.04, 1.8, 6);
  poleGeo.translate(0, 0.9, 0);
  const spots = [];
  for (let z = 0; z > -LENGTH; z -= 20) for (const x of [-40, -14, 14, 40]) spots.push([x, z]);
  const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ roughness: 0.6 }), spots.length);
  const m = new THREE.Matrix4(), c = new THREE.Color();
  spots.forEach(([x, z], i) => {
    m.makeTranslation(x, terrain.heightAt(x, z), z);
    poles.setMatrixAt(i, m);
    poles.setColorAt(i, c.set((z / 20) % 2 === 0 ? 0xc8442f : 0x2f5fc8));
  });
  scene.add(poles);
}

const riderObj = SKI ? createSkier(null) : createRider(null);
const rider = riderObj.object3d;
scene.add(rider);

// ---------- sim ----------
const board = (SKI ? createSkis : createBoard)({ terrain, start: START });
const input = createInput();
const debugEl = document.getElementById('debug');
let showDebug = false;

const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
const up = new THREE.Vector3(0, 1, 0);
function travelDir(out) {
  const s = board.state, v = s.velocity;
  const vh = Math.hypot(v.x, v.z);
  const hx = Math.sin(s.heading), hz = -Math.cos(s.heading);
  const t = Math.min(1, vh / 3); // slow: follow the nose; moving: follow the travel direction
  out.set(hx * (1 - t) + (vh > 1e-6 ? v.x / vh : 0) * t, 0, hz * (1 - t) + (vh > 1e-6 ? v.z / vh : 0) * t);
  // look partly down the fall line, as a rider does
  const n = s.normal, fl = Math.hypot(n.x, n.z);
  if (fl > 0.02) out.add(new THREE.Vector3(n.x / fl, 0, n.z / fl).multiplyScalar(0.5));
  return out.normalize();
}
function cameraTarget(posOut, lookOut) {
  const p = board.state.position;
  const d = travelDir(new THREE.Vector3());
  posOut.set(p.x - d.x * 7.5, p.y + 3.2, p.z - d.z * 7.5);
  posOut.y = Math.max(posOut.y, terrain.heightAt(posOut.x, posOut.z) + 1.5);
  lookOut.set(p.x + d.x * 6, p.y + 0.6, p.z + d.z * 6);
}
function resetAll() {
  board.reset(START);
  cameraTarget(camPos, camLook);
  riderObj.place(board.state, 0, true);
}

window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyR') resetAll();
  if (e.code === 'KeyF' && !e.repeat) board.fall(); // to look at a fall: down, sliding, up again
  if (e.code === 'Backquote' || e.key === '`' || e.key === 'º') {
    showDebug = !showDebug;
    debugEl.style.display = showDebug ? 'block' : 'none';
  }
});
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

function placeRider(dt) {
  const p = board.state.position;
  riderObj.place(board.state, dt);
  sun.position.set(p.x + 20, p.y + 40, p.z + 15);
  sun.target.position.set(p.x, p.y, p.z);
}

// the last jump, for the readout: air time, distance, speed leaving the snow, and how hard the landing was
// (the speed into the snow as a drop onto flat ground: under ~1.3 m is a soft landing)
let jumpNow = null, lastJump = null;
function stepBoard(dt, inp) {
  const s = board.state, was = s.airborne, v = { ...s.velocity };
  board.step(dt, inp);
  const p = s.position;
  if (!was && s.airborne) jumpNow = { t: 0, x: p.x, z: p.z, kmh: s.speed * 3.6 };
  else if (was && s.airborne && jumpNow) jumpNow.t += dt;
  else if (was && !s.airborne && jumpNow) {
    const n = terrain.normalAt(p.x, p.z);
    const vn = Math.min(0, v.x * n.x + v.y * n.y + v.z * n.z);
    lastJump = { ...jumpNow, dist: Math.hypot(p.x - jumpNow.x, p.z - jumpNow.z), drop: vn * vn / (2 * 9.81) };
    jumpNow = null;
  }
}

const FIXED = 1 / 60;
let acc = 0, lastT = performance.now(), lastInput = { edge: 0, brake: 0, crouch: 0, jump: false };
resetAll();
cameraTarget(camPos, camLook);

renderer.setAnimationLoop(() => {
  const now = performance.now();
  const frame = Math.min(0.25, (now - lastT) / 1000);
  lastT = now;
  lastInput = input.poll();
  acc += frame;
  while (acc >= FIXED) { stepBoard(FIXED, lastInput); acc -= FIXED; }
  if (board.state.position.z < -LENGTH + 30 || Math.abs(board.state.position.x) > HALF_WIDTH - 5) resetAll();

  placeRider(frame);
  const tp = new THREE.Vector3(), tl = new THREE.Vector3();
  cameraTarget(tp, tl);
  camPos.lerp(tp, 1 - Math.exp(-frame * 4));
  camLook.lerp(tl, 1 - Math.exp(-frame * 8));
  camera.position.copy(camPos);
  camera.up.copy(up);
  camera.lookAt(camLook);
  const shot = window.__boardTest?.shot; // a fixed camera for checks: { from: [dx, dy, dz] off the rider, at: dy }
  if (shot) {
    const p = board.state.position;
    camera.position.set(p.x + shot.from[0], p.y + shot.from[1], p.z + shot.from[2]);
    camera.lookAt(p.x, p.y + (shot.at ?? 0.8), p.z);
  }

  if (showDebug) {
    const s = board.state;
    debugEl.textContent =
      `speed    ${(s.speed * 3.6).toFixed(1)} km/h\n` +
      `edge     ${(s.edgeAngle * 180 / Math.PI).toFixed(1)}°\n` +
      `slip     ${(s.slip * 180 / Math.PI).toFixed(1)}°\n` +
      `airborne ${s.airborne ? 'yes' : 'no'}\n` +
      `pushing  ${s.pushing ? 'yes' : 'no'}\n` +
      (s.fallen ? `down     ${s.fallTime.toFixed(1)} s\n` : '') +
      (SKI ? `plough   ${s.plough.toFixed(2)}\n` : '') +
      (lastJump && lastJump.t > 0.25 ? `last air ${lastJump.t.toFixed(2)} s, ${lastJump.dist.toFixed(1)} m\n` +
        `  off at  ${lastJump.kmh.toFixed(1)} km/h\n  landing like a ${lastJump.drop.toFixed(1)} m drop\n` : '') +
      (s.lastTrick && s.lastTrick.air > 0.25 ? `trick    ${trickName(s.lastTrick)}\n` : '') +
      `gamepad  ${input.connected() ? 'yes' : 'no'}`;
  }
  renderer.render(scene, camera);
});

// for debugging from the console / automated checks
window.__boardTest = { board, input, terrain, camera, rider: riderObj, shot: null, hold, get lastInput() { return lastInput; } };

// for shots of a trick: stops the physics and holds the board in the air (or down in the snow) 2.5 m over the
// slope, in the pose given: { spin, flip, flipRate, spinRate, heading, air: false (on the snow), fallen, speed }; the camera
// stays where `shot` puts it. hold(null) lets the physics run again (from where it is).
const realStep = board.step;
function hold(o) {
  if (!o) { board.step = realStep; window.__boardTest.shot = null; return; }
  board.step = () => {};
  const s = board.state, z = -10, sp = o.speed ?? 11;
  s.position.x = 0; s.position.z = z; s.position.y = heightAt(0, z) + (o.air === false ? 0 : 2.5);
  s.velocity.x = 0; s.velocity.y = 0; s.velocity.z = -sp; s.speed = sp;
  s.airborne = o.air !== false; s.fallen = !!o.fallen;
  s.trick = s.airborne ? { spin: o.spin || 0, flip: o.flip || 0, air: 0.5 } : null;
  s.flip = o.flip || 0; s.flipAxis = { x: -1, y: 0, z: 0 }; // up × travel (north)
  s.spinRate = o.spinRate || 0; s.flipRate = o.flipRate || 0; s.heading = o.heading || 0; s.edgeAngle = 0;
}
