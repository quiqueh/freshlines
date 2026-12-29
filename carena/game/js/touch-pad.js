// The phone's thumb controls as plain logic (no DOM): touches in, rider input out. Pure JS, Node-tested;
// touch.js draws it and feeds it pointer events. Screen pixels, landscape.
//
// Left half: a floating stick. Put the thumb down anywhere there; sliding left/right from that spot
// carves (further = harder edge, like a gamepad stick), sliding up pushes (skating on the flats); in the air
// the same slide spins (sideways) and flips (up = forward, down = back). The
// spot follows the thumb if it slides past full reach, so turning back is never a long way.
// Right side: three round buttons: jump (big), brake and crouch (held, eased in like the keys).
//
// createTouchPad() -> {
//   resize(w, h)                      layout for this screen (call before use and on every resize)
//   layout() -> { reach, stickHome: {x, y}, buttons: [{ id, x, y, r }] }   for drawing
//   down(id, x, y), move(id, x, y), up(id)   pointer events (id: pointerId)
//   poll(dt) -> { edge -1..1 (+ toeside = right), brake 0..1, crouch 0..1, jump bool, push 0|1,
//                 flip -1..1 (+ = thumb up), grab bool (the crouch button, as pressed),
//                 way 'side' | 'up' | 'down' | null (the thumb held far over: which grab),
//                 butter bool (the crouch button with the thumb up: a turn on the nose), side -1..1 (edge again) }
//   view() -> { stick: null | { ax, ay, x, y }, pressed: Set of button ids }   for drawing
//   reset()                           let go of everything (pause, lost focus)
// }

import { wayOf } from './input.js';

const DEADZONE = 0.08;        // of reach: a resting thumb doesn't edge
const FLIP_DEADZONE = 0.3;   // of reach, up or down: a carving thumb drifting a little doesn't flip you
const PUSH_AT = 0.55;         // of reach, upwards: skate
const HIT = 1.35;             // buttons take touches a bit outside their drawn circle
const BRAKE_RAMP = 6.0;       // per second, as the keyboard
const CROUCH_RAMP = 5.0;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const approach = (cur, target, rate, dt) => {
  const d = target - cur, step = rate * dt;
  return Math.abs(d) <= step ? target : cur + Math.sign(d) * step;
};

export function createTouchPad() {
  let w = 0, h = 0, reach = 50, buttons = [], stickHome = { x: 0, y: 0 };
  const touches = new Map(); // id -> { kind: 'stick' | button id, ax, ay, x, y }
  const eased = { brake: 0, crouch: 0 };

  function resize(width, height) {
    w = width; h = height;
    const u = Math.min(h, w * 0.6);        // the thumb's world: the short side, unless very wide
    reach = clamp(0.16 * u, 36, 90);       // px of slide for a full edge
    stickHome = { x: 0.2 * u + 24, y: h - 0.3 * u };
    buttons = [
      { id: 'jump', x: w - 0.2 * u - 12, y: h - 0.24 * u, r: 0.12 * u },
      { id: 'brake', x: w - 0.47 * u - 12, y: h - 0.13 * u, r: 0.085 * u },
      { id: 'crouch', x: w - 0.15 * u - 12, y: h - 0.53 * u, r: 0.085 * u },
    ];
  }

  function down(id, x, y) {
    if (x < w * 0.5) {
      // one stick: a second finger on this half (the other hand, a palm) is left out, it doesn't take over
      if (![...touches.values()].some((t) => t.kind === 'stick')) touches.set(id, { kind: 'stick', ax: x, ay: y, x, y });
      return;
    }
    let best = null, bestD = Infinity;
    for (const b of buttons) {
      const d = Math.hypot(x - b.x, y - b.y);
      if (d < b.r * HIT && d < bestD) { best = b; bestD = d; }
    }
    if (best) touches.set(id, { kind: best.id, ax: x, ay: y, x, y });
  }

  function move(id, x, y) {
    const t = touches.get(id);
    if (!t) return;
    t.x = x; t.y = y;
    if (t.kind !== 'stick') return;
    // the spot follows the thumb past full reach (sideways only: up is the push)
    const dx = x - t.ax;
    if (Math.abs(dx) > reach) t.ax = x - Math.sign(dx) * reach;
  }

  const up = (id) => touches.delete(id);
  const reset = () => { touches.clear(); eased.brake = 0; eased.crouch = 0; };

  function poll(dt) {
    let edge = 0, push = 0, jump = false, brake = 0, crouch = 0, flip = 0, way = null;
    for (const t of touches.values()) {
      if (t.kind === 'stick') {
        const sx = clamp((t.x - t.ax) / reach, -1, 1);
        const a = Math.abs(sx);
        if (a > DEADZONE) edge = Math.sign(sx) * (a - DEADZONE) / (1 - DEADZONE);
        if ((t.ay - t.y) / reach > PUSH_AT) push = 1;
        way = wayOf((t.x - t.ax) / reach, (t.ay - t.y) / reach);
        const sy = clamp((t.ay - t.y) / reach, -1, 1), b = Math.abs(sy);
        if (b > FLIP_DEADZONE) flip = Math.sign(sy) * (b - FLIP_DEADZONE) / (1 - FLIP_DEADZONE);
      } else if (t.kind === 'jump') jump = true;
      else if (t.kind === 'brake') brake = 1;
      else if (t.kind === 'crouch') crouch = 1;
    }
    eased.brake = approach(eased.brake, brake, BRAKE_RAMP, dt);
    eased.crouch = approach(eased.crouch, crouch, CROUCH_RAMP, dt);
    return { edge, brake: eased.brake, crouch: eased.crouch, jump, push, flip, grab: crouch === 1, way,
      butter: crouch === 1 && push === 1, side: edge };
  }

  function view() {
    let stick = null;
    const pressed = new Set();
    for (const t of touches.values()) {
      if (t.kind === 'stick') stick = { ax: t.ax, ay: t.ay, x: t.x, y: t.y };
      else pressed.add(t.kind);
    }
    return { stick, pressed };
  }

  return { resize, layout: () => ({ reach, stickHome, buttons }), down, move, up, poll, view, reset };
}
