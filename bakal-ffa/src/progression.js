/* ---------------------------------------------------------------------------
   BAKAL Persistent Progression & Mastery Engine (`bakal-progression-v1`).
   Pure deterministic JavaScript — zero Three.js and zero DOM dependencies.
   --------------------------------------------------------------------------- */

const STORAGE_KEY = 'bakal-progression-v1';
const COMBO_WINDOW = 6.0;
const BASE_KILL_XP = 100;
const HIGH_GROUND_MIN_Y = 2.0; // Catwalk deck sits at 2.66m; ground jump apex is ~1.28m
const LONGSHOT_MIN_DIST = 26.0;
const POINT_BLANK_MAX_DIST = 5.5;

export const GUN_GAME_LADDER = Object.freeze(['akm', 'm416', 'mp5', 'shotgun', 'sniper']);
export const GUN_GAME_KILLS_PER_TIER = 2;

export const RANKS = Object.freeze([
  Object.freeze({ level: 1, title: 'RECRUIT', minXp: 0, badge: 'I' }),
  Object.freeze({ level: 2, title: 'OPERATIVE', minXp: 400, badge: 'II' }),
  Object.freeze({ level: 3, title: 'SCRAPPER', minXp: 900, badge: 'III' }),
  Object.freeze({ level: 4, title: 'ENFORCER', minXp: 1550, badge: 'IV' }),
  Object.freeze({ level: 5, title: 'STRIKER', minXp: 2350, badge: 'V' }),
  Object.freeze({ level: 6, title: 'FORGEHAND', minXp: 3300, badge: 'VI' }),
  Object.freeze({ level: 7, title: 'BREACHER', minXp: 4450, badge: 'VII' }),
  Object.freeze({ level: 8, title: 'VANGUARD', minXp: 5800, badge: 'VIII' }),
  Object.freeze({ level: 9, title: 'IRONCLAD', minXp: 7350, badge: 'IX' }),
  Object.freeze({ level: 10, title: 'ANVIL GUARD', minXp: 9100, badge: 'X' }),
  Object.freeze({ level: 11, title: 'SLAGHUNTER', minXp: 11050, badge: 'XI' }),
  Object.freeze({ level: 12, title: 'CRUCIBLE', minXp: 13200, badge: 'XII' }),
  Object.freeze({ level: 13, title: 'STEELWRAITH', minXp: 15550, badge: 'XIII' }),
  Object.freeze({ level: 14, title: 'WARSMITH', minXp: 18100, badge: 'XIV' }),
  Object.freeze({ level: 15, title: 'COMMANDER', minXp: 20850, badge: 'XV' }),
  Object.freeze({ level: 16, title: 'FOUNDRY LORD', minXp: 23800, badge: 'XVI' }),
  Object.freeze({ level: 17, title: 'OBSIDIAN ACE', minXp: 27000, badge: 'XVII' }),
  Object.freeze({ level: 18, title: 'BAKAL MARSHAL', minXp: 30450, badge: 'XVIII' }),
  Object.freeze({ level: 19, title: 'HIGH PANDAY', minXp: 34150, badge: 'XIX' }),
  Object.freeze({ level: 20, title: 'PANDAY PRIME', minXp: 38000, badge: 'XX' }),
]);

export const MEDALS = Object.freeze({
  first_blood: Object.freeze({ id: 'first_blood', name: 'FIRST BLOOD', desc: 'First elimination of the match', xp: 75, tone: 'gold' }),
  headhunter: Object.freeze({ id: 'headhunter', name: 'HEADHUNTER', desc: 'Precision headshot kill', xp: 40, tone: 'amber' }),
  longshot: Object.freeze({ id: 'longshot', name: 'LONGSHOT', desc: 'Elimination from 26m+', xp: 60, tone: 'amber' }),
  point_blank: Object.freeze({ id: 'point_blank', name: 'POINT BLANK', desc: 'Close-quarters kill under 5.5m', xp: 50, tone: 'amber' }),
  slide_kill: Object.freeze({ id: 'slide_kill', name: 'SLIDE KILL', desc: 'Elimination during tactical slide', xp: 75, tone: 'gold' }),
  airborne: Object.freeze({ id: 'airborne', name: 'AIRBORNE', desc: 'Mid-air elimination', xp: 75, tone: 'gold' }),
  high_ground: Object.freeze({ id: 'high_ground', name: 'HIGH GROUND', desc: 'Catwalk elevation kill', xp: 50, tone: 'blue' }),
  vengeance: Object.freeze({ id: 'vengeance', name: 'VENGEANCE', desc: 'Eliminated your Nemesis', xp: 100, tone: 'danger' }),
  kingslayer: Object.freeze({ id: 'kingslayer', name: 'KINGSLAYER', desc: 'Took down the match leader', xp: 85, tone: 'gold' }),
  buzzkill: Object.freeze({ id: 'buzzkill', name: 'BUZZKILL', desc: 'Ended a 3+ enemy streak', xp: 75, tone: 'danger' }),
  pyromaniac: Object.freeze({ id: 'pyromaniac', name: 'PYROMANIAC', desc: 'Fuel barrel chain kill', xp: 75, tone: 'danger' }),
  demolition: Object.freeze({ id: 'demolition', name: 'DEMOLITION', desc: 'M67 frag grenade kill', xp: 65, tone: 'amber' }),
  double_kill: Object.freeze({ id: 'double_kill', name: 'DOUBLE KILL', desc: '2 rapid eliminations', xp: 50, tone: 'amber' }),
  triple_kill: Object.freeze({ id: 'triple_kill', name: 'TRIPLE KILL', desc: '3 rapid eliminations', xp: 100, tone: 'gold' }),
  mega_kill: Object.freeze({ id: 'mega_kill', name: 'MEGA KILL', desc: '4+ rapid eliminations', xp: 150, tone: 'gold' }),
  unstoppable: Object.freeze({ id: 'unstoppable', name: 'UNSTOPPABLE', desc: '5+ elimination streak', xp: 125, tone: 'gold' }),
  barrage_kill: Object.freeze({ id: 'barrage_kill', name: 'ARTILLERY STRIKE', desc: 'Foundry Barrage elimination', xp: 90, tone: 'danger' }),
});

export const WEAPON_FINISHES = Object.freeze([
  Object.freeze({ id: 'factory', label: 'STD', name: 'FACTORY ISSUE', level: 1, reqKills: 0, swatch: '#5f6874' }),
  Object.freeze({ id: 'cobalt', label: 'CBL', name: 'COBALT STEEL', level: 2, reqKills: 5, swatch: '#3d7ab8' }),
  Object.freeze({ id: 'crimson', label: 'CRM', name: 'CRIMSON FORGE', level: 3, reqKills: 15, swatch: '#c43e2b' }),
  Object.freeze({ id: 'gold', label: 'GLD', name: 'GOLD BAKAL', level: 4, reqKills: 30, swatch: '#e5b842' }),
  Object.freeze({ id: 'obsidian', label: 'OBS', name: 'OBSIDIAN CHROME', level: 5, reqKills: 50, swatch: '#1c2028' }),
]);

export const STREAK_REWARDS = Object.freeze([
  Object.freeze({ kills: 3, id: 'uav', name: 'RADAR PULSE', auto: true, duration: 12 }),
  Object.freeze({ kills: 5, id: 'overdrive', name: 'OVERDRIVE STIM', auto: false, duration: 10 }),
  Object.freeze({ kills: 7, id: 'barrage', name: 'FOUNDRY BARRAGE', auto: false, duration: 3.2 }),
]);

const FINISH_BY_ID = Object.fromEntries(WEAPON_FINISHES.map((f) => [f.id, f]));

const EVENT_XP = Object.freeze({
  capture: 150,
  assist: 35,
  spot: 15,
  barrel: 0,
  smoke: 0,
});

const CONTRACT_POOL = Object.freeze([
  Object.freeze({ id: 'kills_6', type: 'kills', label: '6 ELIMINATIONS', target: 6, rewardXp: 180, modes: ['ffa', 'conquest', 'gungame'] }),
  Object.freeze({ id: 'headshots_3', type: 'headshots', label: '3 HEADSHOT KILLS', target: 3, rewardXp: 210, modes: ['ffa', 'conquest', 'gungame'] }),
  Object.freeze({ id: 'streak_3_1', type: 'streak_3', label: '3-KILL STREAK', target: 1, rewardXp: 200, modes: ['ffa', 'conquest', 'gungame'] }),
  Object.freeze({ id: 'style_2', type: 'style_kills', label: '2 STYLE KILLS', target: 2, rewardXp: 220, modes: ['ffa', 'conquest', 'gungame'] }),
  Object.freeze({ id: 'weapon_akm_4', type: 'weapon_kills', weaponId: 'akm', label: '4 KALASAG-47 KILLS', target: 4, rewardXp: 190, modes: ['ffa', 'conquest'] }),
  Object.freeze({ id: 'explosive_2', type: 'explosive_kills', label: '2 EXPLOSIVE KILLS', target: 2, rewardXp: 220, modes: ['ffa', 'conquest', 'gungame'] }),
  Object.freeze({ id: 'weapon_m416_4', type: 'weapon_kills', weaponId: 'm416', label: '4 TALIM-416 KILLS', target: 4, rewardXp: 190, modes: ['ffa', 'conquest'] }),
  Object.freeze({ id: 'kills_10', type: 'kills', label: '10 ELIMINATIONS', target: 10, rewardXp: 260, modes: ['ffa', 'conquest', 'gungame'] }),
  Object.freeze({ id: 'weapon_mp5_4', type: 'weapon_kills', weaponId: 'mp5', label: '4 KIDLAT-9 KILLS', target: 4, rewardXp: 190, modes: ['ffa', 'conquest'] }),
  Object.freeze({ id: 'barrel_2', type: 'barrel', label: 'DETONATE 2 BARRELS', target: 2, rewardXp: 160, modes: ['ffa', 'conquest', 'gungame'] }),
  Object.freeze({ id: 'weapon_shotgun_3', type: 'weapon_kills', weaponId: 'shotgun', label: '3 BAGYO-12 KILLS', target: 3, rewardXp: 200, modes: ['ffa', 'conquest'] }),
  Object.freeze({ id: 'spot_3', type: 'spot', label: 'SPOT 3 HOSTILES', target: 3, rewardXp: 150, modes: ['ffa', 'conquest', 'gungame'] }),
  Object.freeze({ id: 'weapon_sniper_3', type: 'weapon_kills', weaponId: 'sniper', label: '3 SIBAT-308 KILLS', target: 3, rewardXp: 220, modes: ['ffa', 'conquest'] }),
  Object.freeze({ id: 'smoke_2', type: 'smoke', label: 'DEPLOY 2 SMOKES', target: 2, rewardXp: 140, modes: ['ffa', 'conquest', 'gungame'] }),
  // Mode-tailored contracts
  Object.freeze({ id: 'capture_2', type: 'capture', label: 'CAPTURE 2 ZONES', target: 2, rewardXp: 240, modes: ['conquest'], modeTailored: 'conquest' }),
  Object.freeze({ id: 'assist_3', type: 'assist', label: '3 TEAM ASSISTS', target: 3, rewardXp: 170, modes: ['conquest'], modeTailored: 'conquest' }),
  Object.freeze({ id: 'gg_weapon_akm_2', type: 'weapon_kills', weaponId: 'akm', label: '2 KALASAG-47 KILLS', target: 2, rewardXp: 150, modes: ['gungame'], modeTailored: 'gungame' }),
  Object.freeze({ id: 'gg_weapon_m416_2', type: 'weapon_kills', weaponId: 'm416', label: '2 TALIM-416 KILLS', target: 2, rewardXp: 160, modes: ['gungame'], modeTailored: 'gungame' }),
  Object.freeze({ id: 'gg_headshots_2', type: 'headshots', label: '2 HEADSHOT KILLS', target: 2, rewardXp: 180, modes: ['gungame'], modeTailored: 'gungame' }),
]);

const CONTRACT_BY_ID = Object.fromEntries(CONTRACT_POOL.map((c) => [c.id, c]));

function normalizeMode(mode) {
  if (mode === 'conquest' || mode === 'gungame' || mode === 'ffa') return mode;
  return 'ffa';
}

function nonNegInt(value, fallback = 0) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return value < 0 ? 0 : Math.floor(value);
}

function comboMultiplier(count) {
  if (count >= 5) return 3.0;
  if (count === 4) return 2.5;
  if (count === 3) return 2.0;
  if (count === 2) return 1.5;
  return 1.0;
}

function instantiateContract(tpl) {
  const obj = {
    id: tpl.id,
    type: tpl.type,
    label: tpl.label,
    target: tpl.target,
    progress: 0,
    rewardXp: tpl.rewardXp,
    completed: false,
  };
  if (tpl.weaponId) obj.weaponId = tpl.weaponId;
  return obj;
}

function cloneContract(c) {
  const out = {
    id: c.id,
    type: c.type,
    label: c.label,
    target: c.target,
    progress: c.progress,
    rewardXp: c.rewardXp,
    completed: !!c.completed,
  };
  if (c.weaponId) out.weaponId = c.weaponId;
  return out;
}

function isContractCompatible(contract, mode) {
  const tpl = CONTRACT_BY_ID[contract.id];
  if (tpl) return tpl.modes.includes(mode);
  if ((contract.type === 'capture' || contract.type === 'assist') && mode !== 'conquest') return false;
  if (contract.type === 'weapon_kills' && mode === 'gungame' && contract.target > GUN_GAME_KILLS_PER_TIER) return false;
  return true;
}

function isContractTailoredFor(contract, mode) {
  const tpl = CONTRACT_BY_ID[contract.id];
  if (mode === 'conquest') {
    return contract.type === 'capture' || contract.type === 'assist' || (tpl && tpl.modeTailored === 'conquest');
  }
  if (mode === 'gungame') {
    return (
      (tpl && tpl.modeTailored === 'gungame') ||
      contract.type === 'kills' ||
      (contract.type === 'weapon_kills' && contract.target <= GUN_GAME_KILLS_PER_TIER)
    );
  }
  return isContractCompatible(contract, 'ffa');
}

function createDefaultData() {
  const weaponKills = {};
  const selectedFinishes = {};
  for (let i = 0; i < GUN_GAME_LADDER.length; i++) {
    const wid = GUN_GAME_LADDER[i];
    weaponKills[wid] = 0;
    selectedFinishes[wid] = 'factory';
  }
  return {
    xp: 0,
    weaponKills,
    selectedFinishes,
    medalCounts: {},
    totalContractsCompleted: 0,
    contracts: [],
    contractCursor: 0,
  };
}

function sanitizeContract(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  if (typeof raw.type !== 'string' || !raw.type) return null;
  if (typeof raw.label !== 'string' || !raw.label) return null;
  const target = nonNegInt(raw.target, 0);
  if (target <= 0) return null;
  const progress = Math.min(target, nonNegInt(raw.progress, 0));
  const rewardXp = nonNegInt(raw.rewardXp, 0);
  const completed = Boolean(raw.completed) || progress >= target;
  const out = {
    id: raw.id,
    type: raw.type,
    label: raw.label,
    target,
    progress: completed ? target : progress,
    rewardXp,
    completed,
  };
  if (typeof raw.weaponId === 'string' && raw.weaponId) {
    out.weaponId = raw.weaponId;
  }
  return out;
}

function sanitizeData(raw) {
  const base = createDefaultData();
  if (!raw || typeof raw !== 'object') return base;

  base.xp = nonNegInt(raw.xp, 0);
  base.totalContractsCompleted = nonNegInt(raw.totalContractsCompleted, 0);
  base.contractCursor = nonNegInt(raw.contractCursor, 0);

  if (raw.weaponKills && typeof raw.weaponKills === 'object') {
    for (let i = 0; i < GUN_GAME_LADDER.length; i++) {
      const wid = GUN_GAME_LADDER[i];
      base.weaponKills[wid] = nonNegInt(raw.weaponKills[wid], 0);
    }
  }

  if (raw.selectedFinishes && typeof raw.selectedFinishes === 'object') {
    for (let i = 0; i < GUN_GAME_LADDER.length; i++) {
      const wid = GUN_GAME_LADDER[i];
      const fid = raw.selectedFinishes[wid];
      base.selectedFinishes[wid] = typeof fid === 'string' && FINISH_BY_ID[fid] ? fid : 'factory';
    }
  }

  if (raw.medalCounts && typeof raw.medalCounts === 'object') {
    const keys = Object.keys(raw.medalCounts);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const count = nonNegInt(raw.medalCounts[k], 0);
      if (count > 0) base.medalCounts[k] = count;
    }
  }

  if (Array.isArray(raw.contracts)) {
    for (let i = 0; i < raw.contracts.length && base.contracts.length < 3; i++) {
      const c = sanitizeContract(raw.contracts[i]);
      if (c && !base.contracts.some((existing) => existing.id === c.id)) {
        base.contracts.push(c);
      }
    }
  }

  return base;
}

export class ProgressionManager {
  constructor() {
    this.data = this._load();
    this.activeMode = 'ffa';

    // Per-match session trackers
    this.matchXp = 0;
    this.matchMedals = [];
    this.matchRankUps = [];
    this.firstBloodDone = false;
    this.comboCount = 0;
    this.comboTimer = 0;
    this.comboMult = 1;
    this.matchContractsCompleted = [];

    // Ensure 3 contracts are always populated even on initial menu load
    if (this.data.contracts.length < 3) {
      this._ensureContracts('ffa', false);
      this._save();
    }
  }

  _load() {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return createDefaultData();
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultData();
      return sanitizeData(JSON.parse(raw));
    } catch {
      return createDefaultData();
    }
  }

  _save() {
    try {
      if (typeof localStorage === 'undefined' || !localStorage) return false;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.data));
      return true;
    } catch {
      return false;
    }
  }

  _pickNextContract(candidates, existingContracts) {
    if (!candidates.length) return null;
    const usedIds = new Set(existingContracts.map((c) => c.id));
    const usedTypes = new Set(existingContracts.map((c) => c.type));
    const start = this.data.contractCursor % candidates.length;

    // Pass 1: unique id AND unique type
    for (let offset = 0; offset < candidates.length; offset++) {
      const idx = (start + offset) % candidates.length;
      const tpl = candidates[idx];
      if (!usedIds.has(tpl.id) && !usedTypes.has(tpl.type)) {
        this.data.contractCursor += offset + 1;
        return instantiateContract(tpl);
      }
    }
    // Pass 2: unique id
    for (let offset = 0; offset < candidates.length; offset++) {
      const idx = (start + offset) % candidates.length;
      const tpl = candidates[idx];
      if (!usedIds.has(tpl.id)) {
        this.data.contractCursor += offset + 1;
        return instantiateContract(tpl);
      }
    }
    return null;
  }

  _ensureContracts(mode, replaceCompleted = true) {
    const normalized = normalizeMode(mode);
    const kept = [];

    for (let i = 0; i < this.data.contracts.length && kept.length < 3; i++) {
      const c = this.data.contracts[i];
      if (replaceCompleted && c.completed) continue;
      if (!isContractCompatible(c, normalized)) continue;
      kept.push(c);
    }

    // Ensure at least 1 contract fits the active mode specifically
    const needsTailored =
      (normalized === 'conquest' || normalized === 'gungame') &&
      !kept.some((c) => isContractTailoredFor(c, normalized));

    if (needsTailored && kept.length >= 3) {
      // Replace the contract with the lowest progress fraction (preferring the last untouched slot)
      let dropIdx = kept.length - 1;
      let lowestFrac = Infinity;
      for (let i = kept.length - 1; i >= 0; i--) {
        const frac = kept[i].target > 0 ? kept[i].progress / kept[i].target : 0;
        if (frac < lowestFrac) {
          lowestFrac = frac;
          dropIdx = i;
        }
      }
      kept.splice(dropIdx, 1);
    }

    if (needsTailored && kept.length < 3) {
      const tailoredPool = CONTRACT_POOL.filter((t) => t.modeTailored === normalized);
      const picked = this._pickNextContract(tailoredPool, kept);
      if (picked) kept.push(picked);
    }

    const modePool = CONTRACT_POOL.filter(
      (t) => t.modes.includes(normalized) && (!t.modeTailored || t.modeTailored === normalized)
    );

    while (kept.length < 3) {
      const picked = this._pickNextContract(modePool, kept);
      if (!picked) break;
      kept.push(picked);
    }

    this.data.contracts = kept;
  }

  getRankInfo(xp = this.data.xp) {
    const safeXp = nonNegInt(xp, 0);
    let idx = 0;
    for (let i = RANKS.length - 1; i >= 0; i--) {
      if (safeXp >= RANKS[i].minXp) {
        idx = i;
        break;
      }
    }
    const rank = RANKS[idx];
    const isMax = idx === RANKS.length - 1;
    const prevXp = rank.minXp;
    const nextXp = isMax ? rank.minXp : RANKS[idx + 1].minXp;
    const progressFrac = isMax
      ? 1
      : Math.max(0, Math.min(1, (safeXp - prevXp) / (nextXp - prevXp)));

    return {
      level: rank.level,
      title: rank.title,
      badge: rank.badge,
      xp: safeXp,
      nextXp,
      prevXp,
      progressFrac,
      isMax,
    };
  }

  getWeaponMastery(weaponId) {
    const wid = typeof weaponId === 'string' && weaponId ? weaponId : GUN_GAME_LADDER[0];
    const kills = nonNegInt(this.data.weaponKills[wid], 0);
    const unlockedFinishes = [];
    let currentIdx = 0;

    for (let i = 0; i < WEAPON_FINISHES.length; i++) {
      const finish = WEAPON_FINISHES[i];
      if (kills >= finish.reqKills) {
        unlockedFinishes.push(finish.id);
        currentIdx = i;
      }
    }

    const currentFinish = WEAPON_FINISHES[currentIdx];
    const isMax = currentIdx === WEAPON_FINISHES.length - 1;
    const nextReqKills = isMax ? currentFinish.reqKills : WEAPON_FINISHES[currentIdx + 1].reqKills;
    const progressFrac = isMax
      ? 1
      : Math.max(0, Math.min(1, (kills - currentFinish.reqKills) / (nextReqKills - currentFinish.reqKills)));

    const savedFinish = this.data.selectedFinishes[wid];
    const finishId = typeof savedFinish === 'string' && FINISH_BY_ID[savedFinish] ? savedFinish : 'factory';

    return {
      weaponId: wid,
      kills,
      level: currentFinish.level,
      finishId,
      unlockedFinishes,
      nextReqKills,
      progressFrac,
    };
  }

  selectWeaponFinish(weaponId, finishId, force = false) {
    const isForced = typeof force === 'object' && force !== null ? Boolean(force.force) : Boolean(force);
    const mastery = this.getWeaponMastery(weaponId);

    if (typeof weaponId !== 'string' || !weaponId || !FINISH_BY_ID[finishId]) {
      return { ok: false, finishId: mastery.finishId };
    }

    if (!isForced && !mastery.unlockedFinishes.includes(finishId)) {
      return { ok: false, finishId: mastery.finishId };
    }

    this.data.selectedFinishes[weaponId] = finishId;
    this._save();
    return { ok: true, finishId };
  }

  startMatch(gameMode = 'ffa') {
    const mode = normalizeMode(gameMode);
    this.activeMode = mode;
    this.matchXp = 0;
    this.matchMedals = [];
    this.matchRankUps = [];
    this.firstBloodDone = false;
    this.comboCount = 0;
    this.comboTimer = 0;
    this.comboMult = 1;
    this.matchContractsCompleted = [];

    this._ensureContracts(mode, true);
    this._save();
    return this.getSummary();
  }

  tick(dt) {
    const step = typeof dt === 'number' && Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (this.comboTimer > 0) {
      this.comboTimer -= step;
      if (this.comboTimer <= 0) {
        this.comboTimer = 0;
        this.comboCount = 0;
        this.comboMult = 1;
      }
    }
    const comboFrac =
      this.comboTimer > 0 && this.comboCount > 0
        ? Math.max(0, Math.min(1, this.comboTimer / COMBO_WINDOW))
        : 0;
    return {
      comboCount: this.comboCount,
      comboMult: this.comboMult,
      comboFrac,
    };
  }

  resetCombo() {
    this.comboCount = 0;
    this.comboTimer = 0;
    this.comboMult = 1;
    return { comboCount: 0, comboMult: 1, comboFrac: 0 };
  }

  awardXp(amount, _reason = 'bonus') {
    const xpGained = typeof amount === 'number' && Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0;
    const prevRank = this.getRankInfo(this.data.xp);

    if (xpGained > 0) {
      this.data.xp += xpGained;
      this.matchXp += xpGained;
    }

    const rankInfo = this.getRankInfo(this.data.xp);
    const rankedUp = rankInfo.level > prevRank.level;
    let newRank = null;

    if (rankedUp) {
      for (let lvl = prevRank.level + 1; lvl <= rankInfo.level; lvl++) {
        this.matchRankUps.push({ ...RANKS[lvl - 1] });
      }
      newRank = { ...RANKS[rankInfo.level - 1] };
    }

    this._save();
    return { xpGained, rankInfo, rankedUp, newRank };
  }

  _advanceContracts(predicate) {
    const completedContracts = [];
    let contractXp = 0;

    for (let i = 0; i < this.data.contracts.length; i++) {
      const c = this.data.contracts[i];
      if (c.completed) continue;
      if (!predicate(c)) continue;

      c.progress = Math.min(c.target, c.progress + 1);
      if (c.progress >= c.target) {
        c.completed = true;
        this.data.totalContractsCompleted += 1;
        const snap = cloneContract(c);
        completedContracts.push(snap);
        this.matchContractsCompleted.push(snap);
        contractXp += c.rewardXp;
      }
    }

    return { completedContracts, contractXp };
  }

  recordKill(ctx = {}) {
    const info = ctx && typeof ctx === 'object' ? ctx : {};

    // 1. Combo window update
    this.comboCount += 1;
    this.comboTimer = COMBO_WINDOW;
    this.comboMult = comboMultiplier(this.comboCount);
    const comboFrac = 1;

    // 2. Medal evaluation
    const medals = [];
    let medalXp = 0;
    const addMedal = (medal) => {
      medals.push({ ...medal });
      this.data.medalCounts[medal.id] = (this.data.medalCounts[medal.id] || 0) + 1;
      this.matchMedals.push({ ...medal });
      medalXp += medal.xp;
    };

    if (!this.firstBloodDone) {
      this.firstBloodDone = true;
      if (info.firstBlood !== false) {
        addMedal(MEDALS.first_blood);
      }
    }

    if (info.headshot) addMedal(MEDALS.headhunter);

    const hasDist = typeof info.distance === 'number' && Number.isFinite(info.distance);
    if (hasDist && info.distance >= LONGSHOT_MIN_DIST) addMedal(MEDALS.longshot);
    if (hasDist && info.distance >= 0 && info.distance < POINT_BLANK_MAX_DIST) addMedal(MEDALS.point_blank);

    const isHighGround =
      typeof info.elevationY === 'number' &&
      Number.isFinite(info.elevationY) &&
      info.elevationY >= HIGH_GROUND_MIN_Y;

    if (info.sliding) addMedal(MEDALS.slide_kill);
    if (info.airborne) addMedal(MEDALS.airborne);
    if (isHighGround) addMedal(MEDALS.high_ground);

    if (info.isNemesis) addMedal(MEDALS.vengeance);
    if (info.isLeader) addMedal(MEDALS.kingslayer);
    if (typeof info.victimStreak === 'number' && Number.isFinite(info.victimStreak) && info.victimStreak >= 3) {
      addMedal(MEDALS.buzzkill);
    }

    if (info.explosiveBarrel) addMedal(MEDALS.pyromaniac);
    if (info.grenade) addMedal(MEDALS.demolition);
    if (info.barrage) addMedal(MEDALS.barrage_kill);

    const mk =
      typeof info.multiKill === 'number' && Number.isFinite(info.multiKill)
        ? info.multiKill
        : this.comboCount;
    if (mk >= 4) addMedal(MEDALS.mega_kill);
    else if (mk === 3) addMedal(MEDALS.triple_kill);
    else if (mk === 2) addMedal(MEDALS.double_kill);

    const isStreak3 =
      typeof info.playerStreak === 'number' && Number.isFinite(info.playerStreak) && info.playerStreak >= 3;
    if (typeof info.playerStreak === 'number' && Number.isFinite(info.playerStreak) && info.playerStreak >= 5) {
      addMedal(MEDALS.unstoppable);
    }

    // 3. Weapon kills & finish unlock check
    let unlockedFinish = null;
    const wid = typeof info.weaponId === 'string' && info.weaponId ? info.weaponId : null;
    if (wid && Object.prototype.hasOwnProperty.call(this.data.weaponKills, wid)) {
      const prevKills = this.data.weaponKills[wid];
      const nextKills = prevKills + 1;
      this.data.weaponKills[wid] = nextKills;

      for (let i = 0; i < WEAPON_FINISHES.length; i++) {
        const f = WEAPON_FINISHES[i];
        if (f.reqKills > prevKills && f.reqKills <= nextKills) {
          unlockedFinish = { ...f, weaponId: wid };
        }
      }
    }

    // 4. Contract updates
    const isStyle = Boolean(info.sliding || info.airborne || isHighGround);
    const isExplosive = Boolean(info.explosiveBarrel || info.grenade || info.barrage);

    const { completedContracts, contractXp } = this._advanceContracts((c) => {
      if (c.type === 'kills') return true;
      if (c.type === 'headshots') return Boolean(info.headshot);
      if (c.type === 'weapon_kills') return Boolean(wid && c.weaponId === wid);
      if (c.type === 'style_kills') return isStyle;
      if (c.type === 'explosive_kills') return isExplosive;
      if (c.type === 'streak_3') return isStreak3;
      return false;
    });

    // 5. Total XP award + persistence
    const baseXp = Math.round(BASE_KILL_XP * this.comboMult);
    const totalXp = baseXp + medalXp + contractXp;
    const xpRes = this.awardXp(totalXp, 'kill');

    return {
      xpGained: xpRes.xpGained,
      comboCount: this.comboCount,
      comboMult: this.comboMult,
      comboFrac,
      medals,
      unlockedFinish,
      completedContracts,
      rankedUp: xpRes.rankedUp,
      newRank: xpRes.newRank,
      rankInfo: xpRes.rankInfo,
    };
  }

  recordEvent(type, extra = {}) {
    const info = extra && typeof extra === 'object' ? extra : {};
    let baseXp = 0;

    if (type === 'match_end') {
      baseXp = info.victory ? 300 : 120;
    } else if (Object.prototype.hasOwnProperty.call(EVENT_XP, type)) {
      baseXp = EVENT_XP[type];
    }

    const { completedContracts, contractXp } = this._advanceContracts((c) => c.type === type);
    const xpRes = this.awardXp(baseXp + contractXp, type);

    return {
      xpGained: xpRes.xpGained,
      completedContracts,
      rankedUp: xpRes.rankedUp,
      newRank: xpRes.newRank,
      rankInfo: xpRes.rankInfo,
    };
  }

  getSummary() {
    const weaponMastery = {};
    for (let i = 0; i < GUN_GAME_LADDER.length; i++) {
      const wid = GUN_GAME_LADDER[i];
      weaponMastery[wid] = this.getWeaponMastery(wid);
    }

    const comboFrac =
      this.comboTimer > 0 && this.comboCount > 0
        ? Math.max(0, Math.min(1, this.comboTimer / COMBO_WINDOW))
        : 0;

    return {
      rank: this.getRankInfo(this.data.xp),
      xp: this.data.xp,
      weaponMastery,
      selectedFinishes: { ...this.data.selectedFinishes },
      contracts: this.data.contracts.map(cloneContract),
      medalCounts: { ...this.data.medalCounts },
      matchXp: this.matchXp,
      matchMedals: this.matchMedals.map((m) => ({ ...m })),
      matchRankUps: this.matchRankUps.map((r) => ({ ...r })),
      matchContractsCompleted: this.matchContractsCompleted.map(cloneContract),
      comboCount: this.comboCount,
      comboMult: this.comboMult,
      comboFrac,
      totalContractsCompleted: this.data.totalContractsCompleted,
    };
  }
}
