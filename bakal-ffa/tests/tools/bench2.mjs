// Synchronous render-cost benchmark: composer.render + gl.finish, no rAF pacing.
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
  const scene = B.scene;
  const camera = B.camera;
  const composer = B.getComposer();
  const bloom = B.getBloomPass();

  const sample = (frames = 24) => {
    const times = [];
    for (let i = 0; i < frames; i++) {
      const t0 = performance.now();
      B.renderNow();
      gl.finish();
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    return +times[Math.floor(times.length / 2)].toFixed(2);
  };
  const ms = () => Math.min(sample(), sample(), sample());

  B.startMatch();
  B.freezeBots(true);
  B.teleport(0, 24, 0);
  B.lookAt(0, 1.75, -6);
  await sleep(2600);

  const res = { gpu: (() => { const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : '?'; })() };
  res.full = await ms();

  // Post chain off
  const orig = composer.render.bind(composer);
  composer.render = () => R.render(scene, camera);
  await sleep(400);
  res.noPost = await ms();
  composer.render = orig;
  await sleep(300);

  bloom.enabled = false; await sleep(300);
  res.noBloom = await ms();
  bloom.enabled = true; await sleep(300);

  // Shadow map depth pass frozen but PCF sampling kept
  const moon = B.world.moonLight;
  R.shadowMap.autoUpdate = false;
  R.shadowMap.needsUpdate = true;
  B.renderNow(); gl.finish();
  await sleep(300);
  res.shadowFrozen = await ms();
  R.shadowMap.autoUpdate = true;
  await sleep(300);

  // No shadows at all
  moon.castShadow = false; await sleep(500);
  res.noShadows = await ms();
  moon.castShadow = true; await sleep(400);

  // 1024 shadow map
  const oldSize = moon.shadow.mapSize.x;
  if (moon.shadow.map) { moon.shadow.map.dispose(); moon.shadow.map = null; }
  moon.shadow.mapSize.set(1024, 1024);
  R.shadowMap.needsUpdate = true;
  await sleep(500);
  res.shadow1024 = await ms();
  if (moon.shadow.map) { moon.shadow.map.dispose(); moon.shadow.map = null; }
  moon.shadow.mapSize.set(oldSize, oldSize);
  R.shadowMap.needsUpdate = true;
  await sleep(400);

  // Point lights off
  const points = [];
  scene.traverse((o) => { if (o.isPointLight && o.visible) points.push(o); });
  res.pointLights = points.length;
  points.forEach((l) => (l.visible = false));
  await sleep(400);
  res.noPointLights = await ms();
  points.forEach((l) => (l.visible = true));
  await sleep(300);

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
  await sleep(900);
  res.lambert = await ms();
  res.lambertCount = swaps.length;
  for (const [o, m] of swaps) o.material = m;
  await sleep(700);

  // Resolution ladder
  for (const s of [0.85, 0.7, 0.56, 0.45]) {
    B.setQuality(s, true);
    await sleep(400);
    res['scale' + String(s).replace('.', '')] = await ms();
  }
  B.setQuality(1, true);
  await sleep(400);

  res.calls = B.getQuality().calls;
  res.tris = B.getQuality().triangles;
  res.canvas = [R.domElement.width, R.domElement.height];
  return res;
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
server.close();
