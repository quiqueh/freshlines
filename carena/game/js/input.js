// Rider input: Gamepad API (standard mapping) with keyboard fallback. Browser only.
//
// poll(dt) -> { edge: -1 heelside .. +1 toeside, brake: 0..1, crouch: 0..1, jump: boolean, push: 0 | 1,
//              flip: -1 back .. +1 forward, grab: boolean, way: 'side' | 'up' | 'down' | null,
//              butter: boolean, side: -1..1 }
//   dt: s the key ramps move on by (the game: one physics step, so every step gets a fresh sample);
//   left out: the time since the last poll
//
// Gamepad (standard mapping): left stick X -> edge, B or LT -> brake,
// RT or left stick down -> crouch, A -> jump, left stick up -> push (skate).
// Keyboard: ←/→ or A/D edge, ↓/S brake, Space jump, Shift crouch, ↑/W push.
// In the air the same controls do tricks (board.js): edge spins, flip (↑/↓, stick up/down) flips.
// On the snow flip does nothing. grab: Shift, or RT (not the stick), as pressed, not eased in: a grab in the air, where there are any (board.js grabs).
// way: the arrow or stick held far over, as pressed too: which grab.
// butter: a turn on the nose or tail asked for, while riding (board.js butters): ↑; with a stick RT and the stick up. side: edge as pressed, for it.
// Keys are ramped (not binary) so a tap is a small edge and holding rolls onto the edge.
// Whichever device gives the larger value wins, so both can be used at once.
// add(source): another device (touch.js) with poll(dt) -> the same shape, or null when idle.

const STICK_DEADZONE = 0.12;
const STICK_DEADZONE_FINE = 0.1;
const STICK_PUSH = 0.5;      // left stick pushed up past this = skate
const TRIGGER_DEADZONE = 0.05;
// keyboard ramps, units per second
const EDGE_RAMP_UP = 2.5;    // 0 -> full edge in 0.4 s
const EDGE_RAMP_DOWN = 4.0;  // release returns to flat a bit faster
const EDGE_RAMP_FINE = 7.0;  // ...with the new lean (fine): the lean itself eases in, the key needn't as well
const BRAKE_RAMP = 6.0;
const CROUCH_RAMP = 5.0;

const KEYS = {
  left: ['ArrowLeft', 'KeyA'],
  right: ['ArrowRight', 'KeyD'],
  brake: ['ArrowDown', 'KeyS'],
  push: ['ArrowUp', 'KeyW'],
  jump: ['Space'],
  crouch: ['ShiftLeft', 'ShiftRight'],
};
const HANDLED = new Set(Object.values(KEYS).flat());

function deadzone(v, dz) {
  const a = Math.abs(v);
  if (a < dz) return 0;
  return Math.sign(v) * Math.min(1, (a - dz) / (1 - dz));
}

// the stick for the new lean (0..1 past the dead zone -> 0..1): finer near the middle, quicker halfway, easing
// into full lean near the rim
export const stickCurve = (a) => a * (0.7 + a * (1.56 - 1.26 * a));

// which way a stick or thumb is held: far over (WAY of the way out), or none
const WAY = 0.55;
export const wayOf = (x, up) => (Math.hypot(x, up) < WAY ? null : Math.abs(x) >= Math.abs(up) ? 'side' : up > 0 ? 'up' : 'down');

function approach(cur, target, upRate, downRate, dt) {
  const toward0 = Math.abs(target) < Math.abs(cur) || Math.sign(target) !== Math.sign(cur);
  const rate = toward0 ? downRate : upRate;
  const d = target - cur;
  const stepMax = rate * dt;
  return Math.abs(d) <= stepMax ? target : cur + Math.sign(d) * stepMax;
}

export function createInput() {
  const down = new Set();
  const kb = { edge: 0, brake: 0, crouch: 0, flip: 0 };
  const sources = [];
  let fine = false;
  let last = performance.now();

  window.addEventListener('keydown', (e) => {
    if (!HANDLED.has(e.code)) return;
    // Space on a button that has the keyboard (Tab took it there) presses that button: it isn't a jump, and
    // stopping it here left Space dead on the screens' choices (Enter worked)
    if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return;
    e.preventDefault(); // arrows/space would scroll the page
    down.add(e.code);
  });
  window.addEventListener('keyup', (e) => down.delete(e.code));
  window.addEventListener('blur', () => down.clear()); // no stuck keys after alt-tab

  const any = (list) => list.some((c) => down.has(c));

  function pad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    let best = null;
    for (const p of pads) {
      if (!p || !p.connected) continue;
      if (!best || (p.mapping === 'standard' && best.mapping !== 'standard')) best = p;
    }
    return best;
  }

  const btn = (p, i) => {
    const b = p.buttons[i];
    return b ? (typeof b === 'object' ? b.value : b) : 0;
  };
  const pressed = (p, i) => {
    const b = p.buttons[i];
    return !!b && (typeof b === 'object' ? b.pressed : b > 0.5);
  };

  function poll(dt) {
    const now = performance.now();
    if (!(dt >= 0)) dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;

    // keyboard, ramped
    const edgeTarget = (any(KEYS.right) ? 1 : 0) - (any(KEYS.left) ? 1 : 0);
    kb.edge = approach(kb.edge, edgeTarget, fine ? EDGE_RAMP_FINE : EDGE_RAMP_UP, fine ? EDGE_RAMP_FINE : EDGE_RAMP_DOWN, dt);
    kb.brake = approach(kb.brake, any(KEYS.brake) ? 1 : 0, BRAKE_RAMP, BRAKE_RAMP, dt);
    kb.crouch = approach(kb.crouch, any(KEYS.crouch) ? 1 : 0, CROUCH_RAMP, CROUCH_RAMP, dt);
    const flipTarget = (any(KEYS.push) ? 1 : 0) - (any(KEYS.brake) ? 1 : 0); // ↑ forward, ↓ back
    kb.flip = approach(kb.flip, flipTarget, EDGE_RAMP_UP, EDGE_RAMP_DOWN, dt);
    const out = { edge: kb.edge, brake: kb.brake, crouch: kb.crouch, jump: any(KEYS.jump), push: any(KEYS.push) ? 1 : 0,
      flip: kb.flip, grab: any(KEYS.crouch), way: edgeTarget ? 'side' : flipTarget > 0 ? 'up' : flipTarget < 0 ? 'down' : null,
      butter: any(KEYS.push), side: edgeTarget };

    // gamepad
    const p = pad();
    if (p) {
      let sx = deadzone(p.axes[0] || 0, fine ? STICK_DEADZONE_FINE : STICK_DEADZONE);
      if (fine) sx = Math.sign(sx) * stickCurve(Math.abs(sx));
      const sy = deadzone(p.axes[1] || 0, STICK_DEADZONE); // +1 = stick down
      const brake = Math.max(btn(p, 1), deadzone(btn(p, 6), TRIGGER_DEADZONE)); // B, LT
      const crouch = Math.max(deadzone(btn(p, 7), TRIGGER_DEADZONE), Math.max(0, sy)); // RT, stick down
      if (Math.abs(sx) > Math.abs(out.edge)) out.edge = sx;
      out.brake = Math.max(out.brake, brake);
      out.crouch = Math.max(out.crouch, crouch);
      out.jump = out.jump || pressed(p, 0); // A
      out.grab = out.grab || btn(p, 7) > 0.4;
      if (sy < -STICK_PUSH) { out.push = 1; out.butter ||= btn(p, 7) > 0.4; }
      if (Math.abs(sx) > Math.abs(out.side)) out.side = sx;
      if (Math.abs(sy) > Math.abs(out.flip)) out.flip = -sy; // stick up = forward flip
      out.way ??= wayOf(p.axes[0] || 0, -(p.axes[1] || 0));
    }

    for (const src of sources) {
      const t = src.poll(dt);
      if (!t) continue;
      if (Math.abs(t.edge) > Math.abs(out.edge)) out.edge = t.edge;
      out.brake = Math.max(out.brake, t.brake);
      out.crouch = Math.max(out.crouch, t.crouch);
      out.jump = out.jump || t.jump;
      out.grab = out.grab || !!t.grab;
      out.way ??= t.way ?? null;
      out.butter ||= !!t.butter;
      if (Math.abs(t.side || 0) > Math.abs(out.side)) out.side = t.side;
      out.push = Math.max(out.push, t.push);
      if (Math.abs(t.flip || 0) > Math.abs(out.flip)) out.flip = t.flip;
    }
    return out;
  }

  // setFine(on): the stick and the keys as the new lean wants them (board.js LEAN_PARAMS)
  return { poll, add: (src) => sources.push(src), connected: () => !!pad(), setFine: (on) => { fine = !!on; } };
}
