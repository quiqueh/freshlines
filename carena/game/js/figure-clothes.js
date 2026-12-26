// Which of the fittings the sewn clothes take. They were left to fall in a few of his riding positions (pipeline/figure/wear.py); as he
// rides, each piece of clothing takes the mix of fittings whose limbs, mixed the same way, stand most like his do now.
// No imports, so it runs in Node too (game/test/figure-clothes.test.js).
//
// createFits(fits, names) -> { names: [...], update(p, q, dt) -> { jacket: [...], trousers: [...] } }
//   fits: { glide: { joint: [[x, y, z], [x, y, z, w]], ... }, heel: ..., ... }   the joints in each fitting (clothes.glb's extras)
//   names: the joints' names in the order of p and q (figure-joints.js). The shares of each piece are 0..1 and add up to 1.
const inv = ([x, y, z, w], [a, b, c]) => { // v turned back by q
  const tx = 2 * (b * -z - c * -y), ty = 2 * (c * -x - a * -z), tz = 2 * (a * -y - b * -x);
  return [a + w * tx + (-y * tz + z * ty), b + w * ty + (-z * tx + x * tz), c + w * tz + (-x * ty + y * tx)];
};
const turn = ([x, y, z, w], v) => inv([-x, -y, -z, w], v);
const LIMBS = ['L', 'R'].flatMap((k) => [['thigh' + k, 'shin' + k], ['shin' + k, 'foot' + k], ['upper' + k, 'fore' + k], ['fore' + k, 'hand' + k]]);
// what counts for each piece: thigh, shin, upper arm, forearm (each side the same), how the chest is bent and turned against the hips
const COUNTS = { jacket: [0.6, 0.1, 0.8, 0.5, 1], trousers: [1, 1, 0, 0, 0.25] };
const CRISP = 1.5; // the fitting that fits best counts for more: two sets of folds half and half would be no folds
const SETTLE = 0.07; // s: cloth takes a moment to fall the other way

/** how he stands, as numbers: each limb's direction seen from the hips or the chest, and the chest from the hips */
function stance(P, Q, count) {
  const hips = Q('pelvis'), chest = Q('chest2'), out = [];
  LIMBS.forEach(([a, b], i) => {
    const k = count[i % 4], u = P(a), v = P(b), d = [v[0] - u[0], v[1] - u[1], v[2] - u[2]], l = Math.hypot(...d) || 1;
    if (k) for (const x of inv(i % 4 < 2 ? hips : chest, d)) out.push((k * x) / l);
  });
  // (up and forwards)
  for (const e of [[0, 1, 0], [1, 0, 0]]) for (const x of inv(hips, turn(chest, e))) out.push(count[4] * x);
  return out;
}
/** the shares w, never below 0 and always 1 together, that bring G w closest to b: two at a time, one gives to the other what helps most */
export function share(G, b, w, rounds) {
  w = [...w]; const g = G.map((r, i) => dot(r, w) - b[i]);
  for (let n = rounds; n--;) for (let i = 0; i < w.length; i++) for (let j = 0; j < i; j++) {
    const t = Math.min(Math.max((g[j] - g[i]) / (G[i][i] + G[j][j] - 2 * G[i][j]), -w[i]), w[j]);
    if (t) { w[i] += t; w[j] -= t; for (let k = 0; k < g.length; k++) g[k] += t * (G[k][i] - G[k][j]); }
  }
  return w;
}
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);

export function createFits(fits, names) {
  const keys = Object.keys(fits), at = Object.fromEntries(names.map((n, i) => [n, i])), pieces = {};
  for (const [piece, count] of Object.entries(COUNTS)) {
    const F = keys.map((k) => stance((n) => fits[k][n][0], (n) => fits[k][n][1], count)), G = F.map((a, i) => F.map((b, j) => dot(a, b) + (i === j ? 0.003 : 0)));
    pieces[piece] = { count, F, G, want: keys.map((_, i) => (i ? 0 : 1)), now: null };
  }
  function update(p, q, dt = 0) {
    const P = (n) => { const i = at[n] * 3; return [p[i], p[i + 1], p[i + 2]]; }, Q = (n) => { const i = at[n] * 4; return [q[i], q[i + 1], q[i + 2], q[i + 3]]; }, out = {};
    for (const [piece, s] of Object.entries(pieces)) {
      const f = stance(P, Q, s.count), b = s.F.map((a) => dot(a, f)); let w = s.want = share(s.G, b, s.want, s.now ? 12 : 200); const all = w.reduce((a, x) => a + x ** CRISP, 0); w = w.map((x) => x ** CRISP / all); const k = s.now ? 1 - Math.exp(-dt / SETTLE) : 1; s.now = s.now ? s.now.map((x, i) => x + (w[i] - x) * k) : [...w]; out[piece] = s.now;
    }
    return out;
  }
  return { names: keys, update };
}
