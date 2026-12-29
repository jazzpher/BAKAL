// Isolates the real GPU cost centres on this machine: post chain, PBR shaders,
// shadows, point lights and internal resolution. Results are medians of 3 runs.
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
  const scene = B.scene;
  const camera = B.camera;
  const composer = B.getComposer();
  const bloom = B.getBloomPass();

  const measure = async (ms = 2200) => {
    let frames = 0;
    const t0 = performance.now();
    await new Promise((res) => {
      const tick = () => {
        frames++;
        if (performance.now() - t0 < ms) requestAnimationFrame(tick);
        else res();
      };
      requestAnimationFrame(tick);
    });
    return +(frames / ((performance.now() - t0) / 1000)).toFixed(1);
  };
  const median = async (ms = 2200) => {
    const vals = [];
    for (let i = 0; i < 3; i++) vals.push(await measure(ms));
    vals.sort((a, b) => a - b);
    return vals[1];
  };

  B.startMatch();
  B.freezeBots(true);
  B.teleport(0, 24, 0);
  B.lookAt(0, 1.75, -6);
  await sleep(3200);

  const res = {};
  res.gpu = (() => {
    const gl = R.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
  })();
  res.full = await median();

  // Post chain off: render the scene directly through the same rAF loop.
  const origComposerRender = composer.render.bind(composer);
  composer.render = () => R.render(scene, camera);
  await sleep(900);
  res.noPost = await median();
  composer.render = origComposerRender;
  await sleep(600);

  // Bloom only off (keeps the grade pass).
  bloom.enabled = false;
  await sleep(500);
  res.noBloom = await median();
  bloom.enabled = true;
  await sleep(400);

  // Point lights off.
  const points = [];
  scene.traverse((o) => { if (o.isPointLight) points.push(o); });
  res.pointLights = points.length;
  points.forEach((l) => (l.visible = false));
  await sleep(500);
  res.noPointLights = await median();
  points.forEach((l) => (l.visible = true));
  await sleep(400);

  // Shadows off.
  const moon = B.world.moonLight;
  const shadowWas = moon.castShadow;
  moon.castShadow = false;
  await sleep(900);
  res.noShadows = await median();
  moon.castShadow = shadowWas;
  await sleep(700);

  // PBR -> Lambert for every opaque standard material in the scene.
  const THREE = B.THREE;
  const swaps = [];
  const lambertCache = new Map();
  scene.traverse((o) => {
    if (!o.isMesh || !o.material || o.material.type !== 'MeshStandardMaterial' || o.material.transparent) return;
    let lm = lambertCache.get(o.material);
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
      lambertCache.set(o.material, lm);
    }
    swaps.push([o, o.material]);
    o.material = lm;
  });
  await sleep(1400);
  res.lambert = await median();
  res.lambertCount = swaps.length;
  for (const [o, m] of swaps) o.material = m;
  await sleep(1000);

  // Resolution ladder with the normal post chain.
  B.setQuality(0.85, true); await sleep(600);
  res.scale085 = await median();
  B.setQuality(0.7, true); await sleep(600);
  res.scale070 = await median();
  B.setQuality(0.56, true); await sleep(600);
  res.scale056 = await median();
  B.setQuality(0.45, true); await sleep(600);
  res.scale045 = await median();
  B.setQuality(0.35, true); await sleep(600);
  res.scale035 = await median();
  B.setQuality(1, true); await sleep(700);

  res.calls = B.getQuality().calls;
  res.tris = B.getQuality().triangles;
  res.canvas = [R.domElement.width, R.domElement.height];
  return res;
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
server.close();
