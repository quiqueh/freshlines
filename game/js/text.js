// Small words for the screens (app.js). Pure JS, no imports: runs in Node tests.
//
// fmtTime(seconds) -> "48 s", "2 min 5 s"   the time at the finish, to the second
// sameName(a, b) -> true when two names match but for case, accents and spaces around them
//   (the address: ?run=olimpica rides Olímpica)

export function fmtTime(seconds) {
  const t = Math.max(0, Math.round(seconds)), m = Math.floor(t / 60), r = t % 60; // rounded first: never "1 min 60 s"
  return m ? `${m} min ${r} s` : `${r} s`;
}

const plain = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}+/gu, '').trim().toLowerCase();
export const sameName = (a, b) => plain(a) !== '' && plain(a) === plain(b);
