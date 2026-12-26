// The mountain (mountain.html): down from the top of Puigpedrós, an arcade ride made of Freshlines' pieces. tasks/plan-puigpedros.md.
//
// It opens at the top with the menu beside the rider (menu.js, mountain-choices.js); Start and you go. At the bottom the picture fades
// to white and you are at the top again, already gliding. R, gamepad Y or the button in the corner: back up at any moment.
// Esc, gamepad Start or the other button: the menu, the ride held meanwhile. M: sound off.
// Rocks are solid: run into one and you're down, and up again by yourself. Nothing else makes you fall.
// Touch screens (or ?touch): Freshlines' thumb controls while riding (touch.js), the menu and the top as buttons in the corner, full screen
// in landscape (upright: 'turn your phone sideways'). Phones (touch screens, or ?phone; ?phone=0 off): Freshlines' phone mode, drawn straight
// to the screen, at a size that follows the frame rate, smaller shadows, a smaller snow cloud. ?fps the readout from the start.
// The ground is a package like the resorts' (resorts/puigpedros/, made by pipeline/build_puigpedros.py).
// Debug: ?autopilot rides it by itself, one way after another (?autopilot=ridge|drop|chute: always that one); ` the readout;
// ?from=<m> starts that far down; ?hour=<h> the sun at another hour; ?give=0 the camera from before, ?late=0 Freshlines' one;
// ?animals=0 no birds or animals; ?animals=choughs|vulture|isards|hare|fox|ptarmigan|trencalos that one in every run, several with commas in turn (tasks/plan-animals.md); ?trees=0 no trees; ?plume=0 the small snow cloud from before; ?pose=0 the rider moves as before (tasks/plan-rider-real.md); ?fast=0 Freshlines' speed; ?smear=0 no smear at the edges of the picture; ?menu=0 no menu, any key and you go; ?powder=0|2.5|5|8 (cm), and the menu's others by their names (mountain-choices.js), for this visit.
import { FEATURES } from './features.js';
import './gully-settings.js'; // before the pieces that read the features
import * as THREE from 'three';
import { loadResort, createTerrain } from './terrain.js';
import { createLook } from './look.js';
import { createBoard, JUMP_PARAMS, LEAN_PARAMS, LEGS_PARAMS, ARCADE_PARAMS } from './board.js';
import { createInput } from './input.js';
import { createTouch } from './touch.js';
import { createResolution } from './resolution.js';
import { createRider, createHandCam } from './rider.js';
import { LIVE } from './chase-hand.js';
import { createRoute, spawnOnRoute } from './route.js';
import { createFinish } from './finish.js';
import { createTracks } from './tracks.js';
import { makeNoiseField } from './noise.js';
import { createSurface } from './surface.js';
import { createCrags } from './crags.js';
import { createCragHits } from './crag-hits.js';
import { createCragRide } from './crag-ride.js';
import { createSoundMix } from './sound-mix.js';
import { createSound } from './sound.js';
import { conditions, softness } from './conditions.js';
import { zonedTime } from './solar.js';
import { distanceToEdge } from './heightfield.js';
import { createLap } from './gully-lap.js';
import { createTrees } from './trees.js';
import { createTreePush } from './tree-push.js';
import { createLake } from './lake.js';
import { createGullyPilot } from './gully-pilot.js';
import { createWildlife } from './wildlife.js';
import { loadAnimals, createHerd } from './wildlife-draw.js';
import { createHoofSnow } from './hoof-snow.js';
import { createMenu } from './menu.js';
import { CHOICES, readChoices, powderOf, powderLook } from './mountain-choices.js';

const params = new URLSearchParams(location.search);
const AUTOPILOT = params.has('autopilot');
const TOUCH = params.has('touch') || (matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0);
if (TOUCH) document.body.classList.add('touch');
const PHONE = params.get('phone') !== '0' && (params.has('phone') || TOUCH);
const TOP = Math.max(0, +params.get('from') || 7);  // m down the line where a lap begins
const ROLL = 4;                                     // m/s you have when it does: over the edge without pushing
const FADE_S = 1;
const PACKAGE = '../resorts/puigpedros/';
const $ = (id) => document.getElementById(id);
// what was picked in the menu: remembered, and the address goes before it
const CHOSEN = 'mountain.choices';
const chosen = (() => { let saved = null; try { saved = JSON.parse(localStorage.getItem(CHOSEN)); } catch { /* storage blocked, or not ours */ } return readChoices(saved, Object.fromEntries(params)); })();
const fadeEl = $('fade'), sayEl = $('say'), topEl = $('top'), menuEl = $('open-menu'), debugEl = $('debug');
if (params.has('fps')) debugEl.style.display = 'block';

// ---------- the picture ----------
const renderer = (() => {
  try { return new THREE.WebGLRenderer({ antialias: PHONE, depth: PHONE, stencil: PHONE, powerPreference: 'high-performance' }); } catch (err) {
    window.__load.failed("This browser can't draw the mountain: its 3D graphics (WebGL) are off or missing. Try another browser or device.");
    throw err;
  }
})();
const STILL = matchMedia('(prefers-reduced-motion: reduce)').matches;
const film = PHONE ? null : createFinish(renderer, { smear: STILL || params.get('smear') === '0' ? 0 : 1 / 36 });
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 0.5, 60000);
const resolution = PHONE ? createResolution({ start: Math.min(window.devicePixelRatio, 1), min: 0.6, max: Math.min(window.devicePixelRatio, 1.5) }) : null;
let shift = 0; // 0..1: the rider aside, to make room for the menu: to the right of it, or above it on an upright screen
function makeRoom() {
  const w = window.innerWidth, h = window.innerHeight;
  if (shift > 0) camera.setViewOffset(w, h, w > h ? -0.17 * w * shift : 0, w > h ? 0 : 0.27 * h * shift, w, h); else if (camera.view?.enabled) camera.clearViewOffset();
}
function fit() {
  renderer.setPixelRatio(resolution ? resolution.value : Math.min(window.devicePixelRatio, 1.4));
  renderer.setSize(window.innerWidth, window.innerHeight);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  makeRoom();
}
fit();
addEventListener('resize', fit);
document.body.prepend(renderer.domElement);

// ---------- the ground ----------
const [resort, course] = await Promise.all([loadResort(PACKAGE), fetch(new URL(`${PACKAGE}course.json`, document.baseURI)).then((r) => { if (!r.ok) throw new Error(`course.json: HTTP ${r.status}`); return r.json(); })]);
const run = resort.manifest.run;
const hour = +params.get('hour') || 15;
const date = zonedTime(2026, 12, 20, Math.floor(hour), Math.round(hour % 1 * 60), resort.manifest.timezone); // midwinter, low: the sun ahead of you and to the right
const look = createLook({ renderer, scene, resort, date, shadowMapSize: PHONE ? 2048 : undefined, nearShadow: FEATURES.near, relief: FEATURES.surface, haze: true, granite: true, lake: course.lake });
const MIST_TOP = 1880, MIST = { base: 900, top: MIST_TOP, fringe: 110, density: 3 / 240, sea: true };
const RISE = [1900, 2540, 40]; // the sea of mist comes up to meet you: m down the line, from, till, how far (m)
const terrain = createTerrain(resort, look, { under: MIST_TOP - 260, thin: 190 }); // (what lies that deep in it can't be seen)
scene.add(terrain.object3d);
camera.far = terrain.horizonDistance;
camera.updateProjectionMatrix();
const cond = conditions({ weather: 'sun', depth: 'deep' });
// clear on top; the valleys lie under a sea of mist, with the Cadí and La Molina's mountains standing out of it
const SKY = { cloud: 0, haze: 1, fog: 0, layer: MIST, streaks: 0.8, shade: 0.72 };
look.setWeather(SKY);
look.terrainUniforms.uSnowWarm.value.set(0.985, 1.0, 1.04); // (white in the sun, not cream: this low the light itself is warm)
look.terrainUniforms.uSnowCool.value.set(0.72, 0.93, 1.30);
look.terrainUniforms.uSnowBounce?.value.multiplyScalar(1.5); // (snow and a white sea of mist all round: the shade is blue, not black)
look.terrainUniforms.uCalm.value = 0.75;
look.terrainUniforms.uFresh.value = cond.fresh;
const noise = makeNoiseField(256, 32);
const crags = createCrags({ rocks: course.rocks, look, terrain });
scene.add(crags.object3d);
const hits = createCragHits(course.rocks);
// mountain pines, single ones round the lake and more of them further down; they lead you round them
const trees = params.get('trees') === '0' ? null : await createTrees({ resort, terrain, look, renderer, noise, place: course.woods });
if (trees) { scene.add(trees.object3d); look.setTreeArea(trees.area); }
const lake = createLake(course.lake); // (its snow is swept hard by the wind: you glide across)
const softAt = (x, z) => lake.softer(softness(cond, terrain.maskAt(x, z).piste), x, z);
// loose powder over everything, as much as the menu says: how the board rides doesn't change
let lies = 0; // m
const powder = (x, z) => lies * (1 - 0.6 * lake.at(x, z)); // (less of it out on the lake)
function setPowder(m) {
  const p = powderLook(lies = m);
  look.terrainUniforms.uPowder.value = p.fill;
  look.terrainUniforms.uSnowDepth.value = p.snowDepth; // (how it looks: rock shows where the wind and the slope bare it; it rides as deep snow)
  trees?.setSnow(cond.treeSnow + p.trees);
}
setPowder(powderOf(chosen));
const tracks = createTracks({ terrain, look, softAt, few: PHONE, powder, plume: params.get('plume') !== '0' });
scene.add(tracks.object3d);

// ---------- the ride ----------
const route = createRoute(run.points);
const spawn = spawnOnRoute(route, TOP, 25);
const surfaceUnder = createSurface({ maskAt: terrain.maskAt, exposureAt: terrain.exposureAt, normalAt: terrain.normalAt, noise, snowDepth: () => cond.snowDepth, wholeMask: true });
const surfaceAt = (x, z) => { const s = surfaceUnder(x, z); s.soft = softAt(x, z); s.deep = cond.deep; return s; };
const board = createBoard({ terrain, start: spawn, surfaceAt, params: { ...JUMP_PARAMS, ...LEAN_PARAMS, ...LEGS_PARAMS, ...(params.get('fast') === '0' ? {} : ARCADE_PARAMS), falls: 'never', fallMax: 2.4 } });
const ride = createCragRide({ board, hits, terrain, route, trees: trees && createTreePush(trees.trees, terrain) });
const input = createInput();
input.setFine(true);
const touch = TOUCH ? createTouch() : null;
if (touch) input.add(touch);
const rider = createRider(look, { gravity: params.get('fast') === '0' ? undefined : ARCADE_PARAMS.g, powder, ground: params.get('pose') === '0' ? null : terrain.heightAt, clothes: params.get('clothes') !== '0' });
scene.add(rider.object3d);
const chase = createHandCam(camera, terrain.heightAt, { ...(FEATURES.late && params.get('give') !== '0' ? LIVE : {}), room: 1.03, fit: true });
const pilots = AUTOPILOT ? course.ways.filter((w, i, all) => !all.some((o) => o.name === params.get('autopilot')) || w.name === params.get('autopilot')).map((w) => createGullyPilot(route, { every: course.every, aim: w.aim }, { care: 1 })) : null;
// birds, and now and then animals on the snow: seldom the same ones, and they never touch you (wildlife.js)
const ANIMALS = params.get('animals'), ON_SNOW = ['isard', 'hare', 'fox', 'ptarmigan']; // (whose feet, or wings, throw up snow)
const wild = ANIMALS === '0' || !course.wildlife ? null : await (async () => {
  const kinds = await loadAnimals().catch((err) => { console.warn('no birds:', err.message); return null; });
  if (!kinds) return null;
  const tops = trees && createTreePush(trees.trees, terrain), T = trees?.trees;
  const tree = (x, z) => { let y = -Infinity; if (tops) for (const i of tops.near(x, z)) if (Math.hypot(T.x[i] - x, T.z[i] - z) < 0.5 * T.width[i] + 0.4) y = Math.max(y, T.y[i] + T.height[i]); return y; };
  const life = createWildlife({ places: course.wildlife, route, ground: terrain.heightAt, rock: hits.at, tree, joints: Object.fromEntries(Object.entries(kinds).map(([k, a]) => [k, a.joints])), seed: +params.get('seed') || Math.floor(Math.random() * 2 ** 31), only: ANIMALS || null });
  const herds = Object.fromEntries(Object.keys(life.groups).map((k) => [k, createHerd(kinds[k], look, ON_SNOW.includes(k) ? { roughness: 0.92, through: k === 'ptarmigan' ? 0.05 : 0 } : {})])), kicked = createHoofSnow({ terrain, look, soft: softAt });
  for (const h of [...Object.values(herds), kicked]) scene.add(h.object3d);
  const eye = { x: 0, y: 0, z: 0, look: new THREE.Vector3() };
  return { life, herds, kicked, begin: () => { kicked.reset(); return life.begin(); }, update(dt) {
    eye.x = camera.position.x; eye.y = camera.position.y; eye.z = camera.position.z; camera.getWorldDirection(eye.look); eye.across = Math.tan(camera.fov * Math.PI / 360) * camera.aspect;
    life.update(dt, board.state, eye);
    for (const k in herds) { const h = herds[k], all = life.groups[k]; all.forEach((b, i) => b.bones(h.bones, i * h.size)); h.count = all.length; h.send(); }
    for (const k of ON_SNOW) for (const b of life.groups[k]) { for (const f of b.falls) kicked.kick(f); b.falls.length = 0; }
    kicked.update(dt);
  } };
})();
const lap = createLap({ finish: course.finish, route, ground: (x, z) => distanceToEdge(terrain.heightField.near, x, z), aside: 210, behind: 30, fade: FADE_S });

const soundMix = createSoundMix({ lifts: resort.lifts, jumpSound: true });
const sound = createSound();
const MUTED = 'mountain.muted';
try { sound.setMuted(localStorage.getItem(MUTED) === '1'); } catch { /* storage blocked */ }

let going = false;      // false: standing at the top, waiting for you
let jumpArmed = true;   // false from the start until jump is let go: the key that sends you off doesn't also jump
let laps = 0;

function toTheTop() {
  lap.reset();
  ride.reset();
  board.reset(spawn);
  tracks.reset();
  soundMix.reset(board.state);
  mistFor(Infinity);
  rider.place(board.state, 0, true);
  chase.update(board.state, 0, true);
  wild?.begin();
}
// the further down, the higher the mist stands: the last jump goes into it
let mistAt = 0;
function mistFor(dt) {
  const p = board.state.position, k = Math.min(1, Math.max(0, (route.project(p.x, p.z).d - RISE[0]) / (RISE[1] - RISE[0]))), to = k * k * (3 - 2 * k);
  mistAt = dt === Infinity ? to : mistAt + (to - mistAt) * Math.min(1, dt / 0.8);
  look.atmosphereUniforms.uCloudLayer.value.y = MIST.top = MIST_TOP + RISE[2] * mistAt;
}
// ---------- the menu ----------
const menu = createMenu({
  title: 'Carena', logo: 'assets/carena.svg', place: resort.manifest.name, flag: { src: `${PACKAGE}flag.svg`, alt: 'Catalan flag' }, choices: CHOICES, chosen,
  keys: '← → steer   ↓ brake   Space jump   R back to the top   Esc menu   M sound',
  onPick(id, option) {
    chosen[id] = option;
    try { localStorage.setItem(CHOSEN, JSON.stringify(chosen)); } catch { /* fine */ }
    if (id === 'powder') { setPowder(powderOf(chosen)); if (!going) tracks.reset(); } // (what the others do is still to be decided: tasks/menu.md)
  },
  onStart() { if (TOUCH) goFullscreen(); sound.start(); closeMenu(); go(); },
  onAgain() { if (TOUCH) goFullscreen(); sound.start(); closeMenu(); lap.leave(); },
});
function openMenu() {
  menu.open(going);
  document.body.classList.remove('still');
  document.body.classList.add('choosing');
  sound.setActive(false);
}
function closeMenu() {
  menu.close();
  document.body.classList.remove('choosing');
  acc = 0;
  jumpArmed = false; // (the key that sends you off doesn't also jump)
}
function go() {
  if (going) return;
  going = true;
  jumpArmed = false;
  sayEl.classList.remove('on');
  roll();
}
// over the edge: the speed of a rider who has just pushed off, along the snow
function roll() {
  const n = terrain.normalAt(spawn.x, spawn.z), a = spawn.heading_deg * Math.PI / 180, x = Math.sin(a), z = -Math.cos(a), y = -(n.x * x + n.z * z) / n.y, l = Math.hypot(x, y, z), v = board.state.velocity;
  v.x = ROLL * x / l; v.y = ROLL * y / l; v.z = ROLL * z / l;
}

// ---------- keys, buttons, touch ----------
addEventListener('keydown', (e) => {
  if (e.code === 'Backquote' || e.key === '`' || e.key === 'º') { debugEl.style.display = debugEl.style.display === 'block' ? 'none' : 'block'; return; }
  if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || /^(Tab|Shift)/.test(e.code)) return;
  if (e.code === 'Escape') { if (!going) return; if (menu.isOpen) closeMenu(); else openMenu(); return; }
  sound.start();
  if (e.code === 'KeyM') { sound.setMuted(!sound.muted); try { localStorage.setItem(MUTED, sound.muted ? '1' : '0'); } catch { /* fine */ } return; }
  if (menu.isOpen) { if (menu.key(e)) e.preventDefault(); return; }
  if ((e.target === topEl || e.target === menuEl) && /^(Enter|Space|NumpadEnter)$/.test(e.code)) return; // the button does its own thing
  if (e.code === 'KeyR' && going) lap.leave(); else go();
});
renderer.domElement.addEventListener('pointerdown', () => { if (menu.isOpen) return; sound.start(); go(); });
topEl.addEventListener('click', (e) => { sound.start(); if (going) lap.leave(); else go(); if (e.detail > 0) topEl.blur(); });
menuEl.addEventListener('click', (e) => { if (going) openMenu(); if (e.detail > 0) menuEl.blur(); });
let mouseTimer = 0;
for (const b of [topEl, menuEl]) b.classList.toggle('on', TOUCH);
function goFullscreen() {
  const el = document.documentElement;
  if (document.fullscreenElement || !el.requestFullscreen) return;
  el.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation?.lock?.('landscape')).catch(() => { /* refused (desktop browser, iPhone): play in the page */ });
}
// a phone turned upright, or put away: the ride waits, with the menu open
const wait = () => { if (going && !menu.isOpen && !AUTOPILOT) openMenu(); };
if (TOUCH) matchMedia('(orientation: portrait)').addEventListener('change', (e) => { if (e.matches) wait(); });
if (!TOUCH) addEventListener('pointermove', () => {
  for (const b of [topEl, menuEl]) b.classList.add('on');
  document.body.classList.remove('still');
  clearTimeout(mouseTimer);
  mouseTimer = setTimeout(() => { if (menu.isOpen || topEl.matches(':hover') || menuEl.matches(':hover')) return; for (const b of [topEl, menuEl]) b.classList.remove('on'); document.body.classList.add('still'); }, 1800);
});
let padWas = [], stickWas = [0, 0];
function pollPad() {
  const pad = [...(navigator.getGamepads?.() ?? [])].find(Boolean);
  if (!pad) return;
  const now = pad.buttons.map((b) => b.pressed), fresh = (i) => now[i] && !padWas[i];
  if (menu.isOpen) { // the cross or the stick to choose, A for Start, B or Start back to the ride
    const stick = [0, 1].map((i) => Math.abs(pad.axes[i] || 0) > 0.55 ? Math.sign(pad.axes[i]) : 0), push = (i) => stick[i] && stick[i] !== stickWas[i] ? stick[i] : 0;
    const dx = fresh(14) ? -1 : fresh(15) ? 1 : push(0), dy = fresh(12) ? -1 : fresh(13) ? 1 : push(1);
    stickWas = stick;
    if (dx || dy) menu.move(dx, dy);
    if (fresh(0)) menu.press(); else if (going && (fresh(1) || fresh(9))) closeMenu();
  } else if (going && fresh(9)) openMenu();
  else if (!going) { if (now.some((b, i) => fresh(i)) || Math.hypot(pad.axes[0] || 0, pad.axes[1] || 0) > 0.5) go(); } else if (fresh(3)) lap.leave();
  padWas = now;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) return; sound.setActive(false); if (TOUCH) wait(); });

// ---------- ready ----------
await rider.ready;
toTheTop();
look.update(camera, 0);
// compileAsync only asks whether the shaders are ready; now and then the browser hadn't even started on them, and it asked forever: so tell it to start, and never wait long
const shaders = renderer.compileAsync(scene, camera).catch((err) => console.warn('shaders: compiled as they come:', err.message));
renderer.getContext().flush();
await Promise.race([shaders, new Promise((go) => setTimeout(go, 6000))]);
window.__load.done();
fadeEl.classList.remove('on');
if (AUTOPILOT) go();
else if (params.get('menu') === '0') sayEl.textContent = TOUCH ? 'Touch to ride' : '← → to steer, ↓ to brake, space to jump. Any key to go.';
else { sayEl.classList.remove('on'); openMenu(); shift = 1; makeRoom(); }

// ---------- the loop ----------
const FIXED = 1 / 60;
let acc = 0, last = performance.now(), fps = 60, dbgTimer = 0;
renderer.setAnimationLoop(() => {
  const now = performance.now(), taken = (now - last) / 1000, frame = Math.min(0.25, taken);
  last = now;
  fps += (1 / Math.max(frame, 1e-3) - fps) * 0.05;
  const riding = going && !menu.isOpen;
  if (resolution && riding) { const to = resolution.update(taken); if (to) renderer.setPixelRatio(to); }
  touch?.setActive(riding && !pilots);
  touch?.update();
  pollPad();
  const held = going && menu.isOpen; // in the middle of a ride: the picture holds still
  if (going && !held) {
    acc += frame;
    while (acc >= FIXED) {
      acc -= FIXED;
      const inp = pilots ? pilots[laps % pilots.length].poll(board.state) : input.poll(FIXED); // a fresh sample for every step (app.js says why)
      if (!jumpArmed) { if (inp.jump) inp.jump = false; else jumpArmed = true; }
      ride.step(FIXED, inp);
      const where = lap.update(FIXED, board.state.position);
      if (where === 'fade') fadeEl.classList.add('on');
      if (where === 'top') { laps++; toTheTop(); roll(); fadeEl.classList.remove('on'); acc = 0; }
    }
    tracks.update(board.state, frame);
    sound.setActive(!document.hidden);
    const p = board.state.position;
    sound.update(soundMix.update(board.state, frame, { powder: softAt(p.x, p.z) }));
  } else { input.poll(); if (!going) tracks.update(board.state, frame); } // (waiting at the top he stands in his own groove)
  if (!held) { rider.place(board.state, frame); chase.update(board.state, frame); }
  const room = menu.isOpen ? 1 : 0;
  if (shift !== room) { shift = STILL || Math.abs(room - shift) < 1e-3 ? room : shift + (room - shift) * (1 - Math.exp(-4.5 * frame)); makeRoom(); }
  trees?.update(camera);
  if (!held) wild?.update(frame);
  mistFor(frame);
  look.update(camera, frame);
  if (film) { film.still.copy(rider.object3d.position).y += 0.9; film.render(scene, camera, frame, look.sunShare); } else renderer.render(scene, camera);

  dbgTimer += frame;
  if (debugEl.style.display === 'block' && dbgTimer > 0.2) {
    dbgTimer = 0;
    const s = board.state, i = renderer.info.render;
    debugEl.textContent = `fps ${fps.toFixed(0)}  px ${renderer.getPixelRatio().toFixed(2)}${PHONE ? ' phone' : ''}  calls ${i.calls}  tris ${(i.triangles / 1e6).toFixed(2)} M\nspeed ${(s.speed * 3.6).toFixed(0)} km/h${s.airborne ? '  air' : ''}  down ${lap.at.d.toFixed(0)} / ${course.finish} m  aside ${lap.at.offset.toFixed(0)} m  lap ${laps + 1}`;
  }
});

// for the console and automated checks
window.__game = { menu, chosen, film, chase, crags, trees, wild, mistFor, hits, board, rider, terrain, look, route, course, renderer, camera, scene, tracks, lap, conditions: cond, toTheTop, go, get laps() { return laps; }, ride, get going() { return going; }, get fps() { return fps; } };
