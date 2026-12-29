// End-user acceptance check: opens the shipped single HTML straight from disk
// (no debug bridge, real clicks and key presses) and exercises the real loop.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.resolve(__dirname, '..', '..', '..', 'BAKAL-FFA.html');
const SHOTS = path.resolve(__dirname, '..', '..', 'shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);
const executablePath = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!executablePath) throw new Error('No Chrome/Edge executable found');
const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--ignore-gpu-blocklist', '--enable-webgl', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
const url = pathToFileURL(FILE).href;
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('is-done'), null, { timeout: 150000 });
await sleep(600);
const menu = await page.evaluate(() => ({
  bridgeHidden: typeof window.__bakal === 'undefined',
  deployVisible: !!document.getElementById('btn-deploy')?.offsetParent,
  title: document.title,
  fonts: document.fonts.check('900 80px "Barlow Condensed"'),
  external: performance.getEntriesByType('resource').map((r) => r.name).filter((n) => !n.startsWith('data:') && !n.startsWith('blob:')),
}));
console.log('menu', JSON.stringify(menu));
await page.screenshot({ path: path.join(SHOTS, 'final-menu-1600.png') });

await page.click('#btn-deploy');
await sleep(2600);
const deployed = await page.evaluate(() => ({
  hud: !document.getElementById('hud').classList.contains('is-hidden'),
  menuHidden: document.getElementById('menu').classList.contains('is-hidden'),
  lock: !!document.pointerLockElement,
  ammo: document.getElementById('ammo-mag').textContent,
  hp: document.getElementById('hp-value').textContent,
  rows: document.querySelectorAll('#leaderboard-rows .lb-row').length,
  timer: document.getElementById('timer').textContent,
}));
console.log('deployed', JSON.stringify(deployed));

// Real input: walk forward, then hold the trigger for a short burst.
await page.keyboard.down('KeyW');
await sleep(900);
await page.keyboard.up('KeyW');
await page.mouse.down();
await sleep(650);
await page.mouse.up();
await sleep(150);
const afterFire = await page.evaluate(() => ({
  ammo: document.getElementById('ammo-mag').textContent,
  reserve: document.getElementById('ammo-reserve').textContent,
  timer: document.getElementById('timer').textContent,
  lock: !!document.pointerLockElement,
}));
console.log('afterFire', JSON.stringify(afterFire));
await page.screenshot({ path: path.join(SHOTS, 'final-file-1600.png') });

// Escape should pause and release the mouse; clicking Resume returns to play.
await page.keyboard.press('Escape');
await sleep(500);
const paused = await page.evaluate(() => ({
  pauseShown: !document.getElementById('pause').classList.contains('is-hidden'),
  lock: !!document.pointerLockElement,
}));
console.log('paused', JSON.stringify(paused));
await page.screenshot({ path: path.join(SHOTS, 'final-pause-1600.png') });

const checks = [
  ['no debug bridge in shipped file', menu.bridgeHidden],
  ['menu rendered with fonts, no external requests', menu.deployVisible && menu.fonts && menu.external.length === 0],
  ['deploy shows HUD, 7 standings, pointer lock', deployed.hud && deployed.menuHidden && deployed.lock && deployed.rows === 7 && deployed.ammo === '30'],
  ['holding LMB fires a burst (ammo drops)', Number(afterFire.ammo) <= 25 && Number(afterFire.ammo) >= 20],
  ['Escape pauses and releases mouse', paused.pauseShown && !paused.lock],
  ['no page errors', errors.length === 0],
];
let ok = true;
for (const [name, pass] of checks) { console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`); if (!pass) ok = false; }
if (errors.length) console.log('errors', errors.slice(0, 4));
await browser.close();
process.exit(ok ? 0 : 1);
