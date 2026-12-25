/* ---------------------------------------------------------------------------
   DOM HUD controller: vitals, weapon panel, kill feed, standings, hit markers,
   banners, respawn screen, end-of-match debrief and the live radar canvas.
   --------------------------------------------------------------------------- */

const $ = (id) => document.getElementById(id);
const pad2 = (n) => String(n).padStart(2, '0');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const RIFLE_ICON = `<svg viewBox="0 0 34 14" aria-hidden="true"><path d="M1 6.2h7.6l2.2-2.1h10.4l2.3 2.1h8.2v2.1h-6.6l-1.2 2.2h-3.2l-1.1-2.2h-4.3l-2 5.3h-3.2l1.9-5.3H1V6.2Z" fill="currentColor"/></svg>`;
const STREAK_WORDS = ['', '', '', 'KILLING SPREE', 'RAMPAGE', 'UNSTOPPABLE', 'BAKAL NA BAKAL'];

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
    this.streakValue = $('streak-value');
    this.timer = $('timer');
    this.leaderName = $('leader-name');
    this.leaderboardRows = $('leaderboard-rows');
    this.killfeed = $('killfeed');
    this.crosshair = $('crosshair');
    this.hitmarker = $('hitmarker');
    this.killBanner = $('kill-banner');
    this.streakBanner = $('streak-banner');
    this.hint = $('hint');
    this.spawnShield = $('spawn-shield');
    this.weaponMode = $('weapon-mode-text');
    this.hudCaliber = $('hud-caliber');
    this.hudRpm = $('hud-rpm');
    this.hudWeaponName = $('hud-weapon-name');
    this.hudWeaponType = $('hud-weapon-type');
    this.weaponSlots = Array.from(document.querySelectorAll('#weapon-slots .slot-chip'));
    this.scopeOverlay = $('scope-overlay');
    this.ammoMag = $('ammo-mag');
    this.ammoReserve = $('ammo-reserve');
    this.ammoBar = $('ammo-bar');
    this.ammoBlock = document.querySelector('.ammo-block');
    this.reloadStatus = $('reload-status');
    this.accuracyValue = $('accuracy-value');
    this.respawnOverlay = $('respawn-overlay');
    this.respawnKiller = $('respawn-killer');
    this.respawnCount = $('respawn-count');
    this.respawnProgress = $('respawn-progress');
    this.respawnTip = $('respawn-tip');
    this.matchStart = $('match-start');
    this.damageFlash = $('damage-flash');
    this.lowHealth = $('low-health');
    this.end = $('end');
    this.endShell = this.end.querySelector('.end-shell');
    this.endKicker = $('end-kicker');
    this.endTitle = $('end-title');
    this.endSubtitle = $('end-subtitle');
    this.endStandings = $('end-standings');
    this.endStats = $('end-stats');
    this.pause = $('pause');
    this.menu = $('menu');
    this.loading = $('loading');

    this._cache = {};
    this._hintTimer = null;
    this._startTimer = null;
    this._bannerTimer = null;
    this._streakTimer = null;
    this._hitTimer = null;
    this._crossTimer = null;
    this._radarTime = -1;
    this._radarColliders = null;
    this._radarBgCanvas = this._buildRadarBg();
    this._radarRimCanvas = this._buildRadarRim();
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
  }

  setPlayingChrome(on) {
    document.body.classList.toggle('is-playing', on);
  }

  clearFeed() {
    this.killfeed.replaceChildren();
  }

  resetForMatch() {
    this.clearFeed();
    this.killBanner.classList.remove('is-active');
    this.streakBanner.classList.remove('is-active');
    this.hitmarker.classList.remove('is-active', 'is-head', 'is-kill');
    this.crosshair.classList.remove('is-hit', 'is-head');
    this.crosshair.style.opacity = '';
    this.respawnOverlay.classList.add('is-hidden');
    this.lowHealth.classList.remove('is-active');
    this.damageFlash.style.opacity = '0';
    if (this.scopeOverlay) this.scopeOverlay.style.opacity = '0';
    this.hideHint();
    this.spawnShield.classList.add('is-hidden');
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

  setDamageFlash(v) {
    const s = v > 0.01 ? v.toFixed(2) : '0';
    if (this._cache.damage !== s) {
      this._cache.damage = s;
      this.damageFlash.style.opacity = s;
    }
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

  updateWeapon(player, ps, { adsAmount, sprinting, moving, reloadDuration, weapon = null, scopeBlend = 0 }) {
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
    const moveGap = clamp(spd / 5.0, 0, 1) * 5.0 + (sprinting ? 7.5 : 0);
    const airGap = ps.onGround === false ? 9 : 0;
    const recoilGap = Math.abs(ps.recoilVelPitch || 0) * 14 + (ps.bloom || 0) * 520;
    const gap = Math.round(clamp((6 + recoilGap + moveGap + airGap) * crouchMul * (1 - adsAmount * 0.45), 3, 28));
    const gapStr = `${gap}px`;
    if (this._cache.gap !== gapStr) {
      this._cache.gap = gapStr;
      this.crosshair.style.setProperty('--gap', gapStr);
    }
    this.crosshair.classList.toggle('is-ads', adsAmount > 0.55);
    this.crosshair.classList.toggle('is-sprint', sprinting);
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

  /* ----------------------------- Standings ----------------------------- */

  updateLeaderboard(standings) {
    const html = standings
      .map((c, i) => {
        const you = c.kind === 'player';
        return `<div class="lb-row${you ? ' is-you' : ''}" style="--c:${c.color}">
          <span class="lb-rank">${pad2(i + 1)}</span>
          <span class="lb-name"><i class="lb-dot"></i>${you ? 'YOU' : c.name}</span>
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

  /* ----------------------------- Kill feedback ----------------------------- */

  addFeed(killer, victim, info, player) {
    const kIsYou = killer && killer.kind === 'player';
    const vIsYou = victim && victim.kind === 'player';
    const isYou = kIsYou || vIsYou;
    const item = document.createElement('div');
    item.className = `feed-item${isYou ? ' is-you' : ''}${info.headshot ? ' is-head' : ''}`;
    if (killer) item.style.setProperty('--k', killer.color);
    if (victim) item.style.setProperty('--v', victim.color);
    const kName = killer ? (kIsYou ? 'YOU' : killer.name) : 'THE YARD';
    const vName = victim ? (vIsYou ? 'YOU' : victim.name) : '—';
    const gunLabel = info.headshot ? 'HEADSHOT' : (info.weaponName || 'KALASAG-47');
    item.innerHTML = `<span class="feed-killer">${kName}</span><span class="feed-icon">${RIFLE_ICON}</span><span class="feed-victim">${vName}</span><span class="feed-gun">${gunLabel}</span>`;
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

  showKillBanner(victimName, headshot, streak, bonusRounds = 30) {
    const el = this.killBanner;
    clearTimeout(this._bannerTimer);
    el.classList.remove('is-active');
    el.innerHTML = `<div class="kb-kicker">TARGET DOWN // ${headshot ? 'HEADSHOT' : 'ELIMINATED'}</div>
      <div class="kb-name"><b>${victimName}</b> DOWN</div>
      <div class="kb-extra">+${bonusRounds} RDS // STREAK ${streak}</div>`;
    void el.offsetWidth;
    el.classList.add('is-active');
    this._bannerTimer = setTimeout(() => el.classList.remove('is-active'), 1950);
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

  showEnd({ victory, kicker, title, subtitle, standings, stats, player }) {
    this.endShell.classList.toggle('is-defeat', !victory);
    this.endKicker.innerHTML = `<span class="live-dot${victory ? '' : ' is-muted'}"></span> ${kicker}`;
    this.endTitle.textContent = title;
    this.endSubtitle.textContent = subtitle;
    this.endStandings.innerHTML = standings
      .map((c, i) => {
        const you = c.kind === 'player';
        return `<div class="end-row${you ? ' is-you' : ''}" style="--c:${c.color}">
          <span class="end-rank">${pad2(i + 1)}</span>
          <span class="end-name"><i class="end-dot"></i>${you ? 'YOU' : c.name}<small>${you ? 'PLAYER' : 'BOT'}</small></span>
          <span class="end-kills">${c.kills}<small>KILLS</small></span>
          <span class="end-deaths">${c.deaths} DEATHS</span>
        </div>`;
      })
      .join('');
    this.endStats.innerHTML = stats
      .map((s) => `<div class="stat-cell${s.accent ? ' is-accent' : ''}"><b>${s.value}</b><span>${s.label}</span></div>`)
      .join('');
    this.end.classList.remove('is-hidden');
  }

  hideEnd() {
    this.end.classList.add('is-hidden');
  }

  /* ----------------------------- Radar ----------------------------- */

  drawRadar(player, ps, bots, colliders, time) {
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

    // Rotating radar sweep
    const sweep = (time * 1.15) % (Math.PI * 2);
    ctx.save();
    ctx.translate(C, C);
    for (let i = 0; i < 16; i++) {
      const a = sweep - i * 0.045;
      ctx.strokeStyle = `rgba(255,170,86,${0.2 * (1 - i / 16)})`;
      ctx.lineWidth = i === 0 ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * R, Math.sin(a) * R);
      ctx.stroke();
    }
    ctx.restore();

    // Bot blips (cheap translucent halo instead of expensive shadowBlur)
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
      ctx.globalAlpha = alpha * 0.32;
      ctx.beginPath();
      ctx.arc(bx, by, 7.2, 0, Math.PI * 2);
      ctx.fillStyle = bot.def.color;
      ctx.fill();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(bx, by, 4.6, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.58)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(bx, by, 3.4, 0, Math.PI * 2);
      ctx.fillStyle = bot.def.color;
      ctx.fill();
      if (bot.spawnShield > 0) {
        ctx.strokeStyle = 'rgba(130,225,255,0.9)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(bx, by, 5.6, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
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
