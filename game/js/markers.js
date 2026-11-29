// Piste marker poles and lifts: what you steer by (no HUD). Resort-agnostic; positions come
// from markers-place.js (pure, tested), shapes are built here.
//
// createMarkers({ resort, terrain, look }) -> { object3d, stats, finishLine, finishLines, solids, update(time, camera) }
//   (solids: { towers, stations }: the lifts' towers and stations on the ground, for obstacles.js)
//   (finishLines: each run's line by its osm_way; finishLine: the first run's)
//   poles: 2 m, in the piste colour with a white band near the top, every ~30 m on both edges.
//   lifts: chair lifts get towers (one per OSM point between the ends), crossarm, two sagging
//   cables, chairs every ~40 m going round the loop (chairs.js) and a simple station at each end; drag lifts and platters
//   get smaller single-cable towers; rope tows low posts; magic carpets a strip on the snow.
//   finish (every run): a line across the run (markers-place.js finishLine), two posts at the groomed edges with
//   an "RVRSO Resort" banner between them and a faint blue dye line in the snow. finishLine is
//   returned for the game's crossing test.
//   signs: a red plate with the run's name and an arrow on a post before each fork (placeSigns).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { placePoles, liftSupports, finishLine, placeSigns, liftSolids } from './markers-place.js';
import { createLiftLoop } from './lift-loop.js';
import { createChairs } from './chairs.js';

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
    const bodyMesh = new THREE.InstancedMesh(body, atm(minWidth(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }))), poles.length);
    const bandMesh = new THREE.InstancedMesh(band, atm(minWidth(new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.4 }))), poles.length);
    const c = new THREE.Color(), n = new THREE.Vector3(), nn = { x: 0, y: 1, z: 0 };
    poles.forEach((pl, i) => {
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

  // ---------- lifts ----------
  const steel = atm(new THREE.MeshStandardMaterial({ color: 0x5a5f66, roughness: 0.55, metalness: 0.2 }));
  const wall = atm(new THREE.MeshStandardMaterial({ color: 0x8f8a80, roughness: 0.85 }));
  const roof = atm(new THREE.MeshStandardMaterial({ color: 0x2b2e33, roughness: 0.7 }));
  const seat = atm(new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 0.6 }));
  const belt = atm(new THREE.MeshStandardMaterial({ color: 0x222428, roughness: 0.9 }));
  const towerParts = [], armParts = [], wallParts = [], roofParts = [], beltParts = [];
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

  const loops = [];
  const solids = { towers: [], stations: [] }; // what a rider can run into (obstacles.js)
  for (const lift of resort.lifts || []) {
    const S = liftSupports(lift, heightAt);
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
    const H = chair ? CHAIR.towerH : DRAG.towerH;
    const sag = chair ? CHAIR.sag : DRAG.sag;
    // attach points along the line: stations at cable height too
    const sup = S.all.map((t) => ({ x: t.x, y: t.y + H, z: t.z }));
    const solid = liftSolids(lift, S, { arm: CHAIR.arm });
    solids.towers.push(...solid.towers); solids.stations.push(...solid.stations);
    S.towers.forEach((t, i) => {
      towerParts.push(place(towerGeo(H, solid.towers[i].r), t.x, t.y - 0.5, t.z, rot));
      const arm = box(chair ? 2 * CHAIR.arm + 0.6 : 1.6, 0.35, 0.35);
      armParts.push(place(arm, t.x, t.y + H - 0.1, t.z, rot)); // box x = across the line
      stats.towers++;
    });
    // cables: two strands for chairs (up on the right, down on the left), one for drag lifts
    const offsets = chair ? [CHAIR.arm, -CHAIR.arm] : [0];
    for (const off of offsets) {
      const line = sup.map((t) => ({ x: t.x + side.x * off, y: t.y, z: t.z + side.z * off }));
      for (let i = 1; i < line.length; i++) span(line[i - 1], line[i], sag);
    }
    // the chairs go round the loop (chairs.js): up this side, down the other, round the station wheels
    if (chair) loops.push(createLiftLoop(sup, { arm: CHAIR.arm, sag, spacing: CHAIR.spacing, speed: CHAIR.speed, seed: loops.length + 1 }));
    // stations: a low building at each end, set back along the line, the bullwheel at cable height
    S.stations.forEach((st, k) => {
      const { x: cx, z: cz, len, wid, hgt } = solid.stations[k];
      const base = Math.min(st.y, heightAt(cx, cz)) - 1;
      wallParts.push(place(box(wid, hgt + 1, len), cx, base + (hgt + 1) / 2, cz, rot));
      roofParts.push(place(box(wid + 1.2, 0.4, len + 1.2), cx, base + hgt + 1.2, cz, rot));
      if (chair) {
        const wheel = new THREE.CylinderGeometry(CHAIR.arm + 0.4, CHAIR.arm + 0.4, 0.5, 20);
        armParts.push(place(wheel, st.x, st.y + H, st.z, rot));
        // the line runs over the station: tie the cables into the wheel
        for (const off of offsets) span({ x: st.x + side.x * off, y: st.y + H, z: st.z + side.z * off },
          { x: sup[k === 0 ? 0 : sup.length - 1].x + side.x * off, y: st.y + H, z: sup[k === 0 ? 0 : sup.length - 1].z + side.z * off }, 0, 1);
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
  addMerged(wallParts, wall, 'lift-stations');
  addMerged(roofParts, roof, 'lift-roofs');
  addMerged(beltParts, belt, 'lift-carpets', false);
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
    const run = resort.pistes.find((p) => p.osm_id === R.osm_way);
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
  return { object3d: group, stats, finishLine: finishLines[firstRun.osm_way], finishLines, solids, update: (time, camera) => chairs.update(time, camera) };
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
