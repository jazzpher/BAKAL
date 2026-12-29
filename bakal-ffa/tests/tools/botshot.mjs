// Close-up screenshot of an operator to verify the batched bot model and blob shadow.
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
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--ignore-gpu-blocklist', '--enable-webgl', '--autoplay-policy=no-user-gesture-required'] });
const page = await (await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 })).newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('ERR', m.text()); });
await page.goto(`http://127.0.0.1:${server.address().port}/index.html?debug=1`, { waitUntil: 'load' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('is-done'), null, { timeout: 60000 });
await page.evaluate(async () => {
  const B = window.__bakal; const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  B.startMatch(); B.freezeBots(true); B.setQuality(0.8, true);
  const b = B.bots.bots[0];
  b.pos.set(0.4, 0, 22.2); b.yaw = Math.PI; b.model.group.position.copy(b.pos); b.model.group.rotation.y = b.yaw;
  B.teleport(-0.6, 25.4); B.lookAt(0.4, 1.05, 22.2);
  await sleep(900);
  const q = B.getQuality();
  window.__q = q;
});
console.log(JSON.stringify(await page.evaluate(() => window.__q)));
await page.screenshot({ path: path.join(__dirname, '..', '..', 'shots', 'opt-bot-1600.png') });
await browser.close(); server.close();
