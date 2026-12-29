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
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-webgl', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('ERR', m.text()); });
await page.goto(BASE + '?debug=1', { waitUntil: 'load' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('is-done'), null, { timeout: 60000 });
const info = await page.evaluate(async () => {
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
  await sleep(7500);
  const R = B.renderer;
  const comp = B.getComposer();
  const rig = B.getRig();
  const botGroups = new Set(B.bots.bots.map((b) => b.model.group));
  const worldMeshes = [];
  const botMeshes = [];
  B.scene.traverse((o) => {
    if (!o.isMesh) return;
    let p = o;
    let inCam = false, inBot = false;
    while (p) { if (p === B.camera) inCam = true; if (botGroups.has(p)) inBot = true; p = p.parent; }
    if (!inCam && !inBot) worldMeshes.push(o);
    else if (inBot) botMeshes.push(o);
  });
  out.counts = { worldMeshes: worldMeshes.length, botMeshes: botMeshes.length, totalMeshes: B.scene.getObjectsByProperty('isMesh', true).length };
  out.q = B.getQuality();
  out.base = await count(1800);
  rig.root.visible = false;
  out.noRig = await count(1800);
  rig.root.visible = true;
  B.bots.bots.forEach((b) => (b.model.group.visible = false));
  out.noBots = await count(1800);
  out.noBots_noRig = await count(1800);
  rig.root.visible = false;
  B.bots.bots.forEach((b) => (b.model.group.visible = true));
  out.noRig_again = await count(1500);
  rig.root.visible = true;
  // world meshes hidden
  worldMeshes.forEach((m) => (m.visible = false));
  out.noWorld = await count(1800);
  worldMeshes.forEach((m) => (m.visible = true));
  // world hidden, bots + rig hidden
  worldMeshes.forEach((m) => (m.visible = false));
  B.bots.bots.forEach((b) => (b.model.group.visible = false));
  rig.root.visible = false;
  out.noWorld_noBots_noRig = await count(1800);
  worldMeshes.forEach((m) => (m.visible = true));
  B.bots.bots.forEach((b) => (b.model.group.visible = true));
  rig.root.visible = true;
  // try shadows: shadowMap.autoUpdate=false after one update
  R.shadowMap.autoUpdate = false;
  out.shadowFrozen = await count(1800);
  R.shadowMap.autoUpdate = true;
  // direct renderer without composer
  const orig = comp.render.bind(comp);
  comp.render = () => R.render(B.scene, B.camera);
  out.noComposer = await count(1800);
  comp.render = orig;
  out.qEnd = B.getQuality();
  return out;
});
console.log(JSON.stringify(info, null, 1));
await browser.close();
server.close();
