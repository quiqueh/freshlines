// What you can choose in the mountain's menu (menu.js draws it, mountain.js acts on it). Pure JS, no imports: runs in Node tests.
//
// Only the powder changes the ride's look today. The others are in the menu and remember what you picked; what they do is still
// to be decided (tasks/menu.md).
//
// readChoices(saved, asked) -> { ride, powder, weather, view, falls }: one option's id each. asked (the address) before saved before the first
// powderOf(chosen) -> m of loose powder
// powderLook(m)    -> { fill, snowDepth, trees }: how that much looks: the shader's uPowder and uSnowDepth, and what the pines carry on top
export const CHOICES = [
  { id: 'ride', label: 'Ride', first: 'board', options: [{ id: 'board', label: 'Snowboard' }, { id: 'skis', label: 'Skis' }] },
  { id: 'powder', label: 'Powder', first: '5', options: [{ id: '0', label: 'Original' }, { id: '2.5', label: '2.5 cm' }, { id: '5', label: '5 cm' }, { id: '8', label: '8 cm' }] },
  { id: 'weather', label: 'Weather', first: 'sun', options: [{ id: 'sun', label: 'Sun' }, { id: 'overcast', label: 'Overcast' }, { id: 'snowing', label: 'Snowing' }, { id: 'fog', label: 'Fog' }] },
  { id: 'view', label: 'View', first: 'behind', options: [{ id: 'behind', label: 'Behind' }, { id: 'eyes', label: 'Eyes' }] },
  { id: 'falls', label: 'Falls', first: 'never', options: [{ id: 'real', label: 'Real' }, { id: 'rare', label: 'Rare' }, { id: 'never', label: 'Never' }] },
];

export function readChoices(saved, asked = {}) {
  const from = saved && typeof saved === 'object' ? saved : {};
  return Object.fromEntries(CHOICES.map((c) => [c.id, [asked[c.id], from[c.id], c.first].find((id) => c.options.some((o) => o.id === id))]));
}

export const powderOf = (chosen) => (+chosen.powder || 0) / 100;

export function powderLook(m) {
  const fill = m / 0.05; // (1: the 5 cm it was first made with)
  return { fill, snowDepth: 0.8 + 0.1 * fill, trees: 0.15 * fill };
}
