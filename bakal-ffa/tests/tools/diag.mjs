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
  B.startMatch();
  B.freezeBots(true);
  B.teleport(0, 24, 0);
  B.lookAt(0, 1.75, -6);
  await sleep(4000);
  B.setQuality(1, true);
  await sleep(600);
  B.renderNow();
  const q = B.getQuality();
  const matCounts = new Map();
  let meshes = 0, casters = 0, transparent = 0, tris = 0;
  B.scene.traverse((o) => {
    if (!o.isMesh) return;
    meshes++;
    if (o.castShadow) casters++;
    const m = o.material;
    if (m.transparent) transparent++;
    const g = o.geometry;
    const n = g.index ? g.index.count / 3 : (g.attributes.position?.count || 0) / 3;
    tris += n;
    const key = `${m.type}:${m.name || m.uuid.slice(0, 6)}:${m.color ? m.color.getHexString() : '-'}:${m.map ? 'map' : 'nomap'}:${m.transparent ? 'T' : 'O'}:${o.castShadow ? 'C' : '-'}`;
    matCounts.set(key, (matCounts.get(key) || 0) + 1);
  });
  const roots = B.scene.children.map((c) => `${c.type}:${c.name || '-'}:${c.children.length}ch`);
  const tlist = [];
  B.scene.traverse((o) => {
    if (o.isMesh && o.material.transparent) {
      let p = o.parent, chain = [];
      while (p && p !== B.scene && chain.length < 5) { chain.push(p.name || p.type); p = p.parent; }
      if (tlist.length < 70 && o.material.type === 'MeshBasicMaterial') tlist.push(`${o.geometry.type}:${o.geometry.parameters?.width || ''}x${o.geometry.parameters?.height || ''}:${chain.join('<')}:pos=${o.position.x.toFixed(1)},${o.position.y.toFixed(1)},${o.position.z.toFixed(1)}:vis=${o.visible}`);
    }
  });
  return {
    transparentList: tlist.slice(0, 80),
    quality: q,
    meshes, casters, transparent, materials: matCounts.size, tris: Math.round(tris),
    roots,
    top: [...matCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24),
  };
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
server.close();
