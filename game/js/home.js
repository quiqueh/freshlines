// The home screen: your two riders carving down a steep stretch of a run, seen from the side across the
// slope (it falls from the screen's top left to its bottom right), the mountains behind. They ride with
// the game's own physics, each steered along a weaving line of its own; after a stretch the view fades and
// they start again. Pick the snowboarder or the skier (click or tap them or their name, ← → or a gamepad),
// then Start. Resort-agnostic: the stretch comes from the package (resort.json "home", format 4), or from
// the chosen run when it has none.
//
// createHome({ camera, terrain, route, from, length, side, physics, figures, tracks, el, fadeEl, picked })
//   -> { update(dt), pick(id), get picked, move(dir), hit(clientX, clientY) -> id | null, hover(id | null), stop() }
//   route: the run's line (route.js); from, length: the stretch along it (m); side: +1 camera on the right
//   of the way down, -1 on the left; physics: { board, skis } (board.js / skis.js: step, reset, state);
//   figures: { board, skis } (place(state, dt, snap)); tracks: { board, skis } (tracks.js, spray and lines);
//   el: the overlay with a [data-ride] button per rider (moved under them every frame); fadeEl: a white-out
import * as THREE from 'three';
import { createRoute } from './route.js';
import { createAutopilot } from './autopilot.js';

const ORDER = ['board', 'skis'];
const FIXED = 1 / 60;
const LOOP_S = 13;          // s of riding before the view fades and they start again
const FADE_S = 0.9;         // s of white-out (matches #fade's transition)
const CAM_OFF = 18;         // m from their line to the camera, across the slope
const CAM_UP = 1.8;         // m over the snow under the camera
const TILT = 0.08;          // rad the camera looks up from the riders: they ride in the lower part, the sky clear for the name
export const HOME_FOV = 40; // a longer lens than riding: the riders bigger, the mountains looming behind
const LANE = 1.6;             // m either side of the run's line: the picked rider nearer the camera
const AMP = 5, WAVE = 40;   // their weave: m either side of the lane, m for a left and a right turn (in step)
const VCAP = 12;            // m/s (~43 km/h): this face is steep; held here (not braked: that would stop the steering)
const GAP = 3;              // m the picked rider rides ahead; the one too far ahead eases off
const START_V = 9;          // m/s already moving when the loop starts

export function createHome({ camera, terrain, route, from, length, side = 1, physics, figures, tracks, el, fadeEl, picked = 'board' }) {
  let hovered = null, lines = null, pilots = null, t = 0, fading = -1, acc = 0, first = true;
  const buttons = Object.fromEntries(ORDER.map((id) => [id, el.querySelector(`[data-ride="${id}"]`)]));
  const states = Object.fromEntries(ORDER.map((id) => [id, physics[id].state]));

  // the run's direction at d, over ±20 m (OSM lines bend at their points)
  const dirAt = (d) => {
    const a = route.pointAt(Math.max(0, d - 20)), b = route.pointAt(Math.min(route.length, d + 20));
    const L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    return { fx: (b.x - a.x) / L, fz: (b.z - a.z) / L };
  };
  // a weaving line for one rider: its lane across the slope plus an S of turns
  function weave(lane, phase) {
    const pts = [];
    for (let s = from - 30; s <= Math.min(route.length, from + length + 80); s += 3) {
      const c = route.pointAt(s), { fx, fz } = dirAt(s);
      const off = lane + AMP * Math.sin(((s - from) / WAVE) * Math.PI * 2 + phase);
      const x = c.x - fz * off, z = c.z + fx * off;
      pts.push([x, terrain.heightAt(x, z), z]);
    }
    return createRoute(pts);
  }

  function restart() {
    lines = {}; pilots = {};
    for (const id of ORDER) {
      const near = id === picked;
      // the picked rider: nearer the camera, a few metres ahead
      const lane = side * (near ? LANE : -LANE);
      lines[id] = weave(lane, 0); // in step: side by side, never crossing
      pilots[id] = createAutopilot(lines[id], { lookahead: 8, gain: 3, maxSpeed: 99 });
      const d0 = 30 + (near ? GAP : 0); // metres along the weave (it starts 30 m before the stretch)
      const p = lines[id].pointAt(d0), q = lines[id].pointAt(d0 + 4);
      const heading = Math.atan2(q.x - p.x, -(q.z - p.z));
      physics[id].reset({ x: p.x, z: p.z, heading_deg: heading * 180 / Math.PI });
      const s = physics[id].state;
      s.velocity.x = Math.sin(heading) * START_V; s.velocity.z = -Math.cos(heading) * START_V; s.speed = START_V;
      tracks[id].reset();
    }
    // a quarter second of riding before anyone sees it: the figures' poses settle (they start from rest)
    for (let i = 0; i < 15; i++) {
      for (const id of ORDER) { physics[id].step(FIXED, pilots[id].poll(states[id])); figures[id].place(states[id], FIXED, i === 0); }
    }
    for (const id of ORDER) tracks[id].reset();
    t = 0; acc = 0; first = true;
  }
  for (const id of ORDER) tracks[id].setSkis?.(id === 'skis');
  restart();

  // the camera: beside them across the slope, keeping pace (eased), looking a little ahead and down
  const camPos = new THREE.Vector3(), look = new THREE.Vector3(), lookSm = new THREE.Vector3(), v = new THREE.Vector3();
  let camD = null;
  function placeCamera(dt, snap) {
    const dm = (route.project(states.board.position.x, states.board.position.z).d + route.project(states.skis.position.x, states.skis.position.z).d) / 2;
    camD = snap || camD === null ? dm : camD + (dm - camD) * (1 - Math.exp(-dt * 4));
    const c = route.pointAt(camD), { fx, fz } = dirAt(camD);
    const cx = c.x - fz * CAM_OFF * side, cz = c.z + fx * CAM_OFF * side;
    const want = v.set(cx, terrain.heightAt(cx, cz) + CAM_UP, cz);
    // aim between the riders (a metre up), then tilt up: they stay at the same height on screen
    const lk = look.set((states.board.position.x + states.skis.position.x) / 2, (states.board.position.y + states.skis.position.y) / 2 + 1,
      (states.board.position.z + states.skis.position.z) / 2);
    if (snap) { camPos.copy(want); lookSm.copy(lk); } else {
      camPos.lerp(want, 1 - Math.exp(-dt * 3));
      lookSm.lerp(lk, 1 - Math.exp(-dt * 3));
    }
    camera.position.copy(camPos);
    camera.lookAt(lookSm);
    camera.rotateX(innerHeight < 500 ? TILT * 0.4 : TILT); // a short screen (phone sideways): the riders a little higher, clear of the credits
    camera.updateMatrixWorld();
  }

  function update(dt) {
    const frame = Math.min(Math.max(dt, 1e-3), 0.1);
    t += frame;
    // ride: fixed physics steps, each rider steered along its weave
    acc += frame;
    while (acc >= FIXED) {
      // keep them together (a board and skis don't run at the same pace)
      const dd = Object.fromEntries(ORDER.map((id) => [id, route.project(states[id].position.x, states[id].position.z).d]));
      const other = picked === 'board' ? 'skis' : 'board';
      const lead = dd[picked] - dd[other] - GAP; // + the picked one is too far ahead, - the other is
      for (const id of ORDER) {
        const s = states[id];
        physics[id].step(FIXED, pilots[id].poll(s));
        // speed held at the cap, a little less for the one too far ahead
        const ahead = id === picked ? lead : -lead;
        const cap = VCAP - Math.min(2, Math.max(0, ahead - 1) * 0.3);
        if (s.speed > cap) { const k = cap / s.speed; s.velocity.x *= k; s.velocity.y *= k; s.velocity.z *= k; s.speed = cap; }
      }
      acc -= FIXED;
    }
    for (const id of ORDER) {
      tracks[id].update(states[id], frame);
      figures[id].object3d.visible = true;
      figures[id].place(states[id], frame, false);
    }
    placeCamera(frame, first);
    first = false;
    // the loop: fade out, start again under the white, fade back in
    const past = Math.min(...ORDER.map((id) => route.project(states[id].position.x, states[id].position.z).d)) > from + length;
    if (fading < 0 && (t > LOOP_S || past)) { fading = 0; fadeEl?.classList.add('on'); }
    if (fading >= 0 && (fading += frame) > FADE_S) {
      fading = -1;
      restart();
      update(FIXED); // a real step: poses divide by the frame time
      fadeEl?.classList.remove('on');
      return;
    }
    // the names under their feet
    for (const id of ORDER) {
      const s = states[id], b = buttons[id];
      if (!b) continue;
      v.set(s.position.x, s.position.y - 0.15, s.position.z).project(camera);
      b.style.transform = `translate(-50%, 0) translate(${((v.x + 1) / 2 * innerWidth).toFixed(1)}px, ${((1 - v.y) / 2 * innerHeight).toFixed(1)}px)`;
      b.setAttribute('aria-checked', String(id === picked));
    }
  }

  // which rider is under the pointer: a box round each figure on screen (feet to a little over the head)
  function hit(px, py) {
    let best = null, bd = Infinity;
    for (const id of ORDER) {
      const s = states[id];
      const foot = v.set(s.position.x, s.position.y, s.position.z).project(camera).clone();
      const head = v.set(s.position.x, s.position.y + 1.9, s.position.z).project(camera);
      const fx = (foot.x + 1) / 2 * innerWidth, fy = (1 - foot.y) / 2 * innerHeight, hy = (1 - head.y) / 2 * innerHeight;
      const w = Math.max(44, (fy - hy) * 0.6);
      if (px > fx - w && px < fx + w && py > hy - 10 && py < fy + 16) {
        const d = Math.abs(px - fx);
        if (d < bd) { bd = d; best = id; }
      }
    }
    return best;
  }

  function stop() {
    fadeEl?.classList.remove('on');
    for (const id of ORDER) { tracks[id].reset(); tracks[id].object3d.visible = false; }
  }

  return {
    update,
    hit,
    stop,
    hover(id) { hovered = id; },
    pick(id) { if (ORDER.includes(id)) picked = id; },
    move(dir) { picked = ORDER[Math.max(0, Math.min(ORDER.length - 1, ORDER.indexOf(picked) + dir))]; },
    get picked() { return picked; },
    get hovered() { return hovered; },
  };
}
