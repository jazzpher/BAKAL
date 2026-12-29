import * as THREE from 'three';
import { createBotModel } from './bots/model.js';
import { NavGrid } from './bots/nav.js';
import { moveCircle, hasLineOfSight } from './physics.js';
import { WEAPON_BY_ID, DEFAULT_WEAPON_ID } from './weapons-data.js';

export const BOT_DEFS = [
  { id: 'talon', name: 'TALON', color: '#ff6b4a', hex: 0xff6b4a, weaponId: 'akm', weaponName: WEAPON_BY_ID.akm.name },
  { id: 'kalaw', name: 'KALAW', color: '#49c6e5', hex: 0x49c6e5, weaponId: 'm416', weaponName: WEAPON_BY_ID.m416.name },
  { id: 'reaper', name: 'REAPER', color: '#b28dff', hex: 0xb28dff, weaponId: 'sniper', weaponName: WEAPON_BY_ID.sniper.name },
  { id: 'bagani', name: 'BAGANI', color: '#f2c94c', hex: 0xf2c94c, weaponId: 'shotgun', weaponName: WEAPON_BY_ID.shotgun.name },
  { id: 'saber', name: 'SABER', color: '#6ee7a8', hex: 0x6ee7a8, weaponId: 'mp5', weaponName: WEAPON_BY_ID.mp5.name },
  { id: 'diablo', name: 'DIABLO', color: '#ff5d8f', hex: 0xff5d8f, weaponId: 'm416', weaponName: WEAPON_BY_ID.m416.name },
];

export const DIFFICULTY = {
  rookie: {
    key: 'rookie', label: 'ROOKIE', reaction: 0.68, spread: 0.058, damage: 6, speed: 3.45, turn: 4.6,
    burstMin: 2, burstMax: 3, interval: 0.148, burstPause: 1.35, range: 33,
  },
  regular: {
    key: 'regular', label: 'REGULAR', reaction: 0.44, spread: 0.034, damage: 8, speed: 3.95, turn: 6.2,
    burstMin: 3, burstMax: 4, interval: 0.124, burstPause: 1.02, range: 37,
  },
  veteran: {
    key: 'veteran', label: 'VETERAN', reaction: 0.28, spread: 0.022, damage: 10, speed: 4.25, turn: 8.0,
    burstMin: 4, burstMax: 6, interval: 0.112, burstPause: 0.82, range: 41,
  },
};

// Per-weapon tactical tuning relative to the active difficulty baseline.
// Keeps FFA TTK balanced across rookie/regular/veteran while giving each
// weapon authentic range, cadence, movement speed, and engagement spacing.
const BOT_WEAPON_PROFILES = {
  akm: {
    damageMul: 1.1,
    intervalMul: 1.0,
    burstMinAdd: 0,
    burstMaxAdd: 0,
    fixedBurst: null,
    burstPauseMul: 0.96,
    minBurstPause: 0.45,
    spreadMul: 0.96,
    rangeMul: 1.0,
    idealMin: 7.0,
    idealMax: 17.5,
    speedMul: 1.0,
    reactionMul: 1.0,
    headBias: 0.13,
    flashScale: 1.0,
  },
  m416: {
    damageMul: 0.88,
    intervalMul: 0.82,
    burstMinAdd: 1,
    burstMaxAdd: 1,
    fixedBurst: null,
    burstPauseMul: 0.96,
    minBurstPause: 0.42,
    spreadMul: 0.86,
    rangeMul: 1.06,
    idealMin: 8.5,
    idealMax: 20.0,
    speedMul: 1.02,
    reactionMul: 0.96,
    headBias: 0.14,
    flashScale: 0.92,
  },
  mp5: {
    damageMul: 0.65,
    intervalMul: 0.7,
    burstMinAdd: 1,
    burstMaxAdd: 2,
    fixedBurst: null,
    burstPauseMul: 0.88,
    minBurstPause: 0.4,
    spreadMul: 1.02,
    rangeMul: 0.76,
    idealMin: 4.2,
    idealMax: 11.5,
    speedMul: 1.09,
    reactionMul: 0.92,
    headBias: 0.11,
    flashScale: 0.78,
  },
  shotgun: {
    damageMul: 3.7,
    intervalMul: 1.0,
    fixedInterval: 0.78,
    fixedBurst: [1, 1],
    burstPauseMul: 0.88,
    minBurstPause: 0.78,
    spreadMul: 0.68,
    rangeMul: 0.72,
    idealMin: 3.0,
    idealMax: 9.0,
    speedMul: 1.07,
    reactionMul: 0.9,
    headBias: 0.08,
    flashScale: 1.35,
  },
  sniper: {
    damageMul: 3.4,
    intervalMul: 1.0,
    fixedInterval: 1.3,
    fixedBurst: [1, 1],
    burstPauseMul: 1.48,
    minBurstPause: 1.22,
    spreadMul: 0.36,
    rangeMul: 1.38,
    idealMin: 16.0,
    idealMax: 30.0,
    speedMul: 0.96,
    reactionMul: 1.15,
    headBias: 0.18,
    flashScale: 1.25,
  },
};

const SHOT_ALERT_RADIUS = 28;
const SHOT_ALERT_RADIUS_SQ = SHOT_ALERT_RADIUS * SHOT_ALERT_RADIUS;
const LOW_HP_THRESHOLD = 34;

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapAngle = (a) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

const _aim = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _origin = new THREE.Vector3();
const _shotPos = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _proj = new THREE.Vector3();
const _move = new THREE.Vector2();
const _head = new THREE.Vector3();
const WORLD_UP = new THREE.Vector3(0, 1, 0);

function isAlive(c) {
  return c ? (c.kind === 'player' ? c.alive : c.bot.alive) : false;
}
function isShielded(c) {
  if (!c) return false;
  return c.kind === 'player' ? c.spawnShield > 0 : c.bot.spawnShield > 0;
}
function getAim(c, out) {
  if (c.kind === 'player') {
    out.set(c.x, c.y + c.eyeHeight - 0.26, c.z);
  } else {
    out.set(c.bot.pos.x, c.bot.pos.y + 1.28, c.bot.pos.z);
  }
  return out;
}
function getFeet(c, out) {
  if (c.kind === 'player') out.set(c.x, c.y, c.z);
  else out.copy(c.bot.pos);
  return out;
}

function createNoopTag() {
  const fill = { style: { width: '100%' } };
  const badge = { textContent: '' };
  return {
    el: {
      className: 'bot-tag',
      style: { transform: '', setProperty() {} },
      classList: { add() {}, remove() {}, toggle() {} },
    },
    fill,
    badge,
  };
}

export class BotManager {
  constructor(ctx) {
    this.ctx = ctx;
    this.colliders = ctx.world.colliders;
    this.nav = new NavGrid(this.colliders);
    this.time = 0;
    this.active = false;
    this.tagsEnabled = false;
    this.gameMode = 'ffa';
    this.difficultyKey = 'regular';
    this.diff = DIFFICULTY.regular;
    this.nemesisName = null;
    this.leaderName = null;
    this.uavActive = false;
    this.bots = [];
    this.spawnCursor = 0;
    const hasWin = typeof window !== 'undefined';
    this.vpW = hasWin ? window.innerWidth : 1920;
    this.vpH = hasWin ? window.innerHeight : 1080;
    this._onResize = () => {
      if (typeof window !== 'undefined') {
        this.vpW = window.innerWidth;
        this.vpH = window.innerHeight;
      }
    };
    if (hasWin) window.addEventListener('resize', this._onResize);

    const hasDom = typeof document !== 'undefined' && ctx.tagsEl;
    BOT_DEFS.forEach((def, i) => {
      const weapon = WEAPON_BY_ID[def.weaponId] || WEAPON_BY_ID[DEFAULT_WEAPON_ID];
      const model = createBotModel(def, i, ctx.textures, weapon.id);
      ctx.scene.add(model.group);
      let tagEl;
      let tagFill;
      let tagBadge;
      if (hasDom) {
        tagEl = document.createElement('div');
        tagEl.className = 'bot-tag';
        tagEl.style.setProperty('--bot-color', def.color);
        tagEl.innerHTML = `<div class="bot-tag-spot" aria-hidden="true">▼</div><div class="bot-tag-name"><i class="bot-tag-dot"></i><span>${def.name}</span><em class="bot-tag-role"></em><span class="bot-tag-badge"></span></div><div class="bot-tag-bar"><div class="bot-tag-fill"></div></div>`;
        ctx.tagsEl.appendChild(tagEl);
        tagFill = tagEl.querySelector('.bot-tag-fill');
        tagBadge = tagEl.querySelector('.bot-tag-badge');
      } else {
        const noop = createNoopTag();
        tagEl = noop.el;
        tagFill = noop.fill;
        tagBadge = noop.badge;
      }
      const bot = {
        def, index: i, model, tagEl, tagFill, tagBadge, lastBadgeText: '',
        weaponId: weapon.id, weaponName: weapon.name, weapon,
        wStats: null, weaponMeta: null,
        team: null,
        spottedTimer: 0,
        spottedBy: null,
        combatant: {
          kind: 'bot', bot: null, name: def.name, color: def.color, hex: def.hex,
          weaponId: weapon.id, weaponName: weapon.name, team: null,
        },
        pos: new THREE.Vector3(), yaw: 0, pitch: 0, hp: 100, alive: true, spawnShield: 0,
        respawnTimer: 0, kills: 0, deaths: 0, state: 'idle', target: null, targetVisible: false,
        lastSeen: new THREE.Vector3(), lastSeenTime: -99, lastAttacker: null, lastAttackedTime: -99,
        alertPos: new THREE.Vector3(), alertTimer: 0, alertRepathTimer: 0,
        evadeTimer: 0, lastEvadeFlipTime: -99,
        coverPos: new THREE.Vector3(), hasCoverBias: false, coverCheckTimer: 0,
        thinkTimer: rand(0.05, 0.3), reactionTimer: 0, burstLeft: 0, shotTimer: 0, burstCooldown: rand(0.2, 0.9),
        path: [], pathIdx: 0, repathTimer: 0, forceNav: 0, strafeDir: Math.random() < 0.5 ? -1 : 1, strafeTimer: 0,
        walkPhase: rand(0, 6), walkAmp: 0, moveSpeed: 0, lastPos: new THREE.Vector3(),
        stuckTimer: 0, stuckFlipped: false, flinch: 0, tagLosTimer: rand(0, 0.06), tagHasLos: false, lastTagTx: '',
        deathT: 0, deathDir: Math.random() < 0.5 ? -1 : 1, tagHit: 0, flashTimer: 0,
        recoil: 0, seed: rand(0, 20), patrolPause: 0, stateTime: 0,
      };
      bot.combatant.bot = bot;
      this._refreshWeaponStats(bot);
      this.bots.push(bot);
    });

    this.resetMatch();
    this.setActive(false);
  }

  _refreshWeaponStats(bot) {
    const diff = this.diff;
    const p = BOT_WEAPON_PROFILES[bot.weaponId] || BOT_WEAPON_PROFILES.akm;
    const w = bot.weapon;
    const damage = Math.max(1, Math.round(diff.damage * p.damageMul));
    const pellets = w.pellets || 1;
    const pelletSpread = w.pelletSpread || 0;
    const pelletDamage = pellets > 1 ? +(damage / pellets).toFixed(2) : damage;
    bot.wStats = {
      damage,
      pellets,
      pelletSpread,
      pelletDamage,
      interval: p.fixedInterval || diff.interval * p.intervalMul,
      burstMin: p.fixedBurst ? p.fixedBurst[0] : Math.max(1, diff.burstMin + (p.burstMinAdd || 0)),
      burstMax: p.fixedBurst ? p.fixedBurst[1] : Math.max(1, diff.burstMax + (p.burstMaxAdd || 0)),
      burstPause: Math.max(p.minBurstPause, diff.burstPause * p.burstPauseMul),
      spread: diff.spread * p.spreadMul,
      range: diff.range * p.rangeMul,
      idealMin: p.idealMin,
      idealMax: p.idealMax,
      speed: diff.speed * p.speedMul,
      reaction: diff.reaction * p.reactionMul,
      headBias: p.headBias,
      flashScale: p.flashScale,
    };
    bot.weaponMeta = {
      weaponId: bot.weaponId,
      weaponName: bot.weaponName,
      pellets,
      pelletSpread,
      pelletDamage,
    };
  }

  setDifficulty(key) {
    if (DIFFICULTY[key]) {
      this.difficultyKey = key;
      this.diff = DIFFICULTY[key];
      for (const bot of this.bots) this._refreshWeaponStats(bot);
    }
  }

  setGameMode(mode) {
    const next = mode === 'conquest' ? 'conquest' : 'ffa';
    this.gameMode = next;
    for (const bot of this.bots) {
      const id = bot.def.id;
      if (next === 'conquest') {
        const isBlue = id === 'kalaw' || id === 'saber';
        const team = isBlue ? 'blue' : 'red';
        const color = isBlue ? '#3eb8ff' : '#ff4236';
        const hex = isBlue ? 0x3eb8ff : 0xff4236;
        bot.team = team;
        bot.combatant.team = team;
        bot.combatant.color = color;
        bot.combatant.hex = hex;
        if (bot.model && bot.model.accent) bot.model.accent.color.setHex(hex);
        if (bot.tagEl) {
          bot.tagEl.style.setProperty('--bot-color', color);
          bot.tagEl.classList.toggle('is-ally', isBlue);
          bot.tagEl.classList.toggle('is-hostile', !isBlue);
          const roleEl = bot.tagEl.querySelector && bot.tagEl.querySelector('.bot-tag-role');
          if (roleEl) roleEl.textContent = isBlue ? 'ALLY' : '';
        }
      } else {
        bot.team = null;
        bot.combatant.team = null;
        bot.combatant.color = bot.def.color;
        bot.combatant.hex = bot.def.hex;
        if (bot.model && bot.model.accent) bot.model.accent.color.setHex(bot.def.hex);
        if (bot.tagEl) {
          bot.tagEl.style.setProperty('--bot-color', bot.def.color);
          bot.tagEl.classList.remove('is-ally', 'is-hostile');
          const roleEl = bot.tagEl.querySelector && bot.tagEl.querySelector('.bot-tag-role');
          if (roleEl) roleEl.textContent = '';
        }
      }
      bot.spottedTimer = 0;
      bot.spottedBy = null;
      if (bot.tagEl) bot.tagEl.classList.remove('is-spotted', 'is-uav', 'is-nemesis', 'is-leader');
      if (bot.tagBadge) bot.tagBadge.textContent = '';
      bot.lastBadgeText = '';
    }
  }

  setNemesis(name) {
    this.nemesisName = name ? String(name) : null;
  }

  setLeader(name) {
    this.leaderName = name ? String(name) : null;
  }

  setUavReveal(on) {
    this.uavActive = !!on;
  }

  isEnemy(a, b) {
    if (!a || !b || a === b) return false;
    if (this.gameMode !== 'conquest') return true;
    const ta = a.team || (a.bot && a.bot.team) || null;
    const tb = b.team || (b.bot && b.bot.team) || null;
    // Unknown team in a team mode is treated as friendly, never as a free-for-all target.
    if (!ta || !tb) return false;
    return ta !== tb;
  }

  spotBot(bot, spotter = null, duration = 7.0) {
    if (!bot || !bot.alive) return false;
    bot.spottedTimer = Math.max(bot.spottedTimer, duration);
    bot.spottedBy = spotter || null;
    if (bot.tagEl) bot.tagEl.classList.add('is-spotted');
    if (this.gameMode === 'conquest' && spotter) {
      for (const other of this.bots) {
        if (!other.alive || other === bot) continue;
        if (this.isEnemy(other.combatant, spotter)) continue;
        if (other.state === 'patrol' || other.state === 'idle') {
          other.alertPos.copy(bot.pos);
          other.alertTimer = Math.max(other.alertTimer, 4.2);
          other.thinkTimer = Math.min(other.thinkTimer, 0.1);
        }
      }
    }
    return true;
  }

  setActive(active) {
    this.active = active;
    this.tagsEnabled = active;
    if (!active) {
      for (const bot of this.bots) {
        bot.target = null;
        bot.burstLeft = 0;
        bot.path = [];
        bot.alertTimer = 0;
        bot.alertRepathTimer = 0;
        bot.evadeTimer = 0;
        bot.hasCoverBias = false;
        bot.spottedTimer = 0;
        bot.spottedBy = null;
        bot.model.flash.visible = false;
        if (bot.model.glint) bot.model.glint.visible = false;
        bot.tagEl.classList.remove('is-visible', 'is-spotted', 'is-uav', 'is-nemesis', 'is-leader');
      }
    }
  }

  setTagsVisible(v) {
    this.tagsEnabled = v;
    if (!v) for (const bot of this.bots) bot.tagEl.classList.remove('is-visible', 'is-uav');
  }

  /**
   * Alert alive patrolling bots within 28m of gunfire so they pivot and move
   * toward active firefights instead of wandering aimlessly.
   */
  notifyShot(pos, shooter = null) {
    if (!this.active || !pos) return 0;
    const sx = pos.x;
    const sz = pos.z;
    if (!Number.isFinite(sx) || !Number.isFinite(sz)) return 0;
    const sy = Number.isFinite(pos.y) ? pos.y : 0;
    let alerted = 0;

    for (const bot of this.bots) {
      if (!bot.alive) continue;
      if (shooter && (shooter === bot || shooter === bot.combatant || shooter.bot === bot)) continue;
      if (shooter && !this.isEnemy(bot.combatant, shooter)) continue;
      if (bot.state !== 'patrol' && bot.state !== 'idle') continue;
      if (bot.target && bot.targetVisible) continue;
      const dx = sx - bot.pos.x;
      const dz = sz - bot.pos.z;
      if (dx * dx + dz * dz > SHOT_ALERT_RADIUS_SQ) continue;

      const prevDistSq =
        bot.alertTimer > 0
          ? (sx - bot.alertPos.x) * (sx - bot.alertPos.x) + (sz - bot.alertPos.z) * (sz - bot.alertPos.z)
          : Infinity;
      bot.alertPos.set(sx, sy, sz);
      bot.alertTimer = rand(3.6, 5.2);
      bot.patrolPause = 0;
      bot.thinkTimer = Math.min(bot.thinkTimer, 0.12);
      if (bot.alertRepathTimer <= 0 || prevDistSq > 9) {
        this._setPathTo(bot, sx, sz);
        bot.alertRepathTimer = 0.65;
      }
      alerted++;
    }
    return alerted;
  }

  resetMatch() {
    this.nemesisName = null;
    this.leaderName = null;
    this.uavActive = false;
    const player = this.ctx.getPlayer();
    const used = new Set();
    this.bots.forEach((bot, i) => {
      bot.kills = 0;
      bot.deaths = 0;
      bot.hp = 100;
      bot.alive = true;
      bot.state = 'patrol';
      bot.target = null;
      bot.targetVisible = false;
      bot.lastAttacker = null;
      bot.lastAttackedTime = -99;
      bot.alertTimer = 0;
      bot.alertRepathTimer = 0;
      bot.evadeTimer = 0;
      bot.lastEvadeFlipTime = -99;
      bot.hasCoverBias = false;
      bot.coverCheckTimer = 0;
      bot.spottedTimer = 0;
      bot.spottedBy = null;
      bot.respawnTimer = 0;
      bot.deathT = 0;
      bot.spawnShield = 1.7;
      bot.burstLeft = 0;
      bot.path = [];
      bot.pathIdx = 0;
      bot.forceNav = 0;
      bot.stuckTimer = 0;
      bot.stuckFlipped = false;
      bot.flinch = 0;
      bot.tagLosTimer = 0;
      bot.lastTagTx = '';
      bot.lastBadgeText = '';
      bot.lastSeenTime = -99;
      bot.model.body.rotation.set(0, 0, 0);
      bot.model.body.position.set(0, 0, 0);
      bot.model.upper.rotation.set(0, 0, 0);
      bot.model.group.visible = true;
      bot.tagFill.style.width = '100%';
      if (bot.tagBadge) bot.tagBadge.textContent = '';
      bot.tagEl.classList.remove('is-visible', 'is-hit', 'is-low', 'is-spotted', 'is-uav', 'is-nemesis', 'is-leader');
      // Spread the squad across spawn points (team-biased in Conquest)
      const pts = this.ctx.world.spawnPoints;
      let best = pts[(i * 2 + 3) % pts.length];
      let bestScore = -Infinity;
      for (let k = 0; k < pts.length; k++) {
        const p = pts[(k + i * 3) % pts.length];
        let minD = player ? Math.hypot(p.x - player.x, p.z - player.z) : 20;
        for (const other of this.bots) {
          if (other === bot || !other.alive) continue;
          if (used.has(other)) minD = Math.min(minD, Math.hypot(p.x - other.pos.x, p.z - other.pos.z));
        }
        if (used.has(p)) minD -= 12;
        let score = minD + Math.random() * 2;
        if (this.gameMode === 'conquest' && bot.team === 'blue' && p.z > 8) score += 16;
        else if (this.gameMode === 'conquest' && bot.team === 'red' && p.z < -8) score += 16;
        if (score > bestScore) {
          bestScore = score;
          best = p;
        }
      }
      used.add(best);
      bot.pos.set(best.x, 0, best.z);
      bot.yaw = Math.atan2(-best.x, -best.z) + rand(-0.4, 0.4);
      bot.pitch = 0;
      bot.lastPos.copy(bot.pos);
      bot.thinkTimer = rand(0.08, 0.35);
      bot.burstCooldown = rand(0.3, 1.0);
      this._applyTransform(bot);
    });
  }

  _applyTransform(bot) {
    const g = bot.model.group;
    g.position.copy(bot.pos);
    g.rotation.y = bot.yaw;
    bot.model.upper.rotation.x = bot.pitch * 0.55 + bot.recoil * 0.04 + bot.flinch * 0.16;
  }

  _chooseSpawn(bot) {
    const player = this.ctx.getPlayer();
    const pts = this.ctx.world.spawnPoints;
    const objState = this.gameMode === 'conquest' && this.ctx.getObjectives ? this.ctx.getObjectives() : null;
    const ownedFlags = objState && objState.flags ? objState.flags.filter((f) => f.owner === bot.team) : [];
    let best = pts[0];
    let bestScore = -Infinity;
    for (const p of pts) {
      let minD = Infinity;
      if (player && player.alive) minD = Math.min(minD, Math.hypot(p.x - player.x, p.z - player.z));
      for (const other of this.bots) {
        if (other === bot || !other.alive) continue;
        minD = Math.min(minD, Math.hypot(p.x - other.pos.x, p.z - other.pos.z));
      }
      if (!isFinite(minD)) minD = 20;
      let score = Math.min(minD, 22) + Math.random() * 5;
      if (this.gameMode === 'conquest' && bot.team) {
        if (bot.team === 'blue' && p.z > 8) score += 10;
        else if (bot.team === 'red' && p.z < -8) score += 10;
        for (const f of ownedFlags) {
          const fd = Math.hypot(p.x - f.x, p.z - f.z);
          if (fd < 12) score += 8;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }

  respawnBot(bot) {
    const sp = this._chooseSpawn(bot);
    bot.pos.set(sp.x, 0, sp.z);
    bot.lastPos.copy(bot.pos);
    bot.yaw = Math.atan2(-sp.x, -sp.z) + rand(-0.25, 0.25);
    bot.pitch = 0;
    bot.hp = 100;
    bot.alive = true;
    bot.spawnShield = 1.65;
    bot.state = 'patrol';
    bot.target = null;
    bot.targetVisible = false;
    bot.alertTimer = 0;
    bot.alertRepathTimer = 0;
    bot.evadeTimer = 0;
    bot.lastEvadeFlipTime = -99;
    bot.hasCoverBias = false;
    bot.coverCheckTimer = 0;
    bot.spottedTimer = 0;
    bot.spottedBy = null;
    bot.burstLeft = 0;
    bot.burstCooldown = rand(0.25, 0.8);
    bot.reactionTimer = 0;
    bot.path = [];
    bot.pathIdx = 0;
    bot.deathT = 0;
    bot.stuckTimer = 0;
    bot.stuckFlipped = false;
    bot.flinch = 0;
    bot.tagLosTimer = 0;
    bot.lastTagTx = '';
    bot.recoil = 0;
    bot.flashTimer = 0;
    bot.thinkTimer = rand(0.12, 0.32);
    bot.model.body.rotation.set(0, 0, 0);
    bot.model.body.position.set(0, 0, 0);
    bot.model.upper.rotation.set(0, 0, 0);
    bot.model.group.visible = true;
    bot.model.flash.visible = false;
    if (bot.model.glint) bot.model.glint.visible = false;
    bot.tagFill.style.width = '100%';
    bot.tagEl.classList.remove('is-hit', 'is-low', 'is-spotted');
    this._applyTransform(bot);
    if (this.ctx.onBotRespawn) this.ctx.onBotRespawn(bot);
  }

  /**
   * Apply damage from any source. Returns { hit, killed, hp }.
   * attacker is a combatant ({ kind: 'player' }) or { kind: 'bot', bot }.
   */
  damageBot(bot, amount, attacker = null, { headshot = false, hitDir = null, weaponName = null, grenade = false, explosiveBarrel = false, barrage = false } = {}) {
    if (!bot.alive) return { hit: false, killed: false, hp: 0 };
    if (bot.spawnShield > 0) return { hit: false, killed: false, hp: bot.hp, shielded: true };
    bot.hp = Math.max(0, bot.hp - amount);
    bot.tagHit = 0.2;
    bot.flinch = Math.min(1.2, bot.flinch + (headshot ? 1.0 : 0.55));
    bot.tagFill.style.width = `${Math.max(0, bot.hp)}%`;
    bot.tagEl.classList.toggle('is-low', bot.hp <= 32);

    if (bot.hp > 0) {
      // Short evasive strafe impulse & lateral flip on incoming damage
      if (this.time - bot.lastEvadeFlipTime >= 0.22) {
        bot.strafeDir = -(bot.strafeDir || 1);
        bot.lastEvadeFlipTime = this.time;
      }
      bot.evadeTimer = Math.max(bot.evadeTimer, rand(0.32, 0.48));
      bot.strafeTimer = Math.max(bot.strafeTimer, rand(0.45, 0.85));
      if (bot.hp < LOW_HP_THRESHOLD) bot.coverCheckTimer = 0;
    }

    if (attacker && isAlive(attacker) && !isShielded(attacker) && attacker !== bot.combatant) {
      bot.lastAttacker = attacker;
      bot.lastAttackedTime = this.time;
      getAim(attacker, _aim);
      bot.lastSeen.copy(_aim);
      bot.lastSeenTime = this.time;
      if (bot.hp > 0) {
        bot.target = attacker;
        bot.alertTimer = 0;
        _eye.set(bot.pos.x, bot.pos.y + 1.55, bot.pos.z);
        bot.targetVisible = hasLineOfSight(_eye, _aim, this.colliders);
        // Immediately snap-turn toward the attacker
        const dx = _aim.x - bot.pos.x;
        const dz = _aim.z - bot.pos.z;
        if (dx * dx + dz * dz > 1e-4) {
          const targetYaw = Math.atan2(-dx, -dz);
          const yawDiff = wrapAngle(targetYaw - bot.yaw);
          bot.yaw = wrapAngle(bot.yaw + yawDiff * 0.82);
          this._applyTransform(bot);
        }
        bot.reactionTimer = Math.min(bot.reactionTimer > 0 ? bot.reactionTimer : 99, bot.wStats.reaction * 0.55);
        if (bot.state === 'patrol' || bot.state === 'hunt' || bot.state === 'idle') bot.state = 'engage';
        if (!bot.targetVisible) {
          bot.path = [];
          bot.repathTimer = 0;
        }
      }
    }

    if (bot.hp <= 0) {
      bot.alive = false;
      bot.deaths++;
      bot.deathT = 0;
      if (hitDir) {
        const fwdX = -Math.sin(bot.yaw);
        const fwdZ = -Math.cos(bot.yaw);
        const dot = fwdX * hitDir.x + fwdZ * hitDir.z;
        // rotation.x = -deathDir * 1.45: +rotation.x falls backward (+Z), -rotation.x falls forward (-Z)
        bot.deathDir = dot >= 0 ? 1 : -1;
      } else {
        bot.deathDir = Math.random() < 0.5 ? -1 : 1;
      }
      bot.respawnTimer = rand(2.45, 2.95);
      bot.state = 'dead';
      bot.target = null;
      bot.targetVisible = false;
      bot.alertTimer = 0;
      bot.evadeTimer = 0;
      bot.hasCoverBias = false;
      bot.burstLeft = 0;
      bot.path = [];
      bot.flashTimer = 0;
      bot.model.flash.visible = false;
      if (bot.model.glint) bot.model.glint.visible = false;
      bot.tagEl.classList.remove('is-visible', 'is-hit', 'is-uav');
      const resolvedWeaponName = weaponName || (attacker && attacker.weaponName) || null;
      if (this.ctx.onBotDeath) this.ctx.onBotDeath(bot, attacker, { headshot, weaponName: resolvedWeaponName, grenade: !!grenade, explosiveBarrel: !!explosiveBarrel, barrage: !!barrage });
      return { hit: true, killed: true, hp: 0 };
    }
    return { hit: true, killed: false, hp: bot.hp };
  }

  _findNearbyCover(bot, targetPos) {
    const bx = bot.pos.x;
    const bz = bot.pos.z;
    const tx = targetPos.x;
    const tz = targetPos.z;
    let bestScore = Infinity;
    let bestX = 0;
    let bestZ = 0;
    let found = false;

    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      if (c.disabled || c.bulletIgnore || c.maxY < 1.1 || c.minY >= 1.95) continue;
      const w = c.maxX - c.minX;
      const d = c.maxZ - c.minZ;
      if (w > 24 || d > 24) continue;
      const cx = (c.minX + c.maxX) * 0.5;
      const cz = (c.minZ + c.maxZ) * 0.5;
      const distBot = Math.hypot(cx - bx, cz - bz);
      if (distBot < 1.2 || distBot > 10.5) continue;

      const tdx = cx - tx;
      const tdz = cz - tz;
      const tDist = Math.hypot(tdx, tdz);
      if (tDist < 1.2) continue;
      const offset = Math.hypot(w * 0.5, d * 0.5) * 0.78 + 0.72;
      const px = cx + (tdx / tDist) * offset;
      const pz = cz + (tdz / tDist) * offset;
      if (Math.abs(px) > 28.4 || Math.abs(pz) > 28.4) continue;
      const [ix, iz] = this.nav.cellOf(px, pz);
      if (!this.nav.walkable(ix, iz)) continue;

      const moveD = Math.hypot(px - bx, pz - bz);
      if (moveD > 9.0) continue;
      if (moveD < bestScore) {
        bestScore = moveD;
        bestX = px;
        bestZ = pz;
        found = true;
      }
    }

    if (found) {
      bot.coverPos.set(bestX, 0, bestZ);
      bot.hasCoverBias = true;
    } else {
      bot.hasCoverBias = false;
    }
    return found;
  }

  _think(bot) {
    const diff = this.diff;
    const ws = bot.wStats;
    bot.thinkTimer = rand(0.2, 0.34) * (diff.key === 'veteran' ? 0.8 : diff.key === 'rookie' ? 1.15 : 1);
    _eye.set(bot.pos.x, bot.pos.y + 1.55, bot.pos.z);
    const player = this.ctx.getPlayer();
    const candidates = [];
    if (player && player.alive && player.spawnShield <= 0 && this.isEnemy(bot.combatant, player)) candidates.push(player);
    for (const other of this.bots) {
      if (other !== bot && other.alive && other.spawnShield <= 0 && this.isEnemy(bot.combatant, other.combatant)) candidates.push(other.combatant);
    }
    if (candidates.length === 0) {
      bot.targetVisible = false;
      return;
    }

    const maxPercept = Math.max(44, ws.range + 6);
    let best = null;
    let bestScore = Infinity;
    let bestAim = null;
    const recent =
      bot.lastAttacker && isAlive(bot.lastAttacker) && !isShielded(bot.lastAttacker) &&
      this.isEnemy(bot.combatant, bot.lastAttacker) && this.time - bot.lastAttackedTime < 4.5
        ? bot.lastAttacker
        : null;

    for (const cand of candidates) {
      getAim(cand, _aim);
      const dx = _aim.x - _eye.x;
      const dy = _aim.y - _eye.y;
      const dz = _aim.z - _eye.z;
      const dist = Math.hypot(dx, dy, dz);
      // A scoped-in sniper flashes a visible glint, extending how far bots notice the player.
      const glint = cand.kind === 'player' && cand.scoped && dist <= 62;
      if (dist > maxPercept && !glint) continue;
      if (!hasLineOfSight(_eye, _aim, this.colliders)) continue;
      if (this.ctx.isBlockedBySmoke && this.ctx.isBlockedBySmoke(_eye, _aim)) continue;
      let score = dist * 0.55 + Math.random() * 3.5;
      if (bot.weaponId === 'sniper' && dist > 14) score -= 2.0;
      else if ((bot.weaponId === 'shotgun' || bot.weaponId === 'mp5') && dist < 14) score -= 3.0;
      if (cand.kind === 'bot' && cand.bot && cand.bot.spottedTimer > 0) score -= 4.0;
      if (glint) score -= 2.5;
      if (bot.target === cand) score -= 5.5;
      if (recent === cand) score -= 11;
      if (cand.kind === 'player') score -= 2.2;
      if (score < bestScore) {
        bestScore = score;
        best = cand;
        bestAim = _aim.clone();
      }
    }

    if (best) {
      if (bot.target !== best) {
        bot.target = best;
        bot.reactionTimer = ws.reaction * rand(0.82, 1.18);
        bot.burstLeft = 0;
        bot.burstCooldown = rand(0.05, 0.25);
        bot.alertTimer = 0;
        if (bot.state === 'patrol' || bot.state === 'hunt' || bot.state === 'idle') bot.state = 'engage';
        bot.stateTime = 0;
      }
      bot.targetVisible = true;
      bot.lastSeen.copy(bestAim);
      bot.lastSeenTime = this.time;
    } else {
      bot.targetVisible = false;
      if (bot.target && (!isAlive(bot.target) || this.time - bot.lastSeenTime > 1.4)) {
        if (isAlive(bot.target)) {
          bot.state = 'hunt';
          bot.stateTime = 0;
          bot.path = [];
          bot.repathTimer = 0;
        }
        bot.target = null;
        bot.burstLeft = 0;
      } else if (!bot.target && bot.state === 'engage') {
        bot.state = 'patrol';
        bot.path = [];
      }
    }
  }

  _setPathTo(bot, tx, tz) {
    bot.path = this.nav.findPath(bot.pos.x, bot.pos.z, tx, tz);
    bot.pathIdx = 0;
    bot.repathTimer = rand(0.9, 1.5);
  }

  /** Patrol target: in Conquest prioritize unowned/contested/enemy flags; otherwise drift toward active fights. */
  _pickPatrolPoint(bot) {
    if (this.gameMode === 'conquest' && bot.team && this.ctx.getObjectives) {
      const obj = this.ctx.getObjectives();
      if (obj && obj.enabled && obj.flags && obj.flags.length) {
        let bestFlag = null;
        let bestScore = Infinity;
        for (const f of obj.flags) {
          const d = Math.hypot(f.x - bot.pos.x, f.z - bot.pos.z);
          let score = d * 0.65 + Math.random() * 6.0;
          if (f.owner !== bot.team) score -= 18;
          if (f.contested) score -= 10;
          if (f.owner && f.owner !== bot.team) score -= 6;
          if (bot.weaponId === 'mp5' || bot.weaponId === 'shotgun') {
            if (f.contested) score -= 5;
          } else if (bot.weaponId === 'sniper' && f.owner === bot.team) {
            score -= 6;
          }
          if (score < bestScore) {
            bestScore = score;
            bestFlag = f;
          }
        }
        if (bestFlag) {
          const ang = rand(0, Math.PI * 2);
          const r = bot.weaponId === 'sniper' ? rand(2.5, 6.0) : rand(0.6, 3.2);
          const wx = clamp(bestFlag.x + Math.cos(ang) * r, -28.5, 28.5);
          const wz = clamp(bestFlag.z + Math.sin(ang) * r, -28.5, 28.5);
          const [ix, iz] = this.nav.cellOf(wx, wz);
          const cell = this.nav.nearestWalkable(ix, iz, 5);
          if (cell) return this.nav.center(cell[0], cell[1]);
        }
      }
    }

    const pool = [];
    const player = this.ctx.getPlayer();
    if (player && player.alive && this.isEnemy(bot.combatant, player)) pool.push({ x: player.x, z: player.z });
    for (const other of this.bots) {
      if (other !== bot && other.alive && this.isEnemy(bot.combatant, other.combatant)) pool.push({ x: other.pos.x, z: other.pos.z });
    }
    if (pool.length > 0 && Math.random() < 0.62) {
      const t = pool[Math.floor(Math.random() * pool.length)];
      const ang = rand(0, Math.PI * 2);
      const r = rand(4.5, 9.5);
      const wx = clamp(t.x + Math.cos(ang) * r, -28.5, 28.5);
      const wz = clamp(t.z + Math.sin(ang) * r, -28.5, 28.5);
      const [ix, iz] = this.nav.cellOf(wx, wz);
      const cell = this.nav.nearestWalkable(ix, iz, 6);
      if (cell) return this.nav.center(cell[0], cell[1]);
    }
    return this.nav.randomWalkable();
  }

  _followPath(bot, speed, dt) {
    if (!bot.path || bot.pathIdx >= bot.path.length) return false;
    let wp = bot.path[bot.pathIdx];
    let dx = wp.x - bot.pos.x;
    let dz = wp.z - bot.pos.z;
    let d = Math.hypot(dx, dz);
    while (d < 0.48 && bot.pathIdx < bot.path.length - 1) {
      bot.pathIdx++;
      wp = bot.path[bot.pathIdx];
      dx = wp.x - bot.pos.x;
      dz = wp.z - bot.pos.z;
      d = Math.hypot(dx, dz);
    }
    if (d < 0.35) {
      bot.pathIdx++;
      return false;
    }
    _move.set((dx / d) * speed, (dz / d) * speed);
    return true;
  }

  _fire(bot) {
    const ws = bot.wStats;
    const target = bot.target;
    if (!target || !isAlive(target)) return;
    const model = bot.model;
    model.group.updateMatrixWorld(true);
    model.muzzle.getWorldPosition(_origin);
    _shotPos.copy(_origin);
    getAim(target, _aim);
    // Aim a touch high on occasion to keep headshots possible
    if (Math.random() < ws.headBias) _aim.y += 0.24;
    _dir.subVectors(_aim, _origin).normalize();
    _right.crossVectors(_dir, WORLD_UP);
    if (_right.lengthSq() < 1e-5) _right.set(1, 0, 0);
    _right.normalize();
    _up.crossVectors(_right, _dir).normalize();
    const spread = ws.spread * (bot.targetVisible ? 1 : 1.6) * (bot.moveSpeed > 1.5 ? 1.16 : 1);
    const ang = rand(0, Math.PI * 2);
    const radius = Math.sqrt(Math.random()) * Math.tan(spread);
    _dir.addScaledVector(_right, Math.cos(ang) * radius).addScaledVector(_up, Math.sin(ang) * radius).normalize();

    model.flash.visible = true;
    const fs = rand(0.8, 1.25) * ws.flashScale;
    model.flash.scale.set(0.46 * fs, 0.46 * fs, 1);
    model.flash.material.rotation = Math.random() * Math.PI * 2;
    bot.flashTimer = 0.055;
    bot.recoil = Math.min(1.4, bot.recoil + (bot.weaponId === 'sniper' || bot.weaponId === 'shotgun' ? 1.35 : 1));

    if (this.ctx.onBotFire) {
      this.ctx.onBotFire(bot, _origin, _dir, ws.damage, target, bot.weaponMeta);
    }
    // Nearby patrolling bots hear the firefight and rotate toward it
    this.notifyShot(_shotPos, bot.combatant);
  }

  _updateTags(dt = 0.016) {
    if (!this.tagsEnabled) {
      for (const bot of this.bots) bot.tagEl.classList.remove('is-visible', 'is-uav');
      return;
    }
    const cam = this.ctx.camera;
    if (!cam) return;
    const w = this.vpW;
    const h = this.vpH;
    cam.getWorldPosition(_origin);
    for (const bot of this.bots) {
      const el = bot.tagEl;
      if (!bot.alive) {
        el.classList.remove('is-visible', 'is-spotted', 'is-uav');
        continue;
      }
      if (bot.spottedTimer > 0) {
        bot.spottedTimer = Math.max(0, bot.spottedTimer - dt);
        if (bot.spottedTimer <= 0) bot.spottedBy = null;
      }
      const isSpotted = bot.spottedTimer > 0;
      el.classList.toggle('is-spotted', isSpotted);
      const isAlly = this.gameMode === 'conquest' && bot.team === 'blue';
      const isNemesis = !isAlly && !!this.nemesisName && bot.def.name === this.nemesisName;
      const isLeader = !isAlly && !isNemesis && !!this.leaderName && bot.def.name === this.leaderName;
      el.classList.toggle('is-nemesis', isNemesis);
      el.classList.toggle('is-leader', isLeader);
      const badgeText = isNemesis ? 'NEMESIS' : isLeader ? '★ LEADER' : '';
      if (bot.lastBadgeText !== badgeText) {
        bot.lastBadgeText = badgeText;
        if (bot.tagBadge) bot.tagBadge.textContent = badgeText;
      }

      _head.set(bot.pos.x, bot.pos.y + 2.03, bot.pos.z);
      const dist = _origin.distanceTo(_head);
      if (dist > (isAlly ? 48 : 46)) {
        el.classList.remove('is-visible', 'is-uav');
        continue;
      }
      _proj.copy(_head).project(cam);
      if (_proj.z < -1 || _proj.z > 1 || Math.abs(_proj.x) > 1.08 || Math.abs(_proj.y) > 1.08) {
        el.classList.remove('is-visible', 'is-uav');
        continue;
      }
      let uavReveal = false;
      if (!isAlly && !isSpotted) {
        bot.tagLosTimer -= dt;
        if (bot.tagLosTimer <= 0) {
          bot.tagLosTimer = 0.06;
          const smokeBlocked = this.ctx.isBlockedBySmoke && this.ctx.isBlockedBySmoke(_origin, _head);
          bot.tagHasLos = !smokeBlocked && hasLineOfSight(_origin, _head, this.colliders);
        }
        if (!bot.tagHasLos) {
          if (this.uavActive && dist <= 46) {
            uavReveal = true;
          } else {
            el.classList.remove('is-visible', 'is-uav');
            continue;
          }
        }
      }
      const px = (_proj.x * 0.5 + 0.5) * w;
      const py = (-_proj.y * 0.5 + 0.5) * h;
      const tx = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -100%)`;
      if (bot.lastTagTx !== tx) {
        bot.lastTagTx = tx;
        el.style.transform = tx;
      }
      el.classList.add('is-visible');
      el.classList.toggle('is-uav', uavReveal);
      el.classList.toggle('is-hit', bot.tagHit > 0);
      el.classList.toggle('is-low', bot.hp <= 32);
    }
  }

  update(dt) {
    this.time += dt;
    const diff = this.diff;
    const colliders = this.colliders;
    const player = this.ctx.getPlayer();

    for (const bot of this.bots) {
      bot.tagHit = Math.max(0, bot.tagHit - dt);
      bot.flinch = Math.max(0, bot.flinch - dt * 5.2);

      if (!this.active) {
        // Idle breathing in the menu backdrop
        bot.model.upper.position.y = 1.0 + Math.sin(this.time * 1.4 + bot.seed) * 0.005;
        bot.model.group.position.copy(bot.pos);
        bot.model.group.rotation.y = bot.yaw + Math.sin(this.time * 0.25 + bot.seed) * 0.035;
        bot.model.flash.visible = false;
        if (bot.model.glint) bot.model.glint.visible = false;
        continue;
      }

      if (!bot.alive) {
        bot.deathT += dt;
        const k = clamp(bot.deathT / 0.48, 0, 1);
        const ease = 1 - Math.pow(1 - k, 3);
        bot.model.body.rotation.x = -bot.deathDir * ease * 1.45;
        bot.model.body.rotation.z = bot.deathDir * ease * 0.1;
        bot.model.body.position.y = ease * 0.14;
        bot.model.upper.position.y = 1.0;
        bot.respawnTimer -= dt;
        if (bot.respawnTimer <= 0) this.respawnBot(bot);
        continue;
      }

      const ws = bot.wStats;
      bot.spawnShield = Math.max(0, bot.spawnShield - dt);
      bot.stateTime += dt;
      bot.recoil = Math.max(0, bot.recoil - dt * 9.5);
      bot.evadeTimer = Math.max(0, bot.evadeTimer - dt);
      bot.alertTimer = Math.max(0, bot.alertTimer - dt);
      bot.alertRepathTimer = Math.max(0, bot.alertRepathTimer - dt);
      if (bot.flashTimer > 0) {
        bot.flashTimer -= dt;
        if (bot.flashTimer <= 0) bot.model.flash.visible = false;
      }
      // Sniper scope glint: blinks only while the marksman holds a bead on a visible target.
      if (bot.model.glint) {
        const glinting = bot.targetVisible && !!bot.target && bot.reactionTimer <= 0.35 && bot.state === 'engage';
        if (glinting) {
          bot.glintPhase = (bot.glintPhase || 0) + dt * 7.5;
          bot.model.glint.visible = true;
          bot.model.glint.material.opacity = 0.55 + 0.35 * Math.sin(bot.glintPhase);
          const gs = 0.5 + 0.12 * Math.sin(bot.glintPhase * 0.5);
          bot.model.glint.scale.set(gs, gs, 1);
        } else if (bot.model.glint.visible) {
          bot.model.glint.visible = false;
        }
      }

      // Target validation + periodic perception
      if (bot.target && (!isAlive(bot.target) || !this.isEnemy(bot.combatant, bot.target))) {
        bot.target = null;
        bot.targetVisible = false;
        bot.burstLeft = 0;
        if (bot.state === 'engage') bot.state = 'patrol';
      }
      bot.thinkTimer -= dt;
      if (bot.thinkTimer <= 0) this._think(bot);

      let desiredVx = 0;
      let desiredVz = 0;
      let desiredSpeed = 0;
      let faceX = null;
      let faceZ = null;
      let targetDist = Infinity;

      if (bot.target && isAlive(bot.target)) {
        getAim(bot.target, _aim);
        const dx = _aim.x - bot.pos.x;
        const dz = _aim.z - bot.pos.z;
        const dist = Math.hypot(dx, dz);
        targetDist = dist;
        faceX = dx;
        faceZ = dz;
        bot.state = 'engage';

        // Path around cover if we got stuck while chasing a visible target
        if (bot.forceNav > 0) {
          bot.forceNav -= dt;
          bot.repathTimer -= dt;
          if (bot.repathTimer <= 0) this._setPathTo(bot, _aim.x, _aim.z);
          if (this._followPath(bot, ws.speed * 0.95, dt)) {
            desiredVx = _move.x;
            desiredVz = _move.y;
            desiredSpeed = Math.hypot(desiredVx, desiredVz);
            faceX = desiredVx;
            faceZ = desiredVz;
          }
        }
        if (bot.forceNav <= 0) {
          if (!bot.targetVisible) {
            // Lost line of sight: push toward the last seen position using the nav grid
            bot.repathTimer -= dt;
            if (bot.path.length === 0 || bot.repathTimer <= 0) this._setPathTo(bot, bot.lastSeen.x, bot.lastSeen.z);
            if (this._followPath(bot, ws.speed * 0.94, dt)) {
              desiredVx = _move.x;
              desiredVz = _move.y;
            } else {
              desiredVx = (dx / Math.max(dist, 0.01)) * ws.speed * 0.7;
              desiredVz = (dz / Math.max(dist, 0.01)) * ws.speed * 0.7;
            }
            if (bot.evadeTimer > 0) {
              const nx = dx / Math.max(dist, 0.01);
              const nz = dz / Math.max(dist, 0.01);
              desiredVx += -nz * bot.strafeDir * ws.speed * 0.45;
              desiredVz += nx * bot.strafeDir * ws.speed * 0.45;
            }
            desiredSpeed = Math.hypot(desiredVx, desiredVz);
            if (Math.hypot(bot.lastSeen.x - bot.pos.x, bot.lastSeen.z - bot.pos.z) < 1.3) {
              bot.target = null;
              bot.state = 'patrol';
              bot.path = [];
            }
          } else {
            // Visible target: weapon-tuned spacing, evasive strafe, and low-HP cover bias
            const nx = dx / Math.max(dist, 0.01);
            const nz = dz / Math.max(dist, 0.01);
            const lowHp = bot.hp < LOW_HP_THRESHOLD;
            bot.strafeTimer -= dt;
            if (bot.strafeTimer <= 0) {
              bot.strafeDir = Math.random() < 0.5 ? -1 : 1;
              bot.strafeTimer = lowHp ? rand(0.4, 0.95) : rand(0.55, 1.45);
            }
            let fwd = Math.sin(this.time * 0.7 + bot.seed) * 0.32;
            if (dist > ws.idealMax) fwd = 1;
            else if (dist < ws.idealMin) fwd = -0.9;
            if (lowHp && dist <= ws.range * 0.92) {
              fwd = Math.min(fwd, 0.22) - 0.18;
            }
            let strafe = bot.strafeDir * (bot.reactionTimer > 0 ? 0.78 : 1.0);
            if (lowHp) strafe *= 1.24;
            if (bot.evadeTimer > 0) strafe = bot.strafeDir * 1.42;

            // Right vector in XZ with Y up: forward (nx, nz) => right (-nz, nx)
            const rx = -nz;
            const rz = nx;
            let dirX = nx * fwd + rx * strafe;
            let dirZ = nz * fwd + rz * strafe;

            if (lowHp) {
              bot.coverCheckTimer -= dt;
              if (bot.coverCheckTimer <= 0) {
                bot.coverCheckTimer = 0.38;
                this._findNearbyCover(bot, _aim);
              }
              if (bot.hasCoverBias) {
                const cdx = bot.coverPos.x - bot.pos.x;
                const cdz = bot.coverPos.z - bot.pos.z;
                const cd = Math.hypot(cdx, cdz);
                if (cd > 0.75) {
                  const dLen = Math.hypot(dirX, dirZ) || 1;
                  dirX = (dirX / dLen) * 0.54 + (cdx / cd) * 0.46;
                  dirZ = (dirZ / dLen) * 0.54 + (cdz / cd) * 0.46;
                }
              }
            } else {
              bot.hasCoverBias = false;
            }

            const moveMag = Math.hypot(dirX, dirZ);
            const normScale = moveMag > 1.25 ? 1.25 / moveMag : 1;
            let sp = ws.speed * (dist < ws.idealMin ? 0.85 : 0.96);
            if (bot.evadeTimer > 0) sp *= 1.14;
            desiredVx = dirX * normScale * sp;
            desiredVz = dirZ * normScale * sp;
            desiredSpeed = Math.hypot(desiredVx, desiredVz);

            if (bot.reactionTimer > 0) bot.reactionTimer -= dt;
            // Fire control (weapon-tuned range, burst size, fire interval, pause)
            if (bot.reactionTimer <= 0 && bot.targetVisible && dist <= ws.range && !isShielded(bot.target)) {
              if (bot.burstLeft > 0) {
                bot.shotTimer -= dt;
                if (bot.shotTimer <= 0) {
                  bot.shotTimer = ws.interval * rand(0.94, 1.08);
                  bot.burstLeft--;
                  this._fire(bot);
                  if (bot.burstLeft === 0) bot.burstCooldown = ws.burstPause * rand(0.8, 1.22);
                }
              } else if (bot.burstCooldown > 0) {
                bot.burstCooldown -= dt;
              } else {
                bot.burstLeft = Math.floor(rand(ws.burstMin, ws.burstMax + 0.999));
                bot.shotTimer = 0;
              }
            } else {
              bot.burstLeft = 0;
            }
          }
        }
      } else if (bot.state === 'hunt') {
        bot.repathTimer -= dt;
        if (bot.path.length === 0 || bot.repathTimer <= 0) this._setPathTo(bot, bot.lastSeen.x, bot.lastSeen.z);
        if (this._followPath(bot, ws.speed * 0.92, dt)) {
          desiredVx = _move.x;
          desiredVz = _move.y;
          desiredSpeed = Math.hypot(desiredVx, desiredVz);
          faceX = desiredVx;
          faceZ = desiredVz;
        } else {
          bot.state = 'patrol';
          bot.path = [];
        }
        if (Math.hypot(bot.lastSeen.x - bot.pos.x, bot.lastSeen.z - bot.pos.z) < 1.2 || bot.stateTime > 6.5) {
          bot.state = 'patrol';
          bot.path = [];
        }
      } else {
        // Patrol from cover to cover, hold unowned Conquest flags, or investigate nearby gunfire alerts
        bot.state = 'patrol';
        let holdingObjective = false;
        if (this.gameMode === 'conquest' && bot.team && this.ctx.getObjectives) {
          const obj = this.ctx.getObjectives();
          if (obj && obj.enabled && obj.flags) {
            for (const f of obj.flags) {
              if ((f.owner !== bot.team || f.contested) && Math.hypot(f.x - bot.pos.x, f.z - bot.pos.z) < 4.0) {
                holdingObjective = true;
                faceX = Math.sin(this.time * 0.9 + bot.seed);
                faceZ = Math.cos(this.time * 0.9 + bot.seed);
                break;
              }
            }
          }
        }

        if (!holdingObjective && bot.alertTimer > 0) {
          const adx = bot.alertPos.x - bot.pos.x;
          const adz = bot.alertPos.z - bot.pos.z;
          const adist = Math.hypot(adx, adz);
          if (adist < 2.2) {
            bot.alertTimer = 0;
            bot.path = [];
          } else {
            if ((!bot.path || bot.pathIdx >= bot.path.length) && bot.alertRepathTimer <= 0) {
              this._setPathTo(bot, bot.alertPos.x, bot.alertPos.z);
              bot.alertRepathTimer = 0.75;
            }
            if (this._followPath(bot, ws.speed * 0.84, dt)) {
              desiredVx = _move.x;
              desiredVz = _move.y;
              desiredSpeed = Math.hypot(desiredVx, desiredVz);
              faceX = desiredVx;
              faceZ = desiredVz;
            } else {
              faceX = adx;
              faceZ = adz;
            }
          }
        } else if (!holdingObjective) {
          if (bot.patrolPause > 0) {
            bot.patrolPause -= dt;
          } else if (!bot.path || bot.pathIdx >= bot.path.length) {
            const p = this._pickPatrolPoint(bot);
            this._setPathTo(bot, p.x, p.z);
            bot.patrolPause = rand(0.15, 0.6);
          }
          if (this._followPath(bot, ws.speed * 0.64, dt)) {
            desiredVx = _move.x;
            desiredVz = _move.y;
            desiredSpeed = Math.hypot(desiredVx, desiredVz);
            faceX = desiredVx;
            faceZ = desiredVz;
          }
        }
      }

      // Separation from other bots so squads do not stack into one silhouette
      for (const other of this.bots) {
        if (other === bot || !other.alive) continue;
        const ox = bot.pos.x - other.pos.x;
        const oz = bot.pos.z - other.pos.z;
        const d2 = ox * ox + oz * oz;
        if (d2 < 1.35 && d2 > 1e-4) {
          const d = Math.sqrt(d2);
          const push = ((1.16 - d) / 1.16) * 2.6;
          desiredVx += (ox / d) * push;
          desiredVz += (oz / d) * push;
        }
      }

      // Avoid standing inside the player
      if (player && player.alive) {
        const ox = bot.pos.x - player.x;
        const oz = bot.pos.z - player.z;
        const d = Math.hypot(ox, oz);
        if (d < 0.95 && d > 0.001) {
          desiredVx += (ox / d) * 2.2;
          desiredVz += (oz / d) * 2.2;
        }
      }

      // Face along the path / gunfire alert when moving without a visible target, otherwise face the target
      if ((!bot.target || !bot.targetVisible) && faceX !== null) {
        const targetYaw = Math.atan2(-faceX, -faceZ);
        const diffA = wrapAngle(targetYaw - bot.yaw);
        const turnRate = bot.alertTimer > 0 ? diff.turn * 1.0 : diff.turn * 0.85;
        bot.yaw += clamp(diffA, -turnRate * dt, turnRate * dt);
      } else if (faceX !== null) {
        const targetYaw = Math.atan2(-faceX, -faceZ);
        const diffA = wrapAngle(targetYaw - bot.yaw);
        bot.yaw += clamp(diffA, -diff.turn * dt, diff.turn * dt);
        getAim(bot.target, _aim);
        const eyeY = bot.pos.y + 1.55;
        const hd = Math.max(0.5, Math.hypot(_aim.x - bot.pos.x, _aim.z - bot.pos.z));
        const targetPitch = clamp(Math.atan2(_aim.y - eyeY, hd), -0.55, 0.55);
        bot.pitch += (targetPitch - bot.pitch) * (1 - Math.exp(-dt * 8));
      } else {
        bot.pitch += (0 - bot.pitch) * (1 - Math.exp(-dt * 5));
      }
      // Slowly level the rifle while patrolling
      if (!bot.target) bot.pitch += (-0.05 - bot.pitch) * (1 - Math.exp(-dt * 3));

      // Integrate movement with collision + sliding
      const beforeX = bot.pos.x;
      const beforeZ = bot.pos.z;
      moveCircle(bot.pos, desiredVx * dt, desiredVz * dt, 0.4, colliders, 29.7);
      const movedX = bot.pos.x - beforeX;
      const movedZ = bot.pos.z - beforeZ;
      const movedDist = Math.hypot(movedX, movedZ);
      const actualSpeed = dt > 0 ? movedDist / dt : 0;
      bot.moveSpeed = actualSpeed;
      bot.walkPhase += actualSpeed * dt * 2.55;
      const targetAmp = clamp(actualSpeed / 3.4, 0, 1) * 0.62;
      bot.walkAmp += (targetAmp - bot.walkAmp) * (1 - Math.exp(-dt * 10));

      // Stuck detection and recovery
      if (desiredSpeed > 0.7 && actualSpeed < desiredSpeed * 0.32) bot.stuckTimer += dt;
      else bot.stuckTimer = Math.max(0, bot.stuckTimer - dt * 2.2);
      if (bot.stuckTimer <= 0.1) bot.stuckFlipped = false;
      if (bot.stuckTimer > 0.65 && !bot.stuckFlipped) {
        bot.strafeDir *= -1;
        bot.strafeTimer = rand(0.7, 1.3);
        bot.stuckFlipped = true;
      }
      if (bot.stuckTimer > 1.15) {
        bot.stuckTimer = 0;
        bot.stuckFlipped = false;
        bot.forceNav = 2.6;
        if (bot.target) {
          getAim(bot.target, _aim);
          this._setPathTo(bot, _aim.x, _aim.z);
        } else if (bot.alertTimer > 0) {
          this._setPathTo(bot, bot.alertPos.x, bot.alertPos.z);
        } else {
          const p = this._pickPatrolPoint(bot);
          this._setPathTo(bot, p.x, p.z);
        }
      }

      // Animation
      const phase = bot.walkPhase;
      const amp = bot.walkAmp;
      const legL = bot.model.legs[0];
      const legR = bot.model.legs[1];
      const s = Math.sin(phase);
      legL.hip.rotation.x = s * amp;
      legR.hip.rotation.x = -s * amp;
      legL.knee.rotation.x = Math.max(0, -Math.sin(phase - 0.5)) * amp * 1.05;
      legR.knee.rotation.x = Math.max(0, Math.sin(phase - 0.5)) * amp * 1.05;
      bot.model.upper.position.y = 1.0 + Math.abs(Math.sin(phase)) * 0.028 * amp + Math.sin(this.time * 1.8 + bot.seed) * 0.004;
      bot.model.upper.rotation.z = Math.sin(phase) * 0.025 * amp;
      bot.model.head.rotation.y = bot.target ? 0 : Math.sin(this.time * 0.5 + bot.seed) * 0.22;
      this._applyTransform(bot);
    }

    this._updateTags(dt);
  }
}
