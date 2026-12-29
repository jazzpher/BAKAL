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
const headless = !args.includes('--headed');
const size = (args.find((a) => /^\d+x\d+$/.test(a)) || '1920x1080').split('x').map(Number);
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless,
  args: ['--ignore-gpu-blocklist', '--enable-webgl', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
});
const ctx = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('ERR', m.text()); });
await page.goto(BASE + '?debug=1', { waitUntil: 'load' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('is-done'), null, { timeout: 60000 });
const info = await page.evaluate(async () => {
  const B = window.__bakal;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = { renderer: (() => { const gl = B.renderer.getContext(); const e = gl.getExtension('WEBGL_debug_renderer_info'); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : 'n/a'; })(), samples: [] };
  B.startMatch();
  for (let i = 0; i < 9; i++) {
    await sleep(2000);
    out.samples.push({ t: (i + 1) * 2, fps: B.getState().fps, simT: +B.getState().elapsed.toFixed(1), q: B.getQuality() });
  }
  return out;
});
for (const s of info.samples) console.log(`t=${s.t}s fps=${s.fps} sim=${s.simT}s scale=${s.q.scale.toFixed(2)} pr=${s.q.pixelRatio.toFixed(2)} canvas=${s.q.canvas.join('x')} bloom=${s.q.bloom}`);
console.log('renderer:', info.renderer);
await browser.close();
server.close();
