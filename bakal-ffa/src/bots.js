import * as THREE from 'three';
import { createBotModel } from './bots/model.js';
import { NavGrid } from './bots/nav.js';
import { moveCircle, hasLineOfSight } from './physics.js';

export const BOT_DEFS = [
  { id: 'talon', name: 'TALON', color: '#ff6b4a', hex: 0xff6b4a },
  { id: 'kalaw', name: 'KALAW', color: '#49c6e5', hex: 0x49c6e5 },
  { id: 'reaper', name: 'REAPER', color: '#b28dff', hex: 0xb28dff },
  { id: 'bagani', name: 'BAGANI', color: '#f2c94c', hex: 0xf2c94c },
  { id: 'saber', name: 'SABER', color: '#6ee7a8', hex: 0x6ee7a8 },
  { id: 'diablo', name: 'DIABLO', color: '#ff5d8f', hex: 0xff5d8f },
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

export class BotManager {
  constructor(ctx) {
    this.ctx = ctx;
    this.colliders = ctx.world.colliders;
    this.nav = new NavGrid(this.colliders);
    this.time = 0;
    this.active = false;
    this.tagsEnabled = false;
    this.difficultyKey = 'regular';
    this.diff = DIFFICULTY.regular;
    this.bots = [];
    this.spawnCursor = 0;
    this.vpW = window.innerWidth;
    this.vpH = window.innerHeight;
    this._onResize = () => {
      this.vpW = window.innerWidth;
      this.vpH = window.innerHeight;
    };
    window.addEventListener('resize', this._onResize);

    BOT_DEFS.forEach((def, i) => {
      const model = createBotModel(def, i, ctx.textures);
      ctx.scene.add(model.group);
      const tagEl = document.createElement('div');
      tagEl.className = 'bot-tag';
      tagEl.style.setProperty('--bot-color', def.color);
      tagEl.innerHTML = `<div class="bot-tag-name"><i class="bot-tag-dot"></i><span>${def.name}</span></div><div class="bot-tag-bar"><div class="bot-tag-fill"></div></div>`;
      ctx.tagsEl.appendChild(tagEl);
      const bot = {
        def, index: i, model, tagEl, tagFill: tagEl.querySelector('.bot-tag-fill'),
        combatant: { kind: 'bot', bot: null, name: def.name, color: def.color, hex: def.hex },
        pos: new THREE.Vector3(), yaw: 0, pitch: 0, hp: 100, alive: true, spawnShield: 0,
        respawnTimer: 0, kills: 0, deaths: 0, state: 'idle', target: null, targetVisible: false,
        lastSeen: new THREE.Vector3(), lastSeenTime: -99, lastAttacker: null, lastAttackedTime: -99,
        thinkTimer: rand(0.05, 0.3), reactionTimer: 0, burstLeft: 0, shotTimer: 0, burstCooldown: rand(0.2, 0.9),
        path: [], pathIdx: 0, repathTimer: 0, forceNav: 0, strafeDir: Math.random() < 0.5 ? -1 : 1, strafeTimer: 0,
        walkPhase: rand(0, 6), walkAmp: 0, moveSpeed: 0, lastPos: new THREE.Vector3(),
        stuckTimer: 0, stuckFlipped: false, flinch: 0, tagLosTimer: rand(0, 0.06), tagHasLos: false, lastTagTx: '',
        deathT: 0, deathDir: Math.random() < 0.5 ? -1 : 1, tagHit: 0, flashTimer: 0,
        recoil: 0, seed: rand(0, 20), patrolPause: 0, stateTime: 0,
      };
      bot.combatant.bot = bot;
      this.bots.push(bot);
    });

    this.resetMatch();
    this.setActive(false);
  }

  setDifficulty(key) {
    if (DIFFICULTY[key]) {
      this.difficultyKey = key;
      this.diff = DIFFICULTY[key];
    }
  }

  setActive(active) {
    this.active = active;
    this.tagsEnabled = active;
    if (!active) {
      for (const bot of this.bots) {
        bot.target = null;
        bot.burstLeft = 0;
        bot.path = [];
        bot.model.flash.visible = false;
        bot.tagEl.classList.remove('is-visible');
      }
    }
  }

  setTagsVisible(v) {
    this.tagsEnabled = v;
    if (!v) for (const bot of this.bots) bot.tagEl.classList.remove('is-visible');
  }

  resetMatch() {
    const player = this.ctx.getPlayer();
    const used = new Set();
    this.bots.forEach((bot, i) => {
      bot.kills = 0;
      bot.deaths = 0;
      bot.hp = 100;
      bot.alive = true;
      bot.state = 'patrol';
      bot.target = null;
      bot.lastAttacker = null;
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
      bot.lastSeenTime = -99;
      bot.model.body.rotation.set(0, 0, 0);
      bot.model.body.position.set(0, 0, 0);
      bot.model.upper.rotation.set(0, 0, 0);
      bot.model.group.visible = true;
      bot.tagEl.classList.remove('is-visible', 'is-hit', 'is-low');
      // Spread the squad across spawn points that are not right beside the player
      const pts = this.ctx.world.spawnPoints;
      let best = pts[(i * 2 + 3) % pts.length];
      let bestScore = -Infinity;
      for (let k = 0; k < pts.length; k++) {
        const p = pts[(k + i * 3) % pts.length];
        let minD = Math.hypot(p.x - player.x, p.z - player.z);
        for (const other of this.bots) {
          if (other === bot || !other.alive) continue;
          if (used.has(other)) minD = Math.min(minD, Math.hypot(p.x - other.pos.x, p.z - other.pos.z));
        }
        if (used.has(p)) minD -= 12;
        const score = minD + Math.random() * 2;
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
      const score = Math.min(minD, 22) + Math.random() * 5;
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
    bot.tagFill.style.width = '100%';
    bot.tagEl.classList.remove('is-hit', 'is-low');
    this._applyTransform(bot);
    if (this.ctx.onBotRespawn) this.ctx.onBotRespawn(bot);
  }

  /**
   * Apply damage from any source. Returns { hit, killed, hp }.
   * attacker is a combatant ({ kind: 'player' }) or { kind: 'bot', bot }.
   */
  damageBot(bot, amount, attacker = null, { headshot = false, hitDir = null, weaponName = null } = {}) {
    if (!bot.alive) return { hit: false, killed: false, hp: 0 };
    if (bot.spawnShield > 0) return { hit: false, killed: false, hp: bot.hp, shielded: true };
    bot.hp = Math.max(0, bot.hp - amount);
    bot.tagHit = 0.2;
    bot.flinch = Math.min(1.2, bot.flinch + (headshot ? 1.0 : 0.55));
    bot.tagFill.style.width = `${Math.max(0, bot.hp)}%`;
    bot.tagEl.classList.toggle('is-low', bot.hp <= 32);
    if (attacker && isAlive(attacker) && attacker !== bot.combatant) {
      bot.lastAttacker = attacker;
      bot.lastAttackedTime = this.time;
      getAim(attacker, _aim);
      bot.lastSeen.copy(_aim);
      bot.lastSeenTime = this.time;
      if (bot.hp > 0) {
        bot.target = attacker;
        bot.targetVisible = true;
        bot.reactionTimer = Math.min(bot.reactionTimer > 0 ? bot.reactionTimer : 99, this.diff.reaction * 0.62);
        if (bot.state === 'patrol' || bot.state === 'hunt') bot.state = 'engage';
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
      bot.burstLeft = 0;
      bot.path = [];
      bot.flashTimer = 0;
      bot.model.flash.visible = false;
      bot.tagEl.classList.remove('is-visible', 'is-hit');
      if (this.ctx.onBotDeath) this.ctx.onBotDeath(bot, attacker, { headshot, weaponName });
      return { hit: true, killed: true, hp: 0 };
    }
    return { hit: true, killed: false, hp: bot.hp };
  }

  _think(bot) {
    const diff = this.diff;
    bot.thinkTimer = rand(0.2, 0.34) * (diff.key === 'veteran' ? 0.8 : diff.key === 'rookie' ? 1.15 : 1);
    _eye.set(bot.pos.x, bot.pos.y + 1.55, bot.pos.z);
    const player = this.ctx.getPlayer();
    const candidates = [];
    if (player && player.alive && player.spawnShield <= 0) candidates.push(player);
    for (const other of this.bots) {
      if (other !== bot && other.alive && other.spawnShield <= 0) candidates.push(other.combatant);
    }
    if (candidates.length === 0) {
      bot.targetVisible = false;
      return;
    }

    let best = null;
    let bestScore = Infinity;
    let bestAim = null;
    const recent = bot.lastAttacker && isAlive(bot.lastAttacker) && this.time - bot.lastAttackedTime < 4.5 ? bot.lastAttacker : null;

    for (const cand of candidates) {
      getAim(cand, _aim);
      const dx = _aim.x - _eye.x;
      const dy = _aim.y - _eye.y;
      const dz = _aim.z - _eye.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > 44) continue;
      if (!hasLineOfSight(_eye, _aim, this.colliders)) continue;
      let score = dist * 0.55 + Math.random() * 3.5;
      if (bot.target === cand) score -= 5.5;
      if (recent === cand) score -= 11;
      if (cand.kind === 'player') score -= 2.2; // a little heat on the human keeps the yard lively
      if (score < bestScore) {
        bestScore = score;
        best = cand;
        bestAim = _aim.clone();
      }
    }

    if (best) {
      if (bot.target !== best) {
        bot.target = best;
        bot.reactionTimer = diff.reaction * rand(0.82, 1.18);
        bot.burstLeft = 0;
        bot.burstCooldown = rand(0.05, 0.25);
        if (bot.state === 'patrol' || bot.state === 'hunt') bot.state = 'engage';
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

  /** Patrol target: often drift toward the sound of other fighters so the yard stays busy. */
  _pickPatrolPoint(bot) {
    const pool = [];
    const player = this.ctx.getPlayer();
    if (player && player.alive) pool.push({ x: player.x, z: player.z });
    for (const other of this.bots) {
      if (other !== bot && other.alive) pool.push({ x: other.pos.x, z: other.pos.z });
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
    const diff = this.diff;
    const target = bot.target;
    if (!target || !isAlive(target)) return;
    const model = bot.model;
    model.group.updateMatrixWorld(true);
    model.muzzle.getWorldPosition(_origin);
    getAim(target, _aim);
    // Aim a touch high on occasion to keep headshots possible
    if (Math.random() < 0.12) _aim.y += 0.24;
    _dir.subVectors(_aim, _origin).normalize();
    _right.crossVectors(_dir, WORLD_UP);
    if (_right.lengthSq() < 1e-5) _right.set(1, 0, 0);
    _right.normalize();
    _up.crossVectors(_right, _dir).normalize();
    const spread = diff.spread * (bot.targetVisible ? 1 : 1.6) * (bot.moveSpeed > 1.5 ? 1.16 : 1);
    const ang = rand(0, Math.PI * 2);
    const radius = Math.sqrt(Math.random()) * Math.tan(spread);
    _dir.addScaledVector(_right, Math.cos(ang) * radius).addScaledVector(_up, Math.sin(ang) * radius).normalize();

    model.flash.visible = true;
    const fs = rand(0.8, 1.25);
    model.flash.scale.set(0.46 * fs, 0.46 * fs, 1);
    model.flash.material.rotation = Math.random() * Math.PI * 2;
    bot.flashTimer = 0.055;
    bot.recoil = Math.min(1.4, bot.recoil + 1);

    if (this.ctx.onBotFire) this.ctx.onBotFire(bot, _origin, _dir, diff.damage, target);
  }

  _updateTags(dt = 0.016) {
    if (!this.tagsEnabled) {
      for (const bot of this.bots) bot.tagEl.classList.remove('is-visible');
      return;
    }
    const cam = this.ctx.camera;
    const w = this.vpW;
    const h = this.vpH;
    cam.getWorldPosition(_origin);
    for (const bot of this.bots) {
      const el = bot.tagEl;
      if (!bot.alive) {
        el.classList.remove('is-visible');
        continue;
      }
      _head.set(bot.pos.x, bot.pos.y + 2.03, bot.pos.z);
      const dist = _origin.distanceTo(_head);
      if (dist > 46) {
        el.classList.remove('is-visible');
        continue;
      }
      _proj.copy(_head).project(cam);
      if (_proj.z < -1 || _proj.z > 1 || Math.abs(_proj.x) > 1.08 || Math.abs(_proj.y) > 1.08) {
        el.classList.remove('is-visible');
        continue;
      }
      bot.tagLosTimer -= dt;
      if (bot.tagLosTimer <= 0) {
        bot.tagLosTimer = 0.06;
        bot.tagHasLos = hasLineOfSight(_origin, _head, this.colliders);
      }
      if (!bot.tagHasLos) {
        el.classList.remove('is-visible');
        continue;
      }
      const px = (_proj.x * 0.5 + 0.5) * w;
      const py = (-_proj.y * 0.5 + 0.5) * h;
      const tx = `translate3d(${px.toFixed(1)}px, ${py.toFixed(1)}px, 0) translate(-50%, -100%)`;
      if (bot.lastTagTx !== tx) {
        bot.lastTagTx = tx;
        el.style.transform = tx;
      }
      el.classList.add('is-visible');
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

      bot.spawnShield = Math.max(0, bot.spawnShield - dt);
      bot.stateTime += dt;
      bot.recoil = Math.max(0, bot.recoil - dt * 9.5);
      if (bot.flashTimer > 0) {
        bot.flashTimer -= dt;
        if (bot.flashTimer <= 0) bot.model.flash.visible = false;
      }

      // Target validation + periodic perception
      if (bot.target && !isAlive(bot.target)) {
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
          if (this._followPath(bot, diff.speed * 0.95, dt)) {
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
            if (this._followPath(bot, diff.speed * 0.94, dt)) {
              desiredVx = _move.x;
              desiredVz = _move.y;
            } else {
              desiredVx = (dx / Math.max(dist, 0.01)) * diff.speed * 0.7;
              desiredVz = (dz / Math.max(dist, 0.01)) * diff.speed * 0.7;
            }
            desiredSpeed = Math.hypot(desiredVx, desiredVz);
            if (Math.hypot(bot.lastSeen.x - bot.pos.x, bot.lastSeen.z - bot.pos.z) < 1.3) {
              bot.target = null;
              bot.state = 'patrol';
              bot.path = [];
            }
          } else {
            // Visible target: close distance, hold mid-range, strafe constantly
            const nx = dx / Math.max(dist, 0.01);
            const nz = dz / Math.max(dist, 0.01);
            bot.strafeTimer -= dt;
            if (bot.strafeTimer <= 0) {
              bot.strafeDir = Math.random() < 0.5 ? -1 : 1;
              bot.strafeTimer = rand(0.55, 1.45);
            }
            let fwd = Math.sin(this.time * 0.7 + bot.seed) * 0.32;
            if (dist > 17) fwd = 1;
            else if (dist < 6.5) fwd = -0.9;
            const strafe = bot.strafeDir * (bot.reactionTimer > 0 ? 0.75 : 1);
            // right vector of (nx,nz) is (-nz, nx)? For forward (nx,nz), right = (-nz, nx) in XZ with Y up? Check: forward -Z => (0,-1); right should +X=(1,0): (-nz,nx)=(1,0). Correct.
            const rx = -nz;
            const rz = nx;
            const sp = diff.speed * (dist < 7 ? 0.82 : 0.96);
            desiredVx = (nx * fwd + rx * strafe) * sp;
            desiredVz = (nz * fwd + rz * strafe) * sp;
            desiredSpeed = Math.hypot(desiredVx, desiredVz);
            if (bot.reactionTimer > 0) bot.reactionTimer -= dt;
            // Fire control
            if (bot.reactionTimer <= 0 && bot.targetVisible && dist <= diff.range && !isShielded(bot.target)) {
              if (bot.burstLeft > 0) {
                bot.shotTimer -= dt;
                if (bot.shotTimer <= 0) {
                  bot.shotTimer = diff.interval * rand(0.94, 1.08);
                  bot.burstLeft--;
                  this._fire(bot);
                  if (bot.burstLeft === 0) bot.burstCooldown = diff.burstPause * rand(0.78, 1.25);
                }
              } else if (bot.burstCooldown > 0) {
                bot.burstCooldown -= dt;
              } else {
                bot.burstLeft = Math.floor(rand(diff.burstMin, diff.burstMax + 0.999));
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
        if (this._followPath(bot, diff.speed * 0.92, dt)) {
          desiredVx = _move.x;
          desiredVz = _move.y;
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
        // Patrol from cover to cover
        bot.state = 'patrol';
        if (bot.patrolPause > 0) {
          bot.patrolPause -= dt;
        } else if (!bot.path || bot.pathIdx >= bot.path.length) {
          const p = this._pickPatrolPoint(bot);
          this._setPathTo(bot, p.x, p.z);
          bot.patrolPause = rand(0.15, 0.6);
        }
        if (this._followPath(bot, diff.speed * 0.64, dt)) {
          desiredVx = _move.x;
          desiredVz = _move.y;
          faceX = desiredVx;
          faceZ = desiredVz;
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

      // Face along the path when moving without a visible target, otherwise face the target
      if ((!bot.target || !bot.targetVisible) && faceX !== null) {
        const targetYaw = Math.atan2(-faceX, -faceZ);
        const diffA = wrapAngle(targetYaw - bot.yaw);
        bot.yaw += clamp(diffA, -diff.turn * 0.85 * dt, diff.turn * 0.85 * dt);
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
