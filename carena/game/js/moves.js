// The card with the moves and tricks, over the menu: only names and what to press (mountain-moves.js). Styles: menu.css #moves.
//
// createMoves(list, touch) -> { open(), close(), move(dy), isOpen }
//   list() -> movesOf(...), asked each time it opens: the rider may be another one
// While it is open no key reaches the menu or the game under it; Esc, the cross or a click beside it closes it.
import { KEYS, BUTTONS } from './mountain-moves.js';

const make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const TURN = { up: 0, right: 90, down: 180, left: 270 };
const drawn = (d, turn = 0) => make('i', { innerHTML: `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}" transform="rotate(${turn} 8 8)"/></svg>` }).firstChild;

function cap(key, touch) {
  if (!(key in TURN)) return make('kbd', { textContent: (touch ? BUTTONS : KEYS)[key] });
  const k = make('kbd', { className: 'arrow' }, drawn('M8 13V3.4M3.9 7.3 8 3.2l4.1 4.1', TURN[key]));
  k.setAttribute('role', 'img');
  k.setAttribute('aria-label', touch ? `thumb ${key}` : `${key} arrow`);
  return k;
}

export function createMoves(list, touch = false) {
  const title = make('h2', { id: 'moves-title' }), hint = make('p', { className: 'hint' }), groups = make('div', { className: 'groups' });
  const shut = make('button', { type: 'button', className: 'shut' }, drawn('M3 3l10 10M13 3 3 13'));
  shut.setAttribute('aria-label', 'Close');
  const el = make('dialog', { id: 'moves', className: touch ? 'touch' : '' }, make('header', {}, title, hint, shut), groups);
  el.setAttribute('aria-labelledby', title.id);
  shut.addEventListener('click', () => el.close());
  el.addEventListener('click', (e) => { const r = el.getBoundingClientRect(); if (e.target === el && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) el.close(); });
  document.body.append(el);
  addEventListener('keydown', (e) => { if (!el.open) return; e.stopPropagation(); if (e.code === 'Escape') { e.preventDefault(); el.close(); } }, true);

  const row = (m) => make('div', {}, make('dt', { textContent: m.name }), make('dd', {}, ...m.how.map((h) => (h.key ? cap(h.key, touch) : make('span', { textContent: h })))));
  return {
    open() {
      const now = list();
      title.textContent = now.title;
      hint.textContent = now.hint;
      groups.replaceChildren(...now.groups.map((g) => make('section', {}, make('h3', { textContent: g.title }), make('dl', {}, ...g.moves.map(row)))));
      el.showModal();
      el.scrollTop = 0;
    },
    close() { if (el.open) el.close(); },
    move(dy) { el.scrollBy({ top: 90 * dy }); },
    get isOpen() { return el.open; },
  };
}
