// Test rider: follows a route so we can check a whole descent automatically.
// Debug only (game/index.html?autopilot, and Node tests). Pure JS, no imports.
//
// Pure pursuit: aim at a point `lookahead` metres further down the line, edge towards it
// in proportion to the heading error. Above `maxSpeed` it adds a little brake, the way a
// cautious rider scrubs speed. Slow on the flat (a summit ridge, a run-out) it pushes, as a rider skates. Not meant to ride well — meant to prove the run is rideable
// and that physics + terrain hold together from top to bottom.

export function createAutopilot(route, { lookahead = 28, gain = 2.2, maxSpeed = 13 } = {}) {
  let progress = 0;
  function poll(state) {
    const p = state.position;
    const proj = route.project(p.x, p.z);
    progress = Math.max(progress, proj.d);
    const target = route.pointAt(proj.d + lookahead);
    const want = Math.atan2(target.x - p.x, -(target.z - p.z));
    // steer relative to travel direction once moving, nose direction when slow
    const v = state.velocity, vh = Math.hypot(v.x, v.z);
    const cur = vh > 1.5 ? Math.atan2(v.x, -v.z) : state.heading;
    let err = want - cur;
    while (err > Math.PI) err -= 2 * Math.PI;
    while (err < -Math.PI) err += 2 * Math.PI;
    // + error = target to the right = toeside; nothing in the air (an edge pressed there would spin)
    const edge = state.airborne ? 0 : Math.max(-1, Math.min(1, err * gain));
    // scrub speed with a partial skid, never in the air
    const brake = !state.airborne && vh > maxSpeed ? Math.min(0.9, (vh - maxSpeed) / 2.5) : 0;
    // walking pace: push (the physics makes pushing do nothing on a real slope)
    const push = !state.airborne && vh < 3 && brake === 0 ? 1 : 0;
    return { edge, brake, crouch: 0, jump: false, push };
  }
  return { poll, get progress() { return progress; }, offset: (s) => route.project(s.position.x, s.position.z).offset };
}
