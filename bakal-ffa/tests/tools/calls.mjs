// Per-draw-call attribution for one normal (no shadow update) frame.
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
const page = await (await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 })).newPage();
await page.goto(`http://127.0.0.1:${server.address().port}/index.html?debug=1`, { waitUntil: 'load' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('is-done'), null, { timeout: 60000 });
const out = await page.evaluate(async () => {
  const B = window.__bakal; const R = B.renderer;
  B.startMatch(); B.freezeBots(true); B.teleport(0, 24, 0); B.lookAt(0, 1.75, -6);
  await new Promise((r) => setTimeout(r, 500));
  const bucket = new Map();
  const chainOf = (o) => { let p = o, c = []; while (p && p !== B.scene && c.length < 6) { c.push(p.name || p.type); p = p.parent; } return c.join('<'); };
  const orig = R.renderBufferDirect.bind(R);
  let recording = false;
  R.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
    if (recording) {
      let key;
      if (object.isSprite) key = 'SPRITE:' + (object.material.map === B.world.textures?.spark ? 'spark' : object.material.map === B.world.textures?.smoke ? 'smoke' : 'other');
      else if (!object.parent || object.parent.type === 'Scene') key = 'ROOT:' + object.type + ':' + (material.name || material.type) + ':' + (object.geometry.type) + ':' + (object.material.color ? object.material.color.getHexString() : '');
      else {
        // find nearest named ancestor up to root
        let p = object.parent, tag = ''; const path = [];
        while (p && path.length < 6) { path.push(p.name || p.type); if (p.name && /KALASAG|baked|Group/.test(p.name)) tag = p.name; p = p.parent; }
        key = (tag ? tag + '|' : '') + material.type + ':' + (material.name || material.color?.getHexString() || '') + ' [' + path.slice(0, 3).join('<') + ']';
      }
      bucket.set(key, (bucket.get(key) || 0) + 1);
    }
    return orig(camera, scene, geometry, material, object, group);
  };
  recording = true;
  R.info.reset();
  B.getComposer().render();
  recording = false;
  R.renderBufferDirect = orig;
  const calls = R.info.render.calls; const rows = [...bucket.entries()].sort((a, b) => b[1] - a[1]);
  let meshes = [];
  for (const bot of B.bots.bots) {
    const names = [];
    bot.model.group.traverse((o) => { if (o.isMesh) names.push(`${o.name || o.type}[${o.geometry.attributes.position.count}]${o.visible ? '' : '(h)'}`); });
    meshes.push(bot.def.name + ': ' + names.join(', '));
  }
  return { calls, triangles: R.info.render.triangles, rows, meshes };
});
console.log('calls', out.calls, 'tris', out.triangles, 'buckets', out.rows.length);
for (const [k, n] of out.rows.slice(0, 50)) console.log(String(n).padStart(3), k);
console.log(out.meshes[0]);
await browser.close(); server.close();
