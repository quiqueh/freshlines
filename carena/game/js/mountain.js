// The mountain (mountain.html): down from the top of Puigpedrós, an arcade ride made of Freshlines' pieces. tasks/plan-puigpedros.md.
//
// It opens at the top with the menu beside the rider (menu.js, mountain-choices.js), snowboarder or skier; Start and you go. At the bottom the picture fades
// to white and you are at the top again, already gliding. R, gamepad Y or the button in the corner: back up at any moment.
// Esc, gamepad Start or the other button: the menu, the ride held meanwhile. C, or the eye on a phone: from behind, or through the rider's eyes (eyes.js). M: sound off.
// Rocks are solid: run into one and you're down, and up again by yourself. Nothing else makes you fall.
// Touch screens (or ?touch): Freshlines' thumb controls while riding (touch.js), the menu and the top as buttons in the corner, full screen
// in landscape (upright: 'turn your phone sideways'). Phones (touch screens, or ?phone; ?phone=0 off): Freshlines' phone mode, drawn straight
// to the screen, at a size that follows the frame rate, smaller shadows, a smaller snow cloud. ?fps the readout from the start.
// The ground is a package like the resorts' (resorts/puigpedros/, made by pipeline/build_puigpedros.py).
// Debug: ?autopilot rides it by itself, one way after another (?autopilot=ridge|drop|chute: always that one); ` the readout;
// ?grabs=0 no grabs (Shift in the air); ?nose=0 no turns on the nose or tail (riding: ↑ held, ← or → tapped); ?speed=0 one speed all the way down, as before (board.js GROW_PARAMS, tasks/plan-speed.md);
// ?fall=0 the snowboarder falls stiff, as before fall-body.js; ?from=<m> starts that far down; ?hour=<h> the sun at another hour; ?weather=sun|overcast|snowing|fog|night (mountain-weather.js; by night no birds or animals); ?view=eyes through the rider's eyes; ?bow=0 through them the snow doesn't open at the board's nose, as before; ?give=0 the camera from before, ?late=0 Freshlines' one;
// ?animals=0 no birds or animals; ?animals=choughs|vulture|isards|hare|fox|ptarmigan|trencalos that one in every run, several with commas in turn (tasks/plan-animals.md); ?trees=0 no trees; ?plume=0 the small snow cloud from before; ?soft=0 the riders' clothes under cloud as before (cloud-light.js); ?pose=0 the riders move as before (tasks/plan-rider-real.md, plan-skier.md); ?fast=0 Freshlines' speed; ?smear=0 no smear at the edges of the picture; ?rush=0 over 75 km/h it looks no faster, as before; ?menu=0 no menu, any key and you go; ?powder=0|2.5|5|8 (cm), and the menu's others by their names (mountain-choices.js), for this visit.
import { FEATURES } from './features.js';
import './gully-settings.js'; // before the pieces that read the features
import * as THREE from 'three';
import { loadResort, createTerrain } from './terrain.js';
import { createLook } from './look.js';
import { createBoard, JUMP_PARAMS, LEAN_PARAMS, LEGS_PARAMS, ARCADE_PARAMS, GROW_PARAMS } from './board.js';
import { createSkis, CARVE_PARAMS } from './skis.js';
import { createInput } from './input.js';
import { createTouch } from './touch.js';
import { createResolution } from './resolution.js';
import { createRider, createHandCam } from './rider.js';
import { createEyes } from './eyes.js';
import { createCarenaSkier } from './carena-skier.js';
import { fetchRider, wearRider } from './carena-rider.js';
import { wearBoard, BOARD, width, lift } from './carena-gear.js';
import { createEyesSnow } from './eyes-snow.js';
import { createWind } from './cloth-wind.js';
import { createCloudLight } from './cloud-light.js';
import { LIVE, RUSH } from './chase-hand.js';
import { createRoute, spawnOnRoute } from './route.js';
import { createFinish } from './finish.js';
import { createTracks } from './tracks.js';
import { makeNoiseField } from './noise.js';
import { createSurface } from './surface.js';
import { createCrags, loadStone } from './crags.js';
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
import { createPace } from './fall-body.js';
import { createMenu } from './menu.js';
import { createMoves } from './moves.js';
import { movesOf } from './mountain-moves.js';
import { SKIES } from './mountain-weather.js';
import { createFlakes } from './flakes.js';
import { createAir } from './snow-air.js';
import { createSnowRush } from './snow-rush.js';
import { CHOICES, readChoices, powderOf, powderLook, fallsOf } from './mountain-choices.js';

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
const FAST = params.get('rush') !== '0'; // over 75 km/h more of everything that shows the speed (tasks/plan-speed.md, step 2)
const film = PHONE ? null : createFinish(renderer, { smear: STILL || params.get('smear') === '0' ? 0 : 1 / 36, rush: FAST });
const scene = new THREE.Scene();
const NEAR = 0.5, camera = new THREE.PerspectiveCamera(60, 1, NEAR, 60000);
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
// the rocks' stone (?stone=0: the rock as it was)
const [stone, resort, course] = await Promise.all([params.get('stone') === '0' ? null : loadStone().catch((err) => { console.warn('the rocks as before:', err.message ?? 'their stone did not load'); return null; }), loadResort(PACKAGE), fetch(new URL(`${PACKAGE}course.json`, document.baseURI)).then((r) => { if (!r.ok) throw new Error(`course.json: HTTP ${r.status}`); return r.json(); })]);
const run = resort.manifest.run;
const hour = +params.get('hour') || 15;
const date = zonedTime(2026, 12, 20, Math.floor(hour), Math.round(hour % 1 * 60), resort.manifest.timezone); // midwinter, low: the sun ahead of you and to the right
const look = createLook({ renderer, scene, resort, date, shadowMapSize: PHONE ? 2048 : undefined, nearShadow: FEATURES.near, relief: FEATURES.surface, haze: true, granite: true, stone, lake: course.lake });
const cloudLight = params.get('soft') === '0' ? null : createCloudLight(THREE, look); // (a grey day's light on the riders)
if (cloudLight) { const snow = look.snowMaterial; look.snowMaterial = (...a) => cloudLight.snow(snow(...a)); }
const MIST_TOP = 1880, MIST = { base: 900, top: MIST_TOP, fringe: 110, density: 3 / 240, sea: true };
const RISE = [1900, 2540, 40]; // the sea of mist comes up to meet you: m down the line, from, till, how far (m)
const terrain = createTerrain(resort, look, { under: MIST_TOP - 260, thin: 190 }); // (what lies that deep in it can't be seen)
scene.add(terrain.object3d);
camera.far = terrain.horizonDistance;
camera.updateProjectionMatrix();
const cond = conditions({ weather: 'sun', depth: 'deep' });
// clear on top; the valleys lie under a sea of mist, with the Cadí and La Molina's mountains standing out of it
const filmOfDay = film && { ...film.film };
const flakes = createFlakes({ look, renderer, few: PHONE }), air = createAir({ way: look.terrainUniforms.uWindDir.value.toArray() });
scene.add(flakes.object3d);
const rushing = FAST && !STILL ? createSnowRush({ look, renderer, few: PHONE }) : null; // loose snow streaming past at full speed (none for who asks for less motion)
if (rushing) scene.add(rushing.object3d);
// the sky the menu says, at any moment (mountain-weather.js)
let sky = null;
function setSky() {
  sky = SKIES[chosen.weather];
  MIST.top = MIST_TOP; // (the light is always made for the mist as it lies at the top; mistFor raises it again)
  look.setWeather({ ...sky.sky, layer: MIST });
  look.terrainUniforms.uSnowWarm.value.set(...sky.snowWarm);
  look.terrainUniforms.uSnowCool.value.set(...sky.snowCool);
  look.terrainUniforms.uSnowBounce?.value.multiplyScalar(1.5); // (snow and a white sea of mist all round: the shade is blue, not black)
  cloudLight?.set(sky.soft);
  flakes.setRate(sky.flakes);
  rushing?.setTint(sky.loose);
  if (film) Object.assign(film.film, filmOfDay, sky.film);
  document.documentElement.classList.toggle('night', chosen.weather === 'night'); // (the menu and the fades: light on dark)
}
setSky();
look.terrainUniforms.uCalm.value = 0.75;
look.terrainUniforms.uFresh.value = cond.fresh;
const noise = makeNoiseField(256, 32);
const crags = createCrags({ rocks: course.rocks, look, terrain, stone, snow: params.get('caps') !== '0' });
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
  crags.setSnow(p.rocks);
}
setPowder(powderOf(chosen));
const tracks = createTracks({ terrain, look, softAt, few: PHONE, powder, plume: params.get('plume') !== '0' });
scene.add(tracks.object3d);

// ---------- the ride ----------
const route = createRoute(run.points);
const spawn = spawnOnRoute(route, TOP, 25);
const surfaceUnder = createSurface({ maskAt: terrain.maskAt, exposureAt: terrain.exposureAt, normalAt: terrain.normalAt, noise, snowDepth: () => cond.snowDepth, wholeMask: true });
const surfaceAt = (x, z) => { const s = surfaceUnder(x, z); s.soft = softAt(x, z); s.deep = cond.deep; return s; };
// snowboard or skis: the same quick ride for both, each with its own figure
const HOW = { ...(params.get('fast') === '0' ? {} : { ...ARCADE_PARAMS, ...(params.get('speed') === '0' ? {} : GROW_PARAMS) }), falls: 'never', fallMax: 2.4, ...(params.get('tricks') === '0' ? { wholeTricks: 0 } : {}) }, gravity = params.get('fast') === '0' ? undefined : ARCADE_PARAMS.g;
const boards = { board: createBoard({ terrain, start: spawn, surfaceAt, params: { ...JUMP_PARAMS, ...LEAN_PARAMS, ...LEGS_PARAMS, ...HOW, grabs: params.get('grabs') === '0' ? 0 : 1, butters: params.get('nose') === '0' ? 0 : 1 } }), skis: createSkis({ terrain, start: spawn, surfaceAt, params: { ...JUMP_PARAMS, ...CARVE_PARAMS, ...HOW, ploughSpeed: 0, grabs: params.get('grabs') === '0' ? 0 : 2, butters: params.get('nose') === '0' ? 0 : 1 } }) }; // (no snowplough: the stop holds him on the steep parts too)
const rides = Object.fromEntries(Object.entries(boards).map(([k, board]) => [k, createCragRide({ board, hits, terrain, route, trees: trees && createTreePush(trees.trees, terrain) })]));
// what knocks you down (the menu's Falls), for both at once, also in the middle of a ride
function setFalls() { const { landings, woods } = fallsOf(chosen); for (const k in rides) { boards[k].params.falls = landings; rides[k].woods = woods; } }
setFalls();
const input = createInput();
input.setFine(true);
const touch = TOUCH ? createTouch() : null;
if (touch) input.add(touch);
const SCULPTED = params.get('sculpt') !== '0', his = SCULPTED ? fetchRider() : null; // the sculpted snowboarder; ?sculpt=0 the one before him, in his sewn clothes
const figures = { board: createRider(look, { gravity, powder, ground: params.get('pose') === '0' ? null : terrain.heightAt, clothes: !SCULPTED && params.get('clothes') !== '0' }), skis: null };
scene.add(figures.board.object3d);
const wind = params.get('wind') === '0' ? null : createWind(THREE, { rush: FAST }); // in the clothes of whoever rides
const boardReady = wearBoard(figures.board, look).then(() => (SCULPTED ? wearRider(figures.board, look, his, wind) : null)); // the mountain's own snowboard, bindings and boots, then him over them
if (wind) figures.board.ready.then(() => { const worn = figures.board.figure?.worn || {}; if (worn.jacket) { wind.wear(worn.jacket, 0); wind.wear(worn.trousers, 1); } });
if (cloudLight) boardReady.then(() => cloudLight.wear(figures.board, { under: [[-0.75, 0], [0, 0.75]].map(([from, to]) => ({ of: figures.board.object3d, from, to, r: 0.1 })) }));
// (the skier is fetched the first time he's picked)
function figure(id) {
  if (!figures[id]) {
    const one = figures[id] = createCarenaSkier(look, { gravity, powder, carve: params.get('pose') !== '0', ground: terrain.heightAt, wind });
    one.object3d.visible = false; scene.add(one.object3d);
    one.ready.then(() => cloudLight?.wear(one, { under: one.skis.map((of) => ({ of, from: -0.85, to: 0.75, r: 0.055 })), folds: 2.4 }), () => {});
    one.ready.then(() => weigh(id), () => {});
    one.ready.catch(() => { scene.remove(one.object3d); figures[id] = null; }); // (picked again, he's fetched again)
  }
  return figures[id];
}
// whoever falls: a body with weight (fall-body.js), clods of snow where he strikes it, and a moment of slow motion. ?fall=0: stiff, as before
const falls = params.get('fall') === '0' ? null : { pace: createPace({ slow: STILL ? 1 : undefined }), clods: createHoofSnow({ terrain, look, soft: softAt, most: 4000 }), get body() { return ride.tumble?.body; } };
const woods = trees && createTreePush(trees.trees, terrain), branches = woods?.around;
function weigh(id) { if (falls) rides[id].tumble = figures[id].weigh({ ground: terrain.heightAt, normal: terrain.normalAt, rocks: branches ? (x, z) => [...hits.around(x, z), ...branches(x, z)] : hits.around, seed: 1 + Math.floor(Math.random() * 1e6) }); }
if (falls) {
  scene.add(falls.clods.object3d);
  figures.board.ready.then(() => weigh('board'));
}
let on = 'board', board = boards.board, ride = rides.board, rider = figures.board; // who is riding
function putOn(id) {
  on = id; board = boards[id]; ride = rides[id]; rider = figures[id];
  for (const k in figures) if (figures[k]) figures[k].object3d.visible = k === id;
  tracks.setSkis(id === 'skis', figures.skis?.ride.trace);
  setView();
}
if (chosen.ride !== on) figure(chosen.ride);
const chase = createHandCam(camera, terrain.heightAt, { ...(FEATURES.late && params.get('give') !== '0' ? LIVE : {}), rush: FAST ? RUSH : null, room: 1.03, fit: true });
// the menu's View: from behind, or through the rider's eyes
const crumbs = createHoofSnow({ terrain, look, soft: softAt, most: 4500, close: true }); // (what flies off the board, close to his eyes)
crumbs.object3d.material.polygonOffset = true; scene.add(crumbs.object3d);
const eyes = createEyes(camera, { heightAt: terrain.heightAt, calm: STILL, rush: FAST, snow: params.get('bow') === '0' ? null : createEyesSnow({ ground: terrain.heightAt, softAt, tracks, crumbs, long: [BOARD.foot, BOARD.length - BOARD.foot], outline: (s) => ({ half: width(BOARD, s) / 2, up: lift(BOARD, s) - BOARD.mid }) }) });
let through = false;
function aim(dt, snap = false) { if (through) eyes.update(board.state, dt, rider, snap); else chase.update(board.state, dt, snap); }
function setView() {
  for (const k in figures) if (figures[k]?.figure) eyes.on(figures[k], false);
  through = chosen.view === 'eyes';
  film?.own(through ? 1.3 : 0);
  if (through) eyes.on(rider, true); else { camera.near = NEAR; camera.updateProjectionMatrix(); }
  aim(0, true);
}
const pilots = AUTOPILOT ? course.ways.filter((w, i, all) => !all.some((o) => o.name === params.get('autopilot')) || w.name === params.get('autopilot')).map((w) => createGullyPilot(route, { every: course.every, aim: w.aim }, { care: 1 })) : null;
// birds, and now and then animals on the snow: seldom the same ones, and they never touch you (wildlife.js). None by night
const ANIMALS = params.get('animals'), ON_SNOW = ['isard', 'hare', 'fox', 'ptarmigan']; // (whose feet, or wings, throw up snow)
const wild = ANIMALS === '0' || !course.wildlife ? null : await (async () => {
  const kinds = await loadAnimals().catch((err) => { console.warn('no birds:', err.message); return null; });
  if (!kinds) return null;
  const tops = trees && createTreePush(trees.trees, terrain), T = trees?.trees;
  const tree = (x, z) => { let y = -Infinity; if (tops) for (const i of tops.near(x, z)) if (Math.hypot(T.x[i] - x, T.z[i] - z) < 0.5 * T.width[i] + 0.4) y = Math.max(y, T.y[i] + T.height[i]); return y; };
  const life = createWildlife({ places: course.wildlife, route, ground: terrain.heightAt, rock: hits.at, tree, joints: Object.fromEntries(Object.entries(kinds).map(([k, a]) => [k, a.joints])), seed: +params.get('seed') || Math.floor(Math.random() * 2 ** 31), only: ANIMALS || null });
  const herds = Object.fromEntries(Object.keys(life.groups).map((k) => [k, createHerd(kinds[k], look, ON_SNOW.includes(k) ? { roughness: 0.92, through: k === 'ptarmigan' ? 0.05 : 0 } : {})])), kicked = createHoofSnow({ terrain, look, soft: softAt });
  const all = new THREE.Group();
  for (const h of [...Object.values(herds), kicked]) all.add(h.object3d);
  scene.add(all);
  const eye = { x: 0, y: 0, z: 0, look: new THREE.Vector3() };
  return { life, herds, kicked, all, begin: () => { all.visible = sky.animals; kicked.reset(); return life.begin(); }, update(dt) {
    if (!all.visible) return;
    eye.x = camera.position.x; eye.y = camera.position.y; eye.z = camera.position.z; camera.getWorldDirection(eye.look); eye.across = Math.tan(camera.fov * Math.PI / 360) * camera.aspect;
    life.update(dt, board.state, eye);
    for (const k in herds) { const h = herds[k], all = life.groups[k]; all.forEach((b, i) => b.bones(h.bones, i * h.size)); h.count = all.length; h.send(); }
    for (const k of ON_SNOW) for (const b of life.groups[k]) { for (const f of b.falls) kicked.kick(f); b.falls.length = 0; }
    kicked.update(dt);
  } };
})();
const lap = createLap({ finish: course.finish, route, ground: (x, z) => distanceToEdge(terrain.heightField.near, x, z), aside: 210, behind: 30, fade: FADE_S });

const soundMix = createSoundMix({ lifts: resort.lifts, jumpSound: true, crunchy: true });
const sound = createSound({ crunchy: true });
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
  falls?.clods.reset(); falls?.pace.reset();
  soundMix.reset(board.state);
  mistFor(Infinity);
  rider.place(board.state, 0, true);
  wind?.update(board.state, rider.figure, 0, true);
  aim(0, true);
  wild?.begin();
}
// the further down, the higher the mist stands: the last jump goes into it
let mistAt = 0;
function mistFor(dt) {
  const p = board.state.position, k = Math.min(1, Math.max(0, (route.project(p.x, p.z).d - RISE[0]) / (RISE[1] - RISE[0]))), to = k * k * (3 - 2 * k);
  mistAt = dt === Infinity ? to : mistAt + (to - mistAt) * Math.min(1, dt / 0.8);
  look.atmosphereUniforms.uCloudLayer.value.y = MIST.top = MIST_TOP + RISE[2] * mistAt;
}
// falling snow: in a thick spell you see less far, in a thin one further
const him = { at: new THREE.Vector3(), v: null };
function fall(dt) {
  air.update(dt);
  look.atmosphereUniforms.uFogDensity.value = sky.sky.fog * (0.78 + 0.44 * air.spell);
  him.at.copy(rider.object3d.position).y += 0.9; him.v = board.state.velocity;
  flakes.update(camera, air, dt, him);
}
const streams = rushing && ((dt) => { if (!sky.flakes) air.update(dt); rushing.update(camera, air, dt, board.state.speed, terrain); }); // (in a snowfall `fall` moves the air)
// ---------- the menu ----------
const menu = createMenu({
  title: 'Carena', logo: 'assets/carena.svg', place: resort.manifest.name, flag: { src: `${PACKAGE}flag.svg`, alt: 'Catalan flag' }, choices: CHOICES, chosen,
  moves: createMoves(() => movesOf(chosen.ride, TOUCH), TOUCH),
  onPick(id, option) {
    choose(id, option);
    if (id === 'powder') { setPowder(powderOf(chosen)); if (!going) tracks.reset(); }
    if (id === 'ride') changeRide();
    if (id === 'weather') changeSky();
    if (id === 'view') setView();
    if (id === 'falls') setFalls();
  },
  async onStart() { if (TOUCH) goFullscreen(); sound.start(); if (coming) await coming; if (!menu.isOpen) return; closeMenu(); go(); },
  onAgain() { if (TOUCH) goFullscreen(); sound.start(); closeMenu(); lap.leave(); },
});
function choose(id, option) { chosen[id] = option; try { localStorage.setItem(CHOSEN, JSON.stringify(chosen)); } catch { /* fine */ } }
// C, or the eye on a phone: the menu's View, without the menu
function switchView() { choose('view', through ? 'behind' : 'eyes'); menu.set('view', chosen.view); setView(); }
// another sky, also in the middle of a ride. By night the birds and animals go at once; they are back the next time you stand at the top
function changeSky() {
  const had = sky.animals;
  setSky();
  tracks.relight(board.state);
  if (!wild || had === sky.animals) return;
  if (going) wild.all.visible = false; else wild.begin();
}
// snowboard <-> skis: the other one stands at the top, ready to go; out of the middle of a ride the picture goes white first
let coming = null; // (until the one you picked is there)
function changeRide() {
  coming ??= (async () => {
    menu.says('Loading'); sayEl.classList.remove('on'); await null;
    while (chosen.ride !== on) { // (you may pick back meanwhile)
      const id = chosen.ride, white = going && new Promise((done) => { fadeEl.classList.add('on'); setTimeout(done, FADE_S * 1000); });
      try {
        const one = figure(id);
        await Promise.all([one.ready.then(() => shaders(one.object3d)), white]);
        if (chosen.ride !== id) continue;
        putOn(id);
        going = false; acc = 0;
        toTheTop();
      } catch (err) { noSkier(err); }
    }
    fadeEl.classList.remove('on');
    menu.says(going ? 'Resume' : 'Start');
    coming = null;
  })();
}
function noSkier(err) {
  console.warn('no skier:', err.message);
  menu.set('ride', chosen.ride = on);
  sayEl.textContent = 'The skier did not load. Pick Skis to try again.';
  sayEl.classList.add('on');
}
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
  if (e.code === 'Escape') { if (!going || coming) return; if (menu.isOpen) closeMenu(); else openMenu(); return; }
  sound.start();
  if (e.code === 'KeyM') { sound.setMuted(!sound.muted); try { localStorage.setItem(MUTED, sound.muted ? '1' : '0'); } catch { /* fine */ } return; }
  if (e.code === 'KeyC') { switchView(); return; }
  if (menu.isOpen) { if (menu.key(e)) e.preventDefault(); return; }
  if ((e.target === topEl || e.target === menuEl) && /^(Enter|Space|NumpadEnter)$/.test(e.code)) return; // the button does its own thing
  if (e.code === 'KeyR' && going) lap.leave(); else go();
});
renderer.domElement.addEventListener('pointerdown', () => { if (menu.isOpen) return; sound.start(); go(); });
topEl.addEventListener('click', (e) => { sound.start(); if (going) lap.leave(); else go(); if (e.detail > 0) topEl.blur(); });
menuEl.addEventListener('click', (e) => { if (going) openMenu(); if (e.detail > 0) menuEl.blur(); });
$('view').addEventListener('click', () => { sound.start(); switchView(); });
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
    if (fresh(0)) menu.press(); else if (going && !coming && (fresh(1) || fresh(9))) closeMenu();
  } else if (going && fresh(9)) openMenu();
  else if (!going) { if (now.some((b, i) => fresh(i)) || Math.hypot(pad.axes[0] || 0, pad.axes[1] || 0) > 0.5) go(); } else if (fresh(3)) lap.leave();
  padWas = now;
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) return; sound.setActive(false); if (TOUCH) wait(); });

// ---------- ready ----------
// compileAsync only asks whether the shaders are ready; now and then the browser hadn't even started on them, and it asked forever: so tell it to start, and never wait long
function shaders(what) {
  const made = renderer.compileAsync(what, camera, scene).catch((err) => console.warn('shaders: compiled as they come:', err.message));
  renderer.getContext().flush();
  return Promise.race([made, new Promise((go) => setTimeout(go, 6000))]);
}
let missed = null;
if (chosen.ride !== on) await figure(chosen.ride).ready.then(() => putOn(chosen.ride), (err) => { missed = err; });
await Promise.all([rider.ready, boardReady]);
toTheTop();
setView();
look.update(camera, 0);
await shaders(scene);
window.__load.done();
fadeEl.classList.remove('on');
if (AUTOPILOT) go();
else if (params.get('menu') === '0') sayEl.textContent = TOUCH ? 'Touch to ride' : '← → to steer, ↓ to brake, space to jump. Any key to go.';
else { sayEl.classList.remove('on'); openMenu(); shift = 1; makeRoom(); }
if (missed) noSkier(missed);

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
  const pace = falls && riding ? falls.pace.update(frame, !!falls.body?.on) : 1, dt = frame * pace; // (dt: how much time goes by in the world)
  if (going && !held) {
    acc += frame;
    while (acc >= FIXED) {
      acc -= FIXED;
      const inp = pilots ? pilots[laps % pilots.length].poll(board.state) : input.poll(FIXED); // a fresh sample for every step (app.js says why)
      if (!jumpArmed) { if (inp.jump) inp.jump = false; else jumpArmed = true; }
      ride.step(FIXED * pace, inp);
      const where = lap.update(FIXED, board.state.position);
      if (where === 'fade') fadeEl.classList.add('on');
      if (where === 'top') { laps++; toTheTop(); roll(); fadeEl.classList.remove('on'); acc = 0; }
    }
    tracks.update(board.state, dt);
    if (falls?.body) { for (const p of falls.body.puffs) falls.clods.kick(woods ? { ...p, sun: woods.sun(p.x, p.y, p.z, look.sunDirection) } : p); falls.body.puffs.length = 0; falls.clods.update(dt); }
    sound.setActive(!document.hidden);
    const p = board.state.position;
    sound.update(soundMix.update(board.state, frame, { powder: softAt(p.x, p.z) }));
  } else { input.poll(); if (!going) tracks.update(board.state, frame); } // (waiting at the top he stands in his own groove)
  if (!held) { rider.place(board.state, dt); wind?.update(board.state, rider.figure, dt); aim(dt); }
  const room = menu.isOpen ? 1 : 0;
  if (shift !== room) { shift = STILL || Math.abs(room - shift) < 1e-3 ? room : shift + (room - shift) * (1 - Math.exp(-4.5 * frame)); makeRoom(); }
  trees?.update(camera);
  if (!held) wild?.update(dt);
  mistFor(dt);
  look.update(camera, dt);
  cloudLight?.update(rider, rider.object3d.visible);
  if (sky.flakes) fall(held ? 0 : dt);
  streams?.(held ? 0 : dt);
  if (film) { if (through) film.still.set(0, 0, 0); else film.still.copy(rider.object3d.position).y += 0.9; film.render(scene, camera, frame, look.sunShare); } else renderer.render(scene, camera);

  dbgTimer += frame;
  if (debugEl.style.display === 'block' && dbgTimer > 0.2) {
    dbgTimer = 0;
    const s = board.state, i = renderer.info.render;
    debugEl.textContent = `fps ${fps.toFixed(0)}  px ${renderer.getPixelRatio().toFixed(2)}${PHONE ? ' phone' : ''}  calls ${i.calls}  tris ${(i.triangles / 1e6).toFixed(2)} M\nspeed ${(s.speed * 3.6).toFixed(0)} km/h${s.pace ? ` (pace ${(s.pace * 3.6).toFixed(0)})` : ''}${s.airborne ? '  air' : ''}  down ${lap.at.d.toFixed(0)} / ${course.finish} m  aside ${lap.at.offset.toFixed(0)} m  lap ${laps + 1}`;
  }
});

// for the console and automated checks
window.__game = { rushing, streams, eyes, aim, setView, get through() { return through; }, falls, get sky() { return sky; }, cloudLight, flakes, air, fall, menu, chosen, film, chase, crags, trees, wild, mistFor, hits, get board() { return board; }, rider: figures.board, wind, get skier() { return figures.skis; }, get on() { return on; }, terrain, look, route, course, renderer, camera, scene, tracks, lap, conditions: cond, toTheTop, go, get laps() { return laps; }, get ride() { return ride; }, get going() { return going; }, get fps() { return fps; } };
