// The game: a run on a real resort. Resort-agnostic; the resort comes from ?resort=<id> (default: La Molina;
// Baqueira stays playable with ?resort=baqueira). A resort may list several runs (format 3): a 'Run' choice on
// the start and pause screens, remembered per resort (?run=<name> sets it from the address).
//
// Flow: loading -> home (Freshlines: the mountain, your two riders, pick one, Start; home.js) -> intro (veil, the
// run's choices, rider waiting at the top) -> riding -> finished (veil) -> ride again. ?home=0 (and ?autopilot)
// go straight to the intro.
// Esc / gamepad Start pauses. R / gamepad Y restarts. ` toggles a debug readout.
// Stopped for a few seconds while riding: a quiet 'R to start again' fades in (the only in-ride text).
// Debug: ?autopilot rides the run by itself, ?sim=N runs physics N times faster (with autopilot).
// ?trees=0 hides the trees (frame-rate comparison).
// ?bench: the frame-rate benchmark (bench.js): rides Comabella alone, sun, good base, people on, sharpness 1;
// a card with the numbers at the finish.
// Touch screens (or ?touch): thumb controls while riding (touch.js), tap to start, a pause button and an eye (Behind / Eyes) opposite it, full
// screen in landscape (upright: 'turn your phone sideways').
// Phones (touch screens, or ?phone; ?phone=0 off): resolution follows the frame rate, smaller shadows,
// fewer snowflakes. ?fps shows the readout from the start (no ` key on a phone).
// Ride on a board or on skis: a choice on the start and pause screens, remembered (?ride=board|skis
// sets it from the address). Changing it on the pause screen puts you back at the top of the run.
// People ski and board the pistes (people.js): On / Off on the start and pause screens, remembered
// (?people=0|1 sets it from the address).
// No riding boundary: you can ride anywhere, off the detailed terrain too. Only near the end of the
// terrain data (~10 km out) the view whites out and brings you back to the top of the run.
import * as THREE from 'three';
import { loadResort, createTerrain } from './terrain.js';
import { createLook } from './look.js';
import { createBoard, JUMP_PARAMS } from './board.js';
import { createSkis } from './skis.js';
import { createInput } from './input.js';
import { createTouch } from './touch.js';
import { createResolution } from './resolution.js';
import { distanceToEdge } from './heightfield.js';
import { createRider, createChaseCam, createHandCam, createFirstPersonCam } from './rider.js';
import { createSkier } from './skier.js';
import { trickName } from './trick-view.js';
import { FEATURES } from './features.js';
import { createRoute, spawnOnRoute, runLine } from './route.js';
import { createAutopilot } from './autopilot.js';
import { createTrees } from './trees.js';
import { createMarkers } from './markers.js';
import { createBoulders } from './boulders.js';
import { createObstacles, createHits } from './obstacles.js';
import { crossedLine } from './markers-place.js';
import { createTracks } from './tracks.js';
import { makeNoiseField } from './noise.js';
import { createSurface } from './surface.js';
import { createSoundMix } from './sound-mix.js';
import { createSound } from './sound.js';
import { createMap } from './map.js';
import { createTrackRecorder } from './map-place.js';
import { conditions, pickConditions, softness, WEATHERS, DEPTHS } from './conditions.js';
import { createSnowfall } from './snowfall.js';
import { createPeople } from './people.js';
import { createHome, HOME_FOV } from './home.js';
import { fmtTime, sameName } from './text.js';
import { createBench, BENCH_HINT_TOUCH, BENCH_HINT_KEYS } from './bench.js';
import { report, pieces, breathe } from './progress.js';

report('code', 1); // the loading screen: every module is here (this runs only once they all are)
// and making the mountain: it holds the page while it works, so between the big pieces a frame goes by
// for the snowball to show how far it's got
const BUILD_STEPS = 7;
let builtSteps = 0;
const built = () => { report('build', ++builtSteps / BUILD_STEPS); return breathe(); };

const params = new URLSearchParams(location.search);
const resortId = (params.get('resort') || 'lamolina').replace(/[^a-z0-9_-]/gi, '');
const BENCH = [...params.keys()].some((k) => k.trim() === 'bench'); // a stray space typed on a phone still counts
// the benchmark's fixed ride (the address is read, not changed: nothing is remembered)
if (BENCH) for (const [k, v] of [['run', 'Comabella'], ['ride', 'board'], ['people', '1'], ['weather', 'sun'], ['depth', 'good']]) params.set(k, v);
const AUTOPILOT = BENCH || params.has('autopilot');
const HOME = !AUTOPILOT && params.get('home') !== '0';
const SIM = AUTOPILOT ? Math.max(1, Math.min(20, +params.get('sim') || 1)) : 1;
const TOUCH = params.has('touch') || (matchMedia('(pointer: coarse)').matches && navigator.maxTouchPoints > 0);
if (TOUCH) document.body.classList.add('touch');
const PHONE = params.get('phone') !== '0' && (params.has('phone') || TOUCH);

const $ = (id) => document.getElementById(id);
const veil = $('veil'), debugEl = $('debug'), nudge = $('nudge');
if (params.has('fps')) debugEl.style.display = 'block'; // the readout from the start (phones have no ` key)

// ---------- renderer ----------
// stencil: the board's hollow in soft snow is cut into the view with it (trench.js)
// (index.html's __load: what the loading screen says when this page can't get going, and when it has)
const renderer = (() => {
  try { return new THREE.WebGLRenderer({ antialias: true, stencil: true, powerPreference: 'high-performance' }); } catch (err) {
    window.__load?.failed("This browser can't draw the mountain: its 3D graphics (WebGL) are off or missing. Try another browser or device.");
    throw err;
  }
})();
// 1.5 keeps 60 fps on large retina screens; the look is soft enough that 2x adds little.
// Phones start at 1 and follow the frame rate (0.6 .. 1.5, never above the screen's own)
const resolution = PHONE && !BENCH ? createResolution({ start: Math.min(window.devicePixelRatio, 1), min: 0.6, max: Math.min(window.devicePixelRatio, 1.5) }) : null;
renderer.setPixelRatio(BENCH ? 1 : resolution ? resolution.value : Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.5, 30000);
// (set up before the mountain loads: a phone turned, or a window resized, while it does counts too)
addEventListener('resize', () => {
  if (!resolution && !BENCH) renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5)); // another screen, or the page zoomed
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  creditsRoom();
  if (veil.classList.contains('with-map') && !veil.classList.contains('hidden')) drawMap();
});
// the credits' height, for the screens with a map to keep clear of them (index.html --credits-h)
function creditsRoom() { document.documentElement.style.setProperty('--credits-h', `${$('credits').offsetHeight}px`); }

// ---------- resort ----------
const resort = await loadResort(`../resorts/${resortId}/`).catch((err) => {
  // a resort in the address that isn't here: say so, with the way back; anything else: the loading screen's own words
  if (params.get('resort') && /resort\.json: HTTP 404/.test(err.message)) {
    const back = new URL(location.href);
    back.searchParams.delete('resort');
    window.__load?.failed(`There's no mountain called “${params.get('resort').slice(0, 40)}” here.`, { label: 'Back to Freshlines', href: back.href });
  } else window.__load?.failed();
  throw err;
});
const M = resort.manifest;
// the runs: the chosen one becomes M.run, which everything else reads (map, conditions, screens)
const RUNS = M.runs || [M.run];
const RUN_KEY = `baqueira.run.${resortId}`;
let runIdx = 0;
try { const k = RUNS.findIndex((r) => String(r.osm_way) === localStorage.getItem(RUN_KEY)); if (k >= 0) runIdx = k; } catch { /* storage blocked */ }
if (params.get('run')) { const k = RUNS.findIndex((r) => sameName(r.name, params.get('run'))); if (k >= 0) runIdx = k; } // ?run=olimpica is Olímpica
M.run = RUNS[runIdx];
document.title = `${M.run.name} · ${M.name}`;
const look = createLook({ renderer, scene, resort, shadowMapSize: PHONE ? 2048 : undefined, nearShadow: FEATURES.near });
const terrain = createTerrain(resort, look);
await built();
scene.add(terrain.object3d);
// ?trees=0 leaves the trees out (to compare frame rates)
const noiseField = makeNoiseField(256, 32); // the same field as the shaders' noise texture (look.js)
const trees = await createTrees({ resort, terrain, look, renderer, noise: noiseField });
await built();
const TREES = params.get('trees') !== '0';
trees.setVisible(TREES);
scene.add(trees.object3d);
const markers = createMarkers({ resort, terrain, look });
scene.add(markers.object3d);
await built();
const boulders = createBoulders({ terrain, look, keepOut: markers.solids });
scene.add(boulders.object3d);
await built();
// falls: how often you fall, Real / Rare / Never (start and pause screens; remembered; ?falls=real|rare|never).
// Bad landings (board.js params.falls) and running into a tree, a stone, a lift tower or a lift station
// (obstacles.js); never people, piste poles or signs.
// A new player gets Never: the game as it always was.
const FALLS = [{ id: 'real', label: 'Real' }, { id: 'rare', label: 'Rare' }, { id: 'never', label: 'Never' }];
let falls = 'never';
try { const f = localStorage.getItem('baqueira.falls'); if (FALLS.some((o) => o.id === f)) falls = f; } catch { /* storage blocked: never */ }
if (FALLS.some((o) => o.id === (params.get('falls') || '').toLowerCase())) falls = params.get('falls').toLowerCase();
const hits = createHits(createObstacles({ trees: TREES ? trees.trees : null, boulders: boulders.list, towers: markers.solids.towers, stations: markers.solids.stations }));
const snowfall = createSnowfall({ look, renderer, count: PHONE ? 14000 : undefined });
scene.add(snowfall.object3d);
// people skiing and boarding the pistes: on or off on the start and pause screens (remembered), ?people=0|1
const people = createPeople({ pistes: resort.pistes, terrain, look });
scene.add(people.object3d);
await built();
const PEOPLE = [{ id: 'on', label: 'On' }, { id: 'off', label: 'Off' }];
let peopleOn = true;
try { if (localStorage.getItem('baqueira.people') === 'off') peopleOn = false; } catch { /* storage blocked: on */ }
if (params.has('people')) peopleOn = !/^(0|off)$/i.test(params.get('people'));
people.setEnabled(peopleOn);

// ---------- conditions: weather and snow depth (start and pause screens; remembered) ----------
// ?weather=sun|overcast|snow|fog&depth=thin|good|deep set them from the address; ?snow=0..1 overrides
// the depth's bare-ground look (uSnowDepth) only
const runAltOf = () => ({ runTop: terrain.heightAt(M.run.start.x, M.run.start.z), runBottom: terrain.heightAt(M.run.finish.x, M.run.finish.z) });
let runAlt = runAltOf();
let saved = null;
try { saved = JSON.parse(localStorage.getItem('baqueira.conditions') || 'null'); } catch { /* storage blocked or bad */ }
let choice = pickConditions({ weather: params.get('weather'), depth: params.get('depth') }, saved || undefined);
let cond = conditions(choice, runAlt);
function applyConditions() {
  cond = conditions(choice, runAlt);
  look.setWeather(cond);
  look.terrainUniforms.uSnowDepth.value = params.has('snow') ? Math.min(1, Math.max(0, +params.get('snow') || 0)) : cond.snowDepth;
  look.terrainUniforms.uFresh.value = cond.fresh;
  snowfall.setRate(cond.flakes);
  trees.setSnow(cond.treeSnow);
}
applyConditions();
// how soft the snow is under the board: tracks, spray, drag and sound follow it
const softAt = (x, z) => softness(cond, terrain.maskAt(x, z).piste);

const tracks = createTracks({ terrain, look, softAt });
scene.add(tracks.object3d);
look.setTreeArea(TREES ? trees.area : null);
camera.far = terrain.horizonDistance;
camera.updateProjectionMatrix();

// the chosen run's line: where you start, where it finishes, the autopilot's route
let route = null, spawn = null, finish = null, pilot = null;
function followRun() {
  const line = runLine(M.run, resort.pistes);
  route = line ? createRoute(line.points) : null;
  // a little way down from the run's start (a package may start a run partway down its line)
  spawn = route ? spawnOnRoute(route, route.project(M.run.start.x, M.run.start.z).d + 30) : M.run.start;
  finish = M.run.finish;
  pilot = AUTOPILOT && route ? createAutopilot(route) : null;
}
followRun();
await built();

// ---------- rider ----------
// what's under the board (bare ground, rock): the shader's own rules, so sound and drag match the look
const surfaceUnder = createSurface({ maskAt: terrain.maskAt, exposureAt: terrain.exposureAt, normalAt: terrain.normalAt,
  noise: noiseField, snowDepth: () => look.terrainUniforms.uSnowDepth.value });
const surfaceAt = (x, z) => { const s = surfaceUnder(x, z); s.soft = softAt(x, z); s.deep = cond.deep; return s; };
// board or skis: both physics ready; the figure on skis (and its mesh) is made the first time skis are picked
const RIDES = [{ id: 'board', label: 'Board' }, { id: 'skis', label: 'Skis' }];
let ride = 'board';
try { if (localStorage.getItem('baqueira.ride') === 'skis') ride = 'skis'; } catch { /* storage blocked: board */ }
if (RIDES.some((r) => r.id === params.get('ride'))) ride = params.get('ride');
// the jump (?jump=0 the old one): a pop let go a little before or after a lip still goes off it
const jumpParams = FEATURES.jump ? JUMP_PARAMS : undefined;
const physics = { board: createBoard({ terrain, start: spawn, surfaceAt, params: jumpParams }), skis: createSkis({ terrain, start: spawn, surfaceAt, params: jumpParams }) };
let board = physics[ride];
const input = createInput();
const touch = TOUCH ? createTouch() : null;
if (touch) input.add(touch);
const riders = new THREE.Group(); // whichever figure is riding (the piste map hides this while it draws)
riders.name = 'riders';
scene.add(riders);
const figures = { board: null, skis: null };
// the loading screen waits for the figures the first screen shows (home: both; else the one riding), by the byte
const riderPiece = pieces('riders');
const figureLoad = Object.fromEntries((HOME ? ['board', 'skis'] : [ride]).map((id) => [id, riderPiece()]));
function figure(id) {
  if (!figures[id]) {
    const onProgress = figureLoad[id];
    figures[id] = id === 'skis' ? createSkier(look, { onProgress }) : createRider(look, { onProgress });
    riders.add(figures[id].object3d);
  }
  return figures[id];
}
let rider = figure(ride);
await built();
const chase = (FEATURES.cam ? createHandCam : createChaseCam)(camera, terrain.heightAt);
const firstPerson = createFirstPersonCam(camera);
// view: chase (behind) or first person (eyes); C switches, remembered between visits
let view = 'chase';
const VIEWS = [{ id: 'chase', label: 'Behind' }, { id: 'fp', label: 'Eyes' }]; // also on the start and pause screens (phones have no C key)
try { if (localStorage.getItem('baqueira.view') === 'fp') view = 'fp'; } catch { /* storage blocked: default */ }
function setView(v) {
  view = v;
  rider.setFirstPerson(v === 'fp');
  camera.fov = v === 'fp' ? 90 : 60; // wide like a helmet camera
  camera.near = v === 'fp' ? 0.1 : 0.5;    // own board and knees close to the eyes
  camera.updateProjectionMatrix();
  try { localStorage.setItem('baqueira.view', v); } catch { /* fine */ }
  updateCamera(0, true);
}
function updateCamera(dt, snap = false) {
  if (view === 'fp') firstPerson.update(board.state, dt, rider, snap);
  else chase.update(board.state, dt, snap);
}

// ---------- sound ----------
// starts with the first key press (browsers allow sound only after one); M mutes, remembered
const soundMix = createSoundMix({ lifts: resort.lifts, jumpSound: FEATURES.jump });
const sound = createSound();
try { sound.setMuted(localStorage.getItem('baqueira.muted') === '1'); } catch { /* storage blocked */ }
function toggleMute() {
  sound.setMuted(!sound.muted);
  try { localStorage.setItem('baqueira.muted', sound.muted ? '1' : '0'); } catch { /* fine */ }
}
addEventListener('pointerdown', () => sound.start());
// hidden tab: the loop stops, so fade here; and the ride waits on the pause screen (it carried on the moment
// you came back). Not the autopilot's: it rides in tabs nobody is looking at
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  sound.setActive(false);
  if (mode === 'riding' && !pilot) pause(true);
});

// ---------- screens ----------
const COLOUR = { novice: 'green', easy: 'blue', intermediate: 'red', advanced: 'black', expert: 'black', freeride: 'freeride' };
const runLabel = () => `${M.name} · ${COLOUR[M.run.difficulty] || M.run.difficulty} run`;
$('credits').textContent = [...M.attribution, trees.credit].join(' · ');
creditsRoom();
const KEYS_HELP = TOUCH ? 'left thumb: slide to carve, up to push &nbsp;·&nbsp; right thumb: jump, brake, crouch' : '← → carve &nbsp;·&nbsp; ↓ brake &nbsp;·&nbsp; ↑ push &nbsp;·&nbsp; space jump &nbsp;·&nbsp; shift crouch &nbsp;·&nbsp; C view &nbsp;·&nbsp; M sound<br>' +
  'or a gamepad: left stick, B to brake, A to jump';

// the piste map on the pause and finish screens: drawn once when shown (and on resize)
const pisteMap = createMap({ renderer, scene, terrain, resort, look, trees, markers, rider: riders });
const track = createTrackRecorder({ spacing: 5 });
function drawMap() {
  const s = board.state;
  return pisteMap.draw($('map'), { you: { x: s.position.x, z: s.position.z, heading: s.heading }, track: track.points, time: performance.now() / 1000 });
}

// the conditions picker: two rows of choices under the hint (start and pause screens only)
const condEl = $('conditions');
function buildPicker() {
  const row = (label, list, key) => {
    const r = document.createElement('div');
    r.className = 'row';
    r.setAttribute('role', 'radiogroup');
    r.setAttribute('aria-label', label);
    const l = document.createElement('span');
    l.className = 'lbl';
    l.textContent = label;
    r.append(l);
    for (const o of list) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = o.label;
      b.setAttribute('role', 'radio');
      b.dataset.key = key; b.dataset.id = o.id;
      b.addEventListener('click', (e) => {
        // picked with the mouse or a finger: the choice doesn't keep the keyboard, so Space / Enter still start
        // the ride (picked with the keyboard it does: e.detail is 0, and Tab carries on from there)
        if (e.detail > 0) b.blur();
        if (key === 'ride') { setRide(o.id); return; }
        if (key === 'view') { setView(o.id); markPicker(); return; }
        if (key === 'run') { setRun(RUNS.findIndex((r) => String(r.osm_way) === o.id)); return; }
        if (key === 'falls') {
          falls = o.id;
          try { localStorage.setItem('baqueira.falls', o.id); } catch { /* fine */ }
          markPicker();
          return;
        }
        if (key === 'people') {
          peopleOn = o.id === 'on';
          people.setEnabled(peopleOn);
          try { localStorage.setItem('baqueira.people', o.id); } catch { /* fine */ }
          markPicker();
          return;
        }
        choice = { ...choice, [key]: o.id };
        try { localStorage.setItem('baqueira.conditions', JSON.stringify(choice)); } catch { /* fine */ }
        applyConditions();
        markPicker();
        if (veil.classList.contains('with-map')) drawMap();
      });
      r.append(b);
    }
    return r;
  };
  if (RUNS.length > 1) condEl.append(row('Run', RUNS.map((r) => ({ id: String(r.osm_way), label: r.name })), 'run'));
  condEl.append(row('Ride', RIDES, 'ride'), row('Falls', FALLS, 'falls'), row('View', VIEWS, 'view'), row('Weather', WEATHERS, 'weather'), row('Snow', DEPTHS, 'depth'), row('People', PEOPLE, 'people'));
  markPicker();
}
function markPicker() {
  for (const b of condEl.querySelectorAll('button')) b.setAttribute('aria-checked', String((b.dataset.key === 'ride' ? ride : b.dataset.key === 'view' ? view : b.dataset.key === 'run' ? String(M.run.osm_way) : b.dataset.key === 'people' ? (peopleOn ? 'on' : 'off') : b.dataset.key === 'falls' ? falls : choice[b.dataset.key]) === b.dataset.id));
}
buildPicker();

function showVeil(title, sub, hint, keys = '', withMap = false, choose = false) {
  veil.classList.toggle('choose', choose);
  veil.classList.toggle('paused', mode === 'paused');
  $('title').textContent = title;
  $('sub').textContent = sub;
  $('hint').textContent = hint;
  $('keys').innerHTML = keys;
  veil.classList.toggle('with-map', withMap);
  veil.classList.remove('hidden');
  veil.inert = false;
  if (withMap) drawMap();
}
// hidden: out of sight and out of the keyboard's reach (its choices took Tab, then Enter, while riding)
const hideVeil = () => { veil.classList.add('hidden'); veil.inert = true; };

// ---------- state ----------
let mode = HOME ? 'home' : 'intro'; // home | intro | riding | paused | finished
let rideTime = 0, finishTimer = 0;
let stillTime = 0;            // s stopped while riding: after STUCK_AFTER the quiet 'R to start again' shows
const STUCK_AFTER = 5;
const WORLD_MARGIN = 500;     // m inside the far terrain's edge: there, back to the top
const FADE_S = 1;             // s of white-out before you're back at the top
let returning = -1;           // s into the white-out, -1 = not returning
const fadeEl = $('fade');

function placeAtStart() {
  board.reset(spawn);
  hits.reset();
  tracks.reset();
  track.reset();
  soundMix.reset(board.state);
  rider.place(board.state, 0, true);
  updateCamera(0, true);
}
// board <-> skis: the other physics and figure, back at the top of the run (on the start or pause screen)
function setRide(id) {
  if (id === ride || !RIDES.some((r) => r.id === id)) return;
  ride = id;
  try { localStorage.setItem('baqueira.ride', id); } catch { /* fine */ }
  board = physics[id];
  rider = figure(id);
  for (const k in figures) if (figures[k]) figures[k].object3d.visible = k === id;
  rider.setFirstPerson(view === 'fp');
  tracks.setSkis(id === 'skis');
  placeAtStart();
  rideTime = 0; stillTime = 0;
  markPicker();
  if (veil.classList.contains('with-map')) drawMap();
}
// another run of this resort: back at its top (on the start or pause screen)
function setRun(i) {
  if (i < 0 || i === runIdx) return;
  runIdx = i;
  M.run = RUNS[i];
  try { localStorage.setItem(RUN_KEY, String(M.run.osm_way)); } catch { /* fine */ }
  document.title = `${M.run.name} · ${M.name}`;
  followRun();
  runAlt = runAltOf();
  applyConditions();
  placeAtStart();
  rideTime = 0; stillTime = 0;
  $('title').textContent = M.run.name;
  $('sub').textContent = runLabel();
  markPicker();
  if (veil.classList.contains('with-map')) drawMap();
}
let bench = null, benchD = 0, benchN = 0;
let jumpArmed = true; // false from a start until jump is let go: the key or button that starts the ride doesn't also jump
function startRide() {
  if (BENCH && bench) return; // one ride per benchmark: reload for another
  if (TOUCH) goFullscreen();
  returning = -1;
  fadeEl?.classList.remove('on');
  placeAtStart();
  rideTime = 0;
  stillTime = 0;
  jumpArmed = false;
  mode = 'riding';
  hideVeil();
  if (BENCH) bench = createBench({ renderer, build: 'main build', length: route.length,
    conditionsLabel: `${M.run.name}, sun, good base, people on`, trees, people, tracks });
}
function pause(on) {
  if (on && mode === 'riding') {
    mode = 'paused';
    board.dropJump(); // a jump being loaded: letting go of it during the pause mustn't hop on the way back
    showVeil(M.run.name, runLabel(), TOUCH ? '' : 'Esc to continue · R to start again', TOUCH ? '' : KEYS_HELP, true, true);
  } else if (!on && mode === 'paused') {
    mode = 'riding';
    hideVeil();
  }
}
function finishRide() {
  mode = 'finished';
  finishTimer = 0;
  board.dropJump(); // crossing the line with jump held: no hop as the rider's input ends
  bench?.finish();
}

tracks.setSkis(ride === 'skis');
placeAtStart();
setView(view);
const showIntro = () => BENCH ? showVeil(M.run.name, runLabel(), TOUCH ? BENCH_HINT_TOUCH : BENCH_HINT_KEYS, '', false, false)
  : showVeil(M.run.name, runLabel(), TOUCH ? 'Tap to ride' : 'Press any key or button to ride', KEYS_HELP, false, true);

// ---------- home: the mountain, your two riders standing at the top of the run, pick one, Start ----------
const homeEl = $('home');
let home = null;
let homeTracks = null;
function enterHome() {
  figure('board'); figure('skis'); // both riding there
  if (view === 'fp') rider.setFirstPerson(false);
  camera.fov = HOME_FOV; camera.near = 0.3; camera.updateProjectionMatrix();
  // the stretch they ride: the package's home shot (format 4), else a steep way down the chosen run
  const H = M.home, line = H && resort.pistes.find((p) => p.osm_id === H.osm_way);
  const hRoute = line ? createRoute(line.points) : route;
  const from = line ? H.from_m : Math.min(route.length - 260, route.project(spawn.x, spawn.z).d + 150);
  homeTracks = { board: createTracks({ terrain, look, softAt }), skis: createTracks({ terrain, look, softAt }) };
  for (const k in homeTracks) scene.add(homeTracks[k].object3d);
  home = createHome({ camera, terrain, route: hRoute, from, length: line ? H.length_m : 220, side: line && H.camera_side === 'left' ? -1 : 1,
    physics, figures, tracks: homeTracks, el: homeEl, fadeEl, picked: ride });
  document.title = 'Freshlines';
  document.body.classList.add('home');
  hideVeil();
  homeEl.hidden = false;
  $('start').focus({ preventScroll: true });
}
function leaveHome() {
  if (mode !== 'home') return;
  sound.start();
  const id = home.picked;
  mode = 'intro';
  home.stop();
  for (const k in homeTracks) scene.remove(homeTracks[k].object3d);
  document.body.classList.remove('home');
  homeEl.hidden = true;
  renderer.domElement.style.cursor = '';
  if (id !== ride) setRide(id);
  for (const k in figures) if (figures[k]) figures[k].object3d.visible = k === ride;
  placeAtStart();
  setView(view);
  document.title = `${M.run.name} · ${M.name}`;
  showIntro();
}
for (const b of homeEl.querySelectorAll('[data-ride]')) b.addEventListener('click', (e) => {
  home?.pick(b.dataset.ride);
  if (e.detail > 0) $('start').focus({ preventScroll: true }); // picked with the mouse: Enter still starts
});
$('start').addEventListener('click', () => { if (TOUCH) goFullscreen(); leaveHome(); });
renderer.domElement.addEventListener('pointermove', (e) => {
  if (mode !== 'home' || e.pointerType === 'touch') return;
  const id = home.hit(e.clientX, e.clientY);
  home.hover(id);
  renderer.domElement.style.cursor = id ? 'pointer' : '';
});
renderer.domElement.addEventListener('click', (e) => {
  if (mode !== 'home') return;
  const id = home.hit(e.clientX, e.clientY);
  if (id) home.pick(id);
});

// the loading screen goes once the first screen's figures have their meshes and every shader is compiled
// (no stutter on the first frames); a mesh that fails leaves its code figure, and the game goes on
for (const id in figureLoad) figure(id);
await Promise.all(Object.keys(figureLoad).map((id) => figures[id].ready));
report('shaders', 0);
await renderer.compileAsync(scene, camera).catch((err) => console.warn('shaders: compiled as they come:', err.message));
report('shaders', 1);
if (HOME) enterHome();
else showIntro();
window.__load?.done();
if (AUTOPILOT && !BENCH) startRide();

// ---------- controls outside the board ----------
addEventListener('keydown', (e) => {
  if (e.code === 'Backquote' || e.key === '`' || e.key === 'º') {
    debugEl.style.display = debugEl.style.display === 'block' ? 'none' : 'block';
    return;
  }
  if (e.repeat) return;
  // with the readout up, F falls (to look at a fall whatever the level)
  if (e.code === 'KeyF' && mode === 'riding' && debugEl.style.display === 'block') { board.fall(); return; }
  sound.start();
  // keys on a focused condition choice work the choice (Tab moves between them), not the game
  if (e.target instanceof HTMLButtonElement && condEl.contains(e.target) && /^(Tab|Enter|Space|NumpadEnter)$/.test(e.code)) return;
  if (e.code === 'KeyM') { toggleMute(); return; }
  if (mode === 'home') {
    if (e.code === 'ArrowLeft') home.move(-1);
    else if (e.code === 'ArrowRight') home.move(1);
    else if (/^(Enter|NumpadEnter|Space)$/.test(e.code) && !(e.target instanceof HTMLButtonElement && e.target.dataset.ride)) { e.preventDefault(); leaveHome(); }
    return;
  }
  if (e.code === 'KeyC') { setView(view === 'fp' ? 'chase' : 'fp'); markPicker(); return; }
  if (mode === 'intro') { if (!/^(Shift|Meta|Alt|Control|Tab)/.test(e.code)) startRide(); return; }
  if (mode === 'finished') { if (/^(Enter|NumpadEnter|KeyR)$/.test(e.code) && finishTimer > 0.5) startRide(); return; } // back to the top
  if (e.code === 'Escape') pause(mode === 'riding');
  else if (e.code === 'KeyR') startRide();
});
// ---------- touch screens: tap to start, pause button, Resume / Start again, full screen sideways ----------
function goFullscreen() {
  const el = document.documentElement;
  if (document.fullscreenElement || !el.requestFullscreen) return;
  el.requestFullscreen({ navigationUI: 'hide' })
    .then(() => screen.orientation?.lock?.('landscape'))
    .catch(() => { /* refused (desktop browser, iPhone): play in the page */ });
}
if (TOUCH) {
  veil.addEventListener('click', (e) => {
    if (e.target.closest('button')) return; // the conditions and the pause buttons do their own thing
    if (mode === 'intro') startRide();
    else if (mode === 'finished' && finishTimer > 0.5) startRide();
  });
  $('pausebtn').addEventListener('click', () => pause(true));
  $('viewbtn').addEventListener('click', () => { setView(view === 'fp' ? 'chase' : 'fp'); markPicker(); }); // Behind <-> Eyes
  $('resume').addEventListener('click', () => { goFullscreen(); pause(false); });
  $('restart').addEventListener('click', () => startRide());
  if (nudge) { nudge.textContent = 'Tap here to start again'; nudge.addEventListener('click', () => startRide()); }
  // turned upright while riding: pause (the 'turn sideways' screen covers it until you turn back)
  matchMedia('(orientation: portrait)').addEventListener('change', (e) => { if (e.matches) pause(true); });
}
let padPrev = [];
function pollPadButtons() {
  const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
  const p = pads[0];
  if (!p) return;
  const now = p.buttons.map((b) => b.pressed);
  const pressed = (i) => now[i] && !padPrev[i];
  if (mode === 'home') {
    const ax = p.axes[0] || 0, was = padPrev.axis || 0, dir = ax < -0.6 ? -1 : ax > 0.6 ? 1 : 0;
    if (pressed(14) || (dir < 0 && was >= 0)) home.move(-1);
    if (pressed(15) || (dir > 0 && was <= 0)) home.move(1);
    if (pressed(0) || pressed(9)) leaveHome();
    padPrev = now; padPrev.axis = dir;
    return;
  }
  // any button rides (again), but at the finish only once its screen is up: jump or brake pressed while
  // gliding past the line took you straight back to the top, and the finish screen never showed
  if (mode === 'intro' || mode === 'finished') {
    if ((mode === 'intro' || !veil.classList.contains('hidden')) && now.some((b, i) => b && !padPrev[i])) startRide();
  }
  else if (pressed(9)) pause(mode === 'riding');      // Start
  else if (pressed(3) && mode !== 'paused') startRide(); // Y
  padPrev = now;
}

// ---------- loop ----------
const FIXED = 1 / 60;
const IDLE = { edge: 0, brake: 0, crouch: 0, jump: false, push: 0 };
let acc = 0, last = performance.now(), fpsAvg = 60, dbgTimer = 0;

renderer.setAnimationLoop(() => {
  const now = performance.now();
  const frame = Math.min(0.25, (now - last) / 1000);
  const last0 = last;
  last = now;
  fpsAvg += (1 / Math.max(frame, 1e-3) - fpsAvg) * 0.05;
  pollPadButtons();
  if (bench && mode === 'riding') {
    if (benchN++ % 6 === 0) benchD = route.project(board.state.position.x, board.state.position.z).d;
    bench.update((now - last0) / 1000, benchD, people.stats.drawn);
    if (rideTime > 480 || stillTime > 20) { bench.finish(`Stopped early at ${benchD.toFixed(0)} m of ${route.length.toFixed(0)} m (${rideTime > 480 ? 'took too long' : 'the rider got stuck'}).`); mode = 'finished'; finishTimer = 0; }
  }
  // (the frame's real time, not the clamped one: resolution.js leaves out hitches and hidden tabs by their length)
  if (resolution && mode === 'riding') { const pr = resolution.update((now - last0) / 1000); if (pr) renderer.setPixelRatio(pr); }

  // the player's keys: a fresh sample for every physics step while riding (board.js tells holding an arrow
  // from letting it go by comparing a step's input with the step before: two steps must never share one, as
  // they did below 60 fps); otherwise once a frame, so the key ramps keep easing on the screens
  if (mode !== 'riding' || pilot) input.poll();
  if (mode === 'riding' || mode === 'finished') {
    acc += frame * SIM;
    while (acc >= FIXED) {
      const inp = mode === 'finished' ? { ...IDLE, brake: 0.4 } : (pilot ? pilot.poll(board.state) : input.poll(FIXED));
      if (!jumpArmed) { if (inp.jump) inp.jump = false; else jumpArmed = true; }
      const before = { x: board.state.position.x, z: board.state.position.z };
      // the level: the autopilot and the benchmark never fall, whatever is picked
      const level = pilot || BENCH || mode !== 'riding' ? 'never' : falls;
      board.params.falls = level;
      board.step(FIXED, inp);
      // a tree, a stone, a lift tower or a station (solid at Real and Rare): run into hard, knocked down there,
      // where it was before this step; touched softly, or sliding into it after a fall, pushed round it
      const hit = hits.check(board.state, level);
      if (hit) { if (hit.knock) board.knockDown(before); else board.block(hit.spot, hit.out); }
      if (mode === 'riding') {
        rideTime += FIXED;
        stillTime = board.state.speed < 0.3 && !board.state.airborne ? stillTime + FIXED : 0;
        const p = board.state.position;
        track.add(p.x, p.y, p.z);
        // finished when crossing the finish line (posts + banner); the old circle if a resort has no line
        const line = markers.finishLines?.[M.run.osm_way] ?? markers.finishLine;
        if (line ? crossedLine(before, p, line) : Math.hypot(p.x - finish.x, p.z - finish.z) < finish.radius_m) finishRide();
      }
      acc -= FIXED;
    }
  } else {
    acc = 0;
  }
  // the end of the world: white out, then back at the top of the run
  if (mode === 'riding') {
    const p = board.state.position;
    if (returning < 0 && distanceToEdge(terrain.heightField.far, p.x, p.z) < WORLD_MARGIN) { returning = 0; fadeEl?.classList.add('on'); }
    if (returning >= 0 && (returning += frame) > FADE_S) startRide();
  }
  if (mode === 'finished') {
    finishTimer += frame;
    if (finishTimer > 1.5 && veil.classList.contains('hidden') && !BENCH) {
      showVeil(M.run.name, `${M.run.finish.name || M.name} · ${fmtTime(rideTime)}`, TOUCH ? 'Tap to ride again from the top' : 'Enter or R to ride again from the top', '', true);
    }
  }

  nudge?.classList.toggle('on', mode === 'riding' && stillTime > STUCK_AFTER); // ?: a stale cached page may lack it

  if (mode === 'riding' || mode === 'finished') tracks.update(board.state, frame);
  // sound while riding, and while gliding to a stop past the finish until its screen shows
  const audible = mode === 'riding' || (mode === 'finished' && veil.classList.contains('hidden'));
  sound.setActive(audible && !document.hidden);
  if (audible) {
    const p = board.state.position;
    sound.update(soundMix.update(board.state, frame, { powder: softAt(p.x, p.z) }));
  }
  touch?.setActive(mode === 'riding' && !pilot);
  document.body.classList.toggle('riding', mode === 'riding');
  touch?.update();
  if (mode === 'home') home.update(frame);
  else { rider.place(board.state, frame); if (mode !== 'paused') updateCamera(frame); } // paused: the picture holds still
  markers.update(now / 1000, camera);
  people.update(frame * (mode === 'riding' || mode === 'finished' ? SIM : 1), board.state, camera);
  boulders.update(camera);
  trees.update(camera);
  look.update(camera, frame);
  snowfall.update(camera, now / 1000);
  renderer.render(scene, camera);

  dbgTimer += frame;
  if (debugEl.style.display === 'block' && dbgTimer > 0.2) {
    dbgTimer = 0;
    const s = board.state, i = renderer.info.render;
    const prog = route ? route.project(s.position.x, s.position.z) : null;
    debugEl.textContent =
      `fps ${fpsAvg.toFixed(0)}  px ${renderer.getPixelRatio().toFixed(2)}${PHONE ? ' phone' : ''}  calls ${i.calls}  tris ${(i.triangles / 1e6).toFixed(2)} M  trees ${trees.stats().nearTrees} near  people ${people.stats.people} (${people.stats.drawn} drawn)\n` +
      `speed ${(s.speed * 3.6).toFixed(0)} km/h  edge ${(s.edgeAngle * 57.3).toFixed(0)}°  slip ${(s.slip * 57.3).toFixed(0)}°${s.airborne ? '  air' : ''}${s.pushing ? '  push' : ''}${s.fallen ? '  down' : ''}\n` +
      (s.lastTrick && s.lastTrick.air > 0.25 ? `trick ${trickName(s.lastTrick)}\n` : '') +
      (prog ? `run ${prog.d.toFixed(0)} / ${route.length.toFixed(0)} m  off-line ${prog.offset.toFixed(1)} m\n` : '') +
      `time ${rideTime.toFixed(1)} s  mode ${mode}${pilot ? '  autopilot' : ''}${SIM > 1 ? ` x${SIM}` : ''}\n` +
      `gamepad ${input.connected() ? 'yes' : 'no'}\n` +
      (() => { const a = sound.info(); return `sound ${a.state}${a.muted ? ' muted' : ''}  wind ${a.wind.toFixed(2)}  carve ${a.carve.toFixed(2)}  scrape ${a.scrape.toFixed(2)}  grit ${a.grit.toFixed(2)}  grind ${a.grind.toFixed(2)}`; })();
  }
});

// for console inspection and automated checks
window.__game = {
  get board() { return board; }, get rider() { return rider; }, get ride() { return ride; }, get falls() { return falls; }, setRide, get run() { return M.run; }, setRun, terrain, look, get route() { return route; }, renderer, camera, trees, scene, markers, chase, tracks, firstPerson, setView, sound, soundMix, pisteMap, drawMap, track, boulders, snowfall, people,
  get conditions() { return cond; },
  get view() { return view; },
  get mode() { return mode; }, get home() { return home; }, leaveHome, get rideTime() { return rideTime; }, get fps() { return fpsAvg; },
  get progress() { return route ? route.project(board.state.position.x, board.state.position.z).d : 0; },
};
