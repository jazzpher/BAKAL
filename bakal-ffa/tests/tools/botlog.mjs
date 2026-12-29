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
  args: ['--ignore-gpu-blocklist', '--enable-webgl', '--autoplay-policy=no-user-gesture-required'],
});
const ctx = await browser.newContext({ viewport: { width: 800, height: 450 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.text().startsWith('NAV') || m.type() === 'error') console.log(m.text()); });
await page.goto(BASE + '?debug=1', { waitUntil: 'load' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('is-done'), null, { timeout: 60000 });
const out = await page.evaluate(async () => {
  const B = window.__bakal;
  B.startMatch();
  const nav = B.bots.nav;
  const walkCount = nav.walk.reduce((a, b) => a + b, 0);
  console.log('NAV walkable', walkCount, 'of', nav.walk.length, 'colliders', B.world.colliders.length);
  const b0 = B.bots.bots[0];
  console.log('NAV b0', b0.pos.x, b0.pos.z, 'cell', nav.cellOf(b0.pos.x, b0.pos.z), 'nearest', nav.nearestWalkable(...nav.cellOf(b0.pos.x, b0.pos.z), 6));
  console.log('NAV path 0,0', JSON.stringify(nav.findPath(b0.pos.x, b0.pos.z, 0, 0)));
  console.log('NAV path random', JSON.stringify(nav.findPath(b0.pos.x, b0.pos.z, 5, 5)));
  console.log('NAV colliders', B.world.colliders.filter(c => c.maxY > 0.25).slice(0, 6).map(c => `${c.kind}:${c.minX.toFixed(1)},${c.maxX.toFixed(1)},${c.minZ.toFixed(1)},${c.maxZ.toFixed(1)} y${c.minY}-${c.maxY}`).join(' | '));
  B.simulate(0.1);
  const log = [];
  for (let i = 0; i < 20; i++) {
    B.simulate(1);
    const st = B.getState();
    log.push({
      t: +st.elapsed.toFixed(1),
      bots: B.bots.bots.map((b) => `${b.def.name}:${b.pos.x.toFixed(1)},${b.pos.z.toFixed(1)} ${b.state} sp=${b.moveSpeed.toFixed(1)} tgt=${b.target ? b.target.name : '-'} path=${b.path.length}@${b.pathIdx} pause=${(b.patrolPause || 0).toFixed(2)} hp=${Math.round(b.hp)}`),
    });
  }
  return log;
});
for (const row of out) {
  console.log('T=' + row.t);
  for (const b of row.bots) console.log('   ' + b);
}
await browser.close();
server.close();
