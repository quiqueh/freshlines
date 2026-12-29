// The menu: Freshlines' rows of words, the chosen one underlined, but big and bold, beside the rider instead of over them. Styles: menu.css.
//
// createMenu({ title, logo, place, flag, choices, chosen, moves, onPick, onStart, onAgain }) -> { open(paused), says(word), set(choice id, option id), close(), key(event), move(dx, dy), press(), isOpen }
//   title    the game's name, drawn as the picture logo (its address); place: the mountain's, under it, with flag { src, alt } beside it
//   choices  mountain-choices.js CHOICES;  chosen { [choice id]: option id }
//   onPick(choice id, option id): at once, the picture behind changes while you choose
//   onStart: Start, or Resume with the ride held (open(true)); onAgain: Start again, only then
//   moves    the card with the moves and tricks (moves.js), behind the small word Moves
//   says('Start' | 'Resume' | 'Loading'): the big button's word (Start again beside Resume only); set: a row put right without onPick
//   key(event): true if it was the menu's. move, press: the same for a gamepad
const make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

export function createMenu({ title, logo, place, flag, choices, chosen, moves, onPick, onStart, onAgain }) {
  const picked = { ...chosen };
  const rows = choices.map((c) => {
    const label = make('span', { className: 'lbl', id: `menu-${c.id}`, textContent: c.label });
    const buttons = c.options.map((o) => {
      const b = make('button', { type: 'button', textContent: o.label });
      b.setAttribute('role', 'radio');
      b.addEventListener('click', () => pick(c, o.id));
      return b;
    });
    const el = make('div', { className: 'row' }, label, make('div', { className: 'opts' }, ...buttons));
    el.setAttribute('role', 'radiogroup');
    el.setAttribute('aria-labelledby', label.id);
    return { c, el, buttons };
  });
  const start = make('button', { type: 'button', className: 'start' }), again = make('button', { type: 'button', className: 'again', textContent: 'Start again' });
  const how = make('button', { type: 'button', className: 'how', textContent: 'Moves' });
  how.setAttribute('aria-haspopup', 'dialog');
  const el = make('section', { id: 'menu', inert: true }, make('h1', {}, make('img', { src: logo, alt: title })), make('p', { className: 'place' }, place, ...(flag ? [make('img', flag)] : [])), make('div', { className: 'rows' }, ...rows.map((r) => r.el)), make('div', { className: 'acts' }, start, again, how));
  el.setAttribute('aria-label', 'Menu');
  start.addEventListener('click', () => onStart());
  again.addEventListener('click', () => onAgain());
  how.addEventListener('click', () => moves.open());
  document.body.append(el);

  const chosenIn = (r) => r.buttons[r.c.options.findIndex((o) => o.id === picked[r.c.id])];
  function mark() {
    for (const r of rows) r.buttons.forEach((b, i) => { const on = r.c.options[i].id === picked[r.c.id]; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
  }
  function pick(c, id) {
    if (picked[c.id] === id) return;
    picked[c.id] = id;
    mark();
    onPick(c.id, id);
  }
  mark();
  function says(word) { start.textContent = word; again.hidden = word !== 'Resume'; start.setAttribute('aria-busy', String(word === 'Loading')); }

  // where the keyboard or the gamepad is: a row, or below them the buttons; -1 before either was used
  let at = -1, isOpen = false;
  el.addEventListener('focusin', (e) => { at = rows.findIndex((r) => r.el.contains(e.target)); if (at < 0) at = rows.length; });
  function move(dx, dy) {
    if (moves.isOpen) { moves.move(dy); return; }
    if (dy) {
      at = at < 0 ? (dy > 0 ? 0 : rows.length) : Math.min(rows.length, Math.max(0, at + dy));
      (rows[at] ? chosenIn(rows[at]) : start).focus();
    } else if (at < 0) move(0, 1);
    else if (rows[at]) {
      const r = rows[at], i = r.buttons.indexOf(chosenIn(r)), to = Math.min(r.buttons.length - 1, Math.max(0, i + dx));
      pick(r.c, r.c.options[to].id);
      r.buttons[to].focus();
    } else {
      const acts = [start, again, how].filter((b) => !b.hidden);
      acts[Math.min(acts.length - 1, Math.max(0, acts.indexOf(document.activeElement) + dx))].focus();
    }
  }
  const press = () => { if (moves.isOpen) moves.close(); else if (document.activeElement === how) moves.open(); else (document.activeElement === again ? onAgain : onStart)(); };

  return {
    move, press, says,
    set(id, option) { picked[id] = option; mark(); },
    key(e) {
      const go = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.code];
      if (go) { move(...go); return true; }
      if (!/^(Enter|NumpadEnter|Space)$/.test(e.code)) return false;
      if (e.code === 'Space' && el.contains(e.target)) return false; // (Space presses the button it is on)
      if (e.target === again || e.target === start || e.target === how) return false;    // (so does Enter)
      onStart();
      return true;
    },
    open(paused = false) {
      isOpen = true; at = -1;
      says(paused ? 'Resume' : 'Start');
      el.inert = false;
      el.classList.add('on');
    },
    close() {
      isOpen = false;
      moves.close();
      if (el.contains(document.activeElement)) document.activeElement.blur(); // (or Space, to jump, would press it again)
      el.inert = true;
      el.classList.remove('on');
    },
    get isOpen() { return isOpen; },
  };
}
