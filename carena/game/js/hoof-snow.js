// The snow that flies off hooves and paws: a fan of clods and grains with thin shreds of powder between them, lit as the rider's (spray.js). Resort-agnostic.
//
// createHoofSnow({ terrain, look, soft, most, close }) -> { object3d, kick({ x, y, z, hard, vx, vz, big, cloud }), bit(x, y, z, vx, vy, vz, life, cloud, size, strength), update(dt, go), reset(), dispose(), count }
//   soft    (x, z) -> 0..1, how loose the snow is there: off bare ice next to nothing flies
//   close   seen from so near that a clod isn't a dot any more: a broken lump, lit from its sun side
//   go      m/s: how fast the eye goes along with it, if it does: a bit leaves a streak only as far as it is quicker or slower
//   kick    a hoof struck or left the snow there (four-legs.js `falls`): hard 0..1, vx vz how fast the animal goes (m/s), big: how much snow beside an isard's hoof; cloud: how much of it hangs, beside the clods; sun: 0..1, how much sun gets there (1 unless told)
//   bit     one of them alone: from where, how fast, for how long (s); cloud 0 a crumb, 1 a shred of powder; m across; how much it covers
// Each bit is written once, when it leaves; the graphics chip works out where it is from then on.
import * as THREE from 'three';
import { createSnowLight } from './snow-light.js';

const DRAG = [1.7, 3.2], FALL = [8.6, 0.7]; // 1/s, m/s2: grains, cloud

export function createHoofSnow({ terrain, look, soft = () => 1, most = 10000, close = false }) {
  const quad = new THREE.InstancedBufferGeometry(), list = (n) => new THREE.InstancedBufferAttribute(new Float32Array(most * n), n).setUsage(THREE.DynamicDrawUsage);
  quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3)); quad.setIndex([0, 1, 2, 2, 1, 3]);
  const from = list(4), way = list(4), kind = list(4); quad.setAttribute('aFrom', from); quad.setAttribute('aWay', way); quad.setAttribute('aKind', kind); const lit = list(1); quad.setAttribute('aLit', lit); quad.instanceCount = most;
  const uniforms = { uGo: { value: new THREE.Vector3() }, uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uScale: { value: 600 }, uSun: { value: look?.sunDirection ?? new THREE.Vector3(0, 1, 0) }, uSunC: { value: new THREE.Vector3(3, 3, 3) }, uSkyC: { value: new THREE.Vector3(1, 1.1, 1.3) } };
  const material = new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false,
    vertexShader: /* glsl */`
      attribute vec4 aFrom, aWay, aKind; // from: where, when; way: how fast, for how long; kind: 0 grain 1 cloud, size, strength, seed
      attribute float aLit; varying float vLit; uniform vec3 uGo; uniform float uTime, uScale; uniform vec2 uRes; varying vec2 vQ, vHalf; varying float vA, vKind, vSeed, vAge; varying vec3 vView;
      vec3 fly(float t) { float k = mix(${DRAG[0].toFixed(2)}, ${DRAG[1].toFixed(2)}, aKind.x) * (0.75 + 0.7 * aKind.w), g = mix(${FALL[0].toFixed(2)}, ${FALL[1].toFixed(2)}, aKind.x); return aFrom.xyz + aWay.xyz * (1.0 - exp(-k * t)) / k - vec3(0.0, 0.5 * g * t * t, 0.0); }
      void main() {
        float t = uTime - aFrom.w, u = t / max(aWay.w, 1e-3); vKind = aKind.x; vSeed = aKind.w; vAge = u; vLit = aLit; vQ = vHalf = vec2(1.0); vA = 0.0; vView = vec3(0.0, 0.0, 1.0);
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0); if (aWay.w <= 0.0 || u < 0.0 || u >= 1.0) return;
        vec3 p = fly(t), q = fly(max(0.0, t - 0.012)) + uGo * 0.012;${close ? ' q = mix(p, q, 0.7);' : ''} vec4 a = projectionMatrix * viewMatrix * vec4(p, 1.0), b = projectionMatrix * viewMatrix * vec4(q, 1.0); if (a.w < 0.3 || b.w < 0.3) return;
        float size = aKind.y * (vKind > 0.5 ? 0.6 + 1.7 * sqrt(u) : 1.0), px = size * uScale / a.w, w = min(max(px, vKind > 0.5 ? 2.0 : 1.2), 220.0); // (smaller than a point: fainter, not bigger)
        vec2 s0 = a.xy / a.w * uRes * 0.5, s1 = b.xy / b.w * uRes * 0.5, d = s0 - s1; float l = vKind > 0.5 ? 0.0 : min(length(d), 40.0); vec2 ax = l > 0.3 ? normalize(d) : vec2(1.0, 0.0), ay = vec2(-ax.y, ax.x);
        float hw = 0.5 * w, hl = hw + 0.5 * l; vec2 at = s0 - ax * l * 0.5 + ax * position.x * hl + ay * position.y * hw; gl_Position = vec4(at / (uRes * 0.5) * a.w, a.z, a.w);
        vQ = vec2(position.x * hl, position.y * hw); vHalf = vec2(hl, hw); vView = normalize(p - cameraPosition);
        vA = aKind.z * (vKind > 0.5 ? smoothstep(0.0, 0.08, u) * (1.0 - u) : 1.0 - u * u * u) * min(1.0, px * px / (w * w)) * (hw * 2.0 / (hw * 2.0 + 0.7 * l)) * smoothstep(${close ? '0.3, 0.9' : '0.4, 1.6'}, a.w);
      }`,
    fragmentShader: /* glsl */`
      float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f *= f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
      uniform vec3 uSun, uSunC, uSkyC; varying float vLit; varying vec2 vQ, vHalf; varying float vA, vKind, vSeed, vAge; varying vec3 vView;
      void main() {
        float core = max(vHalf.x - vHalf.y, 0.0), r = length(vec2(max(abs(vQ.x) - core, 0.0), vQ.y)) / vHalf.y, a;
        if (vKind > 0.5) { vec2 q = vQ / vHalf.y * 2.2 + vSeed * 37.0; float n = 0.55 * n2(q) + 0.3 * n2(q * 2.6 + 5.0) + 0.15 * n2(q * 6.1 + 11.0), torn = 0.34 + 0.30 * vAge; a = smoothstep(torn, torn + 0.22, n) * (1.0 - r * r) * step(r, 1.0); } else a = 1.0 - smoothstep(0.35, 1.0, r);${close ? `
        vec2 at = vec2(sign(vQ.x) * max(abs(vQ.x) - core, 0.0), vQ.y) / vHalf.y; float lump = 0.0;
        if (vKind < 0.5) a *= 1.0 - 0.85 * smoothstep(0.0, 1.0, core / vHalf.x) * smoothstep(0.1, 1.0, abs(vQ.x) / vHalf.x);
        if (vKind < 0.5 && vHalf.y > 1.2) { float s = vSeed * 61.0; vec2 dir = at / max(r, 1e-3); float rr = r / (0.62 + 0.30 * n2(dir * 1.3 + s) + 0.12 * n2(dir * 3.1 + s)); lump = smoothstep(1.2, 2.5, vHalf.y) * (1.0 - smoothstep(0.3, 0.6, core / vHalf.x)); a = mix(a, 1.0 - smoothstep(0.78, 1.0, rr), lump); }` : ''}
        a *= vA; if (a < 0.004) discard;
        float c = clamp(dot(uSun, -vView), -1.0, 1.0), al = acos(c), side = (sin(al) + (3.14159 - al) * c) / 3.14159 * (0.7 + 0.3 * vSeed); if (vKind > 0.5) side = mix(side, 0.5, 0.5);${close ? `
        if (lump > 0.0) { vec3 n = normalize(vec3(at + 0.7 * (vec2(n2(at * 2.3 + vSeed * 19.0), n2(at * 2.3 + vSeed * 43.0)) - 0.5), sqrt(max(0.05, 1.0 - r * r)))); side = mix(side, 0.12 + 0.88 * max(0.0, dot(n, (viewMatrix * vec4(uSun, 0.0)).xyz)), lump); }` : ''}
        float g = 0.6, hg = (1.0 - g * g) / pow(1.0 + g * g + 2.0 * g * c, 1.5) / 12.566;
        gl_FragColor = vec4((0.9 * (uSunC * vLit * side * 1.4 + uSkyC * 1.2) / 3.14159 + uSunC * vLit * hg * 0.35)${look?.snowLike ? ' * 0.68' : ''}, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }` });
  const mesh = new THREE.Mesh(quad, material), res = new THREE.Vector2(); mesh.frustumCulled = false; mesh.renderOrder = 3; mesh.name = 'hoof snow'; mesh.visible = false;
  mesh.onBeforeRender = (r, _s, cam) => { r.getDrawingBufferSize(res); uniforms.uRes.value.copy(res); uniforms.uScale.value = res.y * 0.5 * cam.projectionMatrix.elements[5]; };
  const light = createSnowLight({ terrain, look, sun: uniforms.uSunC.value, sky: uniforms.uSkyC.value }), where = { x: 0, y: 0, z: 0 };
  let next = 0, time = 0, until = -1, count = 0, seed = 7, fresh = false; const r01 = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  function kick({ x, y, z, hard = 1, vx = 0, vz = 0, big = 1, cloud: mist = 1, sun: open = 1 }) {
    const loose = soft(x, z), speed = Math.hypot(vx, vz), n = Math.round(big * (26 + 50 * hard) * (0.4 + 0.6 * Math.min(1, speed / 9)) * (0.15 + 0.85 * loose)), clouds = Math.round(mist * big * (5 + 17 * hard) * Math.max(0, loose * 1.2 - 0.2)), lean = r01() * 6.283; // (it goes more to one side, never the same)
    for (let j = 0; j < n + clouds; j++) {
      const i = next, cloud = j >= n, q = r01(), a = lean + (r01() + r01() - 1) * 3.5, out = (cloud ? 0.3 + 1.9 * q : 0.5 + 1.9 * q) * (0.5 + 0.5 * hard), carry = cloud ? 0.10 + 0.55 * r01() : 0.12 + 0.46 * r01(), life = cloud ? 0.35 + 0.65 * r01() : 0.32 + 0.45 * r01(); next = (next + 1) % most;
      from.setXYZW(i, x + 0.07 * Math.cos(a), y + 0.02, z + 0.07 * Math.sin(a), time); way.setXYZW(i, vx * carry + out * Math.cos(a), (cloud ? 0.3 + 2.9 * (1 - q) * r01() : 0.9 + 3.3 * r01()) * (0.55 + 0.45 * hard), vz * carry + out * Math.sin(a), life);
      kind.setXYZW(i, cloud ? 1 : 0, cloud ? (0.35 + 0.65 * big) * (0.14 + 0.34 * r01() ** 2) : 0.008 + 0.042 * r01() ** 3, cloud ? 0.30 + 0.22 * hard : 0.95, r01()); lit.setX(i, open); until = Math.max(until, time + life);
    }
    where.x = x; where.y = y; where.z = z; count += n + clouds; fresh = true;
  }
  function bit(x, y, z, vx, vy, vz, life, cloud, size, strength) {
    const i = next; next = (next + 1) % most; from.setXYZW(i, x, y, z, time); way.setXYZW(i, vx, vy, vz, life); kind.setXYZW(i, cloud, size, strength, r01()); lit.setX(i, 1);
    until = Math.max(until, time + life); where.x = x; where.y = y; where.z = z; count++; fresh = true;
  }
  return {
    object3d: mesh, kick, bit,
    update(dt, go = null) { time += dt; if (go) uniforms.uGo.value.set(go.x, go.y, go.z); uniforms.uTime.value = time; mesh.visible = time < until; if (!mesh.visible) return; light.update(where, dt); if (fresh) { from.needsUpdate = way.needsUpdate = kind.needsUpdate = lit.needsUpdate = true; fresh = false; } },
    reset() { way.array.fill(0); fresh = true; until = -1; mesh.visible = false; light.reset(); },
    dispose() { quad.dispose(); material.dispose(); }, get count() { return count; },
  };
}
