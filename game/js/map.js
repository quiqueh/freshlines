// The pause-screen map: a panorama like a printed piste map. The game's own mountain seen from above the
// valley below the run, looking uphill (map-place.js frames it), with pistes, lifts, names, the finish,
// you and your track drawn over it. Drawn once each time it's shown (pause, finish), never while riding.
// Resort-agnostic.
//
// createMap({ renderer, scene, terrain, resort, look, trees, markers, rider })
//   -> { draw(canvas, { you, track, time }) }
//   canvas: the <canvas> to draw into (sized from its CSS box); you: { x, z, heading } or null;
//   track: [{ x, y, z }]; time: seconds (where the chairs are)
import * as THREE from 'three';
import { frameView, layoutLabels, pinYou } from './map-place.js';
import { runLine } from './route.js';

const FOV = 42;
const COLOUR = { novice: '#2a8a45', easy: '#2b63c9', intermediate: '#d23a2c', advanced: '#1a1a1a', expert: '#1a1a1a', freeride: '#e08a2e' };
const FONT = '-apple-system, BlinkMacSystemFont, "Helvetica Neue", system-ui, sans-serif';
const MAX_PISTE_NAMES = 8; // the closest to your run; more just clutters

export function createMap({ renderer, scene, terrain, resort, look, trees, markers, rider }) {
  const M = resort.manifest;
  // the run being ridden: resort.manifest.run (app.js points it at the chosen run of several)
  // (its line: runLine, the same object while the run stays the same; the pistes it follows aren't drawn again)
  let runFor = null, runNow = null;
  const runOf = () => {
    if (runFor !== M.run) { runFor = M.run; runNow = runLine(M.run, resort.pistes) || { ...resort.pistes[0], ways: [resort.pistes[0].osm_id] }; runNow.path = dens(runNow.points); }
    return runNow;
  };
  let viewRun = null;
  const cam = new THREE.PerspectiveCamera(FOV, 1.5, 5, 40000);
  const heightAt = terrain.heightAt;
  let view = null, viewAspect = 0;

  // pistes and lifts as densified paths (every ~15 m) so lines follow the snow and can hide behind ridges
  const dens = (pts, step = 15) => {
    const out = [];
    for (let i = 1; i < pts.length; i++) {
      const [ax, , az] = pts[i - 1], [bx, , bz] = pts[i];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / step));
      for (let k = 0; k < n; k++) out.push([ax + (bx - ax) * k / n, az + (bz - az) * k / n]);
    }
    const l = pts[pts.length - 1];
    out.push([l[0], l[2]]);
    return out;
  };
  const pistes = resort.pistes.map((p) => ({ ...p, path: dens(p.points) }));
  const lifts = (resort.lifts || []).filter((l) => l.points?.length > 1);

  function draw(canvas, { you = null, track = [], time = 0 } = {}) {
    const t0 = performance.now();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth || 900, cssH = canvas.clientHeight || 600;
    const W = Math.round(cssW * dpr), H = Math.round(cssH * dpr);
    canvas.width = W; canvas.height = H;
    const aspect = W / H;
    const run = runOf();
    if (!view || Math.abs(aspect - viewAspect) > 0.01 || viewRun !== run) {
      view = frameView({ run: run.points, heightAt, fovDeg: FOV, aspect });
      viewAspect = aspect; viewRun = run;
    }
    cam.aspect = aspect; cam.updateProjectionMatrix();
    cam.position.set(view.eye.x, view.eye.y, view.eye.z);
    cam.up.set(0, 1, 0);
    cam.lookAt(view.target.x, view.target.y, view.target.z);
    cam.updateMatrixWorld();

    // render the mountain at the map's size on the game's canvas, copy it, put the game view back
    const size = renderer.getSize(new THREE.Vector2()), pr = renderer.getPixelRatio();
    const riderWas = rider.visible;
    rider.visible = false;
    renderer.setPixelRatio(1);
    renderer.setSize(W, H, false);
    markers.update(time, cam); trees.update(cam); look.update(cam, 0);
    // a map shows the mountain: no falling snow or low cloud in the way (the day's light stays)
    if (look.clearAir) look.clearAir(() => renderer.render(scene, cam)); else renderer.render(scene, cam);
    const g = canvas.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H); // the canvas has alpha: tree edges over black, as in the game
    g.drawImage(renderer.domElement, 0, 0, W, H);
    renderer.setPixelRatio(pr);
    renderer.setSize(size.x, size.y, false);
    rider.visible = riderWas;
    // (the game loop re-renders its own view next frame, with its own camera)

    // ---------- lines ----------
    const v = new THREE.Vector3();
    const seen = (x, y, z) => { // nothing of the mountain between the camera and the point
      const p = cam.position;
      for (let i = 1; i < 32; i++) {
        const t = i / 32, sx = p.x + (x - p.x) * t, sy = p.y + (y - p.y) * t, sz = p.z + (z - p.z) * t;
        if (heightAt(sx, sz) > sy + 1.5) return false;
      }
      return true;
    };
    const proj = (x, z, lift = 2, check = true) => {
      const y = heightAt(x, z) + lift;
      v.set(x, y, z).project(cam);
      const on = v.z < 1 && v.x > -1.1 && v.x < 1.1 && v.y > -1.1 && v.y < 1.1;
      return { x: (v.x + 1) / 2 * W, y: (1 - v.y) / 2 * H, vis: on && (!check || seen(x, y, z)) };
    };
    const s = dpr; // css px -> canvas px
    g.lineCap = g.lineJoin = 'round';
    const stroke = (path, style, width, lift = 2, dash = null) => {
      // path: projected points; breaks where hidden
      g.strokeStyle = style; g.lineWidth = width * s; g.setLineDash(dash ? dash.map((d) => d * s) : []);
      g.beginPath();
      let open = false;
      for (const p of path) { if (p.vis) { if (open) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); open = true; } else open = false; }
      g.stroke();
      g.setLineDash([]);
    };
    const projected = pistes.map((p) => ({ p, path: p.path.map(([x, z]) => proj(x, z)) }));
    for (const { p, path } of projected) {
      if (run.ways.includes(p.osm_id)) continue;
      stroke(path, 'rgba(255,255,255,0.55)', 3.4);
      stroke(path, COLOUR[p.difficulty] || '#555', 1.8, 2, p.difficulty === 'freeride' ? [5, 4] : null);
    }
    const runPath = run.path.map(([x, z]) => proj(x, z));
    stroke(runPath, 'rgba(255,255,255,0.95)', 7.5);
    stroke(runPath, COLOUR[run.difficulty] || COLOUR.intermediate, 4);
    // lifts: straight between their points, at cable height
    for (const l of lifts) {
      const path = l.points.map(([x, , z]) => proj(x, z, 10, false));
      if (!path.some((p) => p.vis)) continue;
      stroke(path, 'rgba(255,255,255,0.5)', 3);
      stroke(path, '#25282c', 1.5);
      for (const end of [path[0], path[path.length - 1]]) if (end.vis) { g.fillStyle = '#25282c'; g.fillRect(end.x - 3 * s, end.y - 3 * s, 6 * s, 6 * s); }
    }
    // your track: a faint dashed line
    if (track.length > 1) stroke(track.map((p) => proj(p.x, p.z, 2.5)), 'rgba(31,42,54,0.6)', 2, 2.5, [3, 4]);

    // ---------- markers ----------
    const fin = M.run.finish, pf = fin ? proj(fin.x, fin.z, 3, false) : null;
    if (pf?.vis) {
      g.beginPath(); g.arc(pf.x, pf.y, 6 * s, 0, Math.PI * 2);
      g.fillStyle = '#fff'; g.fill(); g.lineWidth = 2.5 * s; g.strokeStyle = '#1f2a36'; g.stroke();
    }
    let py = null;
    if (you) {
      // off the map (you rode away from the run): pinned to its edge, pointing the way to you
      const pin = pinYou(view, { x: you.x, y: heightAt(you.x, you.z) + 3, z: you.z }, FOV, aspect,
        { insetX: (22 * s) / (W / 2), insetY: (22 * s) / (H / 2) });
      py = { x: (pin.x + 1) / 2 * W, y: (1 - pin.y) / 2 * H, vis: true };
      let ang;
      if (pin.pinned) ang = Math.atan2(-pin.y * H, pin.x * W);
      else {
        const ahead = proj(you.x + Math.sin(you.heading) * 40, you.z - Math.cos(you.heading) * 40, 3, false);
        ang = Math.atan2(ahead.y - py.y, ahead.x - py.x);
      }
      g.save(); g.translate(py.x, py.y); g.rotate(ang);
      g.beginPath(); g.moveTo(14 * s, 0); g.lineTo(-7 * s, -8 * s); g.lineTo(-3 * s, 0); g.lineTo(-7 * s, 8 * s); g.closePath();
      g.fillStyle = '#e8592a'; g.strokeStyle = '#fff'; g.lineWidth = 2.5 * s; g.stroke(); g.fill();
      g.restore();
    }

    // ---------- labels (no overlaps; the run, the finish and the lifts first) ----------
    const H1 = 20 * s;
    const font = (w, k = 1) => `${w} ${12.5 * k * s}px ${FONT}`;
    const measure = (text, weight) => { g.font = font(weight); return g.measureText(text).width + 12 * s; };
    const cands = [];
    const midVisible = (path, at = 0.5) => {
      const vis = path.filter((p) => p.vis && p.x > 20 * s && p.x < W - 20 * s && p.y > 20 * s && p.y < H - 20 * s);
      return vis.length ? vis[Math.floor(vis.length * at)] : null;
    };
    const rp = midVisible(runPath, 0.55);
    if (rp) cands.push({ text: run.name || M.run.name, x: rp.x + 40 * s, y: rp.y, w: measure(run.name || M.run.name, 700), h: H1, priority: 10, kind: 'run' });
    if (pf?.vis && fin.name) cands.push({ text: fin.name, x: pf.x, y: pf.y + 20 * s, w: measure(fin.name, 600), h: H1, priority: 9, kind: 'finish' });
    for (const l of lifts) {
      if (!l.name || !/chair|gondola|mixed/.test(l.type)) continue;
      const path = l.points.map(([x, , z]) => proj(x, z, 10, false));
      const m = midVisible(path);
      if (m) cands.push({ text: l.name, x: m.x, y: m.y, w: measure(l.name, 600), h: H1, priority: 5, kind: 'lift' });
    }
    // piste names: the few closest to your run, each once, and not the finish's own name again
    const named = new Set([run.name, fin?.name]);
    const runPts = runPath.filter((p) => p.vis);
    const near = [];
    for (const { p, path } of projected) {
      if (run.ways.includes(p.osm_id) || !p.name || named.has(p.name)) continue;
      const m = midVisible(path, 0.4);
      if (!m) continue;
      named.add(p.name);
      const d = runPts.reduce((best, q) => Math.min(best, Math.hypot(q.x - m.x, q.y - m.y)), Infinity);
      near.push({ p, m, d });
    }
    near.sort((a, b) => a.d - b.d);
    g.font = font(600, 0.88);
    for (const { p, m, d } of near.slice(0, MAX_PISTE_NAMES)) {
      cands.push({ text: p.name, x: m.x, y: m.y, w: g.measureText(p.name).width + 10 * s, h: H1 * 0.85, priority: 2 - d / (W + H), kind: 'piste', colour: COLOUR[p.difficulty] || '#333' });
    }
    // keep labels off the 'you' marker
    const blockers = py?.vis !== false && py ? [{ text: '', x: py.x, y: py.y, w: 30 * s, h: 30 * s, priority: 100, kind: 'you' }] : [];
    const placed = layoutLabels([...blockers, ...cands], { width: W, height: H, pad: 3 * s });
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const l of placed) {
      if (l.kind === 'you') continue;
      const x = l.x - l.w / 2, y = l.y - l.h / 2;
      if (l.kind === 'lift') { g.fillStyle = 'rgba(31,42,54,0.88)'; g.fillRect(x, y, l.w, l.h); g.fillStyle = '#fff'; g.font = font(600); }
      else if (l.kind === 'run') { g.fillStyle = 'rgba(255,255,255,0.95)'; g.fillRect(x, y, l.w, l.h); g.fillStyle = COLOUR[run.difficulty] || '#d23a2c'; g.font = font(700); }
      else if (l.kind === 'finish') { g.fillStyle = 'rgba(255,255,255,0.92)'; g.fillRect(x, y, l.w, l.h); g.fillStyle = '#1f2a36'; g.font = font(600); }
      else { g.fillStyle = 'rgba(255,255,255,0.72)'; g.fillRect(x, y, l.w, l.h); g.fillStyle = l.colour; g.font = font(600, 0.88); }
      g.fillText(l.text, l.x, l.y + 0.5 * s);
    }
    return { ms: performance.now() - t0, labels: placed.length - blockers.length, candidates: cands.length };
  }

  return { draw };
}
