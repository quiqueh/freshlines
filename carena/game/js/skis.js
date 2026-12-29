// Ski physics: the same engine as the board (board.js: a point mass on the snow, carving arcs, skids),
// with skis' numbers. Pure JS, no imports beyond board.js: runs in Node tests and in the browser.
//
// What changes on skis (heading = where the ski tips point; edgeAngle + = tipped to the right, turning right):
//   - longer, steadier carves: ~14 m sidecut (a board 7.5 m), more edge before they wash out
//   - quicker edge changes: two skis roll from edge to edge, no heel/toe swap
//   - brake: slow, a snowplough (tips together, wedge drag, steer by weighting one ski); faster,
//     a parallel hockey stop (both skis thrown across), blended around ploughSpeed
//   - skating and double-poling: pushes work up to a brisk jog, not just walking pace
//   - a lower tuck
// The state is the board's (position, velocity, heading, edgeAngle, airborne, speed, slip, crouch,
// jumpLoad, pushing, surface) plus plough 0..1, so camera, tracks, sound and autopilot work unchanged.
import { createBoard } from './board.js';

export const SKI_PARAMS = {
  mass: 82,              // skier + skis + boots, kg
  cdaCrouch: 0.33,       // m², a ski tuck is tighter than a board crouch

  sidecutRadius: 14,     // m, an all-mountain / giant slalom-ish ski
  maxEdgeDeg: 65,
  edgeEngageHiDeg: 20,   // two skis bite a little earlier than one wide board
  edgeTau: 0.07,         // s, quicker into the new edge...
  edgeRateMax: 6.0,      // rad/s, ...and through flat
  gripMax: 2.2,
  slipHoldDeg: 9,

  pivotRate: 1.8,        // rad/s, stepping the skis round at walking pace
  pivotFadeSpeed: 3.0,

  brakeEdgeDeg: 40,      // hockey stop: both uphill edges
  brakePivotRate: 6.5,

  ploughSpeed: 5,        // m/s (18 km/h): below, the brake is a snowplough; above, a hockey stop
  muPlough: 0.4,
  ploughTurnRate: 0.9,

  pushImpulse: 1.0,      // m/s per skate step / double-pole
  pushPeriod: 0.7,
  pushFadeLo: 2.5,       // m/s, skating keeps working to a brisk jog...
  pushMaxSpeed: 4.5,     // ...(~16 km/h), still never a boost on a real slope
};

// Carena's skis (tasks/plan-skier.md step 4, picked out of three): they go from edge to edge a little slower, as in the carving video at real
// speed: from flat to leaning 48 degrees in a third of a second. Laid over the ones above; his body goes by them too (figure-ski.js)
// (and backwards, after a 180, right stays right; and a brake pressed gently stops him, it doesn't take him round: both as on the board)
export const CARVE_PARAMS = { edgeTau: 0.085, edgeRateMax: 3.7, rightIsRight: 1, brakeSkids: 1 };

export function createSkis({ terrain, start, params, surfaceAt = null } = {}) {
  return createBoard({ terrain, start, surfaceAt, params: { ...SKI_PARAMS, ...(params || {}) } });
}
