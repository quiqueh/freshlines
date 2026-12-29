// The mountain's moves and tricks and how you ask for each: what the card behind the menu's Moves says (moves.js draws it). Pure JS, no imports: runs in Node tests.
// What a tap and a hold do: board.js WHOLE (spins, flips), GRABS, BUTTER (on the nose or tail), ollieLoadBonus (a jump held).
//
// movesOf(ride: 'board' | 'skis', touch) -> { title, hint, groups: [{ title, moves: [{ name, how }] }] }
//   how: what to press, a list of words and keys: 'or', { key: 'up' }. Keys: left, right, up, down (arrows, or the thumb slid that way), and those of KEYS or BUTTONS
export const KEYS = { jump: 'Space', crouch: 'Shift', view: 'C', top: 'R', menu: 'Esc', sound: 'M' };
export const BUTTONS = { jump: 'jump', crouch: 'crouch', brake: 'brake' }; // (the phone's, as touch.js names them)

const GRABS = { board: ['Indy', 'Method', 'Nose', 'Tail'], skis: ['Safety', 'Japan', 'Mute', 'Tail'] }; // crouch alone, with a side, up, down

const howOf = (text) => text.split(/(\{\w+\})/).map((s) => s.trim()).filter(Boolean).map((s) => (s[0] === '{' ? { key: s.slice(1, -1) } : s));
const group = (title, moves) => ({ title, moves: Object.entries(moves).map(([name, text]) => ({ name, how: howOf(text) })) });

export function movesOf(ride, touch = false) {
  const [plain, side, up, down] = GRABS[ride], skis = ride === 'skis';
  return {
    title: skis ? 'Ski moves' : 'Snowboard moves',
    hint: touch ? 'Arrows: slide your left thumb. The rest are the buttons on the right.' : '',
    groups: [
      group('Riding', { Steer: '{left} {right}', Brake: touch ? '{brake}' : '{down}', [skis ? 'Tuck' : 'Crouch']: '{crouch} for speed', Jump: '{jump} hold for higher' }),
      group('In the air', { Spin: '{left} or {right} half a turn per tap', 'Front flip': '{up}', 'Back flip': '{down}' }),
      group('Grabs, in the air', { [plain]: '{crouch}', [side]: '{crouch} + {left} or {right}', [up]: '{crouch} + {up}', [down]: '{crouch} + {down}' }),
      group('On the nose or tail, riding', touch
        ? { 'Half turn': '{crouch} + {up} then tap {left} or {right}', 'Full turn': '{crouch} + {up} then hold {left} or {right}' }
        : { 'Half turn': 'hold {up} and tap {left} or {right}', 'Full turn': 'hold {up} and hold {left} or {right}' }),
      ...(touch ? [] : [group('Any time', { View: '{view}', 'Back to the top': '{top}', Menu: '{menu}', Sound: '{sound}' })]),
    ],
  };
}
