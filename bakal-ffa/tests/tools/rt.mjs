// Real-time rAF frame-rate ladder with bots live. Sequential configs on one page.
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
const size = (process.argv.find((a) => /^\d+x\d+$/.test(a)) || '1366x768').split('x').map(Number);
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--ignore-gpu-blocklist', '--enable-webgl', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
const page = await (await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 })).newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('ERR', m.text()); });
await page.goto(`http://127.0.0.1:${server.address().port}/index.html?debug=1`, { waitUntil: 'load' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('is-done'), null, { timeout: 60000 });
const out = await page.evaluate(async () => {
  const B = window.__bakal;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  B.startMatch();
  await sleep(1500);
  const moon = B.world.moonLight;
  const count = async (ms) => {
    let frames = 0; const t0 = performance.now();
    await new Promise((res) => { const tick = () => { frames++; if (performance.now() - t0 < ms) requestAnimationFrame(tick); else res(); }; requestAnimationFrame(tick); });
    return +(frames / ((performance.now() - t0) / 1000)).toFixed(1);
  };
  const rows = [];
  const run = async (label, fn) => { fn(); await sleep(350); const a = await count(3000); const b = await count(3000); rows.push({ label, fps: +((a + b) / 2).toFixed(1), canvas: B.getQuality().canvas.join('x'), bloom: B.getQuality().bloom }); };
  await run('s1.00 bloom shadows', () => { moon.castShadow = true; B.setQuality(1, true); });
  await run('s0.80 bloom shadows', () => { moon.castShadow = true; B.setQuality(0.8, true); });
  await run('s0.66 bloom shadows', () => { moon.castShadow = true; B.setQuality(0.66, true); });
  await run('s0.66 nobloom shadows', () => { moon.castShadow = true; B.setQuality(0.66, false); });
  await run('s0.50 nobloom shadows', () => { moon.castShadow = true; B.setQuality(0.5, false); });
  await run('s0.50 nobloom noshadow', () => { moon.castShadow = false; B.setQuality(0.5, false); });
  await run('s0.66 nobloom noshadow', () => { moon.castShadow = false; B.setQuality(0.66, false); });
  await run('s1.00 bloom noshadow', () => { moon.castShadow = false; B.setQuality(1, true); });
  await run('s0.66 bloom noshadow', () => { moon.castShadow = false; B.setQuality(0.66, true); });
  return rows;
});
for (const r of out) console.log(`${r.label.padEnd(26)} fps=${String(r.fps).padStart(5)} canvas=${r.canvas} bloom=${r.bloom}`);
await browser.close(); server.close();
