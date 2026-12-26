// Load progress, for the loading screen: index.html's window.__load.progress(part, fraction 0..1).
// Pages without that screen (lookdev, the sandbox) have none, and these report to nothing.
// Parts (their weights live in index.html): code, terrain, trees, build, riders, shaders.

export const report = (part, f) => window.__load?.progress?.(part, f);

// a frame for the loading screen to draw between long pieces of work that hold the page (not in a hidden
// tab: no frames there, and nobody watching)
export const breathe = () => (document.hidden ? null : new Promise((r) => { requestAnimationFrame(() => r()); setTimeout(r, 100); }));

// One part made of several pieces (downloads), each weighted by its size: piece(weight) -> (f) => void,
// and the part goes as their weighted mean. Make every piece before any reports, so the part only grows.
export function pieces(part) {
  const list = [];
  const send = () => {
    let w = 0, s = 0;
    for (const p of list) { w += p.w; s += p.w * p.f; }
    report(part, w ? s / w : 0);
  };
  return (w = 1) => {
    const p = { w, f: 0 };
    list.push(p);
    return (f) => { p.f = Math.max(p.f, Math.min(1, f)); send(); };
  };
}

// fetch(url) and the body as an ArrayBuffer, saying how much of it has arrived as it does
// (by Content-Length; a compressed or unsized body only says so when it's all here)
export async function fetchBuffer(url, onFraction) {
  const res = await fetch(url);
  if (!res.ok || !res.body || !onFraction) {
    const buf = res.ok ? await res.arrayBuffer() : null;
    if (res.ok) onFraction?.(1);
    return { res, buf };
  }
  const total = +res.headers.get('content-length') || 0;
  const reader = res.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (total) onFraction(Math.min(0.99, got / total));
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  onFraction(1);
  return { res, buf: out.buffer };
}
