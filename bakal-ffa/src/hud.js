/* ---------------------------------------------------------------------------
   DOM HUD controller: vitals, weapon panel, kill feed, standings, hit markers,
   banners, respawn screen, end-of-match debrief and the live radar canvas.
   --------------------------------------------------------------------------- */

const $ = (id) => document.getElementById(id);
const pad2 = (n) => String(n).padStart(2, '0');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const escHtml = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const RIFLE_ICON = `<svg viewBox="0 0 34 14" aria-hidden="true"><path d="M1 6.2h7.6l2.2-2.1h10.4l2.3 2.1h8.2v2.1h-6.6l-1.2 2.2h-3.2l-1.1-2.2h-4.3l-2 5.3h-3.2l1.9-5.3H1V6.2Z" fill="currentColor"/></svg>`;
const GRENADE_ICON = `<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M7 2h4v2h1.6l1 1.4-1.2.9-.7-.9H11v1.1A5.2 5.2 0 0 1 14 11.2 5 5 0 1 1 4 11.2 5.2 5.2 0 0 1 7 6.5V2Zm2 6.2a3.1 3.1 0 1 0 0 6.2 3.1 3.1 0 0 0 0-6.2Z" fill="currentColor"/></svg>`;
const BARREL_ICON = `<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M4.5 2h9v1.8H13v2.5h.6v1.4H13v2.6h.6v1.4H13v2.5h.5V16h-9v-1.8H5v-2.5h-.6v-1.4H5V7.7h-.6V6.3H5V3.8h-.5V2Zm1.8 5.2v3.6h5.4V7.2H6.3Z" fill="currentColor"/></svg>`;
const MEDAL_STAR_SVG = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.4 9.95 5.4l4.35.63-3.15 3.07.74 4.33L8 11.38l-3.89 2.05.74-4.33L1.7 6.03l4.35-.63L8 1.4Z" fill="currentColor"/></svg>`;
const MEDAL_CHEVRON_SVG = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.4 13.8 7l-1.35 1.55L8 5.05 3.55 8.55 2.2 7 8 2.4Zm0 5.1 5.8 4.6-1.35 1.55L8 10.15l-4.45 3.5L2.2 12.1 8 7.5Z" fill="currentColor"/></svg>`;
const MEDAL_DANGER_SVG = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5 14.5 8 8 14.5 1.5 8 8 1.5Zm0 3.1L4.6 8 8 11.4 11.4 8 8 4.6Zm0 1.8L9.6 8 8 9.6 6.4 8 8 6.4Z" fill="currentColor"/></svg>`;
const STREAK_WORDS = ['', '', '', 'KILLING SPREE', 'RAMPAGE', 'UNSTOPPABLE', 'BAKAL NA BAKAL'];

const CROSSHAIR_STYLES = new Set(['default', 'dot', 'cross']);
const CROSSHAIR_COLORS = {
  amber: 'rgba(255, 174, 72, 0.96)',
  cyan: 'rgba(116, 226, 255, 0.96)',
  green: 'rgba(92, 255, 134, 0.96)',
  white: 'rgba(255, 246, 232, 0.96)',
};
const PICKUP_KINDS = new Set(['health', 'armor', 'ammo', 'drop']);
const DMG_ARC_POOL_SIZE = 8;
const DMG_ARC_DURATION = 0.9;
const DMG_NUM_POOL_SIZE = 16;
// Same motion as the old dmgFloat CSS keyframes, driven through the Web Animations
// API so spawning a number never forces a synchronous layout (offsetWidth).
const DMG_FRAMES = [
  { opacity: 1, transform: 'translate(-50%, -40%) scale(1.24)' },
  { opacity: 1, transform: 'translate(-50%, -78%) scale(1.04)', offset: 0.18 },
  { opacity: 0.95, transform: 'translate(-50%, -138%) scale(0.96)', offset: 0.68 },
  { opacity: 0, transform: 'translate(-50%, -195%) scale(0.86)' },
];
const DMG_ARC_SVG = `<svg class="dmg-arc" viewBox="-120 -120 240 240" aria-hidden="true"><path d="M -36 -84 A 91 91 0 0 1 36 -84 L 26 -72 A 76 76 0 0 0 -26 -72 Z" fill="rgba(255, 58, 36, 0.92)"/><path d="M -11 -91 L 0 -106 L 11 -91 Z" fill="#ff7354"/></svg>`;

const RESPAWN_TIPS = [
  'Keep moving. Standing still makes you an easy target.',
  'Aim for the helmet: two clean headshots end a fight.',
  'Bots fight each other too. Let them trade rounds, then clean up.',
  'Tap fire at range. The first shots are the most accurate.',
  'Reload behind cover. The yard is listening for an empty magazine.',
  'Aim down sights with RMB to tighten your spread.',
  'Listen for the metal report. If it sounds close, it probably is.',
  'Every elimination tops up your reserve by 30 rounds.',
];

export class HUD {
  constructor() {
    this.hud = $('hud');
    this.tags = $('world-tags');
    this.radar = $('radar');
    this.radarCtx = this.radar.getContext('2d');
    this.hpValue = $('hp-value');
    this.hpBar = $('hp-bar');
    this.hpStatus = $('hp-status');
    this.staminaTrack = $('stamina-track');
    this.staminaFill = $('stamina-fill');
    this.armorRow = $('armor-row');
    this.armorBar = $('armor-bar');
    this.armorValue = $('armor-value');
    this.streakValue = $('streak-value');
    this.matchChip = $('match-chip');
    this.timerLeftLabel = $('timer-left-label');
    this.timerLeftValue = $('timer-left-value');
    this.timerRightLabel = $('timer-right-label');
    this.timer = $('timer');
    this.leaderName = $('leader-name');
    this.lbPanelTag = $('lb-panel-tag');
    this.leaderboardRows = $('leaderboard-rows');
    this.killfeed = $('killfeed');
    this.damageIndicators = $('damage-indicators');
    this.crosshair = $('crosshair');
    this.hitmarker = $('hitmarker');
    this.killBanner = $('kill-banner');
    this.streakBanner = $('streak-banner');
    this.pickupToast = $('pickup-toast');
    this.hint = $('hint');
    this.spawnShield = $('spawn-shield');
    this.perfHud = $('perf-hud');
    this.perfFps = $('perf-fps');
    this.perfMs = $('perf-ms');
    this.perfCalls = $('perf-calls');
    this.perfPreset = $('perf-preset');
    this.conquestBar = $('conquest-bar');
    this.cqBlueTickets = $('cq-blue-tickets');
    this.cqRedTickets = $('cq-red-tickets');
    this.cqBlueFill = $('cq-blue-fill');
    this.cqRedFill = $('cq-red-fill');
    this.cqFlags = {
      A: $('cq-flag-A'),
      B: $('cq-flag-B'),
      C: $('cq-flag-C'),
    };
    this.gungameBar = $('gungame-bar');
    this.ggPips = Array.from(document.querySelectorAll('#gungame-bar .gg-pip'));
    this.ggTierLabel = $('gg-tier-label');
    this.captureBar = $('capture-bar');
    this.capSector = $('cap-sector');
    this.capStatus = $('cap-status');
    this.capFill = $('cap-fill');
    this.scoreFeed = $('score-feed');
    this.suppressionFx = $('suppression-fx');
    this.adrenalineFx = $('adrenaline-fx');
    this.damageNumbers = $('damage-numbers');
    this.medalTray = $('medal-tray');
    this.rankupBanner = $('rankup-banner');
    this.rankupTitle = $('rankup-title');
    this.rankupSub = $('rankup-sub');
    this.comboMeter = $('combo-meter');
    this.comboMult = $('combo-mult');
    this.comboFill = $('combo-fill');
    this.contractsHud = $('contracts-hud');
    this.streakDock = $('streak-dock');
    this.streakAction = $('streak-action');
    this.streakPips = {
      uav: $('sp-uav'),
      overdrive: $('sp-overdrive'),
      barrage: $('sp-barrage'),
    };
    this.menuRankBadge = $('menu-rank-badge');
    this.menuRankNum = $('menu-rank-num');
    this.menuRankTitle = $('menu-rank-title');
    this.menuXpFill = $('menu-xp-fill');
    this.menuXpText = $('menu-xp-text');
    this.weaponMasteryLv = $('weapon-mastery-lv');
    this.weaponMasteryKills = $('weapon-mastery-kills');
    this.weaponMasteryFill = $('weapon-mastery-fill');
    this.weaponFinishButtons = Array.from(document.querySelectorAll('#weapon-finish-selector button[data-finish]'));
    this.endXpStrip = $('end-xp-strip');
    this.weaponMode = $('weapon-mode-text');
    this.hudCaliber = $('hud-caliber');
    this.hudRpm = $('hud-rpm');
    this.hudWeaponName = $('hud-weapon-name');
    this.hudWeaponType = $('hud-weapon-type');
    this.weaponSlots = Array.from(document.querySelectorAll('#weapon-slots .slot-chip'));
    this.grenadeChip = $('grenade-chip');
    this.grenadeCount = $('grenade-count');
    this.smokeChip = $('smoke-chip');
    this.smokeCount = $('smoke-count');
    this.scopeOverlay = $('scope-overlay');
    this.ammoMag = $('ammo-mag');
    this.ammoReserve = $('ammo-reserve');
    this.ammoBar = $('ammo-bar');
    this.ammoBlock = document.querySelector('.ammo-block');
    this.reloadStatus = $('reload-status');
    this.accuracyValue = $('accuracy-value');
    this.scoreboard = $('scoreboard');
    this.scoreboardRows = $('scoreboard-rows');
    this.scoreboardFooter = $('scoreboard-footer');
    this.sbMeta = $('sb-meta');
    this.respawnOverlay = $('respawn-overlay');
    this.respawnKiller = $('respawn-killer');
    this.respawnCount = $('respawn-count');
    this.respawnProgress = $('respawn-progress');
    this.respawnTip = $('respawn-tip');
    this.matchStart = $('match-start');
    this.matchStartKicker = $('match-start-kicker');
    this.matchStartTitle = $('match-start-title');
    this.matchStartSub = $('match-start-sub');
    this.damageFlash = $('damage-flash');
    this.lowHealth = $('low-health');
    this.end = $('end');
    this.endShell = this.end.querySelector('.end-shell');
    this.endKicker = $('end-kicker');
    this.endTitle = $('end-title');
    this.endSubtitle = $('end-subtitle');
    this.endPanelTag = $('end-panel-tag');
    this.endStandings = $('end-standings');
    this.endStats = $('end-stats');
    this.careerStats = $('career-stats');
    this.pause = $('pause');
    this.menu = $('menu');
    this.loading = $('loading');

    this._cache = {};
    this.reducedMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
    this._gameMode = 'ffa';
    this._lastArmor = null;
    this._armorFlashTimer = null;
    this._grenadePulseTimer = null;
    this._smokePulseTimer = null;
    this._toastTimer = null;
    this._hintTimer = null;
    this._startTimer = null;
    this._bannerTimer = null;
    this._streakTimer = null;
    this._rankupTimer = null;
    this._hitTimer = null;
    this._crossTimer = null;
    this._radarTime = -1;
    this._radarColliders = null;
    this._radarBgCanvas = this._buildRadarBg();
    this._radarRimCanvas = this._buildRadarRim();
    this._dmgArcs = this._buildDamageArcPool();
    this._dmgNums = this._buildDamageNumberPool();
    this._dmgNumCursor = 0;
  }

  _buildDamageArcPool() {
    const pool = [];
    if (!this.damageIndicators) return pool;
    this.damageIndicators.replaceChildren();
    for (let i = 0; i < DMG_ARC_POOL_SIZE; i++) {
      const wrap = document.createElement('div');
      wrap.innerHTML = DMG_ARC_SVG;
      const el = wrap.firstElementChild;
      el.style.opacity = '0';
      this.damageIndicators.appendChild(el);
      pool.push({ el, active: false, angle: 0, age: 0, duration: DMG_ARC_DURATION, intensity: 1 });
    }
    return pool;
  }

  _buildDamageNumberPool() {
    const pool = [];
    if (!this.damageNumbers) return pool;
    this.damageNumbers.replaceChildren();
    for (let i = 0; i < DMG_NUM_POOL_SIZE; i++) {
      const el = document.createElement('div');
      el.className = 'dmg-num';
      this.damageNumbers.appendChild(el);
      pool.push({ el, timer: null, anim: null });
    }
    return pool;
  }

  clearDamageNumbers() {
    for (let i = 0; i < this._dmgNums.length; i++) {
      const s = this._dmgNums[i];
      clearTimeout(s.timer);
      s.timer = null;
      if (s.anim) {
        s.anim.cancel();
        s.anim = null;
      }
      s.el.className = 'dmg-num';
      s.el.style.left = '-999px';
      s.el.style.top = '-999px';
      s.el.style.opacity = '0';
    }
  }

  _buildRadarBg() {
    const W = 200;
    const C = 100;
    const R = 97;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = W;
    const ctx = cv.getContext('2d');
    ctx.beginPath();
    ctx.arc(C, C, R, 0, Math.PI * 2);
    ctx.clip();
    const bg = ctx.createRadialGradient(C, C, 4, C, C, R);
    bg.addColorStop(0, 'rgba(18,24,26,0.42)');
    bg.addColorStop(0.75, 'rgba(8,12,14,0.3)');
    bg.addColorStop(1, 'rgba(4,7,9,0.55)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, W);
    ctx.strokeStyle = 'rgba(255,225,185,0.1)';
    ctx.lineWidth = 1;
    for (const rr of [R * 0.34, R * 0.67]) {
      ctx.beginPath();
      ctx.arc(C, C, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(C, 0);
    ctx.lineTo(C, W);
    ctx.moveTo(0, C);
    ctx.lineTo(W, C);
    ctx.stroke();
    return cv;
  }

  _buildRadarRim() {
    const W = 200;
    const C = 100;
    const R = 97;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = W;
    const ctx = cv.getContext('2d');
    ctx.beginPath();
    ctx.arc(C, C, R, 0, Math.PI * 2);
    ctx.clip();
    const rim = ctx.createRadialGradient(C, C, R * 0.68, C, C, R);
    rim.addColorStop(0, 'rgba(0,0,0,0)');
    rim.addColorStop(1, 'rgba(0,0,0,0.48)');
    ctx.fillStyle = rim;
    ctx.fillRect(0, 0, W, W);
    return cv;
  }

  setHudVisible(v) {
    this.hud.classList.toggle('is-hidden', !v);
    this.tags.style.display = v ? 'block' : 'none';
    if (!v) this.setScoreboardVisible(false);
  }

  setPlayingChrome(on) {
    document.body.classList.toggle('is-playing', on);
  }

  clearFeed() {
    this.killfeed.replaceChildren();
  }

  clearDamageIndicators() {
    for (let i = 0; i < this._dmgArcs.length; i++) {
      const s = this._dmgArcs[i];
      s.active = false;
      s.age = 0;
      s.el.style.opacity = '0';
    }
  }

  resetForMatch() {
    this.clearFeed();
    this.clearDamageIndicators();
    this.clearDamageNumbers();
    this.killBanner.classList.remove('is-active', 'has-multi');
    this.streakBanner.classList.remove('is-active');
    clearTimeout(this._rankupTimer);
    if (this.rankupBanner) this.rankupBanner.classList.remove('is-active');
    if (this.medalTray) this.medalTray.replaceChildren();
    if (this.comboMeter) this.comboMeter.classList.add('is-hidden');
    if (this.comboMeter) this.comboMeter.classList.remove('is-hot');
    if (this.comboFill) this.comboFill.style.width = '0%';
    if (this.adrenalineFx) this.adrenalineFx.style.opacity = '0';
    if (this.streakAction) {
      this.streakAction.className = 'streak-action is-hidden';
      this.streakAction.textContent = '';
    }
    for (const pip of Object.values(this.streakPips)) {
      if (pip) pip.classList.remove('is-earned', 'is-active');
    }
    for (let i = 0; i < this.ggPips.length; i++) {
      this.ggPips[i].classList.toggle('is-done', false);
      this.ggPips[i].classList.toggle('is-current', i === 0);
    }
    if (this.ggTierLabel) this.ggTierLabel.textContent = 'TIER 1/5 // 0/2 KILLS';
    if (this.endXpStrip) this.endXpStrip.classList.add('is-hidden');
    this.hitmarker.classList.remove('is-active', 'is-head', 'is-kill');
    this.crosshair.classList.remove('is-hit', 'is-head');
    this.crosshair.style.opacity = '';
    this.respawnOverlay.classList.add('is-hidden');
    this.lowHealth.classList.remove('is-active');
    this.damageFlash.style.opacity = '0';
    if (this.scopeOverlay) this.scopeOverlay.style.opacity = '0';
    this.hideHint();
    this.hidePickupToast();
    this.setScoreboardVisible(false);
    this.spawnShield.classList.add('is-hidden');
    if (this.captureBar) this.captureBar.classList.add('is-hidden');
    if (this.scoreFeed) this.scoreFeed.replaceChildren();
    if (this.suppressionFx) this.suppressionFx.style.opacity = '0';
    clearTimeout(this._armorFlashTimer);
    clearTimeout(this._grenadePulseTimer);
    clearTimeout(this._smokePulseTimer);
    if (this.armorRow) this.armorRow.classList.remove('is-hit', 'is-break', 'has-armor');
    if (this.armorBar) this.armorBar.style.width = '0%';
    if (this.armorValue) this.armorValue.textContent = '0';
    if (this.staminaFill) {
      this.staminaFill.style.width = '100%';
      this.staminaFill.classList.remove('is-low');
    }
    if (this.staminaTrack) this.staminaTrack.classList.remove('is-active');
    if (this.grenadeChip) this.grenadeChip.classList.remove('is-pulse', 'is-empty');
    if (this.smokeChip) this.smokeChip.classList.remove('is-pulse', 'is-empty');
    this._lastArmor = null;
    this._cache = {};
    this._radarTime = -1;
  }

  setActiveWeapon(weapon) {
    if (!weapon) return;
    if (this.hudWeaponName) this.hudWeaponName.textContent = weapon.name;
    if (this.hudWeaponType) this.hudWeaponType.textContent = weapon.type;
    if (this.hudCaliber) this.hudCaliber.textContent = weapon.caliber;
    if (this.hudRpm) this.hudRpm.textContent = `${weapon.rpm} RPM`;
    for (const chip of this.weaponSlots) {
      chip.classList.toggle('is-active', chip.dataset.slot === weapon.id);
    }
    this._cache.mag = -1;
    this._cache.reserve = -1;
    this._cache.mode = '';
    this._cache.reloadStatus = '';
  }

  setCrosshairStyle(style = 'default', color = 'white') {
    if (!this.crosshair) return;
    const st = CROSSHAIR_STYLES.has(style) ? style : 'default';
    const col = Object.prototype.hasOwnProperty.call(CROSSHAIR_COLORS, color) ? color : 'white';
    this.crosshair.classList.remove('ch-style-default', 'ch-style-dot', 'ch-style-cross');
    this.crosshair.classList.add(`ch-style-${st}`);
    this.crosshair.style.setProperty('--ch-color', CROSSHAIR_COLORS[col]);
    this.crosshair.dataset.chStyle = st;
    this.crosshair.dataset.chColor = col;
  }

  showMatchStart() {
    const el = this.matchStart;
    clearTimeout(this._startTimer);
    el.classList.add('is-hidden');
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
    el.classList.remove('is-hidden');
    this._startTimer = setTimeout(() => el.classList.add('is-hidden'), 2750);
  }

  hideMatchStart() {
    clearTimeout(this._startTimer);
    this.matchStart.classList.add('is-hidden');
  }

  showHint(text, duration = 2.6, warn = false) {
    clearTimeout(this._hintTimer);
    this.hint.textContent = text;
    this.hint.classList.add('is-visible');
    this.hint.classList.toggle('is-warn', warn);
    if (duration > 0) {
      this._hintTimer = setTimeout(() => this.hint.classList.remove('is-visible'), duration * 1000);
    }
  }

  hideHint() {
    clearTimeout(this._hintTimer);
    this.hint.classList.remove('is-visible', 'is-warn');
  }

  showPickupToast(text, kind = 'drop', duration = 2.2) {
    const el = this.pickupToast;
    if (!el) return;
    clearTimeout(this._toastTimer);
    const k = PICKUP_KINDS.has(kind) ? kind : 'drop';
    el.textContent = String(text ?? '');
    el.classList.remove('is-visible', 'is-health', 'is-armor', 'is-ammo', 'is-drop');
    el.classList.add(`is-${k}`);
    el.dataset.kind = k;
    void el.offsetWidth;
    el.classList.add('is-visible');
    if (duration > 0) {
      this._toastTimer = setTimeout(() => el.classList.remove('is-visible'), duration * 1000);
    }
  }

  hidePickupToast() {
    clearTimeout(this._toastTimer);
    if (this.pickupToast) this.pickupToast.classList.remove('is-visible');
  }

  showDamageDirection(relAngleRad, intensity = 1) {
    if (!this._dmgArcs.length) return;
    const raw = Number(relAngleRad);
    const ang = Number.isFinite(raw) ? Math.atan2(Math.sin(raw), Math.cos(raw)) : 0;
    const inten = clamp(Number.isFinite(intensity) ? intensity : 1, 0.25, 1.5);

    let slot = null;
    for (let i = 0; i < this._dmgArcs.length; i++) {
      const s = this._dmgArcs[i];
      if (!s.active) continue;
      const diff = Math.abs(Math.atan2(Math.sin(ang - s.angle), Math.cos(ang - s.angle)));
      if (diff < 0.28) {
        slot = s;
        break;
      }
    }
    if (!slot) {
      for (let i = 0; i < this._dmgArcs.length; i++) {
        if (!this._dmgArcs[i].active) {
          slot = this._dmgArcs[i];
          break;
        }
      }
    }
    if (!slot) {
      slot = this._dmgArcs[0];
      for (let i = 1; i < this._dmgArcs.length; i++) {
        if (this._dmgArcs[i].age > slot.age) slot = this._dmgArcs[i];
      }
    }

    const wasActive = slot.active;
    slot.active = true;
    slot.angle = ang;
    slot.age = 0;
    slot.duration = DMG_ARC_DURATION;
    slot.intensity = wasActive ? Math.max(slot.intensity, inten) : inten;

    const alpha = clamp(0.45 + slot.intensity * 0.55, 0, 1);
    slot.el.style.opacity = alpha.toFixed(3);
    slot.el.style.transform = `rotate(${ang.toFixed(4)}rad) scale(1.075)`;
  }

  tick(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    for (let i = 0; i < this._dmgArcs.length; i++) {
      const s = this._dmgArcs[i];
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.duration) {
        s.active = false;
        s.age = 0;
        s.el.style.opacity = '0';
      } else {
        const t = clamp(s.age / s.duration, 0, 1);
        const alpha = clamp(Math.pow(1 - t, 1.35) * (0.45 + s.intensity * 0.55), 0, 1);
        const sc = 1 + (1 - Math.min(1, t * 5.5)) * 0.075;
        s.el.style.opacity = alpha.toFixed(3);
        s.el.style.transform = `rotate(${s.angle.toFixed(4)}rad) scale(${sc.toFixed(3)})`;
      }
    }
  }

  setDamageFlash(v) {
    const s = v > 0.01 ? v.toFixed(2) : '0';
    if (this._cache.damage !== s) {
      this._cache.damage = s;
      this.damageFlash.style.opacity = s;
    }
  }

  setPerfVisible(on) {
    if (!this.perfHud) return;
    const vis = !!on;
    this.perfHud.classList.toggle('is-hidden', !vis);
    this.perfHud.setAttribute('aria-hidden', String(!vis));
  }

  updatePerf({ fps = 0, frameMs = 0, calls = 0, preset = '' } = {}) {
    if (!this.perfHud) return;
    const fpsNum = Math.round(Number(fps) || 0);
    const fpsStr = String(fpsNum);
    if (this.perfFps && this._cache.perfFps !== fpsStr) {
      this._cache.perfFps = fpsStr;
      this.perfFps.textContent = fpsStr;
      this.perfFps.className = fpsNum >= 55 ? 'is-good' : fpsNum >= 35 ? 'is-warn' : 'is-bad';
    }
    const msStr = (Number(frameMs) || 0).toFixed(1);
    if (this.perfMs && this._cache.perfMs !== msStr) {
      this._cache.perfMs = msStr;
      this.perfMs.textContent = msStr;
    }
    const callsStr = String(Math.round(Number(calls) || 0));
    if (this.perfCalls && this._cache.perfCalls !== callsStr) {
      this._cache.perfCalls = callsStr;
      this.perfCalls.textContent = callsStr;
    }
    const presetStr = String(preset || 'HIGH').toUpperCase();
    if (this.perfPreset && this._cache.perfPreset !== presetStr) {
      this._cache.perfPreset = presetStr;
      this.perfPreset.textContent = presetStr;
    }
  }

  flashArmor(broken = false) {
    const row = this.armorRow;
    if (!row) return;
    clearTimeout(this._armorFlashTimer);
    row.classList.remove('is-hit', 'is-break');
    void row.offsetWidth;
    const cls = broken ? 'is-break' : 'is-hit';
    row.classList.add(cls);
    this._armorFlashTimer = setTimeout(() => row.classList.remove('is-hit', 'is-break'), broken ? 500 : 300);
  }

  updateGrenades(count, max = 2) {
    const c = Math.max(0, Math.floor(Number(count) || 0));
    const m = Math.max(1, Math.floor(Number(max) || 2));
    if (this._cache.grenades !== c) {
      const prev = this._cache.grenades;
      this._cache.grenades = c;
      if (this.grenadeCount) this.grenadeCount.textContent = String(c);
      if (this.grenadeChip) {
        this.grenadeChip.classList.toggle('is-empty', c <= 0);
        this.grenadeChip.dataset.max = String(m);
        if (prev !== undefined) {
          clearTimeout(this._grenadePulseTimer);
          this.grenadeChip.classList.remove('is-pulse');
          void this.grenadeChip.offsetWidth;
          this.grenadeChip.classList.add('is-pulse');
          this._grenadePulseTimer = setTimeout(() => this.grenadeChip.classList.remove('is-pulse'), 300);
        }
      }
    }
  }

  updateSmokes(count, max = 2) {
    const c = Math.max(0, Math.floor(Number(count) || 0));
    const m = Math.max(1, Math.floor(Number(max) || 2));
    if (this._cache.smokes !== c) {
      const prev = this._cache.smokes;
      this._cache.smokes = c;
      if (this.smokeCount) this.smokeCount.textContent = String(c);
      if (this.smokeChip) {
        this.smokeChip.classList.toggle('is-empty', c <= 0);
        this.smokeChip.dataset.max = String(m);
        if (prev !== undefined) {
          clearTimeout(this._smokePulseTimer);
          this.smokeChip.classList.remove('is-pulse');
          void this.smokeChip.offsetWidth;
          this.smokeChip.classList.add('is-pulse');
          this._smokePulseTimer = setTimeout(() => this.smokeChip.classList.remove('is-pulse'), 300);
        }
      }
    }
  }

  setGameMode(mode) {
    const isCq = mode === 'conquest';
    const isGg = mode === 'gungame';
    this._gameMode = isCq ? 'conquest' : isGg ? 'gungame' : 'ffa';
    if (this.hud) this.hud.classList.toggle('has-mode-bar', isCq || isGg);
    if (this.conquestBar) this.conquestBar.classList.toggle('is-hidden', !isCq);
    if (this.gungameBar) this.gungameBar.classList.toggle('is-hidden', !isGg);
    if (this.captureBar && !isCq) this.captureBar.classList.add('is-hidden');
    if (this.matchChip) {
      this.matchChip.innerHTML = isCq
        ? '<span class="chip-dot"></span> CONQUEST <i>//</i> 3-FLAG SECTOR CONTROL'
        : isGg
          ? '<span class="chip-dot"></span> GUN GAME <i>//</i> ARSENAL ESCALATION'
          : '<span class="chip-dot"></span> FREE-FOR-ALL <i>//</i> SOLO DEATHMATCH';
    }
    if (this.timerLeftLabel) this.timerLeftLabel.textContent = isCq ? 'TICKETS' : isGg ? 'TIER' : 'FIRST TO';
    if (this.timerLeftValue) this.timerLeftValue.textContent = isCq ? '150' : isGg ? '1/5' : '20';
    if (this.timerRightLabel) this.timerRightLabel.textContent = isCq ? 'TEAM' : 'LEADER';
    const modeTag = isCq ? 'CQ // 3v4' : isGg ? 'GG // 07' : 'FFA // 07';
    if (this.lbPanelTag) this.lbPanelTag.textContent = modeTag;
    if (this.endPanelTag) this.endPanelTag.textContent = modeTag;
    if (this.sbMeta) {
      this.sbMeta.textContent = isCq
        ? 'CONQUEST // 3-FLAG TICKET BATTLE'
        : isGg
          ? 'GUN GAME // 5-TIER ARSENAL ESCALATION'
          : 'FFA // FIRST TO 20';
    }
    if (this.matchStartKicker) {
      this.matchStartKicker.textContent = isCq
        ? 'BAKAL WORKS // CONQUEST 3-FLAG'
        : isGg
          ? 'BAKAL WORKS // GUN GAME'
          : 'BAKAL WORKS // FOUNDRY YARD';
    }
    if (this.matchStartTitle) {
      this.matchStartTitle.textContent = isCq
        ? 'CAPTURE & HOLD SECTORS.'
        : isGg
          ? 'ESCALATE OR FALL.'
          : 'NO ALLIES. NO MERCY.';
    }
    if (this.matchStartSub) {
      this.matchStartSub.textContent = isCq
        ? 'BLEED RED TICKETS TO ZERO TO WIN'
        : isGg
          ? '2 KILLS PER WEAPON // COMPLETE ALL 5 TIERS'
          : 'FIRST TO 20 ELIMINATIONS WINS';
    }
    this._cache.ggKey = '';
  }

  updateConquest(objState) {
    if (!objState || !objState.enabled) {
      if (this.conquestBar) this.conquestBar.classList.add('is-hidden');
      if (this.captureBar) this.captureBar.classList.add('is-hidden');
      return;
    }
    if (this.conquestBar) this.conquestBar.classList.remove('is-hidden');
    const startT = Math.max(1, Number(objState.startTickets) || 150);
    const blue = Math.max(0, Math.ceil(Number(objState.blueTickets) || 0));
    const red = Math.max(0, Math.ceil(Number(objState.redTickets) || 0));
    if (this._cache.cqBlue !== blue) {
      this._cache.cqBlue = blue;
      if (this.cqBlueTickets) this.cqBlueTickets.textContent = String(blue);
      if (this.cqBlueFill) this.cqBlueFill.style.width = `${clamp((blue / startT) * 100, 0, 100)}%`;
    }
    if (this._cache.cqRed !== red) {
      this._cache.cqRed = red;
      if (this.cqRedTickets) this.cqRedTickets.textContent = String(red);
      if (this.cqRedFill) this.cqRedFill.style.width = `${clamp((red / startT) * 100, 0, 100)}%`;
    }
    if (objState.flags) {
      for (const f of objState.flags) {
        const el = this.cqFlags[f.id];
        if (!el) continue;
        el.classList.toggle('is-blue', f.owner === 'blue');
        el.classList.toggle('is-red', f.owner === 'red');
        el.classList.toggle('is-contested', !!f.contested);
      }
    }
    const cap = objState.activeCapture;
    if (this.captureBar) {
      if (!cap) {
        this.captureBar.classList.add('is-hidden');
      } else {
        this.captureBar.classList.remove('is-hidden');
        this.captureBar.classList.toggle('is-contested', !!cap.contested);
        this.captureBar.classList.toggle('is-red', !cap.contested && cap.progress < 0);
        if (this.capSector) this.capSector.textContent = cap.id;
        if (this.capStatus) {
          this.capStatus.textContent = cap.contested
            ? `CONTESTED // ${cap.name}`
            : cap.owner === 'blue' && cap.progress >= 1
              ? `SECURED // ${cap.name}`
              : cap.progress >= 0
                ? `CAPTURING // ${cap.name}`
                : `NEUTRALIZING // ${cap.name}`;
        }
        if (this.capFill) {
          this.capFill.style.width = `${clamp(Math.abs(cap.progress) * 100, 0, 100)}%`;
        }
      }
    }
  }

  updateGunGame({ tier = 0, totalTiers = 5, tierKills = 0, killsPerTier = 2, weaponName = '' } = {}) {
    const total = Math.max(1, Math.floor(Number(totalTiers) || 5));
    const t = clamp(Math.floor(Number(tier) || 0), 0, total);
    const tk = Math.max(0, Math.floor(Number(tierKills) || 0));
    const kpt = Math.max(1, Math.floor(Number(killsPerTier) || 2));
    const key = `${t}|${total}|${tk}|${kpt}|${weaponName || ''}`;
    if (this._cache.ggKey === key) return;
    this._cache.ggKey = key;

    for (let i = 0; i < this.ggPips.length; i++) {
      const pip = this.ggPips[i];
      const idx = Number(pip.dataset.tier);
      const tierIdx = Number.isFinite(idx) ? idx : i;
      pip.classList.toggle('is-done', tierIdx < t);
      pip.classList.toggle('is-current', tierIdx === t);
    }
    const dispTier = Math.min(t + 1, total);
    if (this.ggTierLabel) {
      this.ggTierLabel.textContent =
        t >= total
          ? `ALL ${total} TIERS CLEARED`
          : `TIER ${dispTier}/${total} // ${tk}/${kpt} KILLS`;
      if (weaponName) this.ggTierLabel.dataset.weapon = String(weaponName);
    }
    if (this.timerLeftValue) {
      this.timerLeftValue.textContent = `${dispTier}/${total}`;
    }
  }

  spawnDamageNumber(x, y, amount, kind = 'body') {
    if (!this._dmgNums.length) return;
    const nx = Number(x);
    const ny = Number(y);
    if (!Number.isFinite(nx) || !Number.isFinite(ny)) return;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1920;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 1080;
    if (nx < -40 || nx > vw + 40 || ny < -40 || ny > vh + 40) return;

    const slot = this._dmgNums[this._dmgNumCursor];
    this._dmgNumCursor = (this._dmgNumCursor + 1) % this._dmgNums.length;
    clearTimeout(slot.timer);

    const val = Math.max(1, Math.round(Number(amount) || 0));
    const jx = (Math.random() - 0.5) * 18;
    const jy = -6 + (Math.random() - 0.5) * 8;
    const el = slot.el;
    const k = String(kind || 'body');

    el.textContent = String(val);
    el.style.left = `${(nx + jx).toFixed(1)}px`;
    el.style.top = `${(ny + jy).toFixed(1)}px`;
    el.className = 'dmg-num';
    if (k === 'head') el.classList.add('is-head');
    else if (k === 'armor') el.classList.add('is-armor');
    else if (k === 'blast') el.classList.add('is-blast');
    el.dataset.kind = k;
    if (slot.anim) slot.anim.cancel();
    if (typeof el.animate === 'function' && !this.reducedMotion) {
      slot.anim = el.animate(DMG_FRAMES, { duration: 720, easing: 'cubic-bezier(0.2, 0.85, 0.3, 1)', fill: 'forwards' });
    } else {
      el.style.opacity = '1';
    }
    slot.timer = setTimeout(() => {
      if (slot.anim) {
        slot.anim.cancel();
        slot.anim = null;
      }
      el.style.opacity = '0';
      slot.timer = null;
    }, 740);
  }

  pushMedal(medal) {
    if (!this.medalTray || !medal) return;
    const tone = String(medal.tone || 'amber');
    const toneCls = tone === 'gold' ? ' is-gold' : tone === 'blue' ? ' is-blue' : tone === 'danger' ? ' is-danger' : '';
    const emblemSvg = tone === 'gold' ? MEDAL_STAR_SVG : tone === 'danger' ? MEDAL_DANGER_SVG : MEDAL_CHEVRON_SVG;
    const xp = Math.max(0, Math.round(Number(medal.xp) || 0));
    const badge = document.createElement('div');
    badge.className = `medal-badge${toneCls}`;
    badge.innerHTML = `<span class="medal-emblem">${emblemSvg}</span>
      <span class="medal-copy">
        <b class="medal-name">${escHtml(medal.name || 'MEDAL')}</b>
        ${medal.desc ? `<small class="medal-desc">${escHtml(medal.desc)}</small>` : ''}
      </span>
      <span class="medal-xp">+${xp} XP</span>`;
    this.medalTray.appendChild(badge);
    while (this.medalTray.children.length > 3) {
      this.medalTray.firstElementChild.remove();
    }
    setTimeout(() => badge.isConnected && badge.classList.add('is-fade'), 2600);
    setTimeout(() => badge.isConnected && badge.remove(), 2960);
  }

  showRankUp(rankObj) {
    if (!this.rankupBanner || !rankObj) return;
    clearTimeout(this._rankupTimer);
    const lv = Math.max(1, Math.floor(Number(rankObj.level) || 1));
    const title = String(rankObj.title || 'OPERATIVE').toUpperCase();
    if (this.rankupTitle) {
      this.rankupTitle.textContent = `RANK ${pad2(lv)} // ${title}`;
    }
    if (this.rankupSub) {
      this.rankupSub.textContent = rankObj.sub
        ? String(rankObj.sub)
        : rankObj.badge
          ? `INSIGNIA // ${String(rankObj.badge).toUpperCase()}`
          : 'PROMOTION CONFIRMED // FOUNDRY CLEARANCE';
    }
    this.rankupBanner.classList.remove('is-active');
    void this.rankupBanner.offsetWidth;
    this.rankupBanner.classList.add('is-active');
    this._rankupTimer = setTimeout(() => {
      if (this.rankupBanner) this.rankupBanner.classList.remove('is-active');
      this._rankupTimer = null;
    }, 3200);
  }

  updateCombo(mult = 1, frac = 0) {
    if (!this.comboMeter) return;
    const m = Number(mult) || 1;
    const f = clamp(Number(frac) || 0, 0, 1);
    const active = m > 1.01 && f > 0.001;
    if (this._cache.comboActive !== active) {
      this._cache.comboActive = active;
      this.comboMeter.classList.toggle('is-hidden', !active);
    }
    if (!active) return;
    const mStr = `×${m.toFixed(1)}`;
    if (this._cache.comboMult !== mStr) {
      this._cache.comboMult = mStr;
      if (this.comboMult) this.comboMult.textContent = mStr;
      this.comboMeter.classList.toggle('is-hot', m >= 2.5);
    }
    const pct = `${(f * 100).toFixed(1)}%`;
    if (this._cache.comboFill !== pct) {
      this._cache.comboFill = pct;
      if (this.comboFill) this.comboFill.style.width = pct;
    }
  }

  updateStreakDock({ streak = 0, uavTimer = 0, overdriveTimer = 0, readyReward = null, barrageActive = false } = {}) {
    const st = Math.max(0, Math.floor(Number(streak) || 0));
    const uav = Math.max(0, Number(uavTimer) || 0);
    const ov = Math.max(0, Number(overdriveTimer) || 0);
    const ready = readyReward || null;
    const bar = !!barrageActive;

    const uavPip = this.streakPips.uav;
    if (uavPip) {
      uavPip.classList.toggle('is-earned', st >= 3 || uav > 0.05);
      uavPip.classList.toggle('is-active', uav > 0.05);
    }
    const ovPip = this.streakPips.overdrive;
    if (ovPip) {
      ovPip.classList.toggle('is-earned', st >= 5 || ready === 'overdrive' || ov > 0.05);
      ovPip.classList.toggle('is-active', ov > 0.05 || ready === 'overdrive');
    }
    const barPip = this.streakPips.barrage;
    if (barPip) {
      barPip.classList.toggle('is-earned', st >= 7 || ready === 'barrage' || bar);
      barPip.classList.toggle('is-active', bar || ready === 'barrage');
    }

    if (this.streakAction) {
      let html = '';
      let tone = '';
      if (ready === 'barrage') {
        html = '<kbd>V</kbd> BARRAGE READY';
        tone = 'is-danger';
      } else if (ready === 'overdrive') {
        html = '<kbd>V</kbd> OVERDRIVE READY';
        tone = 'is-gold';
      } else if (bar) {
        html = 'BARRAGE INBOUND';
        tone = 'is-danger';
      } else if (ov > 0.05) {
        html = `OVERDRIVE ${ov.toFixed(1)}s`;
        tone = 'is-gold';
      } else if (uav > 0.05) {
        html = `UAV SWEEP ${uav.toFixed(1)}s`;
        tone = 'is-uav';
      }
      const actionKey = `${tone}|${html}`;
      if (this._cache.streakAction !== actionKey) {
        this._cache.streakAction = actionKey;
        if (!html) {
          this.streakAction.className = 'streak-action is-hidden';
          this.streakAction.textContent = '';
        } else {
          this.streakAction.className = `streak-action ${tone}`;
          this.streakAction.innerHTML = html;
        }
      }
    }

    if (this.adrenalineFx) {
      const adren = ov > 0 ? 0.65 : st >= 3 ? Math.min(0.28, (st - 2) * 0.09) : 0;
      const adrenStr = adren > 0.01 ? adren.toFixed(2) : '0';
      if (this._cache.adren !== adrenStr) {
        this._cache.adren = adrenStr;
        this.adrenalineFx.style.opacity = adrenStr;
      }
    }
  }

  updateContracts(contracts) {
    if (!this.contractsHud) return;
    if (!Array.isArray(contracts) || !contracts.length) {
      if (this._cache.contractsKey !== '') {
        this._cache.contractsKey = '';
        this.contractsHud.classList.add('is-hidden');
      }
      return;
    }
    const list = contracts.slice(0, 3);
    const key = list
      .map((c) => `${c.id ?? ''}|${c.progress ?? 0}|${c.target ?? 1}|${c.completed ? 1 : 0}|${c.label ?? ''}|${c.rewardXp ?? 0}`)
      .join(';');
    if (this._cache.contractsKey === key) return;
    this._cache.contractsKey = key;

    let doneCount = 0;
    const rowsHtml = list
      .map((c) => {
        const tgt = Math.max(1, Number(c.target) || 1);
        const prog = clamp(Math.floor(Number(c.progress) || 0), 0, tgt);
        const done = !!c.completed || prog >= tgt;
        if (done) doneCount++;
        const pct = clamp((prog / tgt) * 100, 0, 100).toFixed(1);
        return `<div class="ctr-row${done ? ' is-done' : ''}">
          <div class="ctr-top">
            <span class="ctr-label">${escHtml(c.label || 'CONTRACT')}</span>
            <b class="ctr-prog">${done ? 'DONE' : `${prog}/${tgt}`}</b>
          </div>
          <div class="ctr-track"><div class="ctr-fill" style="width:${pct}%"></div></div>
        </div>`;
      })
      .join('');

    this.contractsHud.innerHTML = `<div class="ctr-header"><span>CONTRACTS</span><small>${doneCount}/${list.length}</small></div>
      <div class="ctr-list">${rowsHtml}</div>`;
    this.contractsHud.classList.remove('is-hidden');
  }

  updateMenuProgression(summary, activeWeaponId, finishesList) {
    if (!summary || typeof summary !== 'object') return;
    const rank = summary.rank || summary.rankInfo || {
      level: 1,
      title: 'RECRUIT',
      xp: Number(summary.xp) || 0,
      nextXp: 400,
      progressFrac: 0,
      isMax: false,
    };
    const lv = Math.max(1, Math.floor(Number(rank.level) || 1));
    const xpVal = Math.max(0, Math.floor(Number(rank.xp ?? summary.xp) || 0));
    const nextXp = Math.max(1, Math.floor(Number(rank.nextXp) || 400));
    const rankPct = clamp((Number(rank.progressFrac) || 0) * 100, 0, 100);

    if (this.menuRankNum) this.menuRankNum.textContent = `RANK ${pad2(lv)}`;
    if (this.menuRankTitle) this.menuRankTitle.textContent = String(rank.title || 'RECRUIT').toUpperCase();
    if (this.menuXpFill) this.menuXpFill.style.width = `${rankPct.toFixed(1)}%`;
    if (this.menuXpText) {
      this.menuXpText.textContent = rank.isMax ? `${xpVal} XP // MAX` : `${xpVal} / ${nextXp} XP`;
    }

    const wid = activeWeaponId || 'akm';
    const wmMap = summary.weaponMastery || {};
    const wm = wmMap[wid] || {
      level: 1,
      kills: 0,
      finishId: (summary.selectedFinishes && summary.selectedFinishes[wid]) || 'factory',
      unlockedFinishes: ['factory'],
      nextReqKills: 5,
      progressFrac: 0,
    };
    const wmLv = Math.max(1, Math.floor(Number(wm.level) || 1));
    const wmKills = Math.max(0, Math.floor(Number(wm.kills) || 0));
    const nextReq = Number(wm.nextReqKills);
    const hasNext = Number.isFinite(nextReq) && nextReq > 0;
    const wmFrac = Number.isFinite(wm.progressFrac) ? wm.progressFrac : hasNext ? wmKills / nextReq : 1;

    if (this.weaponMasteryLv) this.weaponMasteryLv.textContent = String(wmLv);
    if (this.weaponMasteryKills) {
      this.weaponMasteryKills.textContent = hasNext ? `${wmKills}/${Math.floor(nextReq)} KILLS` : `${wmKills} KILLS // MAX`;
    }
    if (this.weaponMasteryFill) {
      this.weaponMasteryFill.style.width = `${clamp(wmFrac * 100, 0, 100).toFixed(1)}%`;
    }

    const unlocked = new Set(Array.isArray(wm.unlockedFinishes) ? wm.unlockedFinishes : ['factory']);
    const activeFin = wm.finishId || (summary.selectedFinishes && summary.selectedFinishes[wid]) || 'factory';
    const finishMeta = new Map();
    if (Array.isArray(finishesList)) {
      for (const f of finishesList) {
        if (f && f.id) finishMeta.set(f.id, f);
      }
    }
    for (const btn of this.weaponFinishButtons) {
      const fid = btn.dataset.finish;
      const isUnlocked = unlocked.has(fid);
      const isActive = fid === activeFin;
      btn.classList.toggle('is-locked', !isUnlocked);
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
      const meta = finishMeta.get(fid);
      if (meta) {
        const dot = btn.querySelector('i');
        if (dot && meta.swatch) dot.style.setProperty('--sw', meta.swatch);
        btn.title = isUnlocked
          ? `${meta.name} (Unlocked)`
          : `${meta.name} (${meta.reqKills} Kills to Unlock)`;
      }
    }
  }

  updateEndProgression({ rankInfo, matchXp = 0, matchMedals = [], completedContracts = [] } = {}) {
    if (!this.endXpStrip) return;
    if (!rankInfo || typeof rankInfo !== 'object') {
      this.endXpStrip.classList.add('is-hidden');
      return;
    }
    const lv = Math.max(1, Math.floor(Number(rankInfo.level) || 1));
    const title = String(rankInfo.title || 'RECRUIT').toUpperCase();
    const xpVal = Math.max(0, Math.floor(Number(rankInfo.xp) || 0));
    const nextXp = Math.max(1, Math.floor(Number(rankInfo.nextXp) || 400));
    const pct = clamp((Number(rankInfo.progressFrac) || 0) * 100, 0, 100).toFixed(1);
    const xpSub = rankInfo.isMax ? `${xpVal} XP // MAX RANK` : `${xpVal} / ${nextXp} XP`;
    const gained = Math.max(0, Math.round(Number(matchXp) || 0));
    const medalsCount = Array.isArray(matchMedals) ? matchMedals.length : Math.max(0, Math.floor(Number(matchMedals) || 0));
    const contractsCount = Array.isArray(completedContracts)
      ? completedContracts.length
      : Math.max(0, Math.floor(Number(completedContracts) || 0));

    this.endXpStrip.innerHTML = `<div class="exp-rank">
        <b>RANK ${pad2(lv)}</b>
        <span>${escHtml(title)}</span>
      </div>
      <div class="exp-bar-wrap">
        <div class="exp-bar-head"><span>CAREER PROGRESSION</span><b>${escHtml(xpSub)}</b></div>
        <div class="exp-track"><div class="exp-fill" style="width:${pct}%"></div></div>
      </div>
      <div class="exp-pills">
        <div class="exp-pill is-xp"><b>+${gained}</b><span>MATCH XP</span></div>
        <div class="exp-pill"><b>${medalsCount}</b><span>MEDALS</span></div>
        <div class="exp-pill"><b>${contractsCount}</b><span>CONTRACTS</span></div>
      </div>`;
    this.endXpStrip.classList.remove('is-hidden');
  }

  setSuppression(level = 0) {
    if (!this.suppressionFx) return;
    const v = clamp(Number(level) || 0, 0, 1);
    const s = v > 0.01 ? v.toFixed(2) : '0';
    if (this._cache.supp !== s) {
      this._cache.supp = s;
      this.suppressionFx.style.opacity = s;
    }
  }

  pushScoreEvent(points, label, tone = 'amber') {
    if (!this.scoreFeed) return;
    const row = document.createElement('div');
    row.className = `sf-row${tone === 'blue' ? ' is-blue' : tone === 'danger' ? ' is-danger' : ''}`;
    const p = Number(points) || 0;
    row.innerHTML = `<span>${escHtml(label)}</span><b>+${p}</b>`;
    this.scoreFeed.prepend(row);
    while (this.scoreFeed.children.length > 4) this.scoreFeed.lastElementChild.remove();
    setTimeout(() => row.isConnected && row.classList.add('is-fade'), 1850);
    setTimeout(() => row.isConnected && row.remove(), 2200);
  }

  /* ----------------------------- Per-frame HUD ----------------------------- */

  updateVitals(player, ps, regenActive) {
    const hp = Math.max(0, Math.ceil(player.hp));
    if (this._cache.hp !== hp) {
      this._cache.hp = hp;
      this.hpValue.textContent = hp;
      this.hpBar.style.width = `${clamp(player.hp, 0, 100)}%`;
      this.hpBar.classList.toggle('is-low', player.hp < 35);
    }

    const maxArmor = Number(player.maxArmor) > 0 ? player.maxArmor : 50;
    const rawArmor = clamp(Number(player.armor) || 0, 0, maxArmor);
    const armor = Math.max(0, Math.ceil(rawArmor));
    if (this._lastArmor !== null && rawArmor < this._lastArmor && player.alive) {
      this.flashArmor(rawArmor <= 0 && this._lastArmor > 0);
    }
    this._lastArmor = rawArmor;
    if (this._cache.armor !== armor) {
      this._cache.armor = armor;
      if (this.armorValue) this.armorValue.textContent = String(armor);
      if (this.armorBar) this.armorBar.style.width = `${clamp((rawArmor / maxArmor) * 100, 0, 100)}%`;
      if (this.armorRow) this.armorRow.classList.toggle('has-armor', armor > 0);
    }

    // Tactical sprint stamina bar
    if (this.staminaFill && this.staminaTrack) {
      const st = clamp(Number.isFinite(ps.stamina) ? ps.stamina : 100, 0, 100);
      const stPct = Math.round(st);
      if (this._cache.stamina !== stPct) {
        this._cache.stamina = stPct;
        this.staminaFill.style.width = `${stPct}%`;
        this.staminaFill.classList.toggle('is-low', st < 25);
        this.staminaTrack.classList.toggle('is-active', stPct < 99 || !!ps.tacSprint);
      }
    }

    let status = 'COMBAT READY';
    let cls = '';
    if (!player.alive) {
      status = 'ELIMINATED';
      cls = 'is-critical';
    } else if (regenActive) {
      status = 'REGENERATING';
      cls = 'is-regen';
    } else if (player.hp < 35) {
      status = 'CRITICAL';
      cls = 'is-critical';
    } else if (player.hp < 99 && ps.damageAge < 4.2) {
      status = 'TAKING FIRE';
    }
    if (this._cache.hpStatus !== status) {
      this._cache.hpStatus = status;
      this.hpStatus.textContent = status;
      this.hpStatus.className = cls;
    }
    const streak = `STREAK ${player.streak}`;
    if (this._cache.streak !== streak) {
      this._cache.streak = streak;
      this.streakValue.textContent = streak;
    }
    this.lowHealth.classList.toggle('is-active', player.alive && player.hp < 35);
  }

  updateShield(shield) {
    if (shield > 0.02) {
      this.spawnShield.classList.remove('is-hidden');
      const t = `SPAWN SHIELD ACTIVE // ${shield.toFixed(1)}s`;
      if (this._cache.shield !== t) {
        this._cache.shield = t;
        this.spawnShield.textContent = t;
      }
    } else {
      this.spawnShield.classList.add('is-hidden');
      this._cache.shield = '';
    }
  }

  updateTimer(timeLeft, leaderName) {
    this._cache.timeLeftRaw = timeLeft;
    const t = Math.max(0, Math.ceil(timeLeft));
    const str = `${pad2(Math.floor(t / 60))}:${pad2(t % 60)}`;
    if (this._cache.timer !== str) {
      this._cache.timer = str;
      this.timer.textContent = str;
    }
    const ln = leaderName || 'YOU';
    if (this._cache.leader !== ln) {
      this._cache.leader = ln;
      this.leaderName.textContent = ln;
    }
  }

  updateWeapon(player, ps, { adsAmount, sprinting, tacSprinting = false, moving, reloadDuration, weapon = null, scopeBlend = 0 }) {
    const magSize = weapon ? weapon.magSize : 30;
    const lowThresh = Math.max(1, Math.ceil(magSize * 0.2));
    if (this._cache.mag !== ps.mag) {
      this._cache.mag = ps.mag;
      this.ammoMag.textContent = ps.mag;
      this.ammoBar.style.width = `${clamp((ps.mag / magSize) * 100, 0, 100)}%`;
      this.ammoBlock.classList.toggle('is-low', ps.mag <= lowThresh);
      this.ammoBar.classList.toggle('is-low', ps.mag <= lowThresh);
    }
    if (this._cache.reserve !== ps.reserve) {
      this._cache.reserve = ps.reserve;
      this.ammoReserve.textContent = ps.reserve;
    }
    let status = 'MAGAZINE READY';
    let cls = '';
    if (ps.reloading) {
      if (weapon && weapon.reloadType === 'shell') {
        status = `LOADING // ${ps.mag}/${magSize}`;
      } else {
        const pct = clamp(1 - ps.reloadT / Math.max(0.1, reloadDuration), 0, 1);
        status = `RELOADING // ${Math.round(pct * 100)}%`;
      }
      cls = 'is-reloading';
    } else if (ps.mag === 0) {
      status = ps.reserve > 0 ? 'EMPTY // PRESS R' : 'NO RESERVE AMMO';
      cls = 'is-empty';
    } else if (ps.mag <= lowThresh) {
      status = 'LOW AMMO // PRESS R TO RELOAD';
      cls = 'is-empty';
    }
    if (this._cache.reloadStatus !== status) {
      this._cache.reloadStatus = status;
      this.reloadStatus.textContent = status;
      this.reloadStatus.className = cls;
    }
    const acc = player.shots > 0 ? Math.round((player.hits / player.shots) * 100) : 0;
    const accText = `ACC ${acc}%`;
    if (this._cache.acc !== accText) {
      this._cache.acc = accText;
      this.accuracyValue.textContent = accText;
    }
    let baseMode = 'AUTO';
    if (ps.fireMode === 'single') baseMode = 'SINGLE';
    else if (ps.fireMode === 'pump') baseMode = 'PUMP';
    else if (ps.fireMode === 'bolt') baseMode = 'BOLT';
    let mode = baseMode;
    if (ps.reloading) mode = 'RELOAD';
    else if (tacSprinting) mode = 'TAC SPRINT';
    else if (sprinting) mode = 'SPRINT';
    else if (adsAmount > 0.55) mode = `ADS · ${baseMode}`;
    else if (ps.crouching) mode = `CROUCH · ${baseMode}`;
    if (this._cache.mode !== mode) {
      this._cache.mode = mode;
      this.weaponMode.textContent = mode;
    }

    // Dynamic crosshair gap reflecting live spread, stance, movement, and recoil kick
    const spd = Math.hypot(ps.velX || 0, ps.velZ || 0);
    const crouchMul = ps.crouching ? 0.72 : 1.0;
    const moveGap = clamp(spd / 5.0, 0, 1) * 5.0 + (tacSprinting ? 11 : sprinting ? 7.5 : 0);
    const airGap = ps.onGround === false ? 9 : 0;
    const recoilGap = Math.abs(ps.recoilVelPitch || 0) * 14 + (ps.bloom || 0) * 760;
    const gap = Math.round(clamp((6 + recoilGap + moveGap + airGap) * crouchMul * (1 - adsAmount * 0.45), 3, 30));
    const gapStr = `${gap}px`;
    if (this._cache.gap !== gapStr) {
      this._cache.gap = gapStr;
      this.crosshair.style.setProperty('--gap', gapStr);
    }
    this.crosshair.classList.toggle('is-ads', adsAmount > 0.55);
    this.crosshair.classList.toggle('is-sprint', sprinting);
    this.crosshair.classList.toggle('is-tacsprint', tacSprinting);
    this.crosshair.classList.toggle('is-reloading', ps.reloading);

    // Optical scope overlay for sniper ADS
    const sb = clamp(scopeBlend || 0, 0, 1);
    const sbStr = sb > 0.01 ? sb.toFixed(2) : '0';
    if (this._cache.scope !== sbStr) {
      this._cache.scope = sbStr;
      if (this.scopeOverlay) this.scopeOverlay.style.opacity = sbStr;
    }
    if (player.alive) {
      this.crosshair.style.opacity = sb > 0.25 ? '0' : '';
    }
  }

  /* ----------------------------- Standings & Scoreboard ----------------------------- */

  updateLeaderboard(standings) {
    const html = standings
      .map((c, i) => {
        const you = c.kind === 'player';
        return `<div class="lb-row${you ? ' is-you' : ''}" style="--c:${escHtml(c.color || '#ffb35f')}">
          <span class="lb-rank">${pad2(i + 1)}</span>
          <span class="lb-name"><i class="lb-dot"></i>${you ? 'YOU' : escHtml(c.name)}</span>
          <span class="lb-kills">${c.kills}</span>
          <span class="lb-deaths">D ${c.deaths}</span>
        </div>`;
      })
      .join('');
    this.leaderboardRows.innerHTML = html;
    if (standings[0]) {
      const ln = standings[0].kind === 'player' ? 'YOU' : standings[0].name;
      if (this._cache.leader !== ln) {
        this._cache.leader = ln;
        this.leaderName.textContent = ln;
      }
    }
  }

  setScoreboardVisible(on) {
    if (!this.scoreboard) return;
    const vis = !!on;
    this.scoreboard.classList.toggle('is-hidden', !vis);
    this.scoreboard.setAttribute('aria-hidden', String(!vis));
  }

  updateScoreboard(standings = [], playerStats = null) {
    if (!this.scoreboardRows) return;
    const activePlayerWeapon =
      (playerStats && (playerStats.weaponName || playerStats.weapon)) ||
      (this.hudWeaponName && this.hudWeaponName.textContent) ||
      'KALASAG-47';

    const rowsHtml = standings
      .map((c, i) => {
        const you = c.kind === 'player';
        const dead = c.alive === false;
        const kills = Number(c.kills) || 0;
        const deaths = Number(c.deaths) || 0;
        const kd = (deaths === 0 ? kills : kills / deaths).toFixed(2);
        const streakVal = Number(c.streak ?? (you && playerStats ? playerStats.streak : 0)) || 0;
        const weapon = c.weaponName || c.weapon || (you ? activePlayerWeapon : 'KALASAG-47');
        const color = c.color || (you ? '#ffb35f' : '#ff6b4a');
        return `<div class="sb-row${you ? ' is-you' : ''}${dead ? ' is-dead' : ''}" role="row" style="--c:${escHtml(color)}">
          <span class="sb-rank" role="cell">${pad2(i + 1)}</span>
          <span class="sb-fighter" role="cell"><i class="sb-dot"></i>${you ? 'YOU' : escHtml(c.name || 'BOT')}</span>
          <span class="sb-weapon" role="cell">${escHtml(weapon)}</span>
          <span class="sb-kills num" role="cell">${kills}</span>
          <span class="sb-deaths num" role="cell">${deaths}</span>
          <span class="sb-kd num" role="cell">${kd}</span>
          <span class="sb-streak num${streakVal <= 0 ? ' is-zero' : ''}" role="cell">${streakVal}</span>
        </div>`;
      })
      .join('');
    this.scoreboardRows.innerHTML = rowsHtml;

    if (this.scoreboardFooter) {
      if (playerStats && typeof playerStats === 'object') {
        const bits = [];
        const acc = Number.isFinite(playerStats.accuracy)
          ? Math.round(playerStats.accuracy)
          : playerStats.shots > 0
            ? Math.round(((playerStats.hits || 0) / playerStats.shots) * 100)
            : null;
        if (acc !== null) bits.push(`<span>ACCURACY <b>${acc}%</b></span>`);
        const hs = playerStats.headshotKills ?? playerStats.headshots;
        if (Number.isFinite(hs)) bits.push(`<span>HEADSHOTS <b>${hs}</b></span>`);
        if (Number.isFinite(playerStats.damageDealt)) bits.push(`<span>DAMAGE <b>${Math.round(playerStats.damageDealt)}</b></span>`);
        if (Number.isFinite(playerStats.bestStreak)) bits.push(`<span>BEST STREAK <b>${playerStats.bestStreak}</b></span>`);
        this.scoreboardFooter.innerHTML = bits.length
          ? `${bits.join('')}<span>HOLD TAB // CLOSE ON RELEASE</span>`
          : 'HOLD TAB // LIVE MATCH TELEMETRY';
      } else {
        this.scoreboardFooter.textContent = 'HOLD TAB // LIVE MATCH TELEMETRY';
      }
    }
  }

  /* ----------------------------- Kill feedback ----------------------------- */

  addFeed(killer, victim, info = {}, player) {
    const kIsYou = killer && killer.kind === 'player';
    const vIsYou = victim && victim.kind === 'player';
    const isYou = kIsYou || vIsYou;
    const item = document.createElement('div');
    item.className = `feed-item${isYou ? ' is-you' : ''}${info.headshot ? ' is-head' : ''}`;
    if (killer) item.style.setProperty('--k', killer.color);
    if (victim) item.style.setProperty('--v', victim.color);
    const kName = killer ? (kIsYou ? 'YOU' : escHtml(killer.name)) : 'THE YARD';
    const vName = victim ? (vIsYou ? 'YOU' : escHtml(victim.name)) : '—';
    const isGrenade = !!(info.grenade || info.weaponId === 'grenade' || /frag|grenade/i.test(info.weaponName || ''));
    const isBarrel = !!(info.explosiveBarrel || /barrel/i.test(info.weaponName || ''));
    const gunLabel = info.headshot ? 'HEADSHOT' : isBarrel ? 'FUEL BARREL' : escHtml(info.weaponName || 'KALASAG-47');
    const iconSvg = isBarrel ? BARREL_ICON : isGrenade ? GRENADE_ICON : RIFLE_ICON;
    item.innerHTML = `<span class="feed-killer">${kName}</span><span class="feed-icon">${iconSvg}</span><span class="feed-victim">${vName}</span><span class="feed-gun">${gunLabel}</span>`;
    this.killfeed.appendChild(item);
    while (this.killfeed.children.length > 5) this.killfeed.firstElementChild.remove();
    setTimeout(() => item.isConnected && item.classList.add('is-fade'), 6000);
    setTimeout(() => item.isConnected && item.remove(), 6450);
  }

  showHitmarker(head = false, kill = false) {
    const hm = this.hitmarker;
    hm.classList.remove('is-active', 'is-head', 'is-kill');
    void hm.offsetWidth;
    hm.classList.add('is-active');
    hm.classList.toggle('is-head', head && !kill);
    hm.classList.toggle('is-kill', kill);
    clearTimeout(this._hitTimer);
    this._hitTimer = setTimeout(() => hm.classList.remove('is-active'), 280);

    const ch = this.crosshair;
    ch.classList.add('is-hit');
    ch.classList.toggle('is-head', head);
    clearTimeout(this._crossTimer);
    this._crossTimer = setTimeout(() => ch.classList.remove('is-hit', 'is-head'), 130);
  }

  showKillBanner(victimName, headshot, streak, bonusRounds = 30, multiKill = 0) {
    const el = this.killBanner;
    clearTimeout(this._bannerTimer);
    el.classList.remove('is-active', 'has-multi');
    const mk = Math.floor(Number(multiKill) || 0);
    let medalHtml = '';
    if (mk >= 2) {
      const medalLabel = mk === 2 ? 'DOUBLE KILL' : mk === 3 ? 'TRIPLE KILL' : mk === 4 ? 'QUAD KILL' : 'MULTI-KILL';
      medalHtml = `<div class="kb-medal${mk >= 3 ? ' is-high' : ''}">${medalLabel}</div>`;
      el.classList.add('has-multi');
    }
    el.innerHTML = `${medalHtml}<div class="kb-kicker">TARGET DOWN // ${headshot ? 'HEADSHOT' : 'ELIMINATED'}</div>
      <div class="kb-name"><b>${escHtml(victimName)}</b> DOWN</div>
      <div class="kb-extra">+${bonusRounds} RDS // STREAK ${streak}</div>`;
    void el.offsetWidth;
    el.classList.add('is-active');
    this._bannerTimer = setTimeout(() => el.classList.remove('is-active', 'has-multi'), 1950);
  }

  showStreakBanner(streak) {
    if (streak < 3) return;
    const el = this.streakBanner;
    clearTimeout(this._streakTimer);
    const word = STREAK_WORDS[Math.min(streak, STREAK_WORDS.length - 1)] || 'UNSTOPPABLE';
    el.textContent = `${word} // ${streak} IN A ROW`;
    el.classList.remove('is-active');
    void el.offsetWidth;
    el.classList.add('is-active');
    this._streakTimer = setTimeout(() => el.classList.remove('is-active'), 2150);
  }

  /* ----------------------------- Respawn ----------------------------- */

  showRespawn(killerName) {
    this.respawnKiller.textContent = killerName || 'THE YARD';
    this.respawnTip.textContent = RESPAWN_TIPS[Math.floor(Math.random() * RESPAWN_TIPS.length)];
    this.respawnOverlay.classList.remove('is-hidden');
    this.respawnCount.textContent = '3.0';
    this.respawnProgress.style.width = '100%';
  }

  updateRespawn(remain, total) {
    const t = Math.max(0, remain);
    const s = t.toFixed(1);
    if (this._cache.respawn !== s) {
      this._cache.respawn = s;
      this.respawnCount.textContent = s;
    }
    this.respawnProgress.style.width = `${clamp((t / total) * 100, 0, 100)}%`;
  }

  hideRespawn() {
    this.respawnOverlay.classList.add('is-hidden');
    this._cache.respawn = '';
  }

  /* ----------------------------- End screen ----------------------------- */

  updateCareer(career) {
    if (!this.careerStats) return;
    if (!career || typeof career !== 'object') {
      this.careerStats.classList.add('is-hidden');
      return;
    }
    const matches = Number(career.matches ?? career.games ?? 0) || 0;
    const wins = Number(career.wins ?? 0) || 0;
    const kills = Number(career.kills ?? career.careerKills ?? career.totalKills ?? 0) || 0;
    const bestStreak = Number(career.bestStreak ?? career.streak ?? 0) || 0;
    this.careerStats.innerHTML = `<div class="career-label"><span>CAREER RECORD</span><small>LIFETIME</small></div>
      <div class="career-cells">
        <div class="career-cell"><b>${matches}</b><span>MATCHES</span></div>
        <div class="career-cell is-accent"><b>${wins}</b><span>WINS</span></div>
        <div class="career-cell"><b>${kills}</b><span>CAREER KILLS</span></div>
        <div class="career-cell"><b>${bestStreak}</b><span>BEST STREAK</span></div>
      </div>`;
    this.careerStats.classList.remove('is-hidden');
  }

  showEnd({ victory, kicker, title, subtitle, standings, stats, player, career }) {
    this.endShell.classList.toggle('is-defeat', !victory);
    this.endKicker.innerHTML = `<span class="live-dot${victory ? '' : ' is-muted'}"></span> ${kicker}`;
    this.endTitle.textContent = title;
    this.endSubtitle.textContent = subtitle;
    this.endStandings.innerHTML = standings
      .map((c, i) => {
        const you = c.kind === 'player';
        return `<div class="end-row${you ? ' is-you' : ''}" style="--c:${escHtml(c.color || '#ffb35f')}">
          <span class="end-rank">${pad2(i + 1)}</span>
          <span class="end-name"><i class="end-dot"></i>${you ? 'YOU' : escHtml(c.name)}<small>${you ? 'PLAYER' : 'BOT'}</small></span>
          <span class="end-kills">${c.kills}<small>KILLS</small></span>
          <span class="end-deaths">${c.deaths} DEATHS</span>
        </div>`;
      })
      .join('');
    this.endStats.innerHTML = stats
      .map((s) => `<div class="stat-cell${s.accent ? ' is-accent' : ''}"><b>${escHtml(s.value)}</b><span>${escHtml(s.label)}</span></div>`)
      .join('');
    if (career) this.updateCareer(career);
    this.end.classList.remove('is-hidden');
  }

  hideEnd() {
    this.end.classList.add('is-hidden');
  }

  /* ----------------------------- Radar ----------------------------- */

  updateRadar(player, ps, bots, colliders, timeOrExtras = {}, maybeExtras = null) {
    return this.drawRadar(player, ps, bots, colliders, timeOrExtras, maybeExtras);
  }

  drawRadar(player, ps, bots, colliders, timeOrExtras, maybeExtras) {
    let time;
    let extras;
    if (typeof timeOrExtras === 'number') {
      time = timeOrExtras;
      extras = maybeExtras || {};
    } else {
      extras = timeOrExtras || {};
      time = typeof extras.time === 'number' ? extras.time : (typeof performance !== 'undefined' ? performance.now() * 0.001 : 0);
    }

    if (this._radarTime >= 0 && time - this._radarTime < 0.033 && time >= this._radarTime) return;
    this._radarTime = time;

    const ctx = this.radarCtx;
    const W = 200;
    const C = 100;
    const R = 97;
    const scale = 3.15;
    const yaw = ps.yaw;
    const cs = Math.cos(yaw);
    const sn = Math.sin(yaw);
    const px = player.x;
    const pz = player.z;

    if (!this._radarColliders) {
      this._radarColliders = colliders.filter((col) => col.kind !== 'wall' && col.kind !== 'lamp');
    }

    ctx.clearRect(0, 0, W, W);
    ctx.save();
    ctx.beginPath();
    ctx.arc(C, C, R, 0, Math.PI * 2);
    ctx.clip();

    // Pre-rendered glass backing, grid rings, and crosshairs
    ctx.drawImage(this._radarBgCanvas, 0, 0);

    // Cover footprints (inlined transforms, zero per-box array allocations)
    const rcols = this._radarColliders;
    ctx.lineWidth = 1;
    for (let i = 0; i < rcols.length; i++) {
      const col = rcols[i];
      if (col.disabled || col.kind === 'pillar') continue;
      const dx0 = col.minX - px;
      const dx1 = col.maxX - px;
      const dz0 = col.minZ - pz;
      const dz1 = col.maxZ - pz;

      const ax = C + (dx0 * cs - dz0 * sn) * scale;
      const ay = C + (dx0 * sn + dz0 * cs) * scale;
      const bx = C + (dx1 * cs - dz0 * sn) * scale;
      const by = C + (dx1 * sn + dz0 * cs) * scale;
      const cx = C + (dx1 * cs - dz1 * sn) * scale;
      const cy = C + (dx1 * sn + dz1 * cs) * scale;
      const dx = C + (dx0 * cs - dz1 * sn) * scale;
      const dy = C + (dx0 * sn + dz1 * cs) * scale;

      if (Math.max(ax, bx, cx, dx) < -40 || Math.min(ax, bx, cx, dx) > 240) continue;
      if (Math.max(ay, by, cy, dy) < -40 || Math.min(ay, by, cy, dy) > 240) continue;

      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.lineTo(cx, cy);
      ctx.lineTo(dx, dy);
      ctx.closePath();
      if (col.kind === 'furnace') {
        ctx.fillStyle = 'rgba(255,132,42,0.4)';
        ctx.strokeStyle = 'rgba(255,182,100,0.85)';
      } else if (col.kind === 'catwalk' || col.kind === 'ramp') {
        ctx.fillStyle = 'rgba(115,175,225,0.22)';
        ctx.strokeStyle = 'rgba(155,210,255,0.55)';
      } else if (col.kind === 'container') {
        ctx.fillStyle = 'rgba(130,155,162,0.28)';
        ctx.strokeStyle = 'rgba(200,220,224,0.4)';
      } else if (col.kind === 'crate') {
        ctx.fillStyle = 'rgba(176,128,80,0.3)';
        ctx.strokeStyle = 'rgba(224,176,118,0.42)';
      } else {
        ctx.fillStyle = 'rgba(140,144,140,0.25)';
        ctx.strokeStyle = 'rgba(196,196,188,0.35)';
      }
      ctx.fill();
      ctx.stroke();
    }

    // Rotating radar sweep (enhanced amber sonar cone when UAV sweep is active)
    const uavActive = !!(extras && extras.uavActive);
    const nemesisName = extras && extras.nemesisName ? String(extras.nemesisName) : '';
    const sweep = (time * (uavActive ? 2.15 : 1.15)) % (Math.PI * 2);
    ctx.save();
    ctx.translate(C, C);
    if (uavActive) {
      // Translucent amber UAV sonar cone
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, R, sweep - 0.62, sweep);
      ctx.closePath();
      ctx.fillStyle = 'rgba(255, 186, 68, 0.16)';
      ctx.fill();

      // Expanding center sonar wave ring
      const wave = (time * 0.85) % 1;
      ctx.strokeStyle = `rgba(255, 198, 92, ${(0.34 * (1 - wave)).toFixed(3)})`;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(4, wave * R), 0, Math.PI * 2);
      ctx.stroke();

      // Bright leading sweep ray
      ctx.strokeStyle = 'rgba(255, 212, 110, 0.62)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(sweep) * R, Math.sin(sweep) * R);
      ctx.stroke();
    } else {
      for (let i = 0; i < 16; i++) {
        const a = sweep - i * 0.045;
        ctx.strokeStyle = `rgba(255,170,86,${0.2 * (1 - i / 16)})`;
        ctx.lineWidth = i === 0 ? 1.6 : 1;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * R, Math.sin(a) * R);
        ctx.stroke();
      }
    }
    ctx.restore();

    // Conquest objective zones (A/B/C sectors)
    const objectives = extras && extras.objectives;
    if (objectives && objectives.length) {
      for (let i = 0; i < objectives.length; i++) {
        const f = objectives[i];
        const dx = f.x - px;
        const dz = f.z - pz;
        const bx = C + (dx * cs - dz * sn) * scale;
        const by = C + (dx * sn + dz * cs) * scale;
        const rad = (f.radius || 5.0) * scale;
        ctx.save();
        ctx.beginPath();
        ctx.arc(bx, by, rad, 0, Math.PI * 2);
        const fill = f.contested
          ? 'rgba(255, 179, 71, 0.22)'
          : f.owner === 'blue'
            ? 'rgba(62, 184, 255, 0.18)'
            : f.owner === 'red'
              ? 'rgba(255, 66, 54, 0.18)'
              : 'rgba(216, 197, 158, 0.12)';
        const stroke = f.contested
          ? 'rgba(255, 198, 102, 0.85)'
          : f.owner === 'blue'
            ? 'rgba(92, 196, 255, 0.78)'
            : f.owner === 'red'
              ? 'rgba(255, 93, 82, 0.78)'
              : 'rgba(216, 197, 158, 0.55)';
        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.4;
        ctx.fill();
        ctx.stroke();

        ctx.font = 'bold 9px "IBM Plex Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = stroke;
        ctx.fillText(f.id, bx, by);
        ctx.restore();
      }
    }

    // Active smoke screens
    const smokes = extras && extras.smokes;
    if (smokes && smokes.length) {
      for (let i = 0; i < smokes.length; i++) {
        const s = smokes[i];
        const dx = s.x - px;
        const dz = s.z - pz;
        const bx = C + (dx * cs - dz * sn) * scale;
        const by = C + (dx * sn + dz * cs) * scale;
        const sr = Math.max(4, (s.radius || 4.6) * scale);
        ctx.globalAlpha = clamp((s.alpha || 0.8) * 0.45, 0.08, 0.48);
        ctx.beginPath();
        ctx.arc(bx, by, sr, 0, Math.PI * 2);
        ctx.fillStyle = '#bccad6';
        ctx.fill();
        ctx.strokeStyle = '#e2ebf2';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }

    // Explosive red hazard fuel barrels
    const barrels = extras && extras.barrels;
    if (barrels && barrels.length) {
      for (let i = 0; i < barrels.length; i++) {
        const b = barrels[i];
        const dx = b.x - px;
        const dz = b.z - pz;
        const dist = Math.hypot(dx, dz);
        if (dist * scale > R - 4) continue;
        const bx = C + (dx * cs - dz * sn) * scale;
        const by = C + (dx * sn + dz * cs) * scale;
        if (b.ignited) {
          const p = 0.5 + 0.5 * Math.sin(time * 24 + i);
          ctx.strokeStyle = '#ffbb42';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(bx, by, 4 + p * 2.5, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(bx, by, 2.3, 0, Math.PI * 2);
        ctx.fillStyle = '#ff3b28';
        ctx.strokeStyle = '#180c08';
        ctx.lineWidth = 0.9;
        ctx.fill();
        ctx.stroke();
      }
    }

    // Tactical pickups (medkits, armor vests, ammo crates, kill-drops)
    const pickups = extras && extras.pickups;
    if (pickups && pickups.length) {
      for (let i = 0; i < pickups.length; i++) {
        const p = pickups[i];
        if (!p || p.active === false) continue;
        const ix = p.pos ? p.pos.x : p.x;
        const iz = p.pos ? p.pos.z : p.z;
        const dx = ix - px;
        const dz = iz - pz;
        const dist = Math.hypot(dx, dz);
        let sx = (dx * cs - dz * sn) * scale;
        let sy = (dx * sn + dz * cs) * scale;
        let alpha = 0.92;
        if (dist * scale > R - 7) {
          const k = (R - 7) / (dist * scale);
          sx *= k;
          sy *= k;
          alpha = 0.42;
        }
        const bx = C + sx;
        const by = C + sy;
        ctx.globalAlpha = alpha;
        if (p.type === 'health') {
          ctx.strokeStyle = 'rgba(0,0,0,0.75)';
          ctx.lineWidth = 3.4;
          ctx.beginPath();
          ctx.moveTo(bx - 3.6, by);
          ctx.lineTo(bx + 3.6, by);
          ctx.moveTo(bx, by - 3.6);
          ctx.lineTo(bx, by + 3.6);
          ctx.stroke();
          ctx.strokeStyle = '#4ee38b';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(bx - 3.4, by);
          ctx.lineTo(bx + 3.4, by);
          ctx.moveTo(bx, by - 3.4);
          ctx.lineTo(bx, by + 3.4);
          ctx.stroke();
        } else if (p.type === 'armor') {
          ctx.beginPath();
          ctx.moveTo(bx, by - 4.4);
          ctx.lineTo(bx + 4.4, by);
          ctx.lineTo(bx, by + 4.4);
          ctx.lineTo(bx - 4.4, by);
          ctx.closePath();
          ctx.fillStyle = '#84dcff';
          ctx.strokeStyle = 'rgba(0,0,0,0.75)';
          ctx.lineWidth = 1.1;
          ctx.fill();
          ctx.stroke();
        } else if (p.type === 'ammo') {
          ctx.fillStyle = '#ffb44f';
          ctx.strokeStyle = 'rgba(0,0,0,0.75)';
          ctx.lineWidth = 1.1;
          ctx.fillRect(bx - 3, by - 3, 6, 6);
          ctx.strokeRect(bx - 3, by - 3, 6, 6);
        } else {
          // Kill-drop glowing white/amber dot
          ctx.globalAlpha = alpha * 0.36;
          ctx.beginPath();
          ctx.arc(bx, by, 6.2, 0, Math.PI * 2);
          ctx.fillStyle = '#ffcf72';
          ctx.fill();
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(bx, by, 2.8, 0, Math.PI * 2);
          ctx.fillStyle = '#fff8e6';
          ctx.strokeStyle = '#ffb44f';
          ctx.lineWidth = 1.1;
          ctx.fill();
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    }

    // Bot blips (team-colored in Conquest, pulsing diamond halo when spotted, UAV sonar rings & Nemesis reticle)
    for (let i = 0; i < bots.length; i++) {
      const bot = bots[i];
      if (!bot.alive) continue;
      const dx = bot.pos.x - px;
      const dz = bot.pos.z - pz;
      const dist = Math.hypot(dx, dz);
      let sx = (dx * cs - dz * sn) * scale;
      let sy = (dx * sn + dz * cs) * scale;
      let alpha = 1;
      if (dist * scale > R - 6) {
        const k = (R - 6) / (dist * scale);
        sx *= k;
        sy *= k;
        alpha = 0.5;
      }
      const bx = C + sx;
      const by = C + sy;
      const blipCol = (bot.combatant && bot.combatant.color) || bot.def.color;
      const isEnemy = this._gameMode !== 'conquest' || bot.team !== 'blue';

      if (uavActive && isEnemy) {
        const ping = (time * 1.6 + i * 0.23) % 1;
        ctx.globalAlpha = alpha * (0.48 * (1 - ping));
        ctx.strokeStyle = '#ffca66';
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.arc(bx, by, 5.2 + ping * 7.8, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (bot.spottedTimer > 0) {
        const sp = 0.5 + 0.5 * Math.sin(time * 14 + i);
        const dr = 6.6 + sp * 2.2;
        ctx.globalAlpha = alpha * (0.65 + sp * 0.35);
        ctx.strokeStyle = '#ff4236';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(bx, by - dr);
        ctx.lineTo(bx + dr, by);
        ctx.lineTo(bx, by + dr);
        ctx.lineTo(bx - dr, by);
        ctx.closePath();
        ctx.stroke();
      }
      ctx.globalAlpha = alpha * 0.32;
      ctx.beginPath();
      ctx.arc(bx, by, 7.2, 0, Math.PI * 2);
      ctx.fillStyle = blipCol;
      ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(bx, by, 4.6, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.58)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(bx, by, 3.4, 0, Math.PI * 2);
      ctx.fillStyle = blipCol;
      ctx.fill();
      if (bot.spawnShield > 0) {
        ctx.strokeStyle = 'rgba(130,225,255,0.9)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(bx, by, 5.6, 0, Math.PI * 2);
        ctx.stroke();
      }
      if (nemesisName && isEnemy && bot.def && bot.def.name === nemesisName) {
        const np = 0.5 + 0.5 * Math.sin(time * 10);
        const nr = 7.4 + np * 1.4;
        ctx.globalAlpha = alpha * (0.78 + np * 0.22);
        ctx.strokeStyle = '#ff2e2e';
        ctx.lineWidth = 1.45;
        ctx.beginPath();
        ctx.arc(bx, by, nr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(bx - 5.2, by - 5.2);
        ctx.lineTo(bx + 5.2, by + 5.2);
        ctx.moveTo(bx + 5.2, by - 5.2);
        ctx.lineTo(bx - 5.2, by + 5.2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // Active grenades (pulsing red danger ring warning)
    const grenades = extras && extras.grenades;
    if (grenades && grenades.length) {
      for (let i = 0; i < grenades.length; i++) {
        const g = grenades[i];
        if (!g) continue;
        const gx = g.pos ? g.pos.x : g.x;
        const gz = g.pos ? g.pos.z : g.z;
        const dx = gx - px;
        const dz = gz - pz;
        const dist = Math.hypot(dx, dz);
        let sx = (dx * cs - dz * sn) * scale;
        let sy = (dx * sn + dz * cs) * scale;
        let alpha = 1;
        if (dist * scale > R - 8) {
          const k = (R - 8) / (dist * scale);
          sx *= k;
          sy *= k;
          alpha = 0.65;
        }
        const bx = C + sx;
        const by = C + sy;
        const fuseRatio = clamp(Number.isFinite(g.fuseRatio) ? g.fuseRatio : 0.5, 0, 1);
        const pulse = 0.5 + 0.5 * Math.sin(time * (10 + (1 - fuseRatio) * 18));
        const ringR = 5.2 + pulse * 5.8;

        ctx.globalAlpha = alpha * (0.28 + pulse * 0.2);
        ctx.beginPath();
        ctx.arc(bx, by, ringR, 0, Math.PI * 2);
        ctx.fillStyle = '#ff3824';
        ctx.fill();

        ctx.globalAlpha = alpha * (0.65 + pulse * 0.35);
        ctx.strokeStyle = '#ff4b36';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(bx, by, ringR, 0, Math.PI * 2);
        ctx.stroke();

        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(bx, by, 2.6, 0, Math.PI * 2);
        ctx.fillStyle = '#fff0d8';
        ctx.strokeStyle = '#ff3520';
        ctx.lineWidth = 1.1;
        ctx.fill();
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }

    // Player arrow at the centre (translucent glow halo instead of shadowBlur)
    ctx.save();
    ctx.translate(C, C);
    ctx.beginPath();
    ctx.arc(0, 1, 9.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,154,60,0.22)';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, -8.5);
    ctx.lineTo(6, 6.5);
    ctx.lineTo(0, 3.4);
    ctx.lineTo(-6, 6.5);
    ctx.closePath();
    ctx.fillStyle = '#ffd08e';
    ctx.strokeStyle = 'rgba(20,12,6,0.9)';
    ctx.lineWidth = 1.4;
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Pre-rendered inner rim shade
    ctx.drawImage(this._radarRimCanvas, 0, 0);
    ctx.restore();
  }
}
