// The frame-rate benchmark (?bench): the rider rides the run alone at normal speed, with the picture's
// sharpness held at 1 (no phone auto-resolution) and fixed conditions, so two builds or two phones compare.
// Every other 2 s one thing is switched off in turn (trees, people, spray and tracks, shadows) to measure
// what it costs (bench-stats.js). At the finish a card shows the numbers: take a screenshot.
// The last result is also kept in localStorage ('baqueira.bench.last') and in window.__bench.
//
// createBench({ renderer, build, length, conditionsLabel, trees, people, tracks, ridden }) -> {
//   update(frameSeconds, distanceAlongRun, peopleCount)   every frame while riding
//   finish(note)                                            shows the card (note: why it stopped, if early)
//   get done
// }
import { createBenchStats } from './bench-stats.js';

export const BENCH_HINT_TOUCH = 'Tap to start the benchmark · about 3 minutes · keep the screen on';
export const BENCH_HINT_KEYS = 'Press any key to start the benchmark · about 3 minutes';

const LABEL = { trees: 'Trees', people: 'People', spray: 'Spray and tracks', shadows: 'Shadows' };

function gpuName(renderer) {
  const gl = renderer.getContext();
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  } catch { return 'unknown GPU'; }
}

export function createBench({ renderer, build, length, conditionsLabel, trees, people, tracks, ridden }) {
  const stats = createBenchStats({ length });
  const treesWere = trees.object3d.visible;
  let off = null, done = false;

  function apply(next) {
    if (next === off) return;
    off = next;
    trees.setVisible(off === 'trees' ? false : treesWere);
    people.object3d.visible = off !== 'people';
    tracks.object3d.visible = off !== 'spray';
    if (ridden) ridden.object3d.visible = off !== 'spray';
    renderer.shadowMap.autoUpdate = off !== 'shadows'; // the shadow pass is skipped; the last map stays
  }

  function update(frame, d, peopleCount) {
    if (done) return;
    const i = renderer.info.render;
    apply(stats.feed(frame, d, { tris: i.triangles, calls: i.calls, people: peopleCount }));
  }

  function finish(note = '') {
    if (done) return;
    done = true;
    apply(null);
    const r = stats.result();
    const c = renderer.domElement;
    const info = {
      build, gpu: gpuName(renderer), size: `${c.width}×${c.height}`, px: renderer.getPixelRatio(),
      date: new Date().toISOString().slice(0, 16).replace('T', ' '), conditions: conditionsLabel, note, ...r,
    };
    window.__bench = info;
    try { localStorage.setItem('baqueira.bench.last', JSON.stringify(info)); } catch { /* fine */ }
    showCard(info);
  }

  return { update, finish, get done() { return done; } };
}

const f0 = (v) => (Number.isFinite(v) ? v.toFixed(0) : '–');
const f1 = (v) => (Number.isFinite(v) ? (Math.abs(v) < 0.05 ? 0 : v).toFixed(1) : '–');

function showCard(r) {
  const el = document.createElement('div');
  el.id = 'bench-card';
  el.style.cssText = 'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;' +
    'background:#10161e;color:#eef2f5;font:13px/1.35 system-ui,-apple-system,sans-serif;' +
    'font-variant-numeric:tabular-nums;padding:12px;overflow:auto';
  const rows = r.stretches.map((s, i) => `<tr><td>${i + 1}</td><td>${f0(s.from)}–${f0(s.to)} m</td><td>${f0(s.fps)}</td><td>${f0(s.worstFps)}</td>` +
    `<td>${f1(s.ms)}</td><td>${Number.isFinite(s.tris) ? f1(s.tris / 1e6) + ' M' : '–'}</td><td>${f0(s.calls)}</td><td>${f0(s.people)}</td></tr>`).join('');
  const costs = Object.entries(r.costs).map(([k, v]) => `${LABEL[k]} <b>${f1(v)} ms</b> <span class="dim">(${r.samples[k]}×)</span>`).join(' · ');
  el.innerHTML = `<div style="max-width:760px;width:100%">
    <style>#bench-card td,#bench-card th{padding:1px 10px 1px 0;text-align:right;white-space:nowrap}
      #bench-card th{font-weight:500;color:#9fb0bd}#bench-card td:nth-child(2),#bench-card th:nth-child(2){text-align:left}
      #bench-card .dim{color:#9fb0bd}#bench-card table{border-collapse:collapse;margin:6px 0}</style>
    <div style="font-size:15px;font-weight:600">Frame-rate benchmark · ${r.build}</div>
    <div class="dim">${r.gpu} · ${r.size} px at ${r.px.toFixed(2)} · ${r.conditions} · ${r.date}</div>
    ${r.note ? `<div style="color:#f3c27a">${r.note}</div>` : ''}
    <div style="margin-top:6px">Whole run: <b>${f0(r.all.fps)} fps</b>, worst 5% of frames ${f0(r.all.worstFps)} fps
      <span class="dim">(${f1(r.all.ms)} ms, worst ${f1(r.all.worstMs)} ms; ${f0(r.seconds)} s)</span></div>
    <table><tr><th></th><th>Stretch</th><th>fps</th><th>worst 5%</th><th>ms</th><th>triangles</th><th>draw calls</th><th>people</th></tr>${rows}</table>
    <div>Cost of each: ${costs}</div>
    <div class="dim" style="margin-top:4px">A cost near 0 means there was room to spare there (the screen's own limit).</div>
  </div>`;
  document.body.append(el);
}
