// Spray that reads (?spray=0 for the old one): loose snow thrown off the board, lit like the snow
// around it. Resort-agnostic.
//
// createSpray({ terrain, look, softAt }) -> { object3d, update(state, dt, gate), reset(), stats() }
//   gate: false where the track logic says there's no snow to throw (bare ground, rock, in the air)
//
// How much comes off follows two things:
//   - how much snow there is to throw: groomed piste a little, off-piste more, deep powder a lot, knee-deep
//     snow a plume on every turn (softness and depth from conditions.js)
//   - how hard the board works it: a carve's edge load throws a sheet off the edge, a skid a wide fan, and in
//     knee-deep snow the board ploughs a bow wave even running straight
// Three kinds of particle, so it reads as loose snow, not balls:
//   grains  fine specks (1.5-4 cm), many; drawn stretched along their path (a short motion streak), so the sheet
//           off an edge reads as a curtain of loose snow; gone as they land
//   dust    faint, soft, small clouds of fine powder that hang and drift; only where the snow is soft
//   clumps  a few small irregular chunks (5-9 cm) that tumble and fall; only in deep snow
// Light: each grain is a speck of snow lit by the sun on one side: from where you look you see its sunlit share
// (a Lambert sphere's phase: bright with the sun behind you, grey-blue side-on), plus the sky's light, and it
// glows looking towards the sun (forward scattering). The sun is cut where the terrain shades the rider. All in the scene's own units
// (look.info()), tone mapped with the rest.
import * as THREE from 'three';

const MAX = 12000;
const GRAIN = 0, DUST = 1, CLUMP = 2;
const STREAK_S = 0.035;   // s of motion each grain is drawn stretched over
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const DEG = Math.PI / 180;

export function createSpray({ terrain, look, softAt = null }) {
  const pos = new Float32Array(MAX * 3), vel = new Float32Array(MAX * 3);
  const age = new Float32Array(MAX).fill(1e9), life = new Float32Array(MAX), size = new Float32Array(MAX);
  const kind = new Uint8Array(MAX);

  // one quad per particle (instanced), stretched along its motion in the vertex shader
  const quad = new THREE.InstancedBufferGeometry();
  quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
  quad.setIndex([0, 1, 2, 2, 1, 3]);
  const iPos = new THREE.InstancedBufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const iVel = new THREE.InstancedBufferAttribute(vel, 3).setUsage(THREE.DynamicDrawUsage);
  const iLook = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 4), 4).setUsage(THREE.DynamicDrawUsage); // size, alpha, kind, seed
  quad.setAttribute('iPos', iPos);
  quad.setAttribute('iVel', iVel);
  quad.setAttribute('iLook', iLook);
  quad.instanceCount = MAX;

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uScale: { value: 600 }, uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 },
      uSun: { value: look?.sunDirection ?? new THREE.Vector3(0, 1, 0) },
      uSunC: { value: new THREE.Vector3(3, 3, 3) },     // sun irradiance (rgb) where the rider is
      uSkyC: { value: new THREE.Vector3(1, 1.1, 1.3) }, // sky irradiance on a flat surface
    },
    vertexShader: /* glsl */`
      attribute vec3 iPos, iVel; attribute vec4 iLook;
      uniform float uScale; uniform vec2 uRes;
      varying vec2 vQ; varying vec2 vHalf; varying float vA; varying float vKind; varying vec3 vView; varying float vSeed;
      void main() {
        vKind = iLook.z; vSeed = iLook.w;
        vec4 c0 = projectionMatrix * viewMatrix * vec4(iPos, 1.0);
        float streak = vKind < 0.5 ? ${STREAK_S.toFixed(3)} : 0.0;
        vec4 c1 = projectionMatrix * viewMatrix * vec4(iPos - iVel * streak, 1.0);
        float w = max(c0.w, 0.1);
        float d = max(-(viewMatrix * vec4(iPos, 1.0)).z, 0.1);
        float sizePx = max(iLook.x * uScale / d, vKind < 0.5 ? 1.4 : 2.0);
        sizePx = min(sizePx, 160.0);
        vec2 s0 = c0.xy / w * uRes * 0.5, s1 = c1.xy / max(c1.w, 0.1) * uRes * 0.5; // pixels
        vec2 dir = s0 - s1; float len = c1.w > 0.1 ? min(length(dir), 60.0) : 0.0;
        vec2 ax = len > 0.3 ? normalize(dir) : vec2(1.0, 0.0), ay = vec2(-ax.y, ax.x);
        float hw = sizePx * 0.5, hl = hw + len * 0.5;
        vec2 centre = s0 - ax * len * 0.5;
        vec2 px = centre + ax * position.x * hl + ay * position.y * hw;
        gl_Position = vec4(px / (uRes * 0.5) * w, c0.z, w);
        if (iLook.x <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // spent: off screen
        vQ = vec2(position.x * hl, position.y * hw); vHalf = vec2(hl, hw);
        // a stretched grain spreads the same snow over more pixels; dust right at the lens fades out
        vA = iLook.y * (vKind < 0.5 ? hw * 2.0 / (hw * 2.0 + len * 0.7) : 1.0) * smoothstep(0.5, 2.0, d);
        vView = normalize(iPos - cameraPosition);
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uSun, uSunC, uSkyC; uniform float uTime;
      varying vec2 vQ; varying vec2 vHalf; varying float vA; varying float vKind; varying vec3 vView; varying float vSeed;
      const float SPI = 3.14159265;
      void main() {
        // distance to the streak's core (a capsule along x), in units of its half width
        float core = max(vHalf.x - vHalf.y, 0.0);
        vec2 q = vec2(max(abs(vQ.x) - core, 0.0), vQ.y);
        float r = length(q) / vHalf.y;
        float a;
        if (vKind > 1.5) {
          // a clump: an irregular outline (radius wobbling with the angle), turning as it tumbles
          float ang = atan(vQ.y, vQ.x) + uTime * (2.0 + 3.0 * vSeed) * (vSeed > 0.5 ? 1.0 : -1.0);
          float edge = 0.78 + 0.13 * sin(ang * 3.0 + vSeed * 20.0) + 0.09 * sin(ang * 5.0 + vSeed * 7.0);
          a = 1.0 - smoothstep(edge - 0.12, edge, r);
        } else if (vKind > 0.5) {
          a = exp(-r * r * 3.2) * (1.0 - smoothstep(0.85, 1.0, r)); // dust: soft, no edge
        } else {
          a = 1.0 - smoothstep(0.35, 1.0, r);                      // a grain: a soft speck
        }
        a *= vA;
        if (a < 0.003) discard;
        // loose snow: lit side-on by the sun (a clump's sunward side more), never darker than snow in shade,
        // glowing towards the sun
        // the sunlit share of a grain as seen from here (a Lambert sphere's phase: 1 with the sun behind you,
        // ~1/3 side-on, 0 against it), a little different per grain: side-lit spray is grey-blue specks
        float ca = clamp(dot(uSun, -vView), -1.0, 1.0), al = acos(ca);
        float phase = (sin(al) + (SPI - al) * ca) / SPI;
        float side = phase * (0.7 + 0.3 * vSeed);
        if (vKind > 1.5) side *= 0.6 + 0.8 * (0.5 + 0.5 * sin(vQ.x / vHalf.y * 1.2 + vSeed * 6.0));
        if (vKind > 0.5 && vKind < 1.5) side = mix(side, 0.5, 0.5);   // dust: light goes through it
        // the sky's share: from above, and from the snow below (lit by that sky too), so in shade a grain is about
        // as bright as the snow behind it, a touch brighter, not a dark speck
        vec3 rad = 0.9 * (uSunC * side * 1.4 + uSkyC * 1.2) / SPI;
        float c = dot(vView, uSun), g = 0.6;
        float hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5) / (4.0 * SPI);
        rad += uSunC * hg * (vKind > 1.5 ? 0.1 : 0.35);
        gl_FragColor = vec4(rad, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false,
  });
  mat.toneMapped = true;
  const mesh = new THREE.Mesh(quad, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.name = 'spray';
  const _sz = new THREE.Vector2();
  mesh.onBeforeRender = (r, _s, cam) => {
    r.getDrawingBufferSize(_sz);
    mat.uniforms.uRes.value.copy(_sz);
    mat.uniforms.uScale.value = _sz.y * 0.5 * cam.projectionMatrix.elements[5];
  };

  // light where the rider is: the scene's sun and sky, the sun cut where the terrain shades the spot
  let lightTimer = 0, sunVis = 1, snowVis = 1;
  function sunVisible(p, lift = 1) {
    const s = look?.sunDirection;
    if (!s || s.y <= 0.01) return 0;
    const h = Math.hypot(s.x, s.z) || 1e-6, slope = s.y / h;
    for (let d = 8; d < 3000; d *= 1.18) {
      const x = p.x + s.x / h * d, z = p.z + s.z / h * d;
      if (terrain.heightAt(x, z) > p.y + lift + slope * d) return 0;
    }
    return 1;
  }
  function updateLight(p, dt) {
    lightTimer -= dt;
    if (lightTimer > 0 || !look?.info) return;
    lightTimer = 0.25;
    const info = look.info();
    sunVis += (sunVisible(p) - sunVis) * 0.5;
    snowVis += (sunVisible(p, 0.05) - snowVis) * 0.5; // at the snow itself (the trench and its berm)
    const sc = info.sunRGB || [3, 3, 3], sk = info.skyIrradiance || [1, 1, 1];
    mat.uniforms.uSunC.value.set(sc[0] * sunVis, sc[1] * sunVis, sc[2] * sunVis);
    mat.uniforms.uSkyC.value.set(sk[0], sk[1], sk[2]);
  }

  let next = 0, owed = [0, 0, 0], rnd = 7, time = 0;
  const r01 = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);

  // one particle. mode: 'sheet' (off the engaged edge, along the back half of the board), 'fan' (a skid:
  // across the travel, the whole board), 'bow' (knee-deep: up and out over the nose)
  function emit(s, mode, k, power) {
    const i = next; next = (next + 1) % MAX;
    const v = s.velocity, vh = Math.hypot(v.x, v.z) || 1;
    const tx = v.x / vh, tz = v.z / vh;              // travel
    const sx = -tz, sz = tx;                         // right of travel
    const nx = Math.sin(s.heading), nz = -Math.cos(s.heading);   // nose
    const rx = Math.cos(s.heading), rz = Math.sin(s.heading);    // board's right (toe side)
    const side = -Math.sign(s.edgeAngle || 1);       // snow leaves on the outside of the turn
    const p = s.position;
    let along, ox, oz, out, up;
    if (mode === 'sheet') {
      along = -0.1 - 0.65 * r01();                   // tail half: the edge sheds snow as it passes
      ox = rx * side; oz = rz * side;
      out = (1.5 + 2.8 * r01()) * power;
      up = (1.0 + 2.4 * r01()) * (0.6 + 0.4 * power);
    } else if (mode === 'fan') {
      along = (r01() - 0.5) * 1.4;
      const dir = Math.sign(sx * v.x + sz * v.z + 1e-6);
      ox = sx * dir; oz = sz * dir;
      out = (2 + 3.8 * r01()) * power;
      up = (0.8 + 2.6 * r01()) * (0.6 + 0.4 * power);
    } else if (mode === 'burst') {
      // a fall: the body going through the snow throws it on ahead and up, from all along where it lies
      along = (r01() - 0.5) * 1.8;
      const w = (r01() - 0.5) * 1.4;
      ox = tx + sx * w; oz = tz + sz * w;
      out = (1 + 3 * r01()) * power;
      up = (1.2 + 3.2 * r01()) * (0.6 + 0.4 * power);
    } else {
      along = 0.5 + 0.4 * r01();
      const kk = r01() < 0.5 ? -1 : 1;
      ox = sx * kk; oz = sz * kk;
      out = (0.8 + 1.6 * r01()) * power;
      up = (1.6 + 2.4 * r01()) * power;
    }
    const lat = (r01() - 0.5) * 0.25;
    pos[i * 3] = p.x + nx * along + rx * (0.13 * side + lat);
    pos[i * 3 + 1] = p.y + 0.04 + 0.05 * r01();
    pos[i * 3 + 2] = p.z + nz * along + rz * (0.13 * side + lat);
    const carry = k === DUST ? 0.45 : 0.3;           // share of the rider's speed the snow keeps
    const spread = k === GRAIN ? 1.0 : 0.6;
    vel[i * 3] = v.x * carry + ox * out + (r01() - 0.5) * spread;
    vel[i * 3 + 1] = up * (k === DUST ? 0.55 : k === CLUMP ? 0.8 : 1);
    vel[i * 3 + 2] = v.z * carry + oz * out + (r01() - 0.5) * spread;
    kind[i] = k;
    age[i] = 0;
    const deep = s.surface?.deep || 0;
    life[i] = k === DUST ? (0.9 + 1.3 * r01()) * (1 + 0.3 * deep) : k === CLUMP ? 1.5 : 0.5 + 0.5 * r01();
    size[i] = k === DUST ? (0.12 + 0.18 * r01()) * (1 + 0.5 * deep) : k === CLUMP ? 0.05 + 0.04 * r01() : 0.02 + 0.03 * r01();
    iLook.array[i * 4 + 3] = r01();
  }

  // particles per second for this moment, and how hard they're thrown
  function rates(s) {
    const v = s.velocity, vh = Math.hypot(v.x, v.z), p = s.position;
    const powder = softAt ? softAt(p.x, p.z) : 0.5;
    const deep = s.surface?.deep || 0;
    // how much snow there is to throw: groomed piste a little, off-piste more, deep powder a lot
    const snow = 0.45 + 0.7 * Math.min(powder, 1.8) + 0.9 * deep;
    const skid = smooth(5 * DEG, 18 * DEG, s.slip || 0);
    const edge = Math.abs(s.edgeAngle || 0);
    // a carve's edge load: lateral g, roughly, from edge angle and speed
    const load = smooth((12 - 6 * deep) * DEG, 36 * DEG, edge) * smooth(4, 16, vh);
    const sheet = (1 - skid) * load * 9000 * snow;
    const fan = skid * smooth(2, 8, vh) * (0.5 + 0.5 * smooth(4, 15, vh)) * 9000 * snow;
    const bow = deep * smooth(2, 10, vh) * 1600;
    // a fall (state.fallen): a burst of snow while the body tumbles and slides, with a cloud of fine snow
    // whatever the snow is like (a groomed piste gives none to a board)
    const down = s.fallen ? smooth(1, 6, vh) : 0;
    const burst = down * 5000 * snow;
    const power = 0.6 + 0.4 * smooth(5, 20, vh) + 0.3 * deep;
    // dust only where the snow is soft; clumps only where it's deep (shares of the grains)
    return { sheet, fan, bow, burst, power, dust: Math.max(0.05 * smooth(0.5, 1.3, snow), 0.25 * down), clump: 0.01 * smooth(1.0, 1.6, snow) };
  }

  let counts = { grains: 0, dust: 0, clumps: 0 };
  function update(s, dt, gate = true) {
    time += dt;
    mat.uniforms.uTime.value = time;
    updateLight(s.position, dt);
    if (gate && !s.airborne) {
      const R = rates(s);
      const total = R.sheet + R.fan + R.bow + R.burst;
      const pick = () => {
        const x = r01() * total;
        return x < R.sheet ? 'sheet' : x < R.sheet + R.fan ? 'fan' : x < R.sheet + R.fan + R.bow ? 'bow' : 'burst';
      };
      owed[GRAIN] += total * dt; owed[DUST] += total * R.dust * dt; owed[CLUMP] += total * R.clump * dt;
      for (const k of [GRAIN, DUST, CLUMP]) while (owed[k] >= 1) { emit(s, pick(), k, R.power); owed[k] -= 1; }
    } else owed = [0, 0, 0];

    const L = iLook.array;
    let g = 0, du = 0, cl = 0;
    for (let i = 0; i < MAX; i++) {
      if (age[i] > life[i]) { L[i * 4] = 0; L[i * 4 + 1] = 0; continue; }
      age[i] += dt;
      const t = Math.min(1, age[i] / life[i]), k = kind[i];
      const drag = Math.exp(-(k === DUST ? 2.6 : k === CLUMP ? 0.6 : 1.6) * dt);
      vel[i * 3] *= drag; vel[i * 3 + 2] *= drag;
      vel[i * 3 + 1] = vel[i * 3 + 1] * drag - (k === DUST ? 1.0 : 9.0) * dt;
      pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      // grains and clumps landing on the snow become part of it
      if (k !== DUST && pos[i * 3 + 1] < terrain.heightAt(pos[i * 3], pos[i * 3 + 2])) { age[i] = 1e9; L[i * 4] = 0; L[i * 4 + 1] = 0; continue; }
      L[i * 4] = size[i] * (k === DUST ? 1 + 2.0 * t : 1);
      L[i * 4 + 1] = k === DUST ? 0.13 * Math.sin(Math.PI * Math.min(1, t * 1.6 + 0.1)) * (1 - t) : k === CLUMP ? 1 : 1.0 * (1 - t * t);
      L[i * 4 + 2] = k;
      if (k === DUST) du++; else if (k === CLUMP) cl++; else g++;
    }
    counts = { grains: g, dust: du, clumps: cl };
    iPos.needsUpdate = true; iVel.needsUpdate = true; iLook.needsUpdate = true;
  }

  function reset() {
    age.fill(1e9); iLook.array.fill(0); iLook.needsUpdate = true; owed = [0, 0, 0]; lightTimer = 0;
  }

  return { object3d: mesh, update, reset, stats: () => counts, get sunVisibility() { return sunVis; }, get snowSunVisibility() { return snowVis; } };
}
