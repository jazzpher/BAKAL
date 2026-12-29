// GPU-time profiler using EXT_disjoint_timer_query_webgl2 around composer.render.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(__dirname, '..', '..', 'dist');
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const f = path.join(DIST, u.pathname === '/' ? 'index.html' : u.pathname);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/index.html`;
const args = process.argv.slice(2);
const size = (args.find((a) => /^\d+x\d+$/.test(a)) || '1366x768').split('x').map(Number);
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-webgl', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('ERR', m.text()); });
await page.goto(BASE + '?debug=1', { waitUntil: 'load' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('is-done'), null, { timeout: 60000 });
const out = await page.evaluate(async () => {
  const B = window.__bakal;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const R = B.renderer;
  const gl = R.getContext();
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const scene = B.scene;
  const camera = B.camera;
  const composer = B.getComposer();
  const bloom = B.getBloomPass();

  // Instrument composer.render with GPU timer queries.
  const orig = composer.render.bind(composer);
  const pending = [];
  let gpuSamples = [];
  let cpuSamples = [];
  let measuring = false;
  composer.render = (...a) => {
    if (!ext || !measuring) return orig(...a);
    while (pending.length) {
      const q = pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
      gl.deleteQuery(q);
      pending.shift();
      if (!disjoint) gpuSamples.push(ns / 1e6);
    }
    const q = gl.createQuery();
    gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
    const t0 = performance.now();
    orig(...a);
    cpuSamples.push(performance.now() - t0);
    gl.endQuery(ext.TIME_ELAPSED_EXT);
    pending.push(q);
  };
  const flush = () => {
    for (let i = 0; i < 20 && pending.length; i++) {
      const q = pending[0];
      if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
        const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
        gl.deleteQuery(q);
        pending.shift();
        if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) gpuSamples.push(ns / 1e6);
      }
    }
  };
  const stat = (arr) => {
    if (!arr.length) return null;
    const s = [...arr].sort((a, b) => a - b);
    return { med: +s[Math.floor(s.length / 2)].toFixed(2), p90: +s[Math.floor(s.length * 0.9)].toFixed(2), n: s.length };
  };
  const run = async (frames = 50) => {
    await sleep(350);
    gpuSamples = []; cpuSamples = []; measuring = true;
    await sleep(1800);
    measuring = false;
    await sleep(350);
    flush();
    return { gpu: stat(gpuSamples), cpu: stat(cpuSamples) };
  };

  B.startMatch();
  B.freezeBots(true);
  B.teleport(0, 24, 0);
  B.lookAt(0, 1.75, -6);
  await sleep(2600);

  const res = { gpu: (() => { const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : '?'; })(), timer: !!ext };
  res.full = await run();

  bloom.enabled = false;
  res.noBloom = await run();
  bloom.enabled = true;

  const moon = B.world.moonLight;
  moon.castShadow = false;
  res.noShadows = await run();
  moon.castShadow = true;
  await sleep(500);

  // 1024 shadow map
  if (moon.shadow.map) { moon.shadow.map.dispose(); moon.shadow.map = null; }
  moon.shadow.mapSize.set(1024, 1024);
  R.shadowMap.needsUpdate = true;
  res.shadow1024 = await run();
  if (moon.shadow.map) { moon.shadow.map.dispose(); moon.shadow.map = null; }
  moon.shadow.mapSize.set(2048, 2048);
  R.shadowMap.needsUpdate = true;
  await sleep(500);

  // Point lights off
  const points = [];
  scene.traverse((o) => { if (o.isPointLight && o.visible) points.push(o); });
  res.pointLights = points.length;
  points.forEach((l) => (l.visible = false));
  res.noPointLights = await run();
  points.forEach((l) => (l.visible = true));
  await sleep(500);

  // PBR -> Lambert
  const THREE = B.THREE;
  const swaps = [];
  const cache = new Map();
  scene.traverse((o) => {
    if (!o.isMesh || !o.material || o.material.type !== 'MeshStandardMaterial' || o.material.transparent) return;
    let lm = cache.get(o.material);
    if (!lm) {
      const m = o.material;
      lm = new THREE.MeshLambertMaterial({
        color: m.color ? m.color.clone() : 0xffffff,
        map: m.map || null,
        emissive: m.emissive ? m.emissive.clone() : 0x000000,
        emissiveMap: m.emissiveMap || null,
        emissiveIntensity: m.emissiveIntensity ?? 1,
        transparent: m.transparent,
        opacity: m.opacity,
        alphaTest: m.alphaTest,
        side: m.side,
        depthWrite: m.depthWrite,
        vertexColors: m.vertexColors,
      });
      cache.set(o.material, lm);
    }
    swaps.push([o, o.material]);
    o.material = lm;
  });
  res.lambert = await run();
  res.lambertCount = swaps.length;
  for (const [o, m] of swaps) o.material = m;
  await sleep(800);

  for (const s of [0.75, 0.6]) {
    B.setQuality(s, true);
    res['scale' + String(s).replace('.', '')] = await run();
  }
  B.setQuality(1, true);
  await sleep(500);

  res.calls = B.getQuality().calls;
  res.tris = B.getQuality().triangles;
  return res;
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
server.close();
