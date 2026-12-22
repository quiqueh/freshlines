// Piste marker poles and lifts: what you steer by (no HUD). Resort-agnostic; positions come
// from markers-place.js (pure, tested), shapes are built here.
//
// createMarkers({ resort, terrain, look }) -> { object3d, stats, finishLine, finishLines, solids, update(time, camera) }
//   (solids: { towers, stations }: the lifts' towers and stations on the ground, for obstacles.js)
//   (finishLines: each run's line by its osm_way; finishLine: the first run's)
//   poles: 2 m, in the piste colour with a white band near the top, every ~30 m on both edges.
//   lifts: chair lifts get towers (one per OSM point between the ends), crossarm, two sagging
//   cables, chairs every ~40 m going round the loop (chairs.js) and a simple station at each end; gondolas the
//   same with taller towers and eight-seat cabins (cabins.js), detachable: 5 m/s on the cable, walking pace
//   through the stations, the cable low there so the cabins come down to the platform; drag lifts and platters
//   get smaller single-cable towers; rope tows low posts; magic carpets a strip on the snow.
//   finish (every run): a line across the run (markers-place.js finishLine), two posts at the groomed edges with
//   an "RVRSO Resort" banner between them and a faint blue dye line in the snow. finishLine is
//   returned for the game's crossing test.
//   signs: a red plate with the run's name and an arrow on a post before each fork (placeSigns).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { placePoles, liftSupports, finishLine, placeSigns, liftSolids, prepareLifts, GONDOLA } from './markers-place.js';
import { createLiftLoop } from './lift-loop.js';
import { createChairs } from './chairs.js';
import { createCabins } from './cabins.js';
import { runLine } from './route.js';

const LOGO_URL = new URL('../assets/rvrso-logo.png', import.meta.url).href;
const LOGO2_URL = new URL('../assets/freshlines-logo.jpg', import.meta.url).href;
const LOGO2_ASPECT = 1024 / 571; // the Freshlines logo image, width : height
const FONT = '"Bebas Neue", "Oswald", Impact, "Arial Narrow", sans-serif'; // vintage ski-poster capitals

const POLE_COLOURS = { green: 0x2a8a45, blue: 0x2559b8, red: 0xc0322a, black: 0x1a1a1a };
const CHAIR = { towerH: 10, arm: 2.6, sag: 0.012, spacing: 40, chairDrop: 2.2, speed: 2.3 }; // speed: m/s, a fixed-grip chair
const DRAG = { towerH: 6.5, sag: 0.008 };

// Poles are a few centimetres wide: from ~60 m on they'd fall below a pixel and flicker away.
// This keeps them at least MIN_PX wide on screen (thicker only in the distance, not up close).
const MIN_PX = 1.6;
// The resort has thousands: drawn in patches of ground, so those out of sight (and out of reach of a shadow map) are skipped.
const POLE_PATCH = 800; // m
const viewH = { value: 1080 }, _size = new THREE.Vector2();
function minWidth(mat) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uViewH = viewH;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uViewH;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vec3 base = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float px = 2.0 * distance(base, cameraPosition) / (projectionMatrix[1][1] * uViewH); // metres per pixel there
  transformed.xz *= max(1.0, ${(MIN_PX / 2).toFixed(2)} * px / 0.04);
}`);
  };
  mat.customProgramCacheKey = () => 'baqueira-pole-minwidth-v1';
  return mat;
}

export function createMarkers({ resort, terrain, look }) {
  const group = new THREE.Group();
  group.name = 'markers';
  const heightAt = terrain.heightAt;
  const atm = (m) => (look?.applyAtmosphere ? look.applyAtmosphere(m) : m);
  const stats = { poles: 0, towers: 0, chairs: 0, stations: 0 };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);

  // ---------- poles ----------
  const poles = placePoles(resort.pistes, { heightAt, pisteAt: (x, z) => terrain.maskAt(x, z).piste });
  stats.poles = poles.length;
  if (poles.length) {
    const body = new THREE.CylinderGeometry(0.035, 0.04, 2.0, 6, 1); body.translate(0, 1.0, 0);
    const band = new THREE.CylinderGeometry(0.037, 0.037, 0.25, 6, 1); band.translate(0, 1.6, 0);
    const bodyMat = atm(minWidth(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 })));
    const bandMat = atm(minWidth(new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.4 })));
    const c = new THREE.Color(), n = new THREE.Vector3(), nn = { x: 0, y: 1, z: 0 };
    const patches = new Map();
    for (const pl of poles) {
      const key = `${Math.floor(pl.x / POLE_PATCH)},${Math.floor(pl.z / POLE_PATCH)}`;
      if (!patches.has(key)) patches.set(key, []);
      patches.get(key).push(pl);
    }
    for (const patch of patches.values()) {
      const bodyMesh = new THREE.InstancedMesh(body, bodyMat, patch.length);
      const bandMesh = new THREE.InstancedMesh(band, bandMat, patch.length);
      patch.forEach((pl, i) => {
        // planted vertically, leaning a little downhill like poles in settled snow
        terrain.normalAt(pl.x, pl.z, nn);
        n.set(nn.x * 0.15, 1, nn.z * 0.15).normalize();
        q.setFromUnitVectors(up, n);
        m4.compose(p.set(pl.x, pl.y - 0.3, pl.z), q, s.set(1, 1, 1));
        bodyMesh.setMatrixAt(i, m4); bandMesh.setMatrixAt(i, m4);
        bodyMesh.setColorAt(i, c.setHex(POLE_COLOURS[pl.colour]));
      });
      for (const mesh of [bodyMesh, bandMesh]) {
        mesh.castShadow = true; mesh.receiveShadow = true;
        mesh.onBeforeRender = (r) => { viewH.value = r.getDrawingBufferSize(_size).y; };
        mesh.computeBoundingSphere();
        group.add(mesh);
      }
      bodyMesh.name = 'poles'; bandMesh.name = 'pole-bands';
    }
  }

  // ---------- lifts ----------
  const steel = atm(new THREE.MeshStandardMaterial({ color: 0x5a5f66, roughness: 0.55, metalness: 0.2 }));
  const wall = atm(new THREE.MeshStandardMaterial({ color: 0x8f8a80, roughness: 0.85 }));
  const roof = atm(new THREE.MeshStandardMaterial({ color: 0x2b2e33, roughness: 0.7 }));
  const seat = atm(new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 0.6 }));
  const belt = atm(new THREE.MeshStandardMaterial({ color: 0x222428, roughness: 0.9 }));
  const pale = atm(new THREE.MeshStandardMaterial({ color: 0xd5d8db, roughness: 0.6 }));
  const darkGlass = atm(new THREE.MeshStandardMaterial({ color: 0x23272c, metalness: 0.1, roughness: 0.08 }));
  const towerParts = [], armParts = [], wallParts = [], roofParts = [], beltParts = [];
  const padParts = [], plinthParts = [], fasciaParts = [], paleParts = [], glassParts = []; // gondola stations (non-indexed pieces)
  const cableVerts = [];

  // unit pieces
  const towerGeo = (h, r) => { const g = new THREE.CylinderGeometry(r * 0.8, r, h, 8, 1); g.translate(0, h / 2, 0); return g; };
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const chairGeo = (() => {
    const hanger = box(0.06, CHAIR.chairDrop, 0.06); hanger.translate(0, -CHAIR.chairDrop / 2, 0);
    const bench = box(1.9, 0.1, 0.5); bench.translate(0, -CHAIR.chairDrop, 0.15);
    const back = box(1.9, 0.55, 0.07); back.translate(0, -CHAIR.chairDrop + 0.3, -0.08);
    return mergeGeometries([hanger, bench, back]); // the safety bar moves: chairs.js
  })();
  const yaw = (dx, dz) => Math.atan2(dx, dz); // rotation about y that turns +z towards (dx, dz)
  const place = (geo, x, y, z, rotY) => {
    const g = geo.clone();
    g.applyMatrix4(m4.compose(p.set(x, y, z), q.setFromAxisAngle(up, rotY), s.set(1, 1, 1)));
    return g;
  };
  // a beam from a to b ({x, y, z}), w wide and h high
  const beam = (a, b, w, h) => {
    const d = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z), L = d.length();
    const g = box(w, h, L);
    return g.applyMatrix4(m4.compose(p.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2),
      q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d.normalize()), s.set(1, 1, 1)));
  };
  // a gondola station's plan, in its own frame (+z out past the wheel, x across, the wheel at 0): from `back` m
  // in to `front` m out, `w` wide, the outer end round (a half circle round the wheel) unless it meets another
  const plan = (front, back, w, round, grow = 0) => {
    const sh = new THREE.Shape(), x = w / 2 + grow, f = front + grow, b = back + grow; // shape y = -z
    sh.moveTo(-x, b); sh.lineTo(x, b);
    if (round) { sh.lineTo(x, -(f - x)); sh.absarc(0, -(f - x), x, 0, -Math.PI, true); }
    else { sh.lineTo(x, -f); sh.lineTo(-x, -f); }
    sh.lineTo(-x, b);
    return sh;
  };
  const slab = (shape, y0, h) => {
    const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 10 });
    return g.rotateX(-Math.PI / 2).translate(0, y0, 0); // shape y -> -z: back at -z, front at +z
  };
  // A gondola station (cf. La Molina's): a dark platform at the cabins' floor, steel posts, a roof over the
  // whole slowing stretch and round the wheel; the bottom one (the drive) a dark band round the roof and a glazed
  // drum over the wheel, the others a pale canopy. The cabins ride a rail under the roof, the cable at the wheel.
  function gondolaStation(st, k, sol, outYaw, lift) {
    const G = GONDOLA, w = G.wid, front = sol.front, back = sol.back, round = !lift.joined?.[k];
    const ox = Math.sin(outYaw), oz = Math.cos(outYaw), ax = oz, az = -ox; // out along the line, across
    const at = (u, v) => ({ x: st.x + ax * u + ox * v, z: st.z + az * u + oz * v }); // u across, v out
    let low = st.y;
    for (let v = -back; v <= front; v += 2) for (let u = -w / 2; u <= w / 2; u += 2) { const q2 = at(u, v); low = Math.min(low, heightAt(q2.x, q2.z)); }
    const top = st.y + G.platform, roofY = st.y + G.roof;
    plinthParts.push(place(slab(plan(front, back, w, round), low - 1.5, top - 0.12 - (low - 1.5)), st.x, 0, st.z, outYaw)); // concrete
    padParts.push(place(slab(plan(front, back, w, round), top - 0.12, 0.12), st.x, 0, st.z, outYaw));                       // the mats
    // posts down each side and round the end
    const posts = [];
    for (const v of [-back + 0.6, -back / 2, front - (round ? w / 2 : 0.6)]) for (const u of [-w / 2 + 0.45, w / 2 - 0.45]) posts.push([u, v]);
    if (round) posts.push([0, front - 0.45]);
    for (const [u, v] of posts) { const q2 = at(u, v); armParts.push(place(box(0.4, roofY - top, 0.4), q2.x, (top + roofY) / 2, q2.z, outYaw)); }
    // the roof
    const drive = k === 0 && round;
    (drive ? fasciaParts : paleParts).push(place(slab(plan(front, back, w, round), roofY, 1.3), st.x, 0, st.z, outYaw));
    (drive ? paleParts : fasciaParts).push(place(slab(plan(front, back, w, round, 0.06), roofY - 0.06, 0.14), st.x, 0, st.z, outYaw)); // a line round its foot
    paleParts.push(place(slab(plan(front - 0.3, back - 0.3, w - 0.6, round), roofY + 1.3, 0.16), st.x, 0, st.z, outYaw));
    if (drive) { // the drum over the wheel: glazed, a pale band, a low dark cap
      const cy = (r1, r2, h, y) => new THREE.CylinderGeometry(r1, r2, h, 28).translate(st.x, y + h / 2, st.z).toNonIndexed();
      glassParts.push(cy(4.0, 4.0, 1.7, roofY + 1.46));
      paleParts.push(cy(4.3, 4.3, 0.55, roofY + 3.16));
      fasciaParts.push(cy(1.2, 4.1, 0.7, roofY + 3.71));
    }
    // the rail the cabins ride round the station: along their path, just over the grips, hung from the roof
    const loop = cabinLoops[cabinLoops.length - 1], pt = {};
    const ranges = k === 0 ? [[loop.downEnd - back + 1, loop.length + back - 1]] : [[loop.upEnd - back + 1, loop.downStart + back - 1]];
    for (const [s0, s1] of ranges) {
      let prev = null, n = 0;
      for (let d = s0; d <= s1; d += 1, n++) {
        loop.at(d, pt);
        const cur = { x: pt.x, y: pt.y + 0.42, z: pt.z };
        if (prev) armParts.push(beam(prev, cur, 0.14, 0.24));
        if (n % 5 === 0 && roofY - cur.y > 0.3) armParts.push(place(box(0.09, roofY - cur.y, 0.09), cur.x, (cur.y + roofY) / 2, cur.z, 0));
        prev = cur;
      }
    }
  }

  // sagging span between two attach points: parabola, `segs` straight pieces
  function span(a, b, sag, segs = 8, out = cableVerts) {
    const L = Math.hypot(b.x - a.x, b.z - a.z);
    let prev = null;
    for (let k = 0; k <= segs; k++) {
      const t = k / segs;
      const v = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t - 4 * sag * L * t * (1 - t), z: a.z + (b.z - a.z) * t };
      if (prev) out.push(prev.x, prev.y, prev.z, v.x, v.y, v.z);
      prev = v;
    }
  }

  const loops = [], cabinLoops = [];
  const solids = { towers: [], stations: [] }; // what a rider can run into (obstacles.js)
  // (gondolas meeting end to end, a middle station: their wheels moved apart, prepareLifts)
  for (const lift of prepareLifts(resort.lifts || [])) {
    const S = liftSupports(lift, heightAt);
    // a middle station's two halves stand at one height: the ground at the point they share
    lift.joinAt?.forEach((j, k) => { if (j) S.stations[k].y = heightAt(j[0], j[2]); });
    const rot = yaw(S.dir.x, S.dir.z), side = { x: S.dir.z, z: -S.dir.x }; // side: right of the way up
    if (lift.type === 'magic_carpet') {
      for (let i = 1; i < S.all.length; i++) {
        const a = S.all[i - 1], b = S.all[i], L = Math.hypot(b.x - a.x, b.z - a.z);
        const g = box(1.1, 0.12, L);
        g.rotateX(-Math.atan2(b.y - a.y, L));
        beltParts.push(place(g, (a.x + b.x) / 2, (a.y + b.y) / 2 + 0.06, (a.z + b.z) / 2, rot));
      }
      continue;
    }
    if (lift.type === 'rope_tow') {
      for (const t of S.all) towerParts.push(place(towerGeo(1.4, 0.06), t.x, t.y, t.z, rot));
      for (let i = 1; i < S.all.length; i++) span({ ...S.all[i - 1], y: S.all[i - 1].y + 1.3 }, { ...S.all[i], y: S.all[i].y + 1.3 }, 0.004, 4);
      continue;
    }
    const chair = lift.type === 'chair_lift' || lift.type === 'mixed_lift' || lift.type === 'gondola';
    const gondola = lift.type === 'gondola';
    const ARM = gondola ? GONDOLA.arm : CHAIR.arm;
    const H = gondola ? GONDOLA.towerH : chair ? CHAIR.towerH : DRAG.towerH;
    const HS = gondola ? GONDOLA.stationH : H; // cable height at the two stations
    const sag = chair ? CHAIR.sag : DRAG.sag;
    // attach points along the line: stations at cable height too
    const last = S.all.length - 1;
    const sup = S.all.map((t, i) => ({ x: t.x, y: t.y + (i === 0 || i === last ? HS : H), z: t.z }));
    if (gondola) {
      // the cable level through each station, out to its mouth (`back` m from the wheel), then up to the first tower
      const mouth = (a, b) => { const L = Math.hypot(b.x - a.x, b.z - a.z), k = GONDOLA.back / L;
        return L > GONDOLA.back + 5 ? { x: a.x + (b.x - a.x) * k, y: a.y, z: a.z + (b.z - a.z) * k } : null; };
      const m0 = mouth(sup[0], sup[1]), m1 = mouth(sup[last], sup[last - 1]);
      if (m1) sup.splice(last, 0, m1);
      if (m0) sup.splice(1, 0, m0);
    }
    const solid = liftSolids(lift, S, { arm: ARM });
    solids.towers.push(...solid.towers); solids.stations.push(...solid.stations);
    S.towers.forEach((t, i) => {
      towerParts.push(place(towerGeo(H, solid.towers[i].r), t.x, t.y - 0.5, t.z, rot));
      if (gondola) {
        // a gondola tower: the crossarm under the cable, a train of sheaves under each cable (along the line,
        // the cable running on them), hung from the crossarm's ends
        armParts.push(place(box(2 * ARM + 1.4, 0.55, 0.6), t.x, t.y + H - 1.75, t.z, rot));
        for (const off of [ARM, -ARM]) {
          const x = t.x + side.x * off, z = t.z + side.z * off;
          armParts.push(place(box(0.22, 0.9, 0.3), x, t.y + H - 1.15, z, rot));        // hanger
          armParts.push(place(box(0.32, 0.36, 4.2), x, t.y + H - 0.5, z, rot));        // sheave train
          for (const u of [-1.6, -0.55, 0.55, 1.6]) {                                    // its wheels: the cable runs on their tops
            const w = new THREE.CylinderGeometry(0.22, 0.22, 0.12, 10); w.rotateZ(Math.PI / 2);
            armParts.push(place(w, x + S.dir.x * u, t.y + H - 0.25, z + S.dir.z * u, rot));
          }
        }
      } else {
        const arm = box(chair ? 2 * ARM + 0.6 : 1.6, 0.35, 0.35);
        armParts.push(place(arm, t.x, t.y + H - 0.1, t.z, rot)); // box x = across the line
      }
      stats.towers++;
    });
    // cables: two strands for chairs (up on the right, down on the left), one for drag lifts
    const offsets = chair ? [ARM, -ARM] : [0];
    for (const off of offsets) {
      const line = sup.map((t) => ({ x: t.x + side.x * off, y: t.y, z: t.z + side.z * off }));
      for (let i = 1; i < line.length; i++) span(line[i - 1], line[i], sag);
    }
    // the chairs go round the loop (chairs.js): up this side, down the other, round the station wheels
    if (gondola) cabinLoops.push(createLiftLoop(sup, { arm: ARM, sag, spacing: GONDOLA.spacing, speed: GONDOLA.speed, detach: { slow: GONDOLA.slow, ramp: GONDOLA.ramp } }));
    else if (chair) loops.push(createLiftLoop(sup, { arm: CHAIR.arm, sag, spacing: CHAIR.spacing, speed: CHAIR.speed, seed: loops.length + 1 }));
    // stations: a low building at each end, set back along the line, the bullwheel at cable height
    S.stations.forEach((st, k) => {
      const { x: cx, z: cz, len, wid, hgt } = solid.stations[k];
      if (gondola) gondolaStation(st, k, solid.stations[k], k === 0 ? rot + Math.PI : rot, lift);
      else {
        const base = Math.min(st.y, heightAt(cx, cz)) - 1;
        wallParts.push(place(box(wid, hgt + 1, len), cx, base + (hgt + 1) / 2, cz, rot));
        roofParts.push(place(box(wid + 1.2, 0.4, len + 1.2), cx, base + hgt + 1.2, cz, rot));
      }
      if (chair) {
        const wheel = new THREE.CylinderGeometry(ARM + 0.4, ARM + 0.4, 0.5, 20);
        armParts.push(place(wheel, st.x, st.y + HS, st.z, rot));
        // the line runs over the station: tie the cables into the wheel
        for (const off of offsets) span({ x: st.x + side.x * off, y: st.y + HS, z: st.z + side.z * off },
          { x: sup[k === 0 ? 0 : sup.length - 1].x + side.x * off, y: st.y + HS, z: sup[k === 0 ? 0 : sup.length - 1].z + side.z * off }, 0, 1);
      }
      stats.stations++;
    });
  }

  const addMerged = (parts, mat, name, cast = true) => {
    if (!parts.length) return;
    const mesh = new THREE.Mesh(mergeGeometries(parts), mat);
    mesh.name = name; mesh.castShadow = cast; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false;
    group.add(mesh);
  };
  addMerged(towerParts, steel, 'lift-towers');
  addMerged(armParts, steel, 'lift-arms');
  const chairs = createChairs({ loops, look, chairGeo, chairMat: seat });
  stats.chairs = chairs.stats.chairs;
  group.add(chairs.object3d);
  const cabins = createCabins({ loops: cabinLoops, look });
  stats.cabins = cabins.stats.cabins;
  group.add(cabins.object3d);
  addMerged(wallParts, wall, 'lift-stations');
  addMerged(roofParts, roof, 'lift-roofs');
  addMerged(beltParts, belt, 'lift-carpets', false);
  addMerged(padParts, belt, 'gondola-platforms');
  addMerged(plinthParts, wall, 'gondola-plinths');
  addMerged(fasciaParts, roof, 'gondola-roof-bands');
  addMerged(paleParts, pale, 'gondola-canopies');
  addMerged(glassParts, darkGlass, 'gondola-drums');
  if (cableVerts.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(cableVerts, 3));
    const cables = new THREE.LineSegments(g, atm(new THREE.LineBasicMaterial({ color: 0x2a2d31, transparent: true, opacity: 0.75 })));
    cables.name = 'lift-cables';
    group.add(cables);
  }
  // ---------- per run (format 3 lists several; one before): finish posts, banner, dye line, signs ----------
  const finishLines = {};
  for (const R of resort.manifest.runs || [resort.manifest.run]) {
    // ---------- finish: posts, banner, dye line ----------
    const run = runLine(R, resort.pistes); // its whole line (one piste, or several one after another)
    let line = null;
    if (run && R.finish) {
      const pisteAt = (x, z) => terrain.maskAt(x, z).piste;
      line = finishLine(run.points, R.finish, { pisteAt });
      const [pl, pr] = line.posts.map((p) => ({ ...p, y: heightAt(p.x, p.z) }));
      const postMat = atm(new THREE.MeshStandardMaterial({ color: 0x2b2f33, roughness: 0.6 }));
      const BANNER_H = 1.6; // thick enough for the whole Freshlines logo beside RVRSO RESORT
      // the banner's bottom clears the highest snow between the posts by 2.3 m; posts reach up to it
      let ground = -Infinity;
      for (let i = 0; i <= 40; i++) ground = Math.max(ground, heightAt(pl.x + (pr.x - pl.x) * i / 40, pl.z + (pr.z - pl.z) * i / 40));
      const topY = ground + 2.3 + BANNER_H;
      for (const p of [pl, pr]) {
        const h = topY + 0.15 - (p.y - 0.3);
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, h, 10), postMat);
        post.position.set(p.x, p.y - 0.3 + h / 2, p.z);
        post.castShadow = post.receiveShadow = true;
        group.add(post);
      }
      // banner: straight between the post tops, facing riders coming down; RVRSO RESORT and the Freshlines
      // logo side by side, the pair repeated along it
      const span = Math.hypot(pr.x - pl.x, pr.z - pl.z);
      const ax = (pr.x - pl.x) / span, az = (pr.z - pl.z) / span;
      const bannerTex = bannerTexture();
      bannerTex.wrapS = THREE.RepeatWrapping;
      bannerTex.repeat.set(Math.max(1, Math.round(span / (BANNER_H * BANNER_TILE.w / BANNER_TILE.h))), 1);
      const banner = new THREE.Mesh(new THREE.PlaneGeometry(span, BANNER_H),
        atm(new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.85, side: THREE.DoubleSide })));
      banner.position.set((pl.x + pr.x) / 2, topY - BANNER_H / 2, (pl.z + pr.z) / 2);
      banner.rotation.y = Math.atan2(-line.dir.x, -line.dir.z); // normal towards riders coming down
      banner.castShadow = banner.receiveShadow = true;
      group.add(banner);
      // dye line in the snow between the posts
      const N = Math.max(2, Math.ceil(span)), w = 0.12, pos = [], idx = [];
      const ox = -az * w / 2, oz = ax * w / 2;
      for (let i = 0; i <= N; i++) {
        const x = pl.x + (pr.x - pl.x) * i / N, z = pl.z + (pr.z - pl.z) * i / N, y = heightAt(x, z) + 0.04;
        pos.push(x - ox, y, z - oz, x + ox, y, z + oz);
        if (i) idx.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1);
      }
      const dg = new THREE.BufferGeometry();
      dg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      dg.setIndex(idx);
      const dye = new THREE.Mesh(dg, new THREE.MeshBasicMaterial({
        color: new THREE.Color(0.72, 0.82, 1.0), blending: THREE.MultiplyBlending, premultipliedAlpha: true,
        transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      }));
      dye.renderOrder = 2;
      group.add(dye);
    }

    // ---------- signs at forks ----------
    if (run) {
      const pisteAt = (x, z) => terrain.maskAt(x, z).piste;
      // signs past the finish are no use: measure the finish's distance along the run
      let finishD = Infinity;
      if (R.finish) {
        let acc = 0, best = Infinity; const f = R.finish;
        for (let i = 1; i < run.points.length; i++) {
          const [ax, , az] = run.points[i - 1], [bx, , bz] = run.points[i];
          const L = Math.hypot(bx - ax, bz - az);
          const d = Math.hypot(bx - f.x, bz - f.z);
          acc += L; if (d < best) { best = d; finishD = acc; }
        }
      }
      const signs = placeSigns(run, resort.pistes, { pisteAt, finishD });
      const plateTex = [-1, 0, 1].map((a) => signTexture(R.name, a, run.difficulty));
      const postMat = atm(new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.5, metalness: 0.2 }));
      for (const sg of signs) {
        const y = heightAt(sg.x, sg.z);
        const g = new THREE.Group();
        g.position.set(sg.x, y - 0.2, sg.z);
        g.rotation.y = sg.facing;
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.045, 2.3, 8), postMat);
        post.position.y = 1.15;
        // 1.0 × 0.5 m: a little bigger than a real one, so the name reads from ~30 m on screen
        const plate = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.5, 0.025), [postMat, postMat, postMat, postMat,
          atm(new THREE.MeshStandardMaterial({ map: plateTex[sg.arrow + 1], roughness: 0.5 })), postMat]);
        // the printed face (+z) looks at riders coming down; the post stands just behind the plate
        plate.position.set(0, 2.15, 0.045 + 0.0125 + 0.005);
        post.castShadow = plate.castShadow = true;
        g.add(post, plate);
        group.add(g);
      }
      stats.signs = (stats.signs || 0) + signs.length;
    }
    finishLines[R.osm_way] = line;
  }

  // time: seconds, any clock (the lifts keep running through the intro and pauses); camera: for culling people
  const firstRun = (resort.manifest.runs || [resort.manifest.run])[0];
  return { object3d: group, stats, finishLine: finishLines[firstRun.osm_way], finishLines, solids, update: (time, camera) => { chairs.update(time, camera); cabins.update(time, camera); } };
}

// ---------- textures (drawn in code; fonts may arrive after the first draw) ----------
function whenFont(draw) {
  draw();
  if (document.fonts?.load) document.fonts.load(`80px ${FONT}`).then(draw).catch(() => {});
}

// Banner tile: RVRSO logo + "RESORT", repeated along the banner.
// One tile of the finish banner: RVRSO RESORT on the light strip, then the Freshlines logo (its blue panel,
// whole) beside it; dark edges top and bottom. The tile repeats along the banner.
const BANNER_TILE = { w: 1580, h: 256 };
function bannerTexture() {
  const { w: W, h: H } = BANNER_TILE, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const rvrso = new Image(), fresh = new Image();
  const ready = (im) => im.complete && im.naturalWidth > 0;
  const draw = () => {
    const edge = 10, inner = H - 2 * edge;
    const fw = inner * LOGO2_ASPECT, sw = W - fw; // the Freshlines panel at the right of the tile
    g.fillStyle = '#f4f3ef'; g.fillRect(0, 0, sw, H);
    g.fillStyle = '#1a4fb8'; g.fillRect(sw, 0, fw, H);
    if (ready(fresh)) g.drawImage(fresh, sw, edge, fw, inner);
    const lh = 100, lw = ready(rvrso) ? lh * rvrso.naturalWidth / rvrso.naturalHeight : 0;
    g.font = `140px ${FONT}`;
    const tw = g.measureText('RESORT').width, gap = 40, x0 = (sw - (lw + gap + tw)) / 2;
    if (lw) g.drawImage(rvrso, x0, (H - lh) / 2, lw, lh);
    g.fillStyle = '#1d2228'; g.textBaseline = 'middle';
    g.fillText('RESORT', x0 + lw + gap, H / 2 + 6);
    g.fillStyle = '#1d2228'; g.fillRect(0, 0, W, edge); g.fillRect(0, H - edge, W, edge);
    tex.needsUpdate = true;
  };
  rvrso.onload = fresh.onload = () => whenFont(draw);
  rvrso.src = LOGO_URL;
  fresh.src = LOGO2_URL;
  whenFont(draw);
  return tex;
}

// Piste sign plate: run name in white on the piste colour, and an arrow (-1 left, 0 ahead, 1 right).
function signTexture(name, arrow, difficulty) {
  const W = 256, H = 132, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const bg = { novice: '#2a8a45', easy: '#2559b8', intermediate: '#c0322a', advanced: '#1a1a1a', expert: '#1a1a1a' }[difficulty] || '#c0322a';
  const draw = () => {
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    g.strokeStyle = '#ffffff'; g.lineWidth = 6; g.strokeRect(6, 6, W - 12, H - 12);
    g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `58px ${FONT}`;
    g.fillText(String(name || '').toUpperCase(), W / 2, 44);
    // arrow
    g.save(); g.translate(W / 2, 96); g.rotate(arrow * Math.PI / 2);
    g.beginPath(); g.moveTo(0, -22); g.lineTo(16, -2); g.lineTo(6, -2); g.lineTo(6, 20); g.lineTo(-6, 20); g.lineTo(-6, -2); g.lineTo(-16, -2); g.closePath();
    g.fill(); g.restore();
    tex.needsUpdate = true;
  };
  whenFont(draw);
  return tex;
}
