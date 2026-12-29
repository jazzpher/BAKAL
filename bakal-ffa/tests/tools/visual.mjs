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
  args: ['--ignore-gpu-blocklist', '--enable-webgl', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
});
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('ERR', m.text()); });
await page.goto(BASE + '?debug=1', { waitUntil: 'load' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('is-done'), null, { timeout: 60000 });
await page.waitForTimeout(1200);
await page.evaluate(() => window.__bakal.setQuality(1, true));
await page.waitForTimeout(500);
await page.screenshot({ path: 'shots/v2-menu-1920.png' });
const stats = await page.evaluate(() => {
  const B = window.__bakal;
  const mats = new Map();
  let meshes = 0, transparent = 0;
  B.scene.traverse((o) => {
    if (!o.isMesh) return;
    meshes++;
    const m = o.material;
    if (m.transparent) transparent++;
    const key = (m.name || m.type) + ':' + m.uuid.slice(0, 4);
    mats.set(key, (mats.get(key) || 0) + 1);
  });
  return { meshes, transparent, materials: mats.size, top: [...mats.entries()].sort((a, b) => b[1] - a[1]).slice(0, 18) };
});
console.log(JSON.stringify(stats, null, 1));
await page.evaluate(() => {
  const B = window.__bakal;
  B.startMatch();
  B.freezeBots(true);
  B.teleport(0, 24, 0);
  B.lookAt(0, 1.75, -6);
  B.simulate(0.35);
  B.renderNow();
});
await page.waitForTimeout(500);
await page.screenshot({ path: 'shots/v2-hip-1920.png' });
console.log('hip quality', JSON.stringify(await page.evaluate(() => window.__bakal.getQuality())));
await page.evaluate(() => {
  const B = window.__bakal;
  B.setAds(true);
  B.simulate(0.8);
  B.renderNow();
});
await page.waitForTimeout(500);
await page.screenshot({ path: 'shots/v2-ads-1920.png' });
await page.evaluate(() => {
  const B = window.__bakal;
  B.setAds(false);
  B.simulate(0.5);
  B.teleport(-12, 4, 2);
  B.lookAt(-4, 1.6, -3);
  B.simulate(0.2);
  B.renderNow();
});
await page.waitForTimeout(400);
await page.screenshot({ path: 'shots/v2-side-1920.png' });
await browser.close();
server.close();
