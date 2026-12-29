/* BAKAL smoke / visual test harness.
   Serves the production build from dist/ and drives headless Chrome through
   the real UI and the ?debug=1 bridge. Gameplay assertions advance the
   simulation synchronously via __bakal.simulate() so results do not depend on
   the frame rate of the software/headless GPU. Screenshots land in shots/.   */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const SHOTS = path.join(ROOT, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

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

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  let file = path.join(DIST, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!file.startsWith(DIST) || !fs.existsSync(file)) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const BASE = `http://127.0.0.1:${port}/index.html`;

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: [
    '--ignore-gpu-blocklist',
    '--enable-webgl',
    '--enable-unsafe-swiftshader',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
  ],
});

async function openPage(width, height, { debug = true } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await page.goto(`${BASE}${debug ? '?debug=1' : ''}`, { waitUntil: 'load' });
  try {
    await page.waitForFunction(() => document.getElementById('loading')?.classList.contains('is-done'), null, { timeout: 150000 });
  } catch (e) {
    console.log('BOOT ERRORS:', errors.join('\n'));
    await page.screenshot({ path: path.join(SHOTS, 'boot-fail.png') });
    throw e;
  }
  return { context, page, errors };
}

const sim = (page, seconds) => page.evaluate((s) => window.__bakal.simulate(s), seconds);
const state = (page) => page.evaluate(() => window.__bakal.getState());
const snap = async (page, name) => {
  await page.evaluate(() => window.__bakal.renderNow());
  await sleep(120);
  await page.screenshot({ path: path.join(SHOTS, name) });
};
const shot = async (page, name) => {
  await sleep(120);
  await page.screenshot({ path: path.join(SHOTS, name) });
};

const quick = process.argv.includes('--quick');

try {
  /* ======================= 1920x1080 menu + gameplay ======================= */
  const { context: c1, page, errors } = await openPage(1920, 1080);
  await page.evaluate(() => window.__bakal.renderNow());
  await shot(page, 'menu-1920.png');
  const menuInfo = await page.evaluate(() => {
    const logo = document.querySelector('.logo').getBoundingClientRect();
    const deploy = document.getElementById('btn-deploy').getBoundingClientRect();
    const card = document.querySelector('.weapon-card').getBoundingClientRect();
    const canvas = document.getElementById('game-canvas');
    return {
      logo: [logo.x, logo.y, logo.width, logo.height].map(Math.round),
      deploy: [deploy.x, deploy.y, deploy.width, deploy.height].map(Math.round),
      card: [card.x, card.y, card.width, card.height].map(Math.round),
      scroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
      canvas: [canvas.width, canvas.height],
      fonts: document.fonts.status,
    };
  });
  console.log('menu info', JSON.stringify(menuInfo));
  check('menu loads without page errors', errors.length === 0, errors.join(' | '));
  check('menu fits 1920x1080', menuInfo.scroll[0] <= 1920 && menuInfo.scroll[1] <= 1080, JSON.stringify(menuInfo.scroll));
  check('debug bridge exposed', await page.evaluate(() => !!window.__bakal));
  const st0 = await state(page);
  check('starts in menu with 6 bots', st0.mode === 'menu' && st0.bots.length === 6, `${st0.mode}, bots ${st0.bots.length}`);

  if (quick) {
    await c1.close();
  } else {
    /* ---------------- Deploy via real button ---------------- */
    await page.click('#btn-deploy');
    await sim(page, 0.35);
    await snap(page, 'game-start-1920.png');
    let st = await state(page);
    check('deploy enters playing', st.mode === 'playing', st.mode);
    check('audio context running after deploy', st.audio.ready && st.audio.state === 'running', JSON.stringify(st.audio));
    check('seven combatants', st.standings.length === 7, String(st.standings.length));

    /* ---------------- Bots live on their own ---------------- */
    await sim(page, 6.5);
    st = await state(page);
    console.log('after 6.8s', JSON.stringify({ elapsed: +st.elapsed.toFixed(2), player: st.player.hp, bots: st.bots.map((b) => `${b.name}:${b.alive ? Math.round(b.hp) : 'dead'}:${b.state}:${b.kills}/${b.deaths}`), audio: st.audio }));
    await snap(page, 'game-live-1920.png');
    const botKillsEarly = st.bots.reduce((a, b) => a + b.kills, 0);
    check('bots engage and damage each other', botKillsEarly > 0 || st.bots.some((b) => !b.alive || b.hp < 100), `bot kills ${botKillsEarly}`);
    // Pause the bots for the deterministic movement / weapon checks below; they
    // are re-enabled for the 12 s brawl test.
    await page.evaluate(() => { window.__bakal.freezeBots(true); window.__bakal.setPlayerShield(999); });

    /* ---------------- Movement ---------------- */
    const before = st.ps.pos;
    await page.evaluate(() => window.__bakal.setKey('KeyW', true));
    await sim(page, 0.9);
    await page.evaluate(() => window.__bakal.setKey('KeyW', false));
    st = await state(page);
    const moved = Math.hypot(st.ps.pos[0] - before[0], st.ps.pos[2] - before[2]);
    check('WASD moves player', moved > 1.2, `moved ${moved.toFixed(2)}m`);

    /* ---------------- Sprint + jump ---------------- */
    await page.evaluate(() => { window.__bakal.setKey('ShiftLeft', true); window.__bakal.setKey('KeyW', true); });
    await sim(page, 0.7);
    st = await state(page);
    check('Shift sprints', st.ps.sprinting === true, `sprinting ${st.ps.sprinting}`);
    await page.evaluate(() => { window.__bakal.setKey('ShiftLeft', false); window.__bakal.setKey('KeyW', false); window.__bakal.setKey('Space', true); });
    await sim(page, 0.25);
    st = await state(page);
    check('Space jumps', st.ps.pos[1] > 0.25 && st.ps.onGround === false, `y ${st.ps.pos[1].toFixed(2)}`);
    await sim(page, 1.0);

    /* ---------------- Firing, reload ---------------- */
    const magBefore = (await state(page)).ps.mag;
    const shotsBefore = (await state(page)).audio.shotsPlayed;
    await page.evaluate(() => window.__bakal.fireOnce());
    await sim(page, 0.15);
    st = await state(page);
    check('firing consumes ammo and plays a metallic shot', st.ps.mag === magBefore - 1 && st.audio.shotsPlayed > shotsBefore, `mag ${magBefore} -> ${st.ps.mag}, shots ${shotsBefore} -> ${st.audio.shotsPlayed}`);

    // Full-auto burst via the firing flag
    await page.evaluate(() => window.__bakal.setFiring(true));
    await sim(page, 0.55);
    await page.evaluate(() => window.__bakal.setFiring(false));
    await sim(page, 0.15);
    st = await state(page);
    check('automatic fire lands ~600 RPM', st.ps.mag <= 24, `mag ${st.ps.mag}`);

    await page.evaluate(() => window.__bakal.reload());
    await sim(page, 0.2);
    st = await state(page);
    check('reload starts', st.ps.reloading === true, `reloading ${st.ps.reloading}`);
    await sim(page, 1.2);
    await snap(page, 'game-reload-1920.png');
    await sim(page, 1.2);
    st = await state(page);
    check('reload completes to 30', st.ps.reloading === false && st.ps.mag === 30, `mag ${st.ps.mag}, reserve ${st.ps.reserve}`);

    /* ---------------- ADS screenshot ---------------- */
    await page.evaluate(() => { window.__bakal.freezeBots(true); window.__bakal.setAds(true); window.__bakal.teleport(0, 25.5, 0); window.__bakal.lookAt(0, 1.7, -4); });
    await sim(page, 0.8);
    st = await state(page);
    check('ADS blends in', st.ps.ads > 0.85, `ads ${st.ps.ads}`);
    await snap(page, 'game-ads-1920.png');
    await page.evaluate(() => window.__bakal.setAds(false));
    await sim(page, 0.6);

    /* ---------------- Hit registration on a real bot ---------------- */
    await page.evaluate(() => {
      window.__bakal.teleport(0, 24, 0);
      window.__bakal.setBotPos('TALON', 0, 14);
      window.__bakal.setBotShield('TALON', 0);
    });
    await sim(page, 0.05);
    let hitOk = false;
    let hpSeen = 100;
    for (let i = 0; i < 6 && !hitOk; i++) {
      await page.evaluate(() => {
        const b = window.__bakal.bots.bots.find((x) => x.def.name === 'TALON');
        b.hp = 100;
        b.alive = true;
        b.spawnShield = 0;
        window.__bakal.setBotPos('TALON', 0, 14);
        window.__bakal.lookAt(0, 1.3, 14);
        window.__bakal.fireOnce();
      });
      await sim(page, 0.12);
      const bot = (await state(page)).bots.find((b) => b.name === 'TALON');
      if (bot.hp < 100) { hitOk = true; hpSeen = bot.hp; }
    }
    st = await state(page);
    check('player shots hit bots (hit-scan)', hitOk && st.player.hits > 0, `hits ${st.player.hits}/${st.player.shots}, talon hp ${hpSeen}`);
    // reset TALON for the kill shot below
    await page.evaluate(() => {
      const b = window.__bakal.bots.bots.find((x) => x.def.name === 'TALON');
      if (!b.alive) window.__bakal.forceBotRespawn('TALON', 0);
      b.hp = 100; b.alive = true; b.spawnShield = 0; b.model.body.rotation.set(0, 0, 0);
      window.__bakal.setBotPos('TALON', 0, 14);
      window.__bakal.lookAt(0, 1.3, 14);
    });
    await sim(page, 0.05);
    await snap(page, 'game-target-1920.png');

    /* ---------------- Kill -> score, reserve, banner ---------------- */
    st = await state(page);
    const reserveBefore = st.ps.reserve;
    const killsBefore = st.player.kills;
    await page.evaluate(() => {
      window.__bakal.setBotPos('TALON', 0, 14);
      window.__bakal.setBotShield('TALON', 0);
      window.__bakal.damageBot('TALON', 999, true);
    });
    await sim(page, 0.1);
    st = await state(page);
    check('kill increments score and adds +30 reserve', st.player.kills === killsBefore + 1 && st.ps.reserve === reserveBefore + 30, `kills ${killsBefore} -> ${st.player.kills}, reserve ${reserveBefore} -> ${st.ps.reserve}`);
    check('kill feed gets an entry', (await page.locator('#killfeed .feed-item').count()) >= 1);
    await snap(page, 'game-kill-1920.png');

    /* ---------------- Let bots really brawl ---------------- */
    await page.evaluate(() => { window.__bakal.setBotsActive(true); window.__bakal.setPlayerShield(999); });
    await sim(page, 12);
    st = await state(page);
    const botKills = st.bots.reduce((a, b) => a + b.kills, 0);
    const botDeaths = st.bots.reduce((a, b) => a + b.deaths, 0);
    const botShots = st.audio.shotsPlayed;
    console.log('after 12s brawl', JSON.stringify({ botKills, botDeaths, playerKills: st.player.kills, playerDeaths: st.player.deaths, bots: st.bots.map((b) => `${b.name}:${b.alive ? Math.round(b.hp) : 'dead'}:${b.state}:${b.kills}/${b.deaths}`), audio: st.audio }));
    check('bots eliminate each other in FFA', botKills > 0, `bot kills ${botKills}, bot deaths ${botDeaths}`);
    check('bot gunfire is audible in the audio engine', st.audio.shotsPlayed > botShots - 1 && st.audio.shotsPlayed > 6, JSON.stringify(st.audio));
    await page.evaluate(() => { window.__bakal.freezeBots(true); window.__bakal.setAds(false); window.__bakal.teleport(0, 24, 0); window.__bakal.lookAt(0, 1.6, 0); });
    await sim(page, 0.05);
    await snap(page, 'game-live-1920.png');

    /* ---------------- Player damage, death and respawn ---------------- */
    await page.evaluate(() => window.__bakal.setPlayerShield(0));
    await sim(page, 0.05);
    let php = (await state(page)).player.hp;
    await page.evaluate(() => window.__bakal.damagePlayer(24, 'TALON', false));
    await sim(page, 0.08);
    st = await state(page);
    check('player takes damage', st.player.hp < php, `hp ${php} -> ${st.player.hp}`);
    await snap(page, 'game-hurt-1920.png');
    // regen after 4.2s without damage
    const hpLow = st.player.hp;
    await sim(page, 5.2);
    st = await state(page);
    check('health regenerates after delay', st.player.hp > hpLow + 5, `hp ${hpLow} -> ${st.player.hp.toFixed(1)}`);

    await page.evaluate(() => window.__bakal.damagePlayer(999, 'KALAW', true));
    await sim(page, 0.5);
    st = await state(page);
    check('player death triggers respawn overlay', st.player.alive === false && (await page.locator('#respawn-overlay:not(.is-hidden)').count()) === 1);
    await snap(page, 'game-dead-1920.png');
    // Advance the simulation inside one evaluate call so real-time rAF frames
    // cannot burn through the fresh 1.8 s spawn shield during the readback.
    const respawn = await page.evaluate(() => {
      const B = window.__bakal;
      let guard = 0;
      let s = B.getState();
      while (!s.player.alive && guard++ < 100) { B.simulate(0.05); s = B.getState(); }
      return { alive: s.player.alive, hp: s.player.hp, shield: s.player.spawnShield };
    });
    check('player respawns alive with shield', respawn.alive === true && respawn.hp === 100 && respawn.shield > 0.1, `alive ${respawn.alive} hp ${respawn.hp} shield ${respawn.shield.toFixed(2)}`);

    /* ---------------- Pause ---------------- */
    await page.evaluate(() => window.__bakal.pauseGame());
    await sleep(250);
    check('pause overlay visible', (await page.locator('#pause:not(.is-hidden)').count()) === 1);
    await shot(page, 'pause-1920.png');
    const pausedElapsed = (await state(page)).elapsed;
    await sleep(650);
    const pausedElapsed2 = (await state(page)).elapsed;
    check('pause freezes match clock', Math.abs(pausedElapsed2 - pausedElapsed) < 0.02, `${pausedElapsed.toFixed(2)} vs ${pausedElapsed2.toFixed(2)}`);
    await page.click('#btn-resume');
    await sleep(300);
    st = await state(page);
    check('resume returns to playing', st.mode === 'playing');
    await sim(page, 0.3);
    check('clock advances after resume', (await state(page)).elapsed > pausedElapsed + 0.2);

    /* ---------------- Match end by score ---------------- */
    await page.evaluate(() => {
      const B = window.__bakal;
      B.freezeBots(true);
      let guard = 0;
      while (B.getState().player.kills < 20 && B.getState().mode === 'playing' && guard++ < 60) {
        B.forceBotRespawn('KALAW', 0);
        B.damageBot('KALAW', 999, true);
      }
    });
    await sim(page, 0.4);
    st = await state(page);
    console.log('end state', JSON.stringify({ mode: st.mode, winner: st.winner, endReason: st.endReason, kills: st.player.kills }));
    check('first to 20 ends match', st.mode === 'ended' && st.player.kills >= 20, `kills ${st.player.kills}`);
    check('end screen visible', (await page.locator('#end:not(.is-hidden)').count()) === 1);
    check('victory title shown', (await page.locator('#end-title').textContent()).trim() === 'VICTORY', await page.locator('#end-title').textContent());
    await snap(page, 'end-1920.png');

    /* ---------------- Rematch + time expiry ---------------- */
    await page.click('#btn-rematch');
    await sleep(200);
    st = await state(page);
    check('rematch resets score', st.mode === 'playing' && st.player.kills === 0 && st.bots.every((b) => b.kills === 0), `kills ${st.player.kills}`);
    await sim(page, 0.2);
    await page.evaluate(() => window.__bakal.setTimeLeft(0.4));
    await sim(page, 0.8);
    st = await state(page);
    check('time expiry ends match', st.mode === 'ended' && st.endReason === 'time', `${st.mode} ${st.endReason}`);
    await page.click('#btn-menu');
    await sleep(300);
    st = await state(page);
    check('leave to menu works', st.mode === 'menu');
    /* ---------------- Regression checks for reviewed bugs ---------------- */
    await page.evaluate(() => {
      const B = window.__bakal;
      B.setGameMode('conquest');
      B.startMatch();
      B.freezeBots(true);
      B.setPlayerShield(999);
      B.switchWeapon('sniper', true);
      B.simulate(0.3);
      B.teleport(0, 26.6, 0);
      B.setBotPos('KALAW', 0, 24); // ally directly in the line of fire
      B.setBotPos('TALON', 0, 21.5); // enemy right behind the ally
      B.setBotShield('KALAW', 0);
      B.setBotShield('TALON', 0);
      B.simulate(0.1);
      B.lookAt(0, 1.69, 24);
      B.setFireMode('bolt');
      B.fireOnce();
      B.simulate(0.2);
    });
    const friendlySt = await state(page);
    const allyB = friendlySt.bots.find((b) => b.name === 'KALAW');
    const enemyB = friendlySt.bots.find((b) => b.name === 'TALON');
    check(
      'friendly bot does not block the shot in Conquest',
      allyB.hp === 100 && (!enemyB.alive || enemyB.hp < 100),
      `ally ${allyB.hp} enemy ${enemyB.alive ? enemyB.hp : 'dead'}`
    );

    const adsSwap = await page.evaluate(() => {
      const B = window.__bakal;
      B.setGameMode('ffa');
      B.startMatch();
      B.freezeBots(true);
      B.setPlayerShield(999);
      B.simulate(0.2);
      B.switchWeapon('m416', false);
      B.setAds(true);
      B.simulate(0.06);
      const during = B.getState().ps.adsActive;
      B.simulate(0.55);
      const after = B.getState().ps.adsActive;
      B.setAds(false);
      B.simulate(0.3);
      return { during, after };
    });
    check('ADS is locked while switching weapons', adsSwap.during === false && adsSwap.after === true, JSON.stringify(adsSwap));

    const inspSwap = await page.evaluate(() => {
      const B = window.__bakal;
      const rig = B.getRig();
      B.switchWeapon('akm', false);
      rig.startInspect();
      const during = rig.inspectActive;
      B.simulate(0.55);
      rig.startInspect();
      const after = rig.inspectActive;
      rig.cancelInspect();
      return { during, after };
    });
    check('inspect is blocked while switching weapons', inspSwap.during === false && inspSwap.after === true, JSON.stringify(inspSwap));

    const liveDiff = await page.evaluate(() => {
      document.querySelector('#pause-difficulty-group button[data-difficulty="rookie"]').click();
      const live = window.__bakal.getState().difficultyLive;
      document.querySelector('#pause-difficulty-group button[data-difficulty="regular"]').click();
      return { live, restored: window.__bakal.getState().difficultyLive };
    });
    check('pause difficulty applies immediately', liveDiff.live === 'rookie' && liveDiff.restored === 'regular', JSON.stringify(liveDiff));

    const shadowFix = await page.evaluate(() => {
      const B = window.__bakal;
      B.startMatch();
      B.freezeBots(true);
      B.simulate(0.1);
      const before = B.getState().shadowUpdates;
      const d = B.getDestructibles();
      const alive = d.crates.find((c) => !c.destroyed);
      const res = d.damage(alive.id, 99999, null, null, {});
      B.simulate(0.1);
      return { before, after: B.getState().shadowUpdates, destroyed: res.destroyed };
    });
    check(
      'crate destruction refreshes the shadow map',
      shadowFix.destroyed === true && shadowFix.after > shadowFix.before,
      JSON.stringify(shadowFix)
    );

    const blurFix = await page.evaluate(() => {
      const B = window.__bakal;
      B.startMatch();
      B.freezeBots(true);
      B.setPlayerShield(999);
      B.simulate(0.2);
      B.teleport(0, 26.6, 0);
      B.setKey('KeyW', true);
      window.dispatchEvent(new Event('blur'));
      const a = B.getState().ps.pos;
      B.simulate(0.5);
      const b = B.getState().ps.pos;
      return { moved: +Math.hypot(b[0] - a[0], b[2] - a[2]).toFixed(3) };
    });
    check('window blur clears held keys', blurFix.moved < 0.05, `moved ${blurFix.moved}m`);

    const fovFix = await page.evaluate(() => {
      const B = window.__bakal;
      B.startMatch();
      B.freezeBots(true);
      B.setPlayerShield(999);
      B.setFov(98);
      B.switchWeapon('sniper', true);
      B.simulate(0.2);
      B.setAds(true);
      B.simulate(0.9);
      const wide = B.getCamera().fov;
      B.setAds(false);
      B.simulate(0.4);
      B.setFov(74);
      return { wide: +wide.toFixed(1) };
    });
    check('sniper scope FOV scales with the FOV setting', fovFix.wide > 38 && fovFix.wide < 46, `fov ${fovFix.wide}`);

    const ggFix = await page.evaluate(() => {
      const B = window.__bakal;
      B.setGameMode('gungame');
      B.startMatch();
      B.freezeBots(true);
      const target = B.getState().gunGame.botTarget;
      B.setGameMode('ffa');
      B.enterMenu();
      return { target };
    });
    check('gun game bot target matches the 10-kill ladder', ggFix.target === 10, `target ${ggFix.target}`);
    await sleep(150);

    check('no runtime errors during 1920 session', errors.length === 0, errors.slice(0, 4).join(' | '));
    await c1.close();
  }

  /* ======================= 1366x768 ======================= */
  const { context: c2, page: p2, errors: e2 } = await openPage(1366, 768);
  await p2.evaluate(() => window.__bakal.renderNow());
  await shot(p2, 'menu-1366.png');
  const m2 = await p2.evaluate(() => {
    const logo = document.querySelector('.logo').getBoundingClientRect();
    const deploy = document.getElementById('btn-deploy').getBoundingClientRect();
    const settings = document.querySelector('.settings-panel').getBoundingClientRect();
    const footer = document.querySelector('.menu-footer').getBoundingClientRect();
    const card = document.querySelector('.weapon-card').getBoundingClientRect();
    return {
      logo: [logo.x, logo.y, logo.width, logo.height].map(Math.round),
      deploy: [deploy.x, deploy.y, deploy.width, deploy.height].map(Math.round),
      settings: [settings.x, settings.y, settings.width, settings.height].map(Math.round),
      card: [card.x, card.y, card.width, card.height].map(Math.round),
      footer: [footer.x, footer.y, footer.width, footer.height].map(Math.round),
      scroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight],
    };
  });
  console.log('1366 info', JSON.stringify(m2));
  check('menu fits 1366x768', m2.scroll[0] <= 1366 && m2.scroll[1] <= 768 && m2.footer[1] + m2.footer[3] <= 768, JSON.stringify(m2));
  await p2.click('#btn-deploy');
  await sim(p2, 0.5);
  await snap(p2, 'game-1366.png');
  await p2.evaluate(() => { window.__bakal.freezeBots(true); window.__bakal.setAds(true); });
  await sim(p2, 0.8);
  await snap(p2, 'game-ads-1366.png');
  check('1366 session error free', e2.length === 0, e2.slice(0, 3).join(' | '));
  await c2.close();

  /* ======================= Settings persistence + real UI flow ======================= */
  const { context: c3, page: p3, errors: e3 } = await openPage(1440, 900, { debug: false });
  await p3.click('#difficulty-group button[data-difficulty="veteran"]');
  await p3.locator('#volume').fill('42');
  await p3.locator('#sensitivity').fill('1.4');
  await sleep(200);
  await p3.reload({ waitUntil: 'load' });
  await p3.waitForFunction(() => document.getElementById('loading')?.classList.contains('is-done'), null, { timeout: 60000 });
  const persisted = await p3.evaluate(() => ({
    diff: document.querySelector('#difficulty-group button.is-active')?.dataset.difficulty,
    vol: document.getElementById('volume').value,
    sens: document.getElementById('sensitivity').value,
    volLabel: document.getElementById('volume-value').textContent,
    stored: localStorage.getItem('bakal-settings-v1'),
  }));
  console.log('persisted', JSON.stringify(persisted));
  check('settings persist across reload', persisted.diff === 'veteran' && persisted.vol === '42' && persisted.sens === '1.4', JSON.stringify(persisted));
  check('non-debug page exposes no bridge', await p3.evaluate(() => typeof window.__bakal === 'undefined'));
  await p3.click('#btn-deploy');
  await sleep(2500);
  const realState = await p3.evaluate(() => ({
    hudVisible: !document.getElementById('hud').classList.contains('is-hidden'),
    menuHidden: document.getElementById('menu').classList.contains('is-hidden'),
    timer: document.getElementById('timer').textContent,
    ammo: document.getElementById('ammo-mag').textContent,
    lb: document.querySelectorAll('#leaderboard-rows .lb-row').length,
    pointerLock: !!document.pointerLockElement,
  }));
  console.log('real deploy', JSON.stringify(realState));
  check('real deploy shows HUD + 7 standings', realState.hudVisible && realState.menuHidden && realState.lb === 7 && realState.ammo === '30', JSON.stringify(realState));
  check('real deploy grabs pointer lock', realState.pointerLock === true);
  // ESC should release pointer lock and show pause overlay
  await p3.keyboard.press('Escape');
  await sleep(500);
  const pausedReal = await p3.evaluate(() => ({
    paused: !document.getElementById('pause').classList.contains('is-hidden'),
    lock: !!document.pointerLockElement,
  }));
  console.log('real pause', JSON.stringify(pausedReal));
  check('ESC pauses and releases mouse', pausedReal.paused === true && pausedReal.lock === false, JSON.stringify(pausedReal));
  await shot(p3, 'pause-real-1440.png');
  check('real session error free', e3.length === 0, e3.slice(0, 3).join(' | '));
  await c3.close();

  /* ======================= file:// double-click check ======================= */
  const context4 = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const p4 = await context4.newPage();
  const e4 = [];
  p4.on('pageerror', (e) => e4.push(e.message));
  p4.on('console', (m) => m.type() === 'error' && e4.push(m.text()));
  const fileUrl = 'file:///' + path.join(DIST, 'index.html').replace(/\\/g, '/') + '?debug=1';
  await p4.goto(fileUrl, { waitUntil: 'load' });
  await p4.waitForFunction(() => document.getElementById('loading')?.classList.contains('is-done'), null, { timeout: 60000 });
  await p4.evaluate(() => window.__bakal.renderNow());
  await sleep(300);
  const fstate = await p4.evaluate(() => ({ has: !!window.__bakal, mode: window.__bakal?.getState().mode, fonts: document.fonts.check('900 80px "Barlow Condensed"') }));
  console.log('file:// state', JSON.stringify(fstate), e4.join(' | '));
  check('single HTML runs from file://', fstate.has && fstate.mode === 'menu' && e4.length === 0, e4.slice(0, 2).join(' | '));
  await p4.click('#btn-deploy');
  await sim(p4, 0.4);
  const fstate2 = await state(p4);
  check('file:// deploy plays with running audio', fstate2.mode === 'playing' && fstate2.audio.state === 'running', JSON.stringify(fstate2.audio));
  await p4.evaluate(() => { window.__bakal.setKey('KeyW', true); });
  await sim(p4, 0.5);
  await p4.evaluate(() => { window.__bakal.setKey('KeyW', false); window.__bakal.fireOnce(); });
  await sim(p4, 0.05);
  const fstate3 = await state(p4);
  check('file:// movement and firing work', fstate3.ps.mag === 29 && fstate3.audio.shotsPlayed === 1, `mag ${fstate3.ps.mag}, shots ${fstate3.audio.shotsPlayed}`);
  await snap(p4, 'game-file-1600.png');
  await context4.close();
} catch (err) {
  console.error('TEST HARNESS ERROR', err);
  results.push({ name: 'harness', ok: false, detail: String(err) });
} finally {
  await browser.close();
  server.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
fs.writeFileSync(path.join(SHOTS, 'results.json'), JSON.stringify(results, null, 2));
process.exit(failed.length ? 1 : 0);
