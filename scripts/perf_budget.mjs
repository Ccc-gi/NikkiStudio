// Performance guard for the home scene.
//
// `scripts/perf_report.mjs` is the exploratory tool: it sweeps resolutions and
// prints numbers you read. This one is the regression gate: it pins the adaptive
// scaler, measures one representative case (1440p, three runs, best of three)
// and exits non-zero when the frame budget or the draw-call budget is blown.
//
// Usage:
//   1. start the dev server and open save_scene.html?debug=1 in a Chrome with
//      --remote-debugging-port=9237
//   2. node scripts/perf_budget.mjs [--port 9237] [--max-ms 8] [--max-calls 260]
//
// The thresholds are deliberately loose: this runs on whatever desktop happens
// to be attached, so it catches a doubling, not a 10% drift.

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, value, index, list) => {
  if (value.startsWith('--')) acc.push([value.slice(2), list[index + 1]]);
  return acc;
}, []));
const port = args.port ?? process.env.CDP_PORT ?? '9237';
const maxMs = Number(args['max-ms'] ?? 8);
const maxCalls = Number(args['max-calls'] ?? 260);
const runs = Number(args.runs ?? 3);

const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = list.find(entry => entry.type === 'page' && entry.url.includes('save_scene'));
if (!page) throw new Error(`no save_scene page on port ${port}: ${JSON.stringify(list.map(entry => entry.url))}`);

const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
let nextId = 0;
const pending = new Map();
socket.onmessage = event => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
};
const send = (method, params = {}) => {
  nextId += 1;
  const request = nextId;
  socket.send(JSON.stringify({id: request, method, params}));
  return new Promise(resolve => pending.set(request, resolve));
};

const expression = `(async () => {
  const n = window.__nikki;
  if (!n) throw new Error('window.__nikki missing — open save_scene.html?debug=1');
  const r = n.renderer, rq = n.renderQuality;
  if (rq.level === 'light') throw new Error('switch the quality selector to standard or fine first');
  rq.setAdaptive(false);
  // Pin the buffer and the viewpoint: draw calls depend on what is on screen, so
  // every run measures the same framing (the default three-quarter view).
  r.setSize(2560, 1440, false);
  n.camera.position.set(74, 37, 96);
  n.controls.target.set(26, 3, 47);
  n.controls.update();
  await new Promise(resolve => requestAnimationFrame(resolve));
  const sample = async () => {
    const deltas = [];
    let last = performance.now(), count = 0;
    await new Promise(resolve => {
      const tick = () => {
        const now = performance.now();
        deltas.push(now - last);
        last = now;
        if (++count < 140) requestAnimationFrame(tick); else resolve();
      };
      requestAnimationFrame(tick);
    });
    deltas.splice(0, 20);
    const mean = deltas.reduce((a, b) => a + b, 0) / deltas.length;
    return {mean, calls: r.info.render.calls, triangles: r.info.render.triangles};
  };
  const results = [];
  for (let i = 0; i < ${runs}; i++) results.push(await sample());
  rq.setAdaptive(true);
  const best = results.reduce((a, b) => (a.mean <= b.mean ? a : b));
  return JSON.stringify({best, results, level: rq.level, scale: rq.resolutionScale});
})()`;

const reply = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
socket.close();
if (reply.result?.exceptionDetails) {
  console.error(reply.result.exceptionDetails.exception?.description ?? 'evaluation failed');
  process.exit(2);
}
const {best, results, level} = JSON.parse(reply.result.result.value);

const failures = [];
if (!(best.mean <= maxMs)) failures.push(`frame ${best.mean.toFixed(2)} ms > ${maxMs} ms`);
if (!(best.calls <= maxCalls)) failures.push(`draw calls ${best.calls} > ${maxCalls}`);

console.log(`level ${level} · 2560x1440 · runs ${results.map(r => r.mean.toFixed(2)).join(' / ')} ms`);
console.log(`best ${best.mean.toFixed(2)} ms · ${best.calls} draw calls · ${(best.triangles / 1e6).toFixed(2)}M triangles`);
if (failures.length) {
  console.error(`FAIL: ${failures.join('; ')}`);
  process.exit(1);
}
console.log('perf budget ok');
