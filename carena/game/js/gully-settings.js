// The gully's own settings of the shared pieces (features.js), made before any of them reads them: gully.js
// imports this first. Freshlines doesn't load this file.
import { FEATURES } from './features.js';

const params = new URLSearchParams(location.search);
FEATURES.newRider = true;                      // the rider of tasks/plan-rider.md, in clay until he has his clothes
FEATURES.late = params.get('late') !== '0';    // the camera that follows a little after
