// Per-pass cost breakdown for the currently loaded document.
// Usage: node scripts/perf_passes.mjs [targetSubstring] [port]
// Requires the debug page (save_scene.html?debug=1) with the save you care about.
const port = process.argv[3] ?? process.env.CDP_PORT ?? 9237;
const target = process.argv[2] ?? 'debug=1';

const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find(t => t.type === 'page' && t.url.includes(target));
if (!page) throw Error(`no page matching ${target}`);

const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
let nextId = 0;
const pending = new Map();
socket.onmessage = event => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
};
const send = (method, params = {}) => {
  const id = ++nextId;
  socket.send(JSON.stringify({id, method, params}));
  return new Promise(resolve => pending.set(id, resolve));
};

const expression = `(async () => {
  const n = window.__nikki, r = n.renderer;
  const wait = ms => new Promise(res => setTimeout(res, ms));
  const group = n.scene.children.find(c => c.isGroup && c.children.length > 1000);
  const measure = async label => {
    await wait(120);
    const t0 = performance.now();
    let frames = 0;
    await new Promise(res => {
      const step = () => { frames += 1; if (performance.now() - t0 < 1600) requestAnimationFrame(step); else res(); };
      requestAnimationFrame(step);
    });
    return {label, ms: +((performance.now() - t0) / frames).toFixed(2), calls: r.info.render.calls, tris: r.info.render.triangles};
  };
  const out = [];
  out.push(await measure('base'));
  n.renderQuality.post.bloom.enabled = false;
  out.push(await measure('noBloom'));
  n.renderQuality.post.bloom.enabled = true;
  r.shadowMap.enabled = false;
  out.push(await measure('noShadow'));
  r.shadowMap.enabled = true;
  r.shadowMap.needsUpdate = true;
  if (group) {
    group.visible = false;
    out.push(await measure('itemsHidden'));
    group.visible = true;
  }
  return JSON.stringify(out);
})()`;

const {result} = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
const rows = JSON.parse(result.result.value);
const base = rows[0];
console.log(`document: ${page.title}`);
console.log('case           ms     draw     tris   delta-ms');
for (const row of rows) {
  const delta = (row.ms - base.ms).toFixed(2);
  console.log(
    `${row.label.padEnd(12)} ${String(row.ms).padStart(6)} ${String(row.calls).padStart(7)} ${(row.tris / 1e6).toFixed(2) + 'M'}${''.padStart(4)} ${delta}`
  );
}
socket.close();
