// The pretend rider of the gully (gully.html?autopilot, and Node tests): swings from wall to wall down the course
// (resorts/gully/course.json: `aim`, up the outside wall of each bend) instead of keeping to the middle as autopilot.js
// does. In the straights with bumps and lips he keeps to the middle, so he meets them square. Pure JS, no imports.
//
// createGullyPilot(route, course, { up, ahead, gain }) -> { poll(state) -> board.js input, aim }
//   up     how much of the way out to swing (course.json `aim`: metres to the side, + right): 1 all of it
//   ahead  s of riding ahead to aim at (never nearer than 9 m)
//   care   how much he brakes when he's going too fast to get back to his line (0 never .. 1)

export function createGullyPilot(route, course, { up = 1, ahead = 0.95, gain = 2.4, care = 0 } = {}) {
  const read = (list, d) => {
    const i = Math.min(list.length - 1.001, Math.max(0, d / course.every)), k = Math.floor(i);
    return list[k] + (list[k + 1] - list[k]) * (i - k);
  };
  const aim = (d) => {
    const p = route.pointAt(d), q = route.pointAt(d + 1), b = route.pointAt(d - 1);
    const tx = q.x - b.x, tz = q.z - b.z, l = Math.hypot(tx, tz) || 1;
    const side = up * read(course.aim, d);
    return { x: p.x - (tz / l) * side, z: p.z + (tx / l) * side, side };
  };
  function poll(state) {
    const p = state.position, v = state.velocity, vh = Math.hypot(v.x, v.z);
    const to = aim(route.project(p.x, p.z).d + Math.max(9, vh * ahead));
    const want = Math.atan2(to.x - p.x, -(to.z - p.z));
    const cur = vh > 1.5 ? Math.atan2(v.x, -v.z) : state.heading;
    let err = want - cur;
    while (err > Math.PI) err -= 2 * Math.PI;
    while (err < -Math.PI) err += 2 * Math.PI;
    const edge = state.airborne ? 0 : Math.max(-1, Math.min(1, err * gain));
    const wide = Math.min(1, Math.max(0, (Math.abs(err) - 0.22) / 0.35)) * Math.min(1, Math.max(0, (vh - 13) / 6));
    return { edge, brake: state.airborne ? 0 : 0.6 * care * wide, crouch: 0, jump: false, push: !state.airborne && vh < 3 ? 1 : 0 };
  }
  return { poll, aim };
}
