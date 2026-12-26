// One lap after another: where you are on the way down, and when to take you back to the top.
// Pure JS, no imports: runs in Node tests.
//
// createLap({ finish, route, ground, aside, fade }) -> { update(dt, position) -> 'ride' | 'fade' | 'top', reset(), at }
//   finish  m down the line where the picture starts to fade
//   route   route.js createRoute(points): project(x, z) -> { d, offset }
//   ground  (x, z) -> m from the edge of the made ground (negative: past it)
//   aside   m from the line where you've left the gully for good: back up from there too
//   behind  m back over the top, the wrong way down: there too (there is no way up again)
//   fade    s the picture takes to go white; then 'top', once, and a new lap (reset) begins

export function createLap({ finish, route, ground = () => Infinity, aside = 170, behind = Infinity, fade = 1 }) {
  const over = (p) => { // m back from the top, against the way the line sets off
    const a = route.headingDeg(0, 10) * Math.PI / 180, top = route.pointAt(0);
    return (p.z - top.z) * Math.cos(a) - (p.x - top.x) * Math.sin(a);
  };
  let going = -1, at = { d: 0, offset: 0 };
  return {
    update(dt, p) {
      at = route.project(p.x, p.z);
      if (going < 0 && (at.d >= finish || Math.abs(at.offset) > aside || ground(p.x, p.z) < 60 || (at.d === 0 && behind < Infinity && over(p) > behind))) going = 0;
      if (going < 0) return 'ride';
      going += dt;
      return going >= fade ? 'top' : 'fade';
    },
    /** back up now, wherever you are: the picture fades from here */
    leave() { if (going < 0) going = 0; },
    reset() { going = -1; at = { d: 0, offset: 0 }; },
    get at() { return at; },
  };
}
