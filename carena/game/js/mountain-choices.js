// What you can choose in the mountain's menu (menu.js draws it, mountain.js acts on it). Pure JS, no imports: runs in Node tests.
//
// All of them act at once, also in the middle of a ride (tasks/plan-menu-rows.md).
//
// readChoices(saved, asked) -> { ride, powder, weather, view, falls }: one option's id each. asked (the address) before saved before the first
// powderOf(chosen) -> m of loose powder
// fallsOf(chosen)  -> { landings, woods }: what knocks you down besides rocks: board.js params.falls, crag-ride.js woods. Never and Rare: no landing does,
//                     and Rare a tree only straight on and fast; Real: a trick begun too late, landing across at speed, any tree
// powderLook(m)    -> { fill, snowDepth, trees, rocks }: how that much looks: the shader's uPowder and uSnowDepth, what the pines carry on top, what lies on the rocks
export const CHOICES = [
  { id: 'ride', label: 'Ride', first: 'board', options: [{ id: 'board', label: 'Snowboard' }, { id: 'skis', label: 'Skis' }] },
  { id: 'powder', label: 'Powder', first: '5', options: [{ id: '0', label: 'Original' }, { id: '2.5', label: '2.5 cm' }, { id: '5', label: '5 cm' }, { id: '8', label: '8 cm' }] },
  { id: 'weather', label: 'Weather', first: 'sun', options: [{ id: 'sun', label: 'Sun' }, { id: 'overcast', label: 'Overcast' }, { id: 'snowing', label: 'Snowing' }, { id: 'fog', label: 'Fog' }, { id: 'night', label: 'Night' }] },
  { id: 'view', label: 'View', first: 'behind', options: [{ id: 'behind', label: 'Behind' }, { id: 'eyes', label: 'Eyes' }] },
  { id: 'falls', label: 'Falls', first: 'never', options: [{ id: 'real', label: 'Real' }, { id: 'rare', label: 'Rare' }, { id: 'never', label: 'Never' }] },
];

export function readChoices(saved, asked = {}) {
  const from = saved && typeof saved === 'object' ? saved : {};
  return Object.fromEntries(CHOICES.map((c) => [c.id, [asked[c.id], from[c.id], c.first].find((id) => c.options.some((o) => o.id === id))]));
}

export const powderOf = (chosen) => (+chosen.powder || 0) / 100;

const FALLS = { never: { landings: 'never', woods: 'round' }, rare: { landings: 'never', woods: 'rare' }, real: { landings: 'real', woods: 'hit' } };
export const fallsOf = (chosen) => FALLS[chosen.falls];

export function powderLook(m) {
  const fill = m / 0.05; // (1: the 5 cm it was first made with)
  return { fill, snowDepth: 0.8 + 0.1 * fill, trees: 0.15 * fill, rocks: 0.55 + 0.45 * fill };
}
