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
  const count = async (ms) => {
    let frames = 0;
    const t0 = performance.now();
    await new Promise((res) => { const tick = () => { frames++; if (performance.now() - t0 < ms) requestAnimationFrame(tick); else res(); }; requestAnimationFrame(tick); });
    return +(frames / ((performance.now() - t0) / 1000)).toFixed(1);
  };
  const out = {};
  B.startMatch();
  B.freezeBots(true);
  B.teleport(0, 24, 0);
  B.lookAt(0, 1.75, -6);
  await sleep(3500);
  const R = B.renderer;
  const rig = B.getRig();
  const moon = B.world.moonLight;
  const points = [];
  B.scene.traverse((o) => { if (o.isPointLight) points.push(o); });
  out.pointLights = points.length;
  out.r1280 = await count(1800);

  B.setQuality(0.75, true); await sleep(600);
  out.q075 = await count(1800);
  B.setQuality(0.56, true); await sleep(600);
  out.q056 = await count(1800);
  B.setQuality(0.56, false); await sleep(600);
  out.q056_nobloom = await count(1800);
  B.setQuality(1, true); await sleep(800);
  out.q1_again = await count(1800);

  moon.castShadow = false; await sleep(600);
  out.noShadow = await count(1800);
  moon.castShadow = true;

  points.forEach((l) => (l.visible = false)); await sleep(600);
  out.noPointLights = await count(1800);
  points.forEach((l) => (l.visible = true));

  rig.root.visible = false; await sleep(400);
  out.noRig = await count(1800);
  rig.root.visible = true;

  B.bots.bots.forEach((b) => (b.model.group.visible = false)); await sleep(400);
  out.noBots = await count(1800);
  B.bots.bots.forEach((b) => (b.model.group.visible = true));

  const post = B.getComposer().passes.filter((p) => p.enabled && p !== B.getComposer().passes[0] && p !== B.getComposer().passes[B.getComposer().passes.length - 1]);
  B.getBloomPass().enabled = false; await sleep(500);
  out.noBloomOnly = await count(1800);
  B.getBloomPass().enabled = true;

  // count direct renderer frame without composer (restore after)
  const comp = B.getComposer();
  const orig = comp.render.bind(comp);
  // disable all passes except first (RenderPass) by stubbing pass.render
  const saved = comp.passes.map((p) => p.render);
  comp.passes.forEach((p, i) => { if (i > 0) p.render = () => {}; });
  await sleep(600);
  out.renderPassOnly = await count(1800);
  comp.passes.forEach((p, i) => { p.render = saved[i]; });

  out.calls = B.getQuality().calls;
  out.tris = B.getQuality().triangles;
  return out;
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
server.close();
