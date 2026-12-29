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
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 } })).newPage();
await page.goto(BASE + '?debug=1', { waitUntil: 'load' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('is-done'), null, { timeout: 60000 });
const out = await page.evaluate(() => {
  const B = window.__bakal;
  const lights = [];
  B.scene.traverse((o) => { if (o.isLight) lights.push({ type: o.type, intensity: o.intensity, distance: o.distance, castShadow: o.castShadow, parent: o.parent?.name || o.parent?.type, pos: [o.position.x, o.position.y, o.position.z].map((v) => +v.toFixed(1)), visible: o.visible }); });
  const mats = {};
  let meshes = 0, casters = 0, transparent = 0;
  B.scene.traverse((o) => {
    if (o.isMesh) {
      meshes++;
      if (o.castShadow) casters++;
      if (o.material.transparent) transparent++;
      const k = o.material.type + ':' + (o.material.map ? 'map' : 'nomap') + ':' + (o.material.transparent ? 'T' : 'O');
      mats[k] = (mats[k] || 0) + 1;
    }
  });
  const info = B.renderer.info;
  return { lights, meshes, casters, transparent, mats, programs: info.programs?.length, geometries: info.memory.geometries, textures: info.memory.textures, shadowType: B.renderer.shadowMap.type, shadowAuto: B.renderer.shadowMap.autoUpdate };
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
server.close();
