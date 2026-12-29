// The Behind camera, as if a friend rode behind you holding it (?cam=0 for the old one: rider.js createChaseCam).
// Pure JS, no imports: runs in Node tests. Units: metres, seconds, radians.
//
// The old camera chased a point in the world, so the faster you went the further it fell back (6.4 m at 37 km/h,
// 9.3 m at 62) and speed made you smaller. This one holds its place relative to the rider:
//   place    a fixed distance behind, a little closer and lower at speed; it swings round behind the way you
//            travel, partly down the fall line; the height is steadied (bumps move you in the picture, not the
//            picture); never in the snow
//   give     you pull away a little as you gain speed and are caught up with as you brake
//   turns    the view leans a share of your lean, and looks into the turn from the moment the edge bites
//   speed    the view widens
//   hand     small slow drift; light knocks from the snow, more on hard ground, none in the air; a landing jolts it
//   frame    whatever the above adds up to, the rider stays in the picture, board and head
//
// createChaseHand({ heightAt, calm }) -> { update(state, dt, snap) -> pose, reset() }
//   state: board.state (position, velocity, heading, normal, edgeAngle, speed, airborne, falls, fallen, surface)
//   calm: no lean, drift, knocks, looking in or widening (people who ask their system for less motion)
//   pose: { x, y, z, yaw, pitch, roll, fov }  yaw clockwise from north (-z) as state.heading, pitch + = up,
//         roll + = leaning right, fov in degrees (vertical)

export const HAND = {
  back: 4.0, backFast: 3.6,     // m behind (4 m, 2 m up: your call 2026-11-27)
  up: 2.0, upFast: 1.65,        // m above the board
  clear: 1.5, floor: 0.9,       // m over the snow under the camera: aimed for, and never less than
  ahead: 4, lookUp: 0.5,        // it looks at a point this far ahead of the rider, this high
  slow: 6, fast: 28,            // m/s: where the speed effects start and are complete (22 and 100 km/h)
  fov: 60, fovFast: 68,
  swing: 3.5, swingMax: 1.7,    // 1/s, coming round behind a new direction; rad/s at most (nearly stopped, the way can flip round)
  give: 0.5,                    // m, at most, each way
  lean: 0.1, leanMax: 0.1,      // share of the rider's lean; rad (6 degrees)
  lookIn: 0.45, lookInMax: 0.2, // s of the turn looked ahead; rad
  aside: 0.27,                  // rad: the rider is never further off the middle than this
  downhill: 0.5,                // how much it is drawn down the fall line, against the way you travel
  late: 0,                      // s: how long it is left behind sideways: you swing out across the picture, it comes after
  climb: 4, follow: 5, landed: 0.7, // 1/s: how soon it climbs and drops as fast as you do, and how soon it is at your height; how much of a drop ends for it too as you land
  stretch: null,                // LIVE: { near, far: m it comes closer, stays behind at most; at: m/s2 of speeding up or slowing down (seen from behind) for most of that; f: swings a second;
                                // air: m further behind in the air, airIn: s until it is; land: m/s it runs up, for each m/s you come down with, past: m further than its place after the hardest landings;
                                // least: m, never nearer; half: m to each side of the picture's middle that must fit in it (slim: in a narrow
                                // window, where that would make you small): so it stays further off there }
  rush: null,                   // RUSH: over `fast` it goes on, for who rides faster than that
  room: 0,                      // m: no snow nearer than this on any side (a wall, a ledge), and it rises in time for what's coming; 0: only `floor` under it
};
// The same friend, a little slower to follow (?late=0 for the one above): the turn is seen from the side before it comes round behind you,
// you swing from one side of the picture to the other, nearer its middle, and the mountains stay level and pass more slowly.
// Its place: a little closer, as from the side it is further off; as high as the other.
export const LATE = { ...HAND, back: 3.6, backFast: 3.3, swing: 1.7, swingMax: 1.1, downhill: 0.9, late: 0.2, aside: 0.28, lookIn: 0, lean: 0.03, leanMax: 0.03, ahead: 1.6, lookUp: 0.8 };
// The late one with a body of its own, for the arcade ride: it goes up and down after you, not with you (you rise out of the middle in a jump and
// drop away below in a fall), runs up close when a turn or a landing slows you, and is left behind when you shoot off or fly.
export const LIVE = { ...LATE, back: 3.3, backFast: 3.1, clear: 1.15, climb: 2.2, follow: 2.4, landed: 0.35,
  stretch: { near: 1.4, far: 2, at: 5, f: 0.6, air: 1.4, airIn: 0.9, land: 0.6, past: 1.1, least: 2.3, half: 2, slim: 1.3 } };

// Faster than `fast` is complete at (Carena's growing speed, board.js GROW_PARAMS; tasks/plan-speed.md): the view goes on widening and the camera comes in as it does,
// so you stay as big as you were while the mountain rushes past. from, full: m/s (76 and 126 km/h)
export const RUSH = { from: 21, full: 35, fov: 79, back: 2.55, up: 1.45 };

const G = 9.81;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ease = (rate, dt) => 1 - Math.exp(-rate * dt);
const upTo = (x, a, b) => (x <= a ? x : a + (b - a) * (1 - Math.exp(-(x - a) / (b - a)))); // as it is up to a, then bending off, never past b
const hash = (i, k) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); }; // 0..1
// smooth noise, -1..1, of about f swings a second
function drift(t, f, k) {
  const x = t * f * 2, i = Math.floor(x), u = x - i, s = u * u * (3 - 2 * u);
  return mix(hash(i, k), hash(i + 1, k), s) * 2 - 1;
}

const HALF_LENGTH = 0.85; // m, of a board or skis
const RINGS = [0.35, 0.65, 0.85, 0.97].map((r) => [r, Math.sqrt(1 - r * r)]); // round a ball: how far out, how high there
export const FIT = { back: 0.4, late: 0.9, over: 5, soft: 0.3 }; // in a narrow window: so much further back, so much less late; 1/s, how fast it makes room for a lean; from this share of the room on it gives way softly
const HEFT = 75; // m/s2, the hardest it is moved up or down (`room`)
const STEP = 1 / 120; // s: long frames are cut into steps no longer than this, so it moves the same at any frame rate

export function createChaseHand({ heightAt, calm = false, params = {} }) {
  const P = { ...HAND, ...params, ...(calm ? { climb: HAND.climb, follow: HAND.follow, landed: HAND.landed, stretch: null } : {}) };
  const pose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, fov: P.fov };
  let wide = Infinity, tight = 0; // the window's width against its height; 0..1: how narrow (it rides further back then, and lags less)
  const fresh = () => ({ ready: false, time: 0, yaw: 0, yawV: 0, y: 0, vy: 0, rise: P.up, back: P.back, speed: 0, acc: 0, along: null, aloft: 0,
    way: null, side: 0, high: null, highTo: null, highV: 0, left: 0, over: 0, turn: 0, lean: 0, look: 0, tips: 0.55, fov: P.fov, air: false, falls: 0, toKnock: 5, knocks: 0,
    gap: 0, gapV: 0, away: 0, hit: 0, nod: 0, nodV: 0, bob: 0, bobV: 0, yawK: 0, yawKV: 0, tip: 0, tipV: 0 });
  const m = fresh();
  let last = null; // the rider at the last update: { x, y, z, vx, vy, vz }

  // a weight on a damped spring: f swings a second, z how soon they die away (under 1: it overshoots a little)
  function swing(k, target, f, z, h) {
    const w = 2 * Math.PI * f, V = k + 'V';
    m[V] += (w * w * (target - m[k]) - 2 * z * w * m[V]) * h;
    m[k] += m[V] * h;
  }

  // the way to look along: the travel (the nose when slow), half drawn down the fall line
  function wayOf(s, vx, vz) {
    const vh = Math.hypot(vx, vz), t = Math.min(1, vh / 3);
    let dx = Math.sin(s.heading) * (1 - t) + (vh > 1e-6 ? vx / vh : 0) * t;
    let dz = -Math.cos(s.heading) * (1 - t) + (vh > 1e-6 ? vz / vh : 0) * t;
    const n = s.normal, f = Math.hypot(n.x, n.z);
    if (f > 0.02) { dx += n.x / f * P.downhill; dz += n.z / f * P.downhill; }
    return Math.atan2(dx, -dz);
  }

  const distOf = () => {
    const d = (m.back + m.gap) * (1 + FIT.back * tight);
    if (!P.stretch) return d;
    const least = Math.max(P.stretch.least, mix(P.stretch.half, P.stretch.slim, tight) / (Math.tan(m.fov * Math.PI / 360) * wide)), soft = least + 0.7; // (gives way softly: no wall to bump into)
    return d >= soft ? d : least + 0.7 * Math.exp((d - soft) / 0.7);
  };
  // how high to be at (x, z) for no snow to come within `room` of it
  function roomAt(x, z) {
    let y = heightAt(x, z) + P.room;
    for (const [r, c] of RINGS) for (let i = 0; i < 8; i++) y = Math.max(y, heightAt(x + r * P.room * Math.sin(i * Math.PI / 4), z + r * P.room * Math.cos(i * Math.PI / 4)) + c * P.room);
    return y;
  }

  const rushing = (v) => (P.rush && !calm ? smooth(P.rush.from, P.rush.full, v) : 0);

  // one step of h seconds, the rider at (x, y, z) going (vx, vy, vz)
  function step(s, h, x, y, z, vx, vy, vz) {
    m.time += h;
    const speed = Math.hypot(vx, vy, vz), k = smooth(P.slow, P.fast, speed), moving = calm ? 0 : 1, r = rushing(speed);
    const down = !!s.fallen, onSnow = !s.airborne && !down;

    m.yawV += (clamp(wrap(wayOf(s, vx, vz) - m.yaw) * P.swing, -P.swingMax, P.swingMax) - m.yawV) * ease(12, h);
    m.yaw += m.yawV * h;
    // left behind sideways, by how fast you cross the view
    m.left += (moving * P.late * (1 - FIT.late * tight) * (vx * Math.cos(m.yaw) + vz * Math.sin(m.yaw)) - m.left) * ease(4.5, h);

    // steadied height: carried on at the rider's own smoothed climb or drop (so no lag on a steady slope), drawn to them
    m.vy += (vy - m.vy) * ease(P.climb, h);
    m.y += m.vy * h;
    m.y += (y - m.y) * ease(P.follow, h);

    // give: from how fast the speed changes
    m.acc += ((speed - m.speed) / h - m.acc) * ease(3, h);
    m.speed = speed;
    if (!P.stretch) swing('gap', moving * P.give * Math.tanh(m.acc / 3), 0.3, 0.7, h);
    else { // it has a weight of its own: what counts is how fast you go away from it, so a turn across the view brings you close
      const S = P.stretch, along = vx * Math.sin(m.yaw) - vz * Math.cos(m.yaw);
      m.away += ((m.along === null ? 0 : clamp((along - m.along) / h, -60, 60)) - m.away) * ease(5, h);
      m.along = along;
      m.aloft = s.airborne && !down ? m.aloft + h : 0;
      const pull = Math.tanh(m.away / S.at);
      m.hit -= m.hit * ease(1.8, h);
      swing('gap', moving * (pull * (pull > 0 ? S.far : S.near) + S.air * smooth(0.15, S.airIn, m.aloft) - S.past * m.hit), S.f, 0.7, h);
    }

    // how fast the way is turning: as the edge says it will (that comes first), and as it does
    const vh = Math.hypot(vx, vz), way = vh > 2.5 ? Math.atan2(vx, -vz) : null;
    const does = way !== null && m.way !== null ? clamp(wrap(way - m.way) / h, -2, 2) : 0;
    m.way = way;
    const along = Math.sign(Math.sin(s.heading) * vx - Math.cos(s.heading) * vz) || 1; // -1 riding backwards
    const will = onSnow && vh > 2.5 ? clamp(along * Math.tan(clamp(s.edgeAngle || 0, -1.1, 1.1)) * G / Math.max(vh, 6), -1, 1) : 0;
    m.turn += (0.65 * will + 0.35 * does - m.turn) * ease(6, h);
    m.look += (moving * clamp(m.turn * P.lookIn, -P.lookInMax, P.lookInMax) - m.look) * ease(2.5, h);
    const e = onSnow || (P.stretch && !down) ? s.edgeAngle || 0 : 0, up = Math.cos(e), out = Math.sin(e); // (how far their head is to the right of the board, m)
    m.over += (1.45 * ((s.normal.x * up + Math.cos(s.heading) * out) * Math.cos(m.yaw) + (s.normal.z * up + Math.sin(s.heading) * out) * Math.sin(m.yaw)) - m.over) * ease(P.stretch ? 7 : FIT.over, h);
    if (P.stretch) m.tips += (0.2 + HALF_LENGTH * Math.abs(Math.sin(s.heading - m.yaw)) - m.tips) * ease(8, h); // (how far the nose and the tail stand out to the sides)
    m.lean += (moving * (onSnow ? clamp(along * (s.edgeAngle || 0) * P.lean, -P.leanMax, P.leanMax) * smooth(2, 8, vh) : 0) - m.lean) * ease(3, h);
    m.fov += (mix(P.fov, P.fovFast, moving * k) + r * ((P.rush?.fov ?? 0) - P.fovFast) - m.fov) * ease(1.5, h);

    // knocks from the snow, every few metres, each its own strength; soft snow takes most of them
    if (moving && onSnow) {
      m.toKnock -= vh * h;
      if (m.toKnock <= 0) {
        const i = ++m.knocks, r = hash(i, 1), sf = s.surface || {};
        const ground = (1 - 0.65 * Math.min(1, Math.max(sf.soft || 0, sf.deep || 0))) * (1 + 1.2 * Math.min(1, (sf.ground || 0) + (sf.rock || 0)));
        const q = smooth(P.slow, 25, vh) * ground * (r > 0.86 ? 1 : 0.45 * r);
        m.toKnock = 4 + 4 * hash(i, 2);
        m.nodV += 0.1 * q; m.bobV -= 0.1 * q;
        m.yawKV += 0.07 * q * (hash(i, 3) - 0.5); m.tipV += 0.12 * q * (hash(i, 4) - 0.5);
      }
    }
    swing('nod', 0, 3.6, 0.35, h);
    swing('bob', 0, 2.6, 0.42, h);
    swing('yawK', 0, 1.7, 0.4, h);
    swing('tip', 0, 1.6, 0.4, h);

    // where it stands
    m.back += (mix(P.back, P.backFast, moving * k) + r * ((P.rush?.back ?? 0) - P.backFast) - m.back) * ease(2, h);
    const dist = distOf(), cx = x - Math.sin(m.yaw) * dist, cz = z + Math.cos(m.yaw) * dist;
    let want = Math.max(mix(P.up, P.upFast, moving * k) + r * ((P.rush?.up ?? 0) - P.upFast), heightAt(cx, cz) - m.y + P.clear);
    const px = cx + Math.cos(m.yaw) * m.side, pz = cz + Math.sin(m.yaw) * m.side; // (where it really is: off to the side)
    if (P.room) for (const t of [0, 0.12, 0.24, 0.36]) want = Math.max(want, roomAt(px + vx * t, pz + vz * t) - (m.y + m.vy * t) + 0.25);
    m.rise += (want - m.rise) * ease(P.room ? (want > m.rise ? 9 : 3) : 5, h);
    if (P.room) { // how high it really is: after that height, with the weight of a hand and a camera (no jerk where snow comes in the way)
      const to = Math.max(m.y + m.rise + m.bob, roomAt(px, pz) + 0.05), toV = m.highTo === null ? 0 : clamp((to - m.highTo) / h, -30, 30);
      if (m.high === null) m.high = to;
      m.highTo = to;
      m.highV += clamp(400 * (to - m.high) + 36 * (toV - m.highV), -HEFT, HEFT) * h;
      m.high += m.highV * h;
    }
  }

  function jolt(impact) { // m/s into the snow
    if (calm) return;
    const i = Math.min(impact, 7);
    m.bobV -= 0.16 * i; m.nodV -= 0.08 * i;
  }

  function reset() { Object.assign(m, fresh()); last = null; }

  function update(s, dt, snap = false) {
    const p = s.position, v = s.velocity;
    const jumped = last && Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z) > 4 + 80 * Math.max(dt, 0);
    if (snap || !m.ready || jumped) {
      reset();
      Object.assign(m, { ready: true, yaw: wayOf(s, v.x, v.z), y: p.y, vy: v.y, speed: Math.hypot(v.x, v.y, v.z), falls: s.falls || 0, air: !!s.airborne });
      const k = calm ? 0 : smooth(P.slow, P.fast, m.speed), r = rushing(m.speed);
      m.fov = mix(P.fov, P.fovFast, k) + r * ((P.rush?.fov ?? 0) - P.fovFast); m.back = mix(P.back, P.backFast, k) + r * ((P.rush?.back ?? 0) - P.backFast);
      m.rise = Math.max(mix(P.up, P.upFast, k), heightAt(p.x - Math.sin(m.yaw) * m.back, p.z + Math.cos(m.yaw) * m.back) - p.y + P.clear);
      last = { x: p.x, y: p.y, z: p.z, vx: v.x, vy: v.y, vz: v.z };
    } else if (dt > 0) {
      dt = Math.min(dt, 0.25);
      if (m.air && !s.airborne) { // down: the drop ends here (the steadied height would carry on into the snow), and a jolt
        const n = s.normal;
        const into = Math.max(0, -(last.vx * n.x + last.vy * n.y + last.vz * n.z));
        m.vy += (v.y - m.vy) * P.landed;
        jolt(into);
        if (P.stretch && !calm) { m.gapV -= P.stretch.land * Math.min(into, 10); m.hit = Math.max(m.hit, smooth(1, 8, into)); }
      }
      m.air = !!s.airborne;
      if ((s.falls || 0) > m.falls) jolt(3);
      m.falls = s.falls || 0;
      const n = Math.max(1, Math.ceil(dt / STEP - 1e-6)), h = dt / n, L = last;
      for (let i = 1; i <= n; i++) { // the rider in between: on a straight line from the last frame to this one
        const t = i / n;
        step(s, h, mix(L.x, p.x, t), mix(L.y, p.y, t), mix(L.z, p.z, t), mix(L.vx, v.x, t), mix(L.vy, v.y, t), mix(L.vz, v.z, t));
      }
      last = { x: p.x, y: p.y, z: p.z, vx: v.x, vy: v.y, vz: v.z };
    }

    // the hand's own drift: hardly there when standing, always slow
    const t = m.time, a = calm ? 0 : mix(0.35, 1, smooth(2, 20, m.speed));
    const dYaw = a * (0.008 * drift(t, 0.21, 11) + 0.0035 * drift(t, 0.8, 12) + 0.0009 * drift(t, 2.4, 13));
    const dPitch = a * (0.005 * drift(t, 0.24, 14) + 0.0025 * drift(t, 0.9, 15) + 0.0008 * drift(t, 2.7, 16));
    const dRoll = a * (0.004 * drift(t, 0.17, 17) + 0.002 * drift(t, 0.7, 18));
    const side = a * 0.12 * drift(t, 0.13, 19) - upTo(Math.abs(m.left), 0.8, 1.25) * Math.sign(m.left);

    m.side = side;
    const sin = Math.sin(m.yaw), cos = Math.cos(m.yaw), dist = distOf();
    pose.x = p.x - sin * dist + cos * side;
    pose.z = p.z + cos * dist + sin * side;
    pose.y = Math.max(m.high ?? m.y + m.rise + m.bob, P.room ? roomAt(pose.x, pose.z) - 0.04 : heightAt(pose.x, pose.z) + P.floor);
    pose.fov = m.fov;
    pose.roll = m.lean + m.tip + dRoll;

    // where it looks: past the rider, into the turn, and never so far aside that they leave the middle of the picture
    const toRider = Math.atan2(p.x - pose.x, -(p.z - pose.z));
    // a narrow window: less, so nobody is cut off at its sides, the board or the head they lean out with
    const within = (o) => Math.min(P.aside, Math.atan(Math.tan(m.fov * Math.PI / 360) * wide - Math.max(P.stretch ? Math.max(0.55, m.tips) : 0.55, P.stretch ? 0.72 + o : 0.35 + o) / dist));
    const give = (x, lo, hi) => { // (wide: as far as the edge, there it stops; narrow: softly)
      const c = (lo + hi) / 2, r = (hi - lo) / 2, d = Math.abs(x - c), from = (P.stretch ? mix(0.7, FIT.soft, tight) : FIT.soft) * r;
      return tight || P.stretch ? c + Math.sign(x - c) * upTo(d, from, r + 1e-6) : clamp(x, lo, hi);
    };
    let right = -within(m.over), left = within(-m.over);
    if (right > left) right = left = (right + left) / 2;
    pose.yaw = toRider + give(wrap(m.yaw - toRider) + m.look + m.yawK + dYaw, right, left);
    let pitch = -Math.atan2(pose.y - (m.y + P.lookUp), dist + P.ahead) + m.nod + dPitch;
    // all of the rider in the picture: the angles from here to the head, and to the lowest of the feet, the nose and
    // the tail, against the half height of the view; it gives way softly, so there is no jerk where it starts to
    const half = m.fov * Math.PI / 360, n = s.normal, ax = Math.sin(pose.yaw), az = -Math.cos(pose.yaw);
    const angle = (x, y, z) => Math.atan2(y - pose.y, Math.max(0.5, (x - pose.x) * ax + (z - pose.z) * az));
    let head = angle(p.x, p.y + 1.85, p.z), low = angle(p.x, p.y, p.z);
    if (P.stretch) { // close up it matters where the head really is: far out to the side, on a steep wall even below the feet
      const e = s.fallen ? 0 : s.edgeAngle || 0, up = 1.6 * Math.cos(e), out = 1.6 * Math.sin(e);
      const a = angle(p.x + n.x * up + Math.cos(s.heading) * out, p.y + n.y * up, p.z + n.z * up + Math.sin(s.heading) * out);
      low = Math.min(low, a - 0.15); if (e) head = Math.max(a + 0.1, low + 0.3);
    }
    for (const e of [-HALF_LENGTH, HALF_LENGTH]) {
      const dx = Math.sin(s.heading) * e, dz = -Math.cos(s.heading) * e;
      low = Math.min(low, angle(p.x + dx, p.y - (n.x * dx + n.z * dz) / Math.max(n.y, 0.3), p.z + dz));
    }
    pitch = head - upTo(head - pitch, 0.7 * half, 0.9 * half);
    pitch = low + upTo(pitch - low, 0.72 * half, 0.94 * half);
    pose.pitch = pitch;
    return pose;
  }

  // fit(width / height): the window's shape, if it should keep the rider inside a narrow one too
  return { update, reset, fit: (w) => { wide = w; tight = clamp((1.1 - w) / 0.55, 0, 1); } };
}
