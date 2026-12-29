// List draw-call heavy materials and opportunities for further batching.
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
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
await page.goto(`http://127.0.0.1:${server.address().port}/index.html?debug=1`, { waitUntil: 'load' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('is-done'), null, { timeout: 60000 });
const out = await page.evaluate(() => {
  const B = window.__bakal; B.startMatch(); B.freezeBots(true); B.teleport(0, 24, 0); B.lookAt(0, 1.75, -6);
  const R = B.renderer; R.info.reset(); B.renderNow();
  const calls = R.info.render.calls;
  const groups = new Map();
  const chainOf = (o) => { let p = o.parent, chain = []; while (p && p !== B.scene && chain.length < 5) { chain.push(p.name || p.type); p = p.parent; } return chain.join('<'); };
  B.scene.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material; if (!m || Array.isArray(m)) return;
    const key = m.uuid;
    if (!groups.has(key)) groups.set(key, { n: 0, type: m.type, name: m.name, map: !!m.map, emap: !!m.emissiveMap, transparent: !!m.transparent, color: m.color?.getHexString(), chain: chainOf(o), geo: o.geometry.type, cast: o.castShadow, verts: 0 });
    const g = groups.get(key); g.n++; g.verts += o.geometry.attributes.position?.count || 0;
  });
  const all = [...groups.values()].sort((a, b) => b.n - a.n);
  const summary = { calls, materials: all.length, meshes: all.reduce((s, g) => s + g.n, 0), byType: {} };
  for (const g of all) {
    const k = g.type + (g.transparent ? ':T' : '') + (g.emap ? ':E' : '') + (g.name || '');
    summary.byType[k] = (summary.byType[k] || 0) + 1;
  }
  return { summary, top: all.slice(0, 34) };
});
console.log(JSON.stringify(out.summary, null, 1));
for (const g of out.top) console.log(`${String(g.n).padStart(3)} ${g.type} T=${g.transparent ? 1 : 0} map=${g.map ? 1 : 0} emap=${g.emap ? 1 : 0} #${g.color} v=${g.verts} [${g.chain}] ${g.name || ''}`);
await browser.close(); server.close();
