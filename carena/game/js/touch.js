// The phone's thumb controls on screen: a faint stick ring under the left thumb and three faint round
// buttons on the right (touch-pad.js does the logic). The one exception to "no HUD": only on touch
// screens and only while riding. Browser only.
//
// createTouch() -> { poll(dt) (input.js source), setActive(on), update() (draw, every frame) }
import { createTouchPad } from './touch-pad.js';

const LABEL = { jump: 'jump', brake: 'brake', crouch: 'crouch' };

export function createTouch() {
  const pad = createTouchPad();
  const root = document.createElement('div');
  root.id = 'touch';
  root.setAttribute('aria-hidden', 'true');
  const ring = document.createElement('div'); ring.className = 'ring';
  const dot = document.createElement('div'); dot.className = 'dot';
  root.append(ring, dot);
  const btnEl = {};
  for (const id of Object.keys(LABEL)) {
    const b = document.createElement('div');
    b.className = `btn ${id}`;
    b.textContent = LABEL[id];
    btnEl[id] = b;
    root.append(b);
  }
  document.body.append(root);

  function layout() {
    pad.resize(window.innerWidth, window.innerHeight);
    for (const b of pad.layout().buttons) {
      Object.assign(btnEl[b.id].style, { left: `${b.x - b.r}px`, top: `${b.y - b.r}px`, width: `${2 * b.r}px`, height: `${2 * b.r}px` });
    }
    const R = pad.layout().reach;
    Object.assign(ring.style, { width: `${2 * R}px`, height: `${2 * R}px` });
  }
  layout();
  addEventListener('resize', layout);

  root.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    pad.down(e.pointerId, e.clientX, e.clientY);
    try { root.setPointerCapture(e.pointerId); } catch { /* not a live pointer (synthetic): fine */ }
  });
  root.addEventListener('pointermove', (e) => pad.move(e.pointerId, e.clientX, e.clientY));
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) root.addEventListener(ev, (e) => pad.up(e.pointerId));
  root.addEventListener('contextmenu', (e) => e.preventDefault()); // long press: no menu
  addEventListener('blur', () => pad.reset());

  let active = false;
  function setActive(on) {
    if (on === active) return;
    active = on;
    root.classList.toggle('on', on);
    if (!on) pad.reset();
  }

  function update() {
    if (!active) return;
    const v = pad.view(), L = pad.layout(), R = L.reach;
    // idle: the ring rests where a left thumb falls, so you know where to put it
    const s = v.stick || { ax: L.stickHome.x, ay: L.stickHome.y, x: L.stickHome.x, y: L.stickHome.y };
    ring.style.transform = `translate(${s.ax - R}px, ${s.ay - R}px)`;
    dot.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -50%)`;
    root.classList.toggle('held', !!v.stick);
    for (const id in btnEl) btnEl[id].classList.toggle('pressed', v.pressed.has(id));
  }

  return { poll: (dt) => (active ? pad.poll(dt) : null), setActive, update };
}
