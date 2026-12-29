// The wind in the riders' clothes (tasks/plan-rider-real.md, step 2c): stiff cloth that flickers. Still when he stands; the faster he goes the
// more and the quicker it moves, most at the jacket's hem, less at the hood, sleeves and trouser legs, nothing where the cloth lies on him.
// After a turn or a landing the loose edges swing on for a moment. It only draws: the ride never reads it.
// No imports, so it runs in Node too (game/test/cloth-wind.test.js).
//
// createWind(THREE) -> {
//   wear(mesh, kind, { stiffLegs })   puts it on a skinned mesh. kind: per point 0 jacket, 1 trousers, other: never moves (or one number for all);
//                                     stiffLegs: m, the trouser legs hide a stiff boot up to here
//   update(state, figure, dt, snap)   each picture, after the figure has been placed (state: board.js; figure: figure.js)
//   uniforms
// }
export const FLICK = 0.065;                 // m: how far the loosest edge flies out at full speed...
export const FULL = 25;                     // m/s, ...which is this
export const RUSH = { full: 36, more: 0.4 }; // (`rush`) and on: at this speed, so much more again
const BILLOW = 0.012;                       // m: and how far it stands out all the time then
const SWING = { rate: 2.4, damp: 0.28, most: 0.045 }; // Hz, share of critical, m: the loose edges after a turn or a landing
const G = 9.81;

const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const ARM = /^(upper|upTwist|elbow|fore)/, HAND = /^(hand|thumb|index|middle|ring|little|own-)/;

/** How loose the cloth is at each point (0..1) and which way it can fly out: [x, y, z] * looseness per point, standing.
 *  joints: { name: [x, y, z] } where they are, standing; names: the joints' names as skinIndex counts them */
export function looseness({ position, normal, skinIndex, skinWeight, kind, names, joints, stiffLegs = 0 }) {
  const n = position.length / 3, out = new Float32Array(n * 3), of = typeof kind === 'number' ? () => kind : (i) => kind[i];
  const arm = (i) => { let a = 0; for (let j = 0; j < 4; j++) { const m = names[skinIndex[i * 4 + j]]; if (ARM.test(m) || HAND.test(m)) a += skinWeight[i * 4 + j]; } return a; };
  // the jacket's lower edge isn't level: how low it comes, all round
  const ROUND = 24, hem = new Array(ROUND).fill(9), turn = (x, z) => ((Math.atan2(z, x - joints.pelvis[0]) / (2 * Math.PI) + 1) % 1) * ROUND;
  for (let i = 0; i < n; i++) if (of(i) === 0 && arm(i) < 0.2) { const k = Math.floor(turn(position[i * 3], position[i * 3 + 2])) % ROUND; hem[k] = Math.min(hem[k], position[i * 3 + 1]); }
  const low = Math.min(...hem), edge = (x, z) => { const t = turn(x, z) - 0.5 + ROUND, k = Math.floor(t), f = t - k, h = (j) => (hem[j % ROUND] > 8 ? low : hem[j % ROUND]); return h(k) * (1 - f) + h(k + 1) * f; };
  const shoulder = joints.upperL[1], chin = joints.neck[1], knee = joints.shinL[1];
  for (let i = 0; i < n; i++) {
    const k = of(i); if (k !== 0 && k !== 1) continue;
    const x = position[i * 3], y = position[i * 3 + 1], z = position[i * 3 + 2], s = z < 0 ? 'L' : 'R', a = k === 0 ? arm(i) : 0;
    let loose, cx, cz; // and the middle of what it hangs round, at this height
    const between = (p, q) => { const t = Math.min(1, Math.max(0, (p[1] - y) / (p[1] - q[1]))); cx = p[0] + (q[0] - p[0]) * t; cz = p[2] + (q[2] - p[2]) * t; };
    if (k === 1) {
      const T = joints['thigh' + s], K = joints['shin' + s], F = joints['foot' + s]; if (y > knee) between(T, K); else between(K, F);
      const behind = step(0.04, -0.06, x - cx);
      loose = 0.46 * step(knee, knee - 0.20, y) + 0.22 * behind * step(knee + 0.02, knee + 0.14, y) * step(low - 0.02, low - 0.16, y);
      if (stiffLegs) loose *= step(stiffLegs - 0.07, stiffLegs + 0.09, y);
    } else if (a > 0.5) {
      const U = joints['upper' + s], E = joints['fore' + s], H = joints['hand' + s]; if (y > E[1]) between(U, E); else between(E, H);
      loose = 0.36 * step(U[1] - 0.05, U[1] - 0.18, y) * step(H[1] + 0.02, H[1] + 0.12, y);
    } else {
      cx = joints.pelvis[0]; cz = 0;
      const h = y - edge(x, z), behind = step(0.10, -0.06, x - cx), flap = 1 - step(0, 0.36, h);
      loose = Math.max(flap * (0.4 + 0.6 * behind), 0.26 * behind * step(shoulder - 0.04, shoulder - 0.20, y));
      if (y > shoulder) loose = Math.max(loose, 0.5 * step(shoulder + 0.02, chin, y) * step(joints.chest2[0] + 0.02, joints.chest2[0] - 0.07, x)); // the hood, behind his neck
      loose *= 1 - step(0.15, 0.5, a);
    }
    if (loose < 0.004) continue;
    let dx = x - cx, dz = z - cz, l = Math.hypot(dx, dz) || 1; dx = 0.65 * dx / l + 0.35 * normal[i * 3]; dz = 0.65 * dz / l + 0.35 * normal[i * 3 + 2]; const dy = 0.2 * normal[i * 3 + 1]; l = Math.hypot(dx, dy, dz) || 1;
    out[i * 3] = loose * dx / l; out[i * 3 + 1] = loose * dy / l; out[i * 3 + 2] = loose * dz / l;
  }
  // points that lie on the same spot (a seam of the picture, or where two pieces meet) go the same way, or the cloth would open there
  const at = new Map();
  for (let i = 0; i < n; i++) { const id = `${position[i * 3]},${position[i * 3 + 1]},${position[i * 3 + 2]}`, o = at.get(id); if (o) o.push(i); else at.set(id, [i]); }
  for (const same of at.values()) if (same.length > 1) for (let j = 0; j < 3; j++) { let m = 0; for (const i of same) m += out[i * 3 + j]; for (const i of same) out[i * 3 + j] = m / same.length; }
  return out;
}

/** A sculpted rider is one skin, jacket and trousers grown together: cut open along the hem, or the hem would drag the trousers out with it.
 *  Every triangle from one to the other stays on the trousers, with its own copies of the jacket's points.
 *  -> { index, copies: [the points copied], beside: [the trousers' points next to each] } */
export function openHem(index, kind) {
  const out = new Uint32Array(index), copies = [], beside = [], to = new Map();
  for (let i = 0; i < out.length; i += 3) {
    const k = [0, 1, 2].map((j) => kind[index[i + j]]); if (!k.includes(0) || !k.includes(1)) continue;
    for (let j = 0; j < 3; j++) if (k[j] === 0) { const v = index[i + j]; if (!to.has(v)) { to.set(v, copies.length); copies.push(v); beside.push(new Set()); } const c = to.get(v); out[i + j] = kind.length + c; for (let m = 0; m < 3; m++) if (k[m] === 1) beside[c].add(index[i + m]); }
  }
  return { index: out, copies, beside: beside.map((b) => [...b]) };
}

/** The wind as numbers. blow(v, pull, light, dt): v: the speed; pull: what pulls the cloth sideways off him, [x, y, z] m/s2; light: 1 falling freely, 0 standing */
export function createGust({ rush = false } = {}) {
  const x = [0, 0, 0, 0], u = [0, 0, 0, 0], w = 2 * Math.PI * SWING.rate, o = { time: 0, flick: 0, billow: 0, swing: [0, 0, 0], lift: 0 };
  return Object.assign(o, {
    settle() { x.fill(0); u.fill(0); o.flick = o.billow = o.lift = 0; o.swing.fill(0); },
    blow(v, pull, light, dt) {
      const s = step(2, FULL, v) + (rush ? RUSH.more * step(FULL, RUSH.full, v) : 0), to = [...pull.map((p) => (0.8 * p) / (w * w)), 0.4 * light * SWING.most];
      o.time = (o.time + dt * 2 * Math.PI * (2 + 0.2 * Math.min(v, rush ? RUSH.full : 30))) % (2000 * Math.PI); // the waves run down the cloth, quicker with speed: 2 a second .. 8
      const ease = 1 - Math.exp(-dt / 0.25); o.flick += (FLICK * s - o.flick) * ease; o.billow += (BILLOW * s - o.billow) * ease;
      for (let n = Math.max(1, Math.ceil(dt / 0.01)), h = dt / n; n--;) for (let i = 0; i < 4; i++) { u[i] += h * (w * w * (to[i] - x[i]) - 2 * SWING.damp * w * u[i]); x[i] += h * u[i]; }
      const l = Math.hypot(x[0], x[1], x[2]), k = l > 1e-9 ? (SWING.most * Math.tanh(l / SWING.most)) / l : 0;
      for (let i = 0; i < 3; i++) o.swing[i] = x[i] * k;
      o.lift = Math.min(SWING.most, Math.max(0, x[3]));
    },
  });
}

// where the cloth is now: three waves running down it, never in step, coming and going. An open edge stands out from him, a sleeve or a leg only
// ripples (or it would swell like a balloon); more on the side where the wind leaves him
const PARS = `attribute vec4 aLoose; varying float vUnder; uniform float uWindTime, uWindFlick, uWindBillow, uWindLift; uniform vec3 uWindAir, uWindSwing; float windOut = 0.0; vec3 windWay = vec3( 0.0 );`;
const NORMAL = `{ float loose = length( aLoose.xyz ); vUnder = aLoose.w * min( 1.0, ( uWindFlick + uWindLift ) / 0.02 );
  if ( loose > 0.004 ) {
    windWay = normalize( ( skinMatrix * vec4( aLoose.xyz, 0.0 ) ).xyz ); float t = uWindTime;
    float lee = mix( 0.3, 1.0, smoothstep( -0.4, 0.5, dot( windWay, uWindAir ) ) );
    const vec3 ka = vec3( 5.0, 24.0, 9.0 ), kb = vec3( 13.0, 17.0, -20.0 ), kc = vec3( -21.0, 40.0, 29.0 );
    float a = dot( ka, position ) + t, b = dot( kb, position ) + 1.31 * t + 1.7, c = dot( kc, position ) + 1.73 * t + 4.1;
    float come = 0.62 + 0.38 * sin( 4.0 * position.y + 9.0 * position.z + 0.21 * t );
    float flick = uWindFlick * lee * come * loose;
    windOut = flick * ( 0.42 * loose + 0.28 * sin( a ) + 0.15 * sin( b ) + 0.07 * sin( c ) ) + loose * loose * ( uWindBillow * lee + uWindLift + max( 0.0, dot( windWay, uWindSwing ) ) );
    windWay += loose * loose * ( skinMatrix * vec4( 0.0, 0.9, 0.5 * sin( 6.0 * position.y + 0.83 * t ), 0.0 ) ).xyz; // (flying out, an edge comes up, and wags)
    vec3 slope = ( skinMatrix * vec4( 2.2 * flick * ( 0.28 * cos( a ) * ka + 0.15 * cos( b ) * kb + 0.07 * cos( c ) * kc ), 0.0 ) ).xyz;
    vec3 was = normalize( objectNormal ); objectNormal = was - ( slope - was * dot( slope, was ) );
  } }`;

export function createWind(THREE, { rush = false } = {}) {
  const uniforms = { uWindTime: { value: 0 }, uWindFlick: { value: 0 }, uWindBillow: { value: 0 }, uWindLift: { value: 0 }, uWindAir: { value: new THREE.Vector3(0, 0, 1) }, uWindSwing: { value: new THREE.Vector3() } };
  const gust = createGust({ rush }), last = new THREE.Vector3(), pull = new THREE.Vector3(), felt = new THREE.Vector3(0, -G, 0), axis = new THREE.Vector3(), turn = new THREE.Quaternion(), done = new WeakSet(); let known = false;
  function wear(mesh, kind, { stiffLegs = 0 } = {}) {
    const g = mesh.geometry, A = g.attributes, joints = {}, m = new THREE.Matrix4(), v = new THREE.Vector3(), { bones, boneInverses } = mesh.skeleton;
    bones.forEach((b, i) => { joints[b.name] = v.setFromMatrixPosition(m.copy(boneInverses[i]).invert()).toArray(); });
    const plain = (a) => { if (!a.isInterleavedBufferAttribute && !a.normalized) return a.array; const o = new Float32Array(a.count * a.itemSize); for (let i = 0; i < a.count; i++) for (let j = 0; j < a.itemSize; j++) o[i * a.itemSize + j] = a.getComponent(i, j); return o; };
    const loose = looseness({ position: plain(A.position), normal: plain(A.normal), skinIndex: plain(A.skinIndex), skinWeight: plain(A.skinWeight), kind, names: bones.map((b) => b.name), joints, stiffLegs });
    const { index, copies, beside } = typeof kind === 'number' ? { copies: [] } : openHem(g.index.array, kind), n = A.position.count, all = new Float32Array((n + copies.length) * 4); // w: under the jacket, in its shade
    for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) all[i * 4 + j] = loose[i * 3 + j];
    for (let i = 0; i < copies.length; i++) { all[(n + i) * 4 + 3] = 1; for (const v of beside[i]) all[v * 4 + 3] = 0.3; }
    if (copies.length) {
      // the copies are the trousers going on up under the jacket, higher where it flies more: what is seen when it does. Each moves as the jacket's
      // point over it, 1.4 cm inside it, so no thigh pushes it through
      const P = A.position.array, N = A.normal.array, of = Uint32Array.from(copies, (v) => {
        const l = Math.hypot(...loose.subarray(v * 3, v * 3 + 3)), x = P[v * 3], y = P[v * 3 + 1] + 0.02 + 0.06 * l, z = P[v * 3 + 2]; let best = v, near = 9;
        for (let i = 0; i < n; i++) if (kind[i] === 0) { const d = (P[i * 3] - x) ** 2 + (P[i * 3 + 1] - y) ** 2 + (P[i * 3 + 2] - z) ** 2; if (d < near) near = d, best = i; }
        return best;
      });
      for (const [name, a] of Object.entries(A)) {
        const z = a.itemSize, more = new a.array.constructor((n + copies.length) * z); more.set(a.array);
        of.forEach((o, i) => { const v = name === 'position' || name.startsWith('skin') ? o : beside[i][0]; for (let j = 0; j < z; j++) more[(n + i) * z + j] = a.array[v * z + j] - (name === 'position' ? 0.014 * N[v * 3 + j] : 0); });
        g.setAttribute(name, new THREE.BufferAttribute(more, z, a.normalized));
      }
      g.setIndex(new THREE.BufferAttribute(index, 1));
    }
    g.setAttribute('aLoose', new THREE.BufferAttribute(all, 4));
    for (const mat of [].concat(mesh.material)) {
      if (done.has(mat)) continue; done.add(mat);
      const before = mat.onBeforeCompile, key = mat.customProgramCacheKey();
      mat.onBeforeCompile = (shader, renderer) => {
        before?.call(mat, shader, renderer); Object.assign(shader.uniforms, uniforms);
        const put = (at, more, part = 'vertexShader') => { if (!shader[part].includes(at)) throw new Error(`cloth-wind.js: three changed: ${at}`); shader[part] = shader[part].replace(at, `${at}\n${more}`); };
        put('#include <common>', PARS); put('#include <skinnormal_vertex>', NORMAL); put('#include <skinning_vertex>', 'transformed += windWay * windOut;');
        put('#include <common>', 'varying float vUnder;', 'fragmentShader'); put('#include <map_fragment>', 'diffuseColor.rgb *= 1.0 - 0.6 * smoothstep( 0.0, 0.7, vUnder );', 'fragmentShader');
      };
      mat.customProgramCacheKey = () => key + '|wind-1'; mat.needsUpdate = true;
    }
  }
  function update(s, figure, dt, snap = false) {
    if (!figure) return;
    const V = s.velocity, hips = figure.bone('pelvis');
    if (snap || !known) { gust.settle(); last.set(V.x, V.y, V.z); felt.set(0, -G, 0); known = true; }
    if (dt > 0) {
      // what he feels pull at him: his weight, and the turn or the landing; the cloth hangs that way
      pull.set((last.x - V.x) / dt, (last.y - V.y) / dt - G, (last.z - V.z) / dt); if (pull.length() > 60) pull.setLength(60);
      felt.lerp(pull, 1 - Math.exp(-dt / 0.05)); last.set(V.x, V.y, V.z);
    }
    hips.parent.getWorldQuaternion(turn).invert(); axis.copy(figure.bone('chest2').position).sub(hips.position).normalize();
    pull.copy(felt).applyQuaternion(turn); const along = -pull.dot(axis); pull.addScaledVector(axis, along); // (along his back it only hangs)
    const v = Math.hypot(V.x, V.y, V.z); gust.blow(v, pull.toArray(), Math.min(1, Math.max(0, 1 - along / G)), dt);
    uniforms.uWindTime.value = gust.time; uniforms.uWindFlick.value = gust.flick; uniforms.uWindBillow.value = gust.billow; uniforms.uWindLift.value = gust.lift; uniforms.uWindSwing.value.fromArray(gust.swing);
    if (v > 0.5) uniforms.uWindAir.value.set(-V.x / v, -V.y / v, -V.z / v).applyQuaternion(turn);
  }
  return { wear, update, uniforms };
}
