// Repeatable frame-time report for the home scene.
//
// The app ships an adaptive resolution scaler, which makes single measurements
// incomparable: a run that trips the scaler reports a different drawing buffer
// than the run before it. This tool pins the resolver, takes the best of several
// runs (frame time noise on a desktop GPU is mostly downward-biased by other
// work on the machine) and prints a table you can diff between commits.
//
// Usage:
//   1. start the dev server:  .venv/Scripts/python.exe start.py --port 8769
//   2. open the debug page in a Chrome with remote debugging:
//        chrome --remote-debugging-port=9237 http://127.0.0.1:8769/save_scene.html?debug=1
//   3. node scripts/perf_report.mjs [--port 9237] [--runs 3] [--frames 120]
//
// Every number is milliseconds per frame for the whole `requestAnimationFrame`
// loop (three's renderer, the environment updates and the post chain).

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, value, index, list) => {
  if (value.startsWith('--')) acc.push([value.slice(2), list[index + 1]]);
  return acc;
}, []));
const port = args.port ?? process.env.CDP_PORT ?? '9237';
const runs = Number(args.runs ?? 3);
const frames = Number(args.frames ?? 120);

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
  const previousAdaptive = rq.resolutionScale;
  rq.setAdaptive(false);
  const measure = async () => {
    const deltas = [];
    let last = performance.now(), count = 0;
    await new Promise(resolve => {
      const tick = () => {
        const now = performance.now();
        deltas.push(now - last);
        last = now;
        if (++count < ${frames}) requestAnimationFrame(tick); else resolve();
      };
      requestAnimationFrame(tick);
    });
    deltas.shift();
    const sorted = deltas.slice().sort((a, b) => a - b);
    const q = p => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
    return {mean: deltas.reduce((a, b) => a + b, 0) / deltas.length, p50: q(.5), p95: q(.95), p99: q(.99)};
  };
  const best = rows => rows.reduce((a, b) => (b.mean < a.mean ? b : a));
  const sweep = async (label, prepare) => {
    prepare();
    await new Promise(resolve => setTimeout(resolve, 500));
    const rows = [];
    for (let i = 0; i < ${runs}; i++) rows.push(await measure());
    const pick = best(rows);
    return {label, mean: +pick.mean.toFixed(2), p50: +pick.p50.toFixed(2), p95: +pick.p95.toFixed(2), p99: +pick.p99.toFixed(2), buffer: [r.domElement.width, r.domElement.height]};
  };
  const size = (w, h) => () => { r.setPixelRatio(1); r.setSize(w, h, false); };
  const out = [];
  out.push(await sweep('1600x900', size(1600, 900)));
  out.push(await sweep('1920x1080', size(1920, 1080)));
  out.push(await sweep('2560x1440', size(2560, 1440)));
  out.push(await sweep('2560x1440 noAO', () => { size(2560, 1440)(); rq.post.ao.enabled = false; }));
  rq.post.ao.enabled = true;
  out.push(await sweep('2560x1440 noBloom', () => { size(2560, 1440)(); rq.post.bloom.enabled = false; }));
  rq.post.bloom.enabled = true;
  out.push(await sweep('2560x1440 canvas', () => { size(0, 0)(); r.setPixelRatio(1); r.setSize(r.domElement.clientWidth || 1200, r.domElement.clientHeight || 600, false); }));
  rq.setAdaptive(true);
  return JSON.stringify({note: 'mean of the best run out of ' + ${runs} + '; adaptive resolution pinned off', rows: out, scaleBefore: previousAdaptive});
})()`;

const result = await send('Runtime.evaluate', {expression, returnByValue: true, awaitPromise: true, timeout: 240000});
socket.close();
if (result.result?.exceptionDetails) {
  console.error('evaluate failed:', JSON.stringify(result.result.exceptionDetails).slice(0, 600));
  process.exit(1);
}
const data = JSON.parse(result.result.result.value);
const pad = (value, width) => String(value).padEnd(width);
console.log(`${data.note}\n`);
console.log(pad('case', 22) + pad('mean', 8) + pad('p50', 8) + pad('p95', 8) + pad('p99', 8) + 'buffer');
for (const row of data.rows) console.log(pad(row.label, 22) + pad(row.mean, 8) + pad(row.p50, 8) + pad(row.p95, 8) + pad(row.p99, 8) + row.buffer.join('x'));
