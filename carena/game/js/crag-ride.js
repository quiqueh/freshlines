// Riding among granite blocks: one physics step, what you run into, and getting up again. Pure JS: runs in Node tests.
//
// createCragRide({ board, hits, terrain, route, trees }) -> { step(dt, input), reset(), falls }
//   board, hits  board.js, crag-hits.js;  terrain  heightAt, normalAt;  route  route.js: which way is down;
//   trees  tree-push.js, or nothing: they lead you round them
// Run into one and you're down (board.js knockDown, two seconds). Lying there you slide off it to the nearest open
// spot; up again you turn the open way down and push off along it, and are kept going for a moment even on flat, deep
// snow (unless you brake). So you're never left standing against a rock.
// Nor anywhere else: nearly stopped for a second without braking, or slow and still in the same place after four (a
// ditch, to and fro), you turn the way the snow goes down from there and push off the same way. Held between two
// blocks, you're slid out to the nearest open snow.
const PUSH_OFF = 6;        // m/s, setting off again
const KEPT = 2.5;          // s kept at that speed at least
const STILL = [1.6, 1];    // m/s, s: slower than this for so long is standing
const SAME = [9, 4, 8];    // m/s, s, m: never faster than this for so long, and no further than that from where you were, is getting nowhere
const HELD = [2, 2.5];     // m, s: no further than that in so long, however fast (wedged between two blocks), is held
const REST = 0.35;         // s you lie still first
const TURN = 5;            // rad/s, getting up...
const UP = 0.9;            // s, ...and that's all the time it takes, however the slope turns the board back
const AHEAD = 20;          // m further down the line: what counts as down on the flat
const RUNS = [1.5, 14];    // m, times: the way water would run, so far each time

const turn = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function createCragRide({ board, hits, terrain, route, trees = null }) {
  const s = board.state, p = s.position;
  let out = null, falls = 0, kept = 0, still = 0, slow = 0, from = null, rising = 0, held = 0, at = null;
  // the speed, along the board and the snow
  function go(v) {
    const n = terrain.normalAt(p.x, p.z), x = Math.sin(s.heading), z = -Math.cos(s.heading), y = -(n.x * x + n.z * z) / n.y, k = v / Math.hypot(x, y, z);
    s.velocity.x = k * x; s.velocity.y = k * y; s.velocity.z = k * z;
  }
  function getUp(dt) {
    if (s.fallen || out.slide) { // (slide: getting nowhere, off to an open spot without a fall)
      if (s.fallen && s.fallTime < REST) return;
      const dx = out.x - p.x, dz = out.z - p.z, far = Math.hypot(dx, dz), step = Math.min(far, dt * Math.min(7, 0.8 + 3.2 * far));
      if (far > 1e-3) { p.x += dx / far * step; p.z += dz / far * step; if (!s.airborne) p.y = terrain.heightAt(p.x, p.z); }
      if (s.fallen || (far > 0.3 && (rising += dt) < (out.free ? 5 : 2))) return;
      out.slide = false; rising = 0;
    }
    // up: a quick turn on the spot, faster as the board comes round
    const left = turn(out.heading - s.heading), by = Math.max(-TURN * dt, Math.min(TURN * dt, left));
    s.heading += by;
    go(PUSH_OFF * Math.max(0.15, 1 - Math.abs(left) / 1.2));
    if (Math.abs(left) <= TURN * dt + 0.03 || (rising += dt) > UP) { s.heading = out.heading; go(PUSH_OFF); out = null; kept = KEPT; rising = 0; }
  }
  // down: where water would run to from here; on the flat the way the mountain falls round about, and the way the line goes
  function down() {
    let x = p.x, z = p.z;
    for (let i = 0; i < RUNS[1]; i++) {
      const n = terrain.normalAt(x, z), l = Math.hypot(n.x, n.z);
      if (l < 0.02) break;
      x += n.x / l * RUNS[0]; z += n.z / l * RUNS[0];
    }
    if (Math.hypot(x - p.x, z - p.z) > 6) return Math.atan2(x - p.x, -(z - p.z));
    const d = Math.min(route.project(p.x, p.z).d, route.length - AHEAD - 1), a = route.headingDeg(d, d + AHEAD) * Math.PI / 180, e = 5;
    const gx = (terrain.heightAt(p.x - e, p.z) - terrain.heightAt(p.x + e, p.z)) / (2 * e), gz = (terrain.heightAt(p.x, p.z - e) - terrain.heightAt(p.x, p.z + e)) / (2 * e);
    return Math.atan2(0.3 * Math.sin(a) + gx, -(-0.3 * Math.cos(a) + gz));
  }
  return {
    step(dt, input) {
      const was = { x: p.x, z: p.z };
      board.step(dt, out && !s.fallen ? { ...input, edge: 0, jump: false } : input); // (getting up, the turn is made for you: steering against it would hold you there)
      if (out) {
        getUp(dt);
        const by = s.fallen || out?.free ? null : hits.check(s);
        if (by) { board.block(by.spot ?? was, by.out ?? { x: 0, z: 0 }); }
        return;
      }
      if (trees && !s.fallen) trees.steer(s, dt);
      if (kept > 0) {
        kept -= dt;
        const v = s.velocity, l = Math.hypot(v.x, v.y, v.z);
        if (!s.airborne && !(input.brake > 0.05) && l > 0.5 && l < PUSH_OFF) { const k = PUSH_OFF / l; v.x *= k; v.y *= k; v.z *= k; }
      }
      const hit = hits.check(s);
      const no = s.airborne || s.fallen || input.brake > 0.05;
      still = no || s.speed > STILL[0] ? 0 : still + dt;
      if (no || s.speed > SAME[0]) slow = 0; else { if (!slow) from = { x: p.x, z: p.z }; slow += dt; }
      if (!at || no || Math.hypot(p.x - at.x, p.z - at.z) > HELD[0]) { at = { x: p.x, z: p.z }; held = 0; } else held += dt;
      if (held > HELD[1]) { // (free: straight out, whatever stands in between)
        out = { ...hits.wayOut(p.x, p.z, terrain.heightAt, down()), slide: true, free: true }; held = still = slow = rising = 0;
        return;
      }
      const nowhere = slow > SAME[1] && Math.hypot(p.x - from.x, p.z - from.z) < SAME[2];
      if (slow > SAME[1]) slow = 0;
      if (!hit) {
        if (still > STILL[1] || nowhere) { const way = hits.wayOut(p.x, p.z, terrain.heightAt, down()); out = nowhere ? { ...way, slide: true } : { x: p.x, z: p.z, heading: way.heading }; still = slow = rising = 0; }
        return;
      }
      if (!hit.knock) { board.block(hit.spot, hit.out); return; }
      falls++;
      board.knockDown(was);
      out = hits.wayOut(p.x, p.z, terrain.heightAt, down()); rising = 0;
    },
    reset() { out = null; kept = 0; still = slow = rising = held = 0; at = null; hits.reset(); },
    get falls() { return falls; },
  };
}
