import '@fontsource/barlow-condensed/latin-600.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-800.css';
import '@fontsource/barlow-condensed/latin-900.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@fontsource/ibm-plex-mono/latin-600.css';
import './style.css';

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { CompactBloomPass } from './bloom.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

import { createTextures } from './textures.js';
import { createWorld } from './world.js';
import { AudioEngine } from './audio.js';
import { Effects } from './effects.js';
import { WeaponRig } from './weapon.js';
import { WEAPONS, WEAPON_BY_ID, DEFAULT_WEAPON_ID } from './weapons-data.js';
import { BotManager, DIFFICULTY } from './bots.js';
import { HUD } from './hud.js';
import { PickupManager } from './pickups.js';
import { GrenadeManager, evaluateBlastHits } from './grenades.js';
import { ObjectiveManager } from './objectives.js';
import { BARREL_BLAST_RADIUS, BARREL_MAX_DAMAGE, BARREL_LETHAL_RADIUS } from './hazards.js';
import {
  ProgressionManager,
  WEAPON_FINISHES,
  GUN_GAME_LADDER,
  GUN_GAME_KILLS_PER_TIER,
} from './progression.js';
import {
  PLAYER_RADIUS,
  raySphere,
  raycastWorld,
  moveCircle,
  resolveVertical,
  canStandAt,
  resolveBodySeparation,
  createColliderIndex,
} from './physics.js';

/* ---------------------------------------------------------------------------
   BAKAL — Free-for-All Deathmatch, Conquest 3-Flag & Gun Game Escalation
   FFA: 7 combatants (you + 6 bots), first to 20 eliminations or highest score.
   Conquest: 3v4 squads fighting over Foundry Sectors A/B/C (150 tickets each).
   Gun Game: 5-tier weapon escalation ladder (2 kills per weapon to master).
   --------------------------------------------------------------------------- */

const WIN_KILLS = 20;
const GUN_GAME_BOT_TARGET = GUN_GAME_LADDER.length * GUN_GAME_KILLS_PER_TIER;
const MATCH_TIME = 300;
const BASE_FOV = 74;
const MENU_FOV = 50;
const GRAVITY = 20.0;
const JUMP_VEL = 7.15;
const COYOTE_TIME = 0.11;
const JUMP_BUFFER = 0.12;
const SLIDE_DUR = 0.58;
const SLIDE_COOLDOWN = 0.95;
const SLIDE_INIT_SPEED = 12.6;
const TAC_SLIDE_INIT_SPEED = 14.8;
const TAC_SPRINT_SPEED = 10.6;
const STAMINA_MAX = 100;
const WEAPON_SWAP_TIME = 0.42;
const MULTIKILL_WINDOW = 4.5;
const REGEN_DELAY = 4.2;
const REGEN_RATE = 16;
const RESPAWN_TIME = 3.0;
const SPAWN_SHIELD = 1.8;
const SETTINGS_KEY = 'bakal-settings-v1';
const CAREER_KEY = 'bakal-career-v1';
const GRAPHICS_PRESETS = new Set(['low', 'med', 'high']);
const CROSSHAIR_STYLES = new Set(['default', 'dot', 'cross']);
const CROSSHAIR_COLORS = new Set(['white', 'amber', 'cyan', 'green']);
const GAME_MODES = new Set(['ffa', 'conquest', 'gungame']);
const debugMode = new URLSearchParams(window.location.search).has('debug');

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);

const settings = {
  difficulty: 'regular',
  sensitivity: 1,
  volume: 0.75,
  graphics: '',
  weapon: DEFAULT_WEAPON_ID,
  fov: BASE_FOV,
  crosshairStyle: 'default',
  crosshairColor: 'white',
  showPerf: false,
  damageNumbers: true,
  gameMode: 'ffa',
  highFps: false,
};
try {
  const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
  if (raw && typeof raw === 'object') {
    if (DIFFICULTY[raw.difficulty]) settings.difficulty = raw.difficulty;
    if (Number.isFinite(raw.sensitivity)) settings.sensitivity = clamp(raw.sensitivity, 0.3, 2.5);
    if (Number.isFinite(raw.volume)) settings.volume = clamp(raw.volume, 0, 1);
    if (GRAPHICS_PRESETS.has(raw.graphics)) settings.graphics = raw.graphics;
    if (WEAPON_BY_ID[raw.weapon]) settings.weapon = raw.weapon;
    if (Number.isFinite(raw.fov)) settings.fov = Math.round(clamp(raw.fov, 68, 98));
    if (CROSSHAIR_STYLES.has(raw.crosshairStyle)) settings.crosshairStyle = raw.crosshairStyle;
    if (CROSSHAIR_COLORS.has(raw.crosshairColor)) settings.crosshairColor = raw.crosshairColor;
    if (typeof raw.showPerf === 'boolean') settings.showPerf = raw.showPerf;
    if (typeof raw.damageNumbers === 'boolean') settings.damageNumbers = raw.damageNumbers;
    if (GAME_MODES.has(raw.gameMode)) settings.gameMode = raw.gameMode;
    if (typeof raw.highFps === 'boolean') settings.highFps = raw.highFps;
  }
} catch {
  /* storage unavailable (private mode / file policy) — defaults still work */
}
function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
}

const career = { matches: 0, wins: 0, kills: 0, deaths: 0, headshots: 0, bestStreak: 0 };
try {
  const rawC = JSON.parse(localStorage.getItem(CAREER_KEY) || 'null');
  if (rawC && typeof rawC === 'object') {
    if (Number.isFinite(rawC.matches) && rawC.matches >= 0) career.matches = Math.floor(rawC.matches);
    if (Number.isFinite(rawC.wins) && rawC.wins >= 0) career.wins = Math.floor(rawC.wins);
    if (Number.isFinite(rawC.kills) && rawC.kills >= 0) career.kills = Math.floor(rawC.kills);
    if (Number.isFinite(rawC.deaths) && rawC.deaths >= 0) career.deaths = Math.floor(rawC.deaths);
    if (Number.isFinite(rawC.headshots) && rawC.headshots >= 0) career.headshots = Math.floor(rawC.headshots);
    if (Number.isFinite(rawC.bestStreak) && rawC.bestStreak >= 0) career.bestStreak = Math.floor(rawC.bestStreak);
  }
} catch {
  /* storage unavailable — defaults still work */
}
function saveCareer() {
  try {
    localStorage.setItem(CAREER_KEY, JSON.stringify(career));
  } catch {
    /* ignore */
  }
}

/* Final display-referred grade: gentle split-tone, vignette, grain, hurt, suppression & adrenaline tint. */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    tBloom: { value: null },
    uBloom: { value: 0 },
    uTime: { value: 0 },
    uDamage: { value: 0 },
    uSuppress: { value: 0 },
    uAdrenaline: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tBloom;
    uniform float uBloom;
    uniform float uTime;
    uniform float uDamage;
    uniform float uSuppress;
    uniform float uAdrenaline;
    varying vec2 vUv;
    void main() {
      vec2 uv = vUv;
      // Single final pass: add the compact HDR bloom, ACES tone-map,
      // convert to display sRGB, then apply the display-referred grade.
      vec3 hdr = texture2D(tDiffuse, uv).rgb;
      if (uBloom > 0.0001) {
        hdr += texture2D(tBloom, uv).rgb * uBloom;
      }
      gl_FragColor = vec4(hdr, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      vec3 col = gl_FragColor.rgb;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(col, col * vec3(0.93, 1.0, 1.1), (1.0 - smoothstep(0.0, 0.42, l)) * 0.28);
      col = mix(col, col * vec3(1.08, 1.0, 0.91), smoothstep(0.42, 1.0, l) * 0.26);
      col = (col - 0.5) * 1.055 + 0.5;
      if (uSuppress > 0.005) {
        col = mix(col, vec3(l * 0.92, l * 0.96, l * 1.02), uSuppress * 0.34);
      }
      vec2 q = (uv - 0.5) * vec2(1.14, 1.0);
      float vig = smoothstep(0.92, 0.32, length(q));
      col *= mix(0.76 - uSuppress * 0.34, 1.0, vig);
      col += vec3(1.0, 0.16, 0.07) * uDamage * (1.0 - vig) * 0.42;
      if (uAdrenaline > 0.005) {
        float lumA = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(lumA), col, 1.0 + uAdrenaline * 0.16);
        float pulseA = 0.86 + 0.14 * sin(uTime * 7.2);
        col += vec3(1.0, 0.68, 0.18) * uAdrenaline * (1.0 - vig) * 0.32 * pulseA;
      }
      // Interleaved gradient noise: cheaper than a sin-hash on integrated GPUs.
      float g = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)) + uTime * 7.13)) - 0.5;
      col += g * 0.024;
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

async function boot() {
  if (document.fonts && document.fonts.ready) {
    try {
      await document.fonts.ready;
    } catch {
      /* fonts fall back gracefully */
    }
  }

  const canvas = $('game-canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.info.autoReset = false;

  // Detect integrated graphics once at boot. On those GPUs (Intel UHD/HD/Iris,
  // Apple M-series, mobile Mali/Adreno) we cap the backing store at CSS pixels,
  // start at a slightly lower internal resolution and allow the adaptive scaler
  // to go a little further down before it ever considers dropping bloom.
  const glInfo = (() => {
    try {
      const gl = renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '';
    } catch {
      return '';
    }
  })();
  const integratedGPU = /intel|uhd|iris|hd graphics|apple m\d|mali|adreno|powervr|radeon.*(vega|graphics)/i.test(glInfo);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(MENU_FOV, window.innerWidth / window.innerHeight, 0.04, 420);
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  // Studio reflections make the rifle's steel and wood read properly at dusk.
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new RoomEnvironment();
  const envRT = pmrem.fromScene(envScene, 0.035);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.52;
  if (envScene.dispose) envScene.dispose();
  pmrem.dispose();

  const textures = createTextures(renderer, { integrated: integratedGPU });
  const world = createWorld(scene, renderer, textures);
  world.colliders._index = createColliderIndex(world.colliders);
  const audio = new AudioEngine();
  audio.setVolume(settings.volume);
  const hud = new HUD();
  const effects = new Effects(scene, textures);
  const rig = new WeaponRig(camera, textures);
  effects.setMuzzleParent(rig.viewRifle.userData.muzzle);
  const pickups = new PickupManager(scene, textures, world.colliders);
  const grenades = new GrenadeManager(scene, world, textures, effects, audio);
  const objectives = new ObjectiveManager(scene, world.colliders, hud.tags);
  const progression = new ProgressionManager();

  /* ----------------------------- Game state ----------------------------- */
  const G = {
    mode: 'menu',
    elapsed: 0,
    timeLeft: MATCH_TIME,
    damageFlash: 0,
    winner: null,
    endReason: null,
    menuTime: 0,
    worldTime: 0,
    fps: 0,
  };

  const player = {
    kind: 'player', name: 'YOU', color: '#ffb35f', hex: 0xffb35f, team: null,
    alive: false, x: 0, y: 0, z: 26.6, yaw: 0, eyeHeight: 1.68, spawnShield: 0, hp: 100, armor: 0, maxArmor: 50,
    kills: 0, deaths: 0, streak: 0, bestStreak: 0, shots: 0, hits: 0, headshotKills: 0, damageDealt: 0,
    score: 0, captures: 0, assists: 0, scoped: false,
  };

  const ps = {
    pos: new THREE.Vector3(0, 0, 26.6), velX: 0, velZ: 0, velY: 0, yaw: 0, pitch: 0,
    eyeHeight: 1.68, onGround: true, crouching: false, wantUncrouch: false, sprinting: false, adsActive: false, lean: 0,
    slideTimer: 0, slideGraceTimer: 0, slideCooldown: 0, slideDirX: 0, slideDirZ: 0, slideDustTimer: 0, slideInitSpeed: SLIDE_INIT_SPEED,
    coyoteTimer: 0, jumpBuffer: 0, landDip: 0, landDipVel: 0,
    stamina: STAMINA_MAX, staminaDelay: 0, tacSprint: false, exhausted: false, shiftPrev: false, shiftHold: 0, lastShiftTap: -9, tacTapQueued: false,
    barrelHeat: 0, barrelSmokeTimer: 0,
    weaponId: settings.weapon || DEFAULT_WEAPON_ID, prevWeaponId: 'm416', swapTimer: 0, swapTarget: null, shellReloadTimer: 0,
    ammoByWeapon: {},
    mag: 30, reserve: 150, reloading: false, reloadT: 0, reloadDur: 2.45, reloadIsEmpty: false,
    fireMode: 'auto', singleFired: false, sprintOutTimer: 0,
    fireCooldown: 0, autoReloadTimer: 0, dryCooldown: 0,
    grenades: 2, maxGrenades: 2, grenadeCooldown: 0, grenadeKillAccum: 0,
    smokes: 1, maxSmokes: 2, smokeCooldown: 0, smokeKillAccum: 0,
    spotCooldown: 0,
    suppression: 0, suppressHold: 0, suppressAudioCooldown: 0,
    multiKillCount: 0, multiKillTimer: 0,
    killFovKick: 0, nemesisName: null,
    uavTimer: 0, overdriveTimer: 0, readyStreak: null, streakAwarded: new Set(), adrenaline: 0,
    bloom: 0, burstCount: 0, timeSinceShot: 99,
    recoilPitch: 0, recoilYaw: 0, recoilVelPitch: 0, recoilVelYaw: 0, recoilRecoverDelay: 0,
    camPunchPitch: 0, camPunchYaw: 0, camPunchRoll: 0,
    camPunchVelP: 0, camPunchVelY: 0, camPunchVelR: 0,
    respawnTimer: 0, lastDamageTime: -99, damageAge: 99,
    shake: 0, bobTime: 0, stepAccum: 0, deathDrop: 0, deathRoll: 0, jumpQueued: false,
  };

  function getWeapon(id = ps.weaponId) {
    return WEAPON_BY_ID[id] || WEAPON_BY_ID.akm;
  }

  function getBaseFov() {
    return clamp(Number(settings.fov) || BASE_FOV, 68, 98);
  }

  function computeTargetFov() {
    const baseFov = getBaseFov();
    if (!player.alive) return baseFov;
    const w = getWeapon();
    const adsAmt = rig.adsAmount;
    const adsFov = (w.hasScope ? (w.adsFov || 32) : (w.adsFov || 54)) * (baseFov / BASE_FOV);
    const slideFov = ps.slideTimer > 0 ? 4.5 * clamp(ps.slideTimer / SLIDE_DUR, 0, 1) : 0;
    return baseFov + (adsFov - baseFov) * adsAmt + rig.sprint * 1.8 + slideFov + (ps.killFovKick || 0);
  }

  function initLoadout({ overrideWeaponId = null } = {}) {
    ps.ammoByWeapon = {};
    for (const w of WEAPONS) {
      ps.ammoByWeapon[w.id] = { mag: w.magSize, reserve: w.startReserve, fireMode: w.defaultMode };
    }
    const desired = overrideWeaponId && WEAPON_BY_ID[overrideWeaponId] ? overrideWeaponId : settings.weapon;
    const startId = WEAPON_BY_ID[desired] ? desired : DEFAULT_WEAPON_ID;
    ps.weaponId = startId;
    ps.prevWeaponId = startId === 'm416' ? 'akm' : 'm416';
    const st = ps.ammoByWeapon[startId];
    ps.mag = st.mag;
    ps.reserve = st.reserve;
    ps.fireMode = st.fireMode;
    ps.swapTimer = 0;
    ps.shellReloadTimer = 0;
  }

  const input = { firing: false, ads: false };
  const keys = new Set();
  const botStreaks = new WeakMap();
  const gg = { tier: 0, tierKills: 0 };
  const activeBarrages = [];
  let matchFirstBloodDone = false;
  let menuTime = 0;
  let worldTime = 0;
  let gradePass = null;
  let composer = null;
  let useComposer = true;
  let lastWheelTime = 0;
  let lastLockChange = 0;
  let fpsAccum = 0;
  let fpsFrames = 0;
  let perfHudAccum = 0;
  let frameMsSmoothed = 16.7;
  let scoreboardOpen = false;
  let scoreboardAccum = 0;
  let cachedLeader = 'YOU';
  let lastRenderW = 0;
  let lastRenderH = 0;
  let lastRenderPR = 0;

  function syncPlayer() {
    player.x = ps.pos.x;
    player.y = ps.pos.y;
    player.z = ps.pos.z;
    player.yaw = ps.yaw;
    player.eyeHeight = ps.eyeHeight;
  }

  function getStandings() {
    const w = getWeapon();
    const isCq = settings.gameMode === 'conquest';
    const arr = [{
      kind: 'player',
      name: 'YOU',
      color: isCq ? '#3eb8ff' : player.color,
      team: player.team,
      kills: player.kills,
      deaths: player.deaths,
      streak: player.streak,
      weapon: w.name,
      weaponName: w.name,
      alive: player.alive,
    }];
    for (const b of bots.bots) {
      arr.push({
        kind: 'bot',
        name: b.def.name,
        color: b.combatant.color || b.def.color,
        team: b.team,
        kills: b.kills,
        deaths: b.deaths,
        streak: botStreaks.get(b) || 0,
        weapon: b.weaponName || 'KALASAG-47',
        weaponName: b.weaponName || 'KALASAG-47',
        alive: b.alive,
      });
    }
    return arr.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || (a.kind === 'player' ? -1 : 1));
  }

  function refreshScoreboard() {
    hud.updateScoreboard(getStandings(), {
      hits: player.hits,
      shots: player.shots,
      headshotKills: player.headshotKills,
      damageDealt: player.damageDealt,
      bestStreak: player.bestStreak,
      streak: player.streak,
      weaponName: getWeapon().name,
    });
  }

  function setScoreboardOpen(on) {
    scoreboardOpen = !!on && G.mode === 'playing';
    if (scoreboardOpen) {
      scoreboardAccum = 0;
      refreshScoreboard();
    }
    hud.setScoreboardVisible(scoreboardOpen);
  }

  /* ----------------------------- Bot manager ----------------------------- */
  const bots = new BotManager({
    scene, world, camera, audio, effects, textures, tagsEl: hud.tags,
    getPlayer: () => player,
    isBlockedBySmoke: (a, b) => grenades.isSegmentBlockedBySmoke(a, b),
    getObjectives: () => objectives.getState(),
    onBotFire: handleBotFire,
    onBotDeath: (bot, attacker, info) => registerKill(attacker, bot.combatant, info),
  });
  const combatantsList = [player, ...bots.bots];

  /* ----------------------------- Post-processing ----------------------------- */
  if (!GRAPHICS_PRESETS.has(settings.graphics)) {
    settings.graphics = integratedGPU ? 'med' : 'high';
  }
  composer = new EffectComposer(renderer);
  const MAX_DPR = integratedGPU ? 1.0 : 1.5;
  const quality = {
    preset: settings.graphics,
    scale: integratedGPU ? 0.78 : 1,
    minScale: integratedGPU ? 0.5 : 0.56,
    maxScale: 1,
    frozen: false,
    warmup: 1.8,
    windowTime: 0,
    windowFrames: 0,
    goodWindows: 0,
    bloom: true,
    bloomDropped: false,
    frame: 0,
  };
  // HIGH FPS toggle: trade internal resolution and post-processing for frame rate.
  const HIGH_FPS_MAX_SCALE = 0.72;
  const HIGH_FPS_MIN_SCALE = 0.42;
  function scaleBounds(preset, boost) {
    if (preset === 'low') return boost ? { max: HIGH_FPS_MAX_SCALE, min: HIGH_FPS_MIN_SCALE } : { max: 0.82, min: 0.55 };
    if (preset === 'med') return boost ? { max: HIGH_FPS_MAX_SCALE, min: HIGH_FPS_MIN_SCALE } : { max: 0.85, min: 0.55 };
    const max = integratedGPU ? 0.85 : 1.0;
    return boost ? { max: Math.min(max, HIGH_FPS_MAX_SCALE), min: HIGH_FPS_MIN_SCALE } : { max, min: 0.62 };
  }
  function effectivePixelRatio() {
    const dprCap = settings.highFps ? Math.min(MAX_DPR, 1) : MAX_DPR;
    return Math.min(window.devicePixelRatio || 1, dprCap) * quality.scale;
  }
  function applyRenderSize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pr = effectivePixelRatio();
    if (w === lastRenderW && h === lastRenderH && Math.abs(pr - lastRenderPR) < 0.001) return;
    lastRenderW = w;
    lastRenderH = h;
    lastRenderPR = pr;
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
  }
  applyRenderSize();
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new CompactBloomPass({ strength: 0.86, threshold: 0.82, knee: 0.14, spread: 1.7, downscale: 4 });
  composer.addPass(bloomPass);
  gradePass = new ShaderPass(GradeShader);
  gradePass.uniforms.tBloom.value = bloomPass.mip0.texture;
  composer.addPass(gradePass);
  function syncGradeBloom() {
    gradePass.uniforms.uBloom.value = bloomPass.enabled ? bloomPass.strength : 0;
  }
  let shadowTick = 0;
  let shadowRefreshCount = 0;

  function applyGraphicsPreset(preset, { persist = false } = {}) {
    const p = GRAPHICS_PRESETS.has(preset) ? preset : 'med';
    settings.graphics = p;
    quality.preset = p;
    quality.goodWindows = 0;
    quality.warmup = 1.2;
    quality.bloomDropped = false;
    const boost = !!settings.highFps;
    const bounds = scaleBounds(p, boost);
    quality.maxScale = bounds.max;
    quality.minScale = bounds.min;
    const baseScale = p === 'low' ? 0.82 : p === 'med' ? 0.85 : (integratedGPU ? 0.85 : 1.0);
    quality.scale = boost ? bounds.max : baseScale;
    // HIGH FPS skips bloom + the composer pass (same render path as LOW) to save fill rate.
    useComposer = p !== 'low' && !boost;
    bloomPass.enabled = useComposer;
    quality.bloom = useComposer;
    renderer.shadowMap.enabled = p !== 'low';
    if (renderer.shadowMap.enabled) renderer.shadowMap.needsUpdate = true;
    world.setQualityPreset(p);
    syncGradeBloom();
    applyRenderSize();
    if (persist) saveSettings();
  }
  applyGraphicsPreset(settings.graphics, { persist: false });

  function renderFrame() {
    syncGradeBloom();
    shadowTick++;
    // Static moon shadows: the whole yard is batched and bots use cheap blob
    // decals, so the shadow map is rendered once at startup instead of every
    // frame. Crate destruction/collapse marks needsUpdate once per event (see
    // destructibles.shadowDirty in updatePlaying) and LOW bypasses EffectComposer.
    if (renderer.shadowMap.enabled && shadowTick <= 2) {
      renderer.shadowMap.needsUpdate = true;
    }
    if (useComposer) composer.render();
    else renderer.render(scene, camera);
  }

  /* ----------------------------- Settings & Arsenal UI ----------------------------- */
  function updateWeaponCardUI(id) {
    const w = getWeapon(id);
    document.querySelectorAll('#weapon-selector button[data-weapon]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.weapon === w.id);
    });
    const serial = $('weapon-card-serial');
    const name = $('weapon-card-name');
    const type = $('weapon-card-type');
    const cal = $('weapon-card-caliber');
    const rpm = $('weapon-card-rpm');
    const mag = $('weapon-card-mag');
    const note = $('weapon-card-note');
    if (serial) serial.textContent = w.serial;
    if (name) name.innerHTML = `${w.nameMain}<span>${w.nameAccent}</span>`;
    if (type) type.textContent = w.type;
    if (cal) cal.textContent = w.caliber;
    if (rpm) rpm.textContent = String(w.rpm);
    if (mag) mag.textContent = String(w.magSize);
    if (note) note.innerHTML = `<i></i> ${w.note}`;
    hud.updateMenuProgression(progression.getSummary(), w.id, WEAPON_FINISHES);
  }

  function updateSettingsUI() {
    document.querySelectorAll('.segmented button[data-difficulty]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.difficulty === settings.difficulty);
    });
    document.querySelectorAll('.segmented button[data-graphics]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.graphics === settings.graphics);
    });
    document.querySelectorAll('#mode-group button[data-mode]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.mode === settings.gameMode);
    });
    const sens = settings.sensitivity;
    const sensFill = `${((sens - 0.3) / 2.2) * 100}%`;
    for (const [sliderId, labelId] of [['sensitivity', 'sensitivity-value'], ['pause-sensitivity', 'pause-sensitivity-value']]) {
      const el = $(sliderId);
      el.value = sens;
      el.style.setProperty('--fill', sensFill);
      $(labelId).textContent = sens.toFixed(2);
    }
    const vol = Math.round(settings.volume * 100);
    for (const [sliderId, labelId] of [['volume', 'volume-value'], ['pause-volume', 'pause-volume-value']]) {
      const el = $(sliderId);
      el.value = vol;
      el.style.setProperty('--fill', `${vol}%`);
      $(labelId).textContent = `${vol}%`;
    }
    const fov = Math.round(getBaseFov());
    const fovEl = $('pause-fov');
    const fovVal = $('pause-fov-value');
    if (fovEl) {
      fovEl.value = fov;
      fovEl.style.setProperty('--fill', `${((fov - 68) / 30) * 100}%`);
    }
    if (fovVal) fovVal.textContent = `${fov}°`;
    document.querySelectorAll('#crosshair-style-group button[data-ch-style]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.chStyle === settings.crosshairStyle);
    });
    document.querySelectorAll('#crosshair-color-group button[data-ch-color]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.chColor === settings.crosshairColor);
    });
    document.querySelectorAll('#fps-hud-group button[data-fps-hud]').forEach((btn) => {
      btn.classList.toggle('is-active', (btn.dataset.fpsHud === 'on') === !!settings.showPerf);
    });
    document.querySelectorAll('#dmg-num-group button[data-dmg-num]').forEach((btn) => {
      btn.classList.toggle('is-active', (btn.dataset.dmgNum === 'on') === !!settings.damageNumbers);
    });
    document.querySelectorAll('.segmented button[data-high-fps]').forEach((btn) => {
      btn.classList.toggle('is-active', (btn.dataset.highFps === 'on') === !!settings.highFps);
    });
    hud.setCrosshairStyle(settings.crosshairStyle, settings.crosshairColor);
    hud.setPerfVisible(settings.showPerf);
    audio.setVolume(settings.volume);
    updateWeaponCardUI(settings.weapon);
  }

  function setFovSetting(v) {
    settings.fov = Math.round(clamp(Number(v) || BASE_FOV, 68, 98));
    updateSettingsUI();
    saveSettings();
    if (G.mode === 'playing' || G.mode === 'paused') {
      camera.fov = computeTargetFov();
      camera.updateProjectionMatrix();
    }
    return settings.fov;
  }

  function setPerfHudSetting(on) {
    settings.showPerf = !!on;
    updateSettingsUI();
    saveSettings();
    if (settings.showPerf) {
      perfHudAccum = 0;
      hud.updatePerf({
        fps: G.fps || Math.round(1000 / Math.max(1, frameMsSmoothed)),
        frameMs: frameMsSmoothed,
        calls: renderer.info.render.calls,
        preset: quality.preset,
      });
    }
    return settings.showPerf;
  }

  function setDamageNumbersSetting(on) {
    settings.damageNumbers = !!on;
    updateSettingsUI();
    saveSettings();
    return settings.damageNumbers;
  }

  function setHighFpsSetting(on) {
    settings.highFps = !!on;
    applyGraphicsPreset(settings.graphics, { persist: true });
    updateSettingsUI();
    return settings.highFps;
  }

  document.querySelectorAll('#mode-group button[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const m = btn.dataset.mode;
      if (!GAME_MODES.has(m)) return;
      settings.gameMode = m;
      updateSettingsUI();
      saveSettings();
      hud.setGameMode(m);
      audio.uiClick();
    });
  });

  document.querySelectorAll('.segmented button[data-difficulty]').forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.difficulty = btn.dataset.difficulty;
      bots.setDifficulty(settings.difficulty);
      updateSettingsUI();
      saveSettings();
      audio.uiClick();
    });
  });

  document.querySelectorAll('.segmented button[data-graphics]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyGraphicsPreset(btn.dataset.graphics, { persist: true });
      updateSettingsUI();
      audio.uiClick();
    });
  });

  document.querySelectorAll('#weapon-selector button[data-weapon]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.weapon;
      if (!WEAPON_BY_ID[id]) return;
      settings.weapon = id;
      saveSettings();
      updateWeaponCardUI(id);
      if (G.mode === 'menu') {
        rig.setWeapon(id, { instant: true });
        rig.setFinish(progression.getWeaponMastery(id).finishId);
        rig.setShowcase(true);
      }
      audio.uiClick();
    });
  });

  document.querySelectorAll('#weapon-finish-selector button[data-finish]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const fid = btn.dataset.finish;
      const wid = settings.weapon || DEFAULT_WEAPON_ID;
      const res = progression.selectWeaponFinish(wid, fid);
      if (res.ok) {
        rig.setFinish(res.finishId);
        updateSettingsUI();
        audio.uiClick();
      } else {
        audio.playDryFire();
      }
    });
  });

  for (const [sliderId, isVolume] of [['sensitivity', false], ['pause-sensitivity', false], ['volume', true], ['pause-volume', true]]) {
    const el = $(sliderId);
    el.addEventListener('input', () => {
      const v = parseFloat(el.value);
      if (isVolume) settings.volume = clamp(v / 100, 0, 1);
      else settings.sensitivity = clamp(v, 0.3, 2.5);
      updateSettingsUI();
      saveSettings();
    });
  }

  const pauseFovEl = $('pause-fov');
  if (pauseFovEl) {
    pauseFovEl.addEventListener('input', () => {
      setFovSetting(parseFloat(pauseFovEl.value));
    });
  }

  document.querySelectorAll('#crosshair-style-group button[data-ch-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const st = btn.dataset.chStyle;
      if (!CROSSHAIR_STYLES.has(st)) return;
      settings.crosshairStyle = st;
      updateSettingsUI();
      saveSettings();
      audio.uiClick();
    });
  });

  document.querySelectorAll('#crosshair-color-group button[data-ch-color]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const col = btn.dataset.chColor;
      if (!CROSSHAIR_COLORS.has(col)) return;
      settings.crosshairColor = col;
      updateSettingsUI();
      saveSettings();
      audio.uiClick();
    });
  });

  document.querySelectorAll('#fps-hud-group button[data-fps-hud]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setPerfHudSetting(btn.dataset.fpsHud === 'on');
      audio.uiClick();
    });
  });

  document.querySelectorAll('#dmg-num-group button[data-dmg-num]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setDamageNumbersSetting(btn.dataset.dmgNum === 'on');
      audio.uiClick();
    });
  });

  document.querySelectorAll('.segmented button[data-high-fps]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setHighFpsSetting(btn.dataset.highFps === 'on');
      audio.uiClick();
    });
  });

  /* ----------------------------- Overlays and UI sounds ----------------------------- */
  document.querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('mouseenter', () => audio.uiHover());
  });

  $('btn-deploy').addEventListener('click', () => {
    audio.init();
    audio.uiClick();
    startMatch();
  });
  $('btn-rematch').addEventListener('click', () => {
    audio.init();
    audio.uiClick();
    startMatch();
  });
  $('btn-resume').addEventListener('click', () => {
    audio.uiClick();
    resumeGame();
  });
  $('btn-restart').addEventListener('click', () => {
    audio.init();
    audio.uiClick();
    startMatch();
  });
  $('btn-quit').addEventListener('click', () => {
    audio.uiClick();
    enterMenu();
  });
  $('btn-menu').addEventListener('click', () => {
    audio.uiClick();
    enterMenu();
  });
  $('menu-fullscreen').addEventListener('click', () => {
    audio.uiClick();
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen();
    } catch {
      /* fullscreen may be blocked in embedded views */
    }
  });
  document.addEventListener('fullscreenchange', () => {
    const span = $('menu-fullscreen').querySelector('span');
    if (span) span.textContent = document.fullscreenElement ? 'EXIT FULLSCREEN' : 'FULLSCREEN';
  });

  function requestLock() {
    if (debugMode) return;
    try {
      const res = canvas.requestPointerLock();
      if (res && typeof res.catch === 'function') res.catch(() => {});
    } catch {
      /* user can click the view to lock */
    }
  }

  document.addEventListener('pointerlockchange', () => {
    lastLockChange = performance.now();
    const locked = document.pointerLockElement === canvas;
    if (locked) {
      if (G.mode === 'paused') resumeGame();
    } else if (G.mode === 'playing' && !debugMode) {
      pauseGame();
    }
  });
  document.addEventListener('pointerlockerror', () => {
    if (G.mode === 'playing' && !debugMode) {
      hud.showHint('CLICK THE VIEW TO LOCK YOUR MOUSE', 4.0, true);
    }
  });

  /* ----------------------------- Input ----------------------------- */
  /** Apply the incoming weapon's ammo, fire mode, finish, muzzle anchor and HUD state. */
  function commitWeaponState(id, { announce = false } = {}) {
    const nextId = WEAPON_BY_ID[id] ? id : DEFAULT_WEAPON_ID;
    const w = WEAPON_BY_ID[nextId];
    if (nextId !== ps.weaponId) ps.prevWeaponId = ps.weaponId;
    ps.weaponId = nextId;
    ps.swapTarget = null;
    if (!ps.ammoByWeapon[nextId]) {
      ps.ammoByWeapon[nextId] = { mag: w.magSize, reserve: w.startReserve, fireMode: w.defaultMode };
    }
    const st = ps.ammoByWeapon[nextId];
    ps.mag = st.mag;
    ps.reserve = st.reserve;
    ps.fireMode = st.fireMode;
    ps.reloading = false;
    ps.reloadT = 0;
    ps.reloadIsEmpty = false;
    ps.reloadDur = w.reloadTactical;
    ps.shellReloadTimer = 0;
    ps.autoReloadTimer = 0;
    ps.singleFired = false;
    ps.fireCooldown = 0;
    rig.setFireMode(ps.fireMode);
    rig.setFinish(progression.getWeaponMastery(nextId).finishId);
    effects.setMuzzleParent(rig.viewRifle.userData.muzzle);
    hud.setActiveWeapon(w);
    if (scoreboardOpen) refreshScoreboard();
    if (announce) {
      audio.cancelReload();
      audio.playWeaponSwap();
      hud.showHint(`${w.slot} // ${w.name}`, 1.0);
    }
  }

  /** Resolve any in-flight weapon swap immediately (death, menu, match end, re-switch). */
  function cancelWeaponSwap() {
    if (ps.swapTarget || rig.swapT > 0 || rig.pendingSwap) rig.cancelSwap();
    ps.swapTimer = 0;
    ps.swapTarget = null;
  }

  function switchWeapon(id, { instant = false, force = false } = {}) {
    if (!WEAPON_BY_ID[id]) return false;
    if (settings.gameMode === 'gungame' && !force && G.mode === 'playing') {
      hud.showHint('GUN GAME // EARN KILLS TO ESCALATE', 1.4);
      return false;
    }
    const targetId = ps.swapTarget || ps.weaponId;
    if (id === targetId && !instant) return false;
    // A switch while another swap is still in flight resolves the pending one first.
    if (ps.swapTarget) cancelWeaponSwap();
    if (id === ps.weaponId && !instant) return false;
    // Persist the live ammo of the weapon we are leaving.
    if (ps.ammoByWeapon[ps.weaponId]) {
      ps.ammoByWeapon[ps.weaponId].mag = ps.mag;
      ps.ammoByWeapon[ps.weaponId].reserve = ps.reserve;
      ps.ammoByWeapon[ps.weaponId].fireMode = ps.fireMode;
    }
    input.ads = false;
    ps.adsActive = false;
    resetRecoilState();
    if (instant) {
      ps.swapTimer = 0;
      ps.swapTarget = null;
      rig.setWeapon(id, { instant: true });
      commitWeaponState(id, { announce: false });
      return true;
    }
    const fromId = ps.weaponId;
    ps.swapTimer = WEAPON_SWAP_TIME;
    ps.swapTarget = id;
    rig.startSwap(fromId, id, () => commitWeaponState(id, { announce: true }));
    return true;
  }

  function toggleFireMode() {
    if (!player.alive || G.mode !== 'playing') return;
    const w = getWeapon();
    if (w.modes.length <= 1) {
      hud.showHint(w.id === 'shotgun' ? 'PUMP-ACTION // SINGLE BLAST' : 'BOLT-ACTION // SINGLE SHOT', 1.2);
      return;
    }
    ps.fireMode = ps.fireMode === w.modes[0] ? w.modes[1] : w.modes[0];
    ps.singleFired = false;
    if (ps.ammoByWeapon[ps.weaponId]) ps.ammoByWeapon[ps.weaponId].fireMode = ps.fireMode;
    rig.setFireMode(ps.fireMode);
    audio.playFireModeSwitch();
    hud.showHint(ps.fireMode === 'auto' ? 'FIRE MODE // FULL-AUTO' : 'FIRE MODE // SINGLE', 1.2);
  }

  function handleCrouchOrSlide() {
    if (!player.alive) return;
    if (ps.sprinting && ps.onGround && ps.slideCooldown <= 0 && ps.slideTimer <= 0) {
      const hSpd = Math.hypot(ps.velX, ps.velZ);
      if (hSpd > 0.5) {
        ps.slideDirX = ps.velX / hSpd;
        ps.slideDirZ = ps.velZ / hSpd;
      } else {
        ps.slideDirX = -Math.sin(ps.yaw);
        ps.slideDirZ = -Math.cos(ps.yaw);
      }
      ps.slideInitSpeed = ps.tacSprint ? TAC_SLIDE_INIT_SPEED : SLIDE_INIT_SPEED;
      ps.slideTimer = SLIDE_DUR;
      ps.slideGraceTimer = 0.45;
      ps.slideCooldown = SLIDE_COOLDOWN;
      ps.slideDustTimer = 0.06;
      ps.crouching = true;
      ps.wantUncrouch = false;
      ps.sprinting = false;
      ps.tacSprint = false;
      ps.velX = ps.slideDirX * ps.slideInitSpeed;
      ps.velZ = ps.slideDirZ * ps.slideInitSpeed;
      audio.playSlide();
      _playerVel.set(ps.velX, ps.velY, ps.velZ);
      effects.slideDust(ps.pos, _playerVel);
      return;
    }
    if (ps.slideTimer > 0) {
      ps.slideTimer = 0;
      if (canStandAt(ps.pos.x, ps.pos.y, ps.pos.z, PLAYER_RADIUS, 1.72, world.colliders)) {
        ps.crouching = false;
        ps.wantUncrouch = false;
      } else {
        ps.wantUncrouch = true;
      }
      return;
    }
    if (!ps.crouching) {
      ps.crouching = true;
      ps.wantUncrouch = false;
    } else if (canStandAt(ps.pos.x, ps.pos.y, ps.pos.z, PLAYER_RADIUS, 1.72, world.colliders)) {
      ps.crouching = false;
      ps.wantUncrouch = false;
    } else {
      ps.wantUncrouch = true;
    }
  }

  function throwPlayerGrenade() {
    if (G.mode !== 'playing' || !player.alive) return false;
    if (ps.grenades <= 0 || ps.grenadeCooldown > 0) return false;
    const cp = Math.cos(ps.pitch);
    _dir.set(-Math.sin(ps.yaw) * cp, Math.sin(ps.pitch), -Math.cos(ps.yaw) * cp).normalize();
    _origin.copy(camera.position).addScaledVector(_dir, 0.24);
    _origin.y = Math.max(0.15, _origin.y - 0.06);
    _playerVel.set(ps.velX, ps.velY, ps.velZ);
    const thrown = grenades.throwGrenade(_origin, _dir, player, { velocity: _playerVel });
    if (!thrown) return false;
    ps.grenades--;
    ps.grenadeCooldown = 0.65;
    hud.updateGrenades(ps.grenades, ps.maxGrenades);
    rig.cancelInspect();
    return true;
  }

  function throwPlayerSmoke() {
    if (G.mode !== 'playing' || !player.alive) return false;
    if (ps.smokes <= 0 || ps.smokeCooldown > 0) return false;
    const cp = Math.cos(ps.pitch);
    _dir.set(-Math.sin(ps.yaw) * cp, Math.sin(ps.pitch), -Math.cos(ps.yaw) * cp).normalize();
    _origin.copy(camera.position).addScaledVector(_dir, 0.24);
    _origin.y = Math.max(0.15, _origin.y - 0.06);
    _playerVel.set(ps.velX, ps.velY, ps.velZ);
    const thrown = grenades.throwSmoke(_origin, _dir, player, { velocity: _playerVel });
    if (!thrown) return false;
    ps.smokes--;
    ps.smokeCooldown = 0.7;
    hud.updateSmokes(ps.smokes, ps.maxSmokes);
    rig.cancelInspect();
    handleProgressionEvent('smoke');
    return true;
  }

  function spotEnemy() {
    if (G.mode !== 'playing' || !player.alive || ps.spotCooldown > 0) return null;
    const cp = Math.cos(ps.pitch);
    _dir.set(-Math.sin(ps.yaw) * cp, Math.sin(ps.pitch), -Math.cos(ps.yaw) * cp).normalize();
    _origin.copy(camera.position);
    const worldHit = raycastWorld(_origin, _dir, world.colliders, 80, _worldHit);
    const maxD = worldHit.hit ? worldHit.distance : 80;

    let bestBot = null;
    let bestAng = 0.14; // ~8 deg generous tactical spot cone
    for (let i = 0; i < bots.bots.length; i++) {
      const b = bots.bots[i];
      if (!b.alive) continue;
      if (!bots.isEnemy(player, b.combatant)) continue;
      _tmp.set(b.pos.x - _origin.x, b.pos.y + 1.25 - _origin.y, b.pos.z - _origin.z);
      const dist = _tmp.length();
      if (dist > maxD + 0.6 || dist < 0.8) continue;
      _tmp.divideScalar(dist);
      const dot = _tmp.dot(_dir);
      if (dot < Math.cos(bestAng)) continue;
      if (grenades.isSegmentBlockedBySmoke(_origin, _tmp2.set(b.pos.x, b.pos.y + 1.25, b.pos.z))) continue;
      bestAng = Math.acos(clamp(dot, -1, 1));
      bestBot = b;
    }

    if (!bestBot) return null;
    ps.spotCooldown = 0.45;
    bots.spotBot(bestBot, player, 7.0);
    audio.playSpotPing();
    hud.showHint(`SPOTTED // ${bestBot.def.name}`, 1.2);
    handleProgressionEvent('spot');
    return bestBot;
  }

  document.addEventListener('mousemove', (e) => {
    if (G.mode !== 'playing' || !player.alive) return;
    if (!debugMode && document.pointerLockElement !== canvas) return;
    const mx = clamp(e.movementX || 0, -260, 260);
    const my = clamp(e.movementY || 0, -260, 260);
    const zoom = clamp(camera.fov / getBaseFov(), 0.36, 1.0);
    const sens = 0.00215 * settings.sensitivity * zoom;
    const dxYaw = -mx * sens;
    const dyPitch = -my * sens;
    ps.yaw += dxYaw;
    ps.pitch = clamp(ps.pitch + dyPitch, -1.46, 1.46);
    const downPull = -dyPitch;
    if (downPull > 0 && ps.recoilPitch > 0) {
      ps.recoilPitch = Math.max(0, ps.recoilPitch - downPull);
    }
    if (dxYaw !== 0 && ps.recoilYaw !== 0 && dxYaw * ps.recoilYaw < 0) {
      const mag = Math.abs(dxYaw);
      if (Math.abs(ps.recoilYaw) <= mag) ps.recoilYaw = 0;
      else ps.recoilYaw += dxYaw;
    }
    rig.addLook(mx, my);
  });

  function canInterruptReload() {
    if (!ps.reloading || ps.mag <= 0) return false;
    const w = getWeapon();
    return w.reloadType === 'shell' || ps.reloadT < ps.reloadDur * 0.65;
  }

  document.addEventListener('mousedown', (e) => {
    if (G.mode !== 'playing') return;
    if (!debugMode && document.pointerLockElement !== canvas) return;
    if (debugMode && e.target && e.target.closest && e.target.closest('button, input, .overlay')) return;
    if (!player.alive) return;
    if (e.button === 0) {
      if (canInterruptReload()) {
        ps.reloading = false;
        ps.reloadT = 0;
        ps.shellReloadTimer = 0;
        rig.cancelReload();
        audio.cancelReload();
      }
      input.firing = true;
      ps.singleFired = false;
      rig.cancelInspect();
      if (ps.mag === 0 && ps.reserve > 0 && !ps.reloading) startReload();
      else if (ps.mag === 0 && ps.reserve === 0) {
        audio.playDryFire();
        hud.showHint('OUT OF AMMO // NO RESERVE', 1.5, true);
      }
    } else if (e.button === 2) {
      if (canInterruptReload()) {
        ps.reloading = false;
        ps.reloadT = 0;
        ps.shellReloadTimer = 0;
        rig.cancelReload();
        audio.cancelReload();
      }
      input.ads = true;
      rig.cancelInspect();
    }
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) {
      input.firing = false;
      ps.singleFired = false;
    }
    if (e.button === 2) input.ads = false;
  });
  window.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('wheel', (e) => {
    if (G.mode !== 'playing' || !player.alive) return;
    const now = performance.now();
    if (now - lastWheelTime < 120) return;
    lastWheelTime = now;
    const curIdx = WEAPONS.findIndex((w) => w.id === ps.weaponId);
    const dir = e.deltaY > 0 ? 1 : -1;
    const nextIdx = (curIdx + dir + WEAPONS.length) % WEAPONS.length;
    switchWeapon(WEAPONS[nextIdx].id);
  }, { passive: true });
  canvas.addEventListener('click', () => {
    if (G.mode === 'playing' && !debugMode && document.pointerLockElement !== canvas) requestLock();
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape') {
      if (G.mode === 'playing') pauseGame();
      else if (G.mode === 'paused' && performance.now() - lastLockChange > 260) resumeGame();
      return;
    }
    if (e.code === 'F3') {
      e.preventDefault();
      if (!e.repeat && (G.mode === 'playing' || G.mode === 'paused')) {
        setPerfHudSetting(!settings.showPerf);
      }
      return;
    }
    if (G.mode !== 'playing') return;
    if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    keys.add(e.code);
    if (e.code === 'Tab') {
      setScoreboardOpen(true);
    } else if (e.code === 'KeyG' && player.alive) {
      throwPlayerGrenade();
    } else if (e.code === 'KeyX' && player.alive) {
      throwPlayerSmoke();
    } else if (e.code === 'KeyE' && player.alive) {
      spotEnemy();
    } else if (e.code === 'KeyV' && player.alive) {
      activateStreak();
    } else if (e.code === 'KeyR' && player.alive) startReload();
    else if (e.code === 'KeyB' && player.alive) toggleFireMode();
    else if (e.code === 'KeyF' && player.alive) rig.startInspect();
    else if (e.code === 'KeyQ' && player.alive) switchWeapon(ps.prevWeaponId);
    else if (e.code.startsWith('Digit') && player.alive) {
      const idx = parseInt(e.code.slice(5), 10) - 1;
      if (idx >= 0 && idx < WEAPONS.length) switchWeapon(WEAPONS[idx].id);
    } else if (e.code === 'KeyC' && player.alive) {
      handleCrouchOrSlide();
    } else if (e.code === 'Space' && player.alive) {
      ps.jumpQueued = true;
      ps.jumpBuffer = JUMP_BUFFER;
    }
  });
  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
    if (e.code === 'Tab') setScoreboardOpen(false);
  });
  window.addEventListener('blur', () => {
    input.firing = false;
    input.ads = false;
    ps.singleFired = false;
    keys.clear();
    setScoreboardOpen(false);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      keys.clear();
      if (G.mode === 'playing' && !debugMode) pauseGame();
    }
  });

  /* ----------------------------- Combat helpers ----------------------------- */
  function rayCylinderY(ox, oy, oz, dx, dy, dz, cx, cz, yMin, yMax, r) {
    const fx = ox - cx;
    const fz = oz - cz;
    const a = dx * dx + dz * dz;
    let best = Infinity;
    if (a > 1e-8) {
      const b = 2 * (fx * dx + fz * dz);
      const c = fx * fx + fz * fz - r * r;
      const disc = b * b - 4 * a * c;
      if (disc >= 0) {
        const sq = Math.sqrt(disc);
        let t = (-b - sq) / (2 * a);
        if (t < 0) t = (-b + sq) / (2 * a);
        if (t >= 0) {
          const y = oy + dy * t;
          if (y >= yMin && y <= yMax) best = t;
        }
      }
    }
    if (Math.abs(dy) > 1e-7) {
      for (const yy of [yMin, yMax]) {
        const t = (yy - oy) / dy;
        if (t >= 0 && t < best) {
          const x = ox + dx * t - cx;
          const z = oz + dz * t - cz;
          if (x * x + z * z <= r * r) best = t;
        }
      }
    }
    return best;
  }

  function raycastCombatants(origin, dir, maxDist, { excludeBot = null, includePlayer = false, shooter = null } = {}) {
    let best = null;
    let bestT = maxDist;
    const ox = origin.x, oy = origin.y, oz = origin.z;
    const dx = dir.x, dy = dir.y, dz = dir.z;

    const test = (kind, bot, pos, eyeHeight, shielded) => {
      // Coarse bounding sphere reject (center y+1.0, radius 1.2 m)
      const cx = pos.x - ox;
      const cy = pos.y + 1.0 - oy;
      const cz = pos.z - oz;
      const cDist2 = cx * cx + cy * cy + cz * cz;
      if (cDist2 > 1.44) {
        const proj = cx * dx + cy * dy + cz * dz;
        if (proj < 0 || proj - 1.2 >= bestT || cDist2 - proj * proj > 1.44) return;
      }

      const isBot = kind === 'bot';
      // Head sphere (helmet included)
      let t = raySphere(ox, oy, oz, dx, dy, dz, pos.x, pos.y + (isBot ? 1.69 : eyeHeight + 0.02), pos.z, isBot ? 0.205 : 0.19);
      if (t < bestT) {
        bestT = t;
        best = { kind, bot, part: 'head', distance: t, shielded };
      }
      // Torso cylinder
      const tyMin = pos.y + (isBot ? 0.9 : 0.72);
      const tyMax = pos.y + (isBot ? 1.56 : Math.max(1.0, eyeHeight - 0.08));
      t = rayCylinderY(ox, oy, oz, dx, dy, dz, pos.x, pos.z, tyMin, tyMax, isBot ? 0.3 : 0.29);
      if (t < bestT) {
        bestT = t;
        best = { kind, bot, part: 'torso', distance: t, shielded };
      }
      // Legs cylinder
      const lyMax = pos.y + (isBot ? 0.92 : 0.75);
      t = rayCylinderY(ox, oy, oz, dx, dy, dz, pos.x, pos.z, pos.y + 0.02, lyMax, isBot ? 0.25 : 0.24);
      if (t < bestT) {
        bestT = t;
        best = { kind, bot, part: 'legs', distance: t, shielded };
      }
    };

    for (const b of bots.bots) {
      if (!b.alive || b === excludeBot) continue;
      // Friendly combatants never soak a round: bullets pass straight through allies.
      if (shooter && !bots.isEnemy(shooter, b.combatant)) continue;
      test('bot', b, b.pos, 0, b.spawnShield > 0);
    }
    if (includePlayer && player.alive && (!shooter || bots.isEnemy(shooter, player))) {
      test('player', null, ps.pos, ps.eyeHeight, player.spawnShield > 0);
    }
    if (best) {
      best.point = _chPoint.set(ox + dx * best.distance, oy + dy * best.distance, oz + dz * best.distance);
    }
    return best;
  }

  const _dir = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _upv = new THREE.Vector3();
  const _origin = new THREE.Vector3();
  const _muzzlePos = new THREE.Vector3();
  const _playerVel = new THREE.Vector3();
  const _bDir = new THREE.Vector3();
  const _bRight = new THREE.Vector3();
  const _bUp = new THREE.Vector3();
  const _bEnd = new THREE.Vector3();
  const _tmp = new THREE.Vector3();
  const _tmp2 = new THREE.Vector3();
  const _dmgProj = new THREE.Vector3();
  const _chPoint = new THREE.Vector3();
  const _playerHitPoint = new THREE.Vector3();
  const _playerHitDir = new THREE.Vector3();
  const _audioListener = { pos: camera.position, yaw: 0 };
  const _crateHooks = { effects, audio, listener: _audioListener, onDestroy: onCrateDestroyed };
  // Reusable per-shot aggregation buffers (cleared every shot) so firing allocates nothing.
  const _hitAggPool = [];
  let _hitAggCount = 0;
  function nextHitAgg() {
    let e = _hitAggPool[_hitAggCount];
    if (!e) {
      e = { dmg: 0, headshot: false, point: new THREE.Vector3(), normal: new THREE.Vector3(), dir: new THREE.Vector3() };
      _hitAggPool[_hitAggCount] = e;
    }
    _hitAggCount++;
    return e;
  }
  const _botHits = new Map();
  const _crateHits = new Map();
  const _barrelHits = new Map();
  const _botHits2 = new Map();
  const _botCrateHits = new Map();
  const _botBarrelHits = new Map();
  const _worldHit = {
    distance: 0,
    hit: false,
    point: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    surface: 'concrete',
    collider: null,
    kind: 'world',
  };

  function emitDamageNumber(worldPos, dmg, kind = 'body') {
    if (!settings.damageNumbers || !worldPos) return;
    const amount = Math.round(Number(dmg) || 0);
    if (amount < 1) return;
    _dmgProj.copy(worldPos);
    _dmgProj.y += 0.14;
    camera.updateMatrixWorld();
    _dmgProj.project(camera);
    if (_dmgProj.z < -1 || _dmgProj.z > 1) return;
    const x = (_dmgProj.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-_dmgProj.y * 0.5 + 0.5) * window.innerHeight;
    hud.spawnDamageNumber(x, y, amount, kind);
  }

  function handleProgressionEvent(type, extra = {}) {
    const res = progression.recordEvent(type, extra);
    if (G.mode === 'playing') {
      for (const c of res.completedContracts) {
        hud.showHint(`CONTRACT COMPLETE // +${c.rewardXp} XP`, 2.4);
        audio.playMedalChime('gold');
        hud.pushScoreEvent(c.rewardXp, `CONTRACT: ${c.label}`, 'amber');
      }
      if (res.rankedUp && res.newRank) {
        hud.showRankUp(res.newRank);
        audio.playRankUp();
      }
      hud.updateContracts(progression.getSummary().contracts);
    }
    return res;
  }

  function pickBarrageTarget() {
    const cp = Math.cos(ps.pitch);
    _dir.set(-Math.sin(ps.yaw) * cp, Math.sin(ps.pitch), -Math.cos(ps.yaw) * cp).normalize();
    _origin.copy(camera.position);
    const worldHit = raycastWorld(_origin, _dir, world.colliders, 90, _worldHit);
    const maxD = worldHit.hit ? worldHit.distance : 90;
    const botHit = raycastCombatants(_origin, _dir, maxD, { excludeBot: null, includePlayer: false });
    if (botHit && botHit.kind === 'bot' && botHit.bot && bots.isEnemy(player, botHit.bot.combatant)) {
      return new THREE.Vector3(clamp(botHit.bot.pos.x, -24, 24), 0, clamp(botHit.bot.pos.z, -24, 24));
    }
    if (worldHit.hit && Math.abs(worldHit.point.x) <= 27 && Math.abs(worldHit.point.z) <= 27 && worldHit.point.y < 8) {
      return new THREE.Vector3(clamp(worldHit.point.x, -24, 24), 0, clamp(worldHit.point.z, -24, 24));
    }
    // Aiming at sky or arena rim: target nearest alive enemy cluster
    let bestPos = null;
    let bestScore = Infinity;
    for (const b of bots.bots) {
      if (!b.alive || !bots.isEnemy(player, b.combatant)) continue;
      const d = Math.hypot(b.pos.x - ps.pos.x, b.pos.z - ps.pos.z);
      let neighbors = 0;
      for (const other of bots.bots) {
        if (other !== b && other.alive && bots.isEnemy(player, other.combatant)) {
          if (Math.hypot(other.pos.x - b.pos.x, other.pos.z - b.pos.z) < 9) neighbors++;
        }
      }
      const score = d - neighbors * 8;
      if (score < bestScore) {
        bestScore = score;
        bestPos = b.pos;
      }
    }
    if (bestPos) {
      return new THREE.Vector3(clamp(bestPos.x, -24, 24), 0, clamp(bestPos.z, -24, 24));
    }
    return new THREE.Vector3(
      clamp(ps.pos.x + _dir.x * 16, -24, 24),
      0,
      clamp(ps.pos.z + _dir.z * 16, -24, 24)
    );
  }

  function activateStreak() {
    if (G.mode !== 'playing' || !player.alive || !ps.readyStreak) return false;
    const reward = ps.readyStreak;
    ps.readyStreak = null;
    if (reward === 'overdrive') {
      ps.overdriveTimer = 10.0;
      player.hp = 100;
      player.armor = player.maxArmor;
      ps.adrenaline = Math.max(ps.adrenaline, 0.45);
      if (gradePass && gradePass.uniforms.uAdrenaline) {
        gradePass.uniforms.uAdrenaline.value = ps.adrenaline;
      }
      audio.playStreakReady('overdrive');
      hud.showHint('OVERDRIVE ACTIVE // SPEED + RELOAD BOOST', 2.2);
      hud.updateStreakDock({
        streak: player.streak,
        uavTimer: ps.uavTimer,
        overdriveTimer: ps.overdriveTimer,
        readyReward: ps.readyStreak,
        barrageActive: activeBarrages.length > 0,
      });
      return true;
    }
    if (reward === 'barrage') {
      const center = pickBarrageTarget();
      const delays = [0.75, 1.35, 1.95, 2.55];
      const baseIdx = activeBarrages.length;
      for (let i = 0; i < delays.length; i++) {
        const ang = (i / delays.length) * Math.PI * 2 + rand(-0.35, 0.35);
        const rad = i === 0 ? rand(0.15, 0.95) : rand(1.4, 3.8);
        const pos = new THREE.Vector3(
          clamp(center.x + Math.cos(ang) * rad, -24, 24),
          0.06,
          clamp(center.z + Math.sin(ang) * rad, -24, 24)
        );
        activeBarrages.push({
          pos,
          timer: delays[i],
          warned: false,
          warnAt: 0.75,
        });
      }
      const first = activeBarrages[baseIdx];
      if (first) {
        first.warned = true;
        effects.artilleryWarning(first.pos, 4.4, 0.75);
        audio.playArtilleryWhistle(first.pos, { pos: camera.position, yaw: ps.yaw });
      }
      audio.playStreakReady('barrage');
      hud.showHint('FOUNDRY BARRAGE INBOUND // 4 SHELLS', 2.4);
      hud.updateStreakDock({
        streak: player.streak,
        uavTimer: ps.uavTimer,
        overdriveTimer: ps.overdriveTimer,
        readyReward: ps.readyStreak,
        barrageActive: activeBarrages.length > 0,
      });
      return true;
    }
    return false;
  }

  function detonateBarrageShell(pos) {
    if (G.mode !== 'playing') return;
    const blastPos = new THREE.Vector3(pos.x, 0.45, pos.z);
    effects.explosion(blastPos);
    audio.playExplosion({ position: blastPos, listener: { pos: camera.position, yaw: ps.yaw } });

    const blastDist = camera.position.distanceTo(blastPos);
    if (blastDist < 18) {
      const k = 1 - blastDist / 18;
      ps.shake = Math.min(1.9, ps.shake + k * k * 1.55);
      ps.camPunchVelP += (Math.random() - 0.35) * k * 0.34;
      ps.camPunchVelR += (Math.random() - 0.5) * k * 0.46;
      addSuppression(k * 0.55);
    }

    bots.notifyShot(blastPos, player);
    world.destructibles?.damageInRadius(blastPos, 7.0, 175, {
      effects,
      audio,
      listener: { pos: camera.position, yaw: ps.yaw },
      onDestroy: onCrateDestroyed,
    });
    world.hazards?.triggerInRadius(blastPos, 7.2, player, 0.14, barrelHooks);

    const hits = evaluateBlastHits(blastPos, 7.6, 125, 2.2, combatantsList, world.colliders);
    let anyHitBot = false;
    let anyKillBot = false;

    for (let i = 0; i < hits.length; i++) {
      if (G.mode !== 'playing') break;
      const hit = hits[i];
      const c = hit.combatant;
      if (!c) continue;
      if (c.kind === 'bot' && c.bot) {
        if (!bots.isEnemy(player, c)) continue;
        const dmg = Math.round(hit.dmg);
        if (dmg <= 0) continue;
        const res = bots.damageBot(c.bot, dmg, player, {
          headshot: false,
          hitDir: hit.dir,
          weaponName: 'FOUNDRY BARRAGE',
          barrage: true,
        });
        if (res.hit) {
          anyHitBot = true;
          if (res.killed) anyKillBot = true;
          player.damageDealt += dmg;
          _tmp.set(c.bot.pos.x, c.bot.pos.y + 1.35, c.bot.pos.z);
          emitDamageNumber(_tmp, dmg, 'blast');
          effects.hitSpark(_tmp, hit.dir, res.killed ? [2.6, 0.65, 0.24] : [2.1, 0.5, 0.22], res.killed ? 16 : 10);
        }
      } else if (c.kind === 'player') {
        const selfDmg = hit.dmg * 0.35;
        if (selfDmg > 0) {
          damagePlayer(selfDmg, player, {
            headshot: false,
            barrage: true,
            weaponName: 'FOUNDRY BARRAGE',
            sourcePos: blastPos,
          });
        }
      }
    }

    if (anyHitBot) {
      hud.showHitmarker(false, anyKillBot);
      audio.hit({ headshot: false, kill: anyKillBot });
    }
  }

  function updateBarrages(dt) {
    if (!activeBarrages.length) return;
    for (let i = activeBarrages.length - 1; i >= 0; i--) {
      const sh = activeBarrages[i];
      sh.timer -= dt;
      if (!sh.warned && sh.timer <= sh.warnAt) {
        sh.warned = true;
        effects.artilleryWarning(sh.pos, 4.4, Math.max(0.25, sh.timer));
        audio.playArtilleryWhistle(sh.pos, { pos: camera.position, yaw: ps.yaw });
      }
      if (sh.timer <= 0) {
        activeBarrages.splice(i, 1);
        detonateBarrageShell(sh.pos);
        if (G.mode !== 'playing') {
          activeBarrages.length = 0;
          return;
        }
      }
    }
  }

  function handlePickup(p) {
    if (!p || !player.alive) return;
    if (p.hp > 0) {
      player.hp = Math.min(100, player.hp + p.hp);
    }
    if (p.armor > 0) {
      player.armor = Math.min(player.maxArmor, (player.armor || 0) + p.armor);
    }
    if (p.ammoFraction > 0) {
      const activeW = getWeapon();
      const activeAdd = Math.max(1, Math.round(activeW.magSize * p.ammoFraction));
      ps.reserve += activeAdd;
      if (ps.ammoByWeapon[ps.weaponId]) {
        ps.ammoByWeapon[ps.weaponId].reserve = ps.reserve;
      }
      for (const w of WEAPONS) {
        if (w.id === ps.weaponId) continue;
        const st = ps.ammoByWeapon[w.id];
        if (st) {
          st.reserve += Math.max(1, Math.round(w.magSize * p.ammoFraction * 0.5));
        }
      }
    }
    audio.playPickup(p.type);
    hud.showPickupToast(p.label, p.type);
  }

  function onCrateDestroyed(crate) {
    if (!crate || !crate.collider) return;
    const c = crate.collider;
    bots.nav.refreshRegion(c.minX - 0.6, c.maxX + 0.6, c.minZ - 0.6, c.maxZ + 0.6);
  }

  function onBarrelNavChange(barrel) {
    if (!barrel || !barrel.collider) return;
    const c = barrel.collider;
    bots.nav.refreshRegion(c.minX - 0.8, c.maxX + 0.8, c.minZ - 0.8, c.maxZ + 0.8);
  }

  function addSuppression(amount) {
    if (!player.alive || amount <= 0) return;
    ps.suppression = Math.min(1.0, ps.suppression + amount);
    ps.suppressHold = Math.max(ps.suppressHold, 1.35);
    if (ps.suppressAudioCooldown <= 0 && ps.suppression > 0.35) {
      ps.suppressAudioCooldown = 0.28;
      audio.playSuppressionPulse();
    }
  }

  function onBarrelExplode(barrel, attacker) {
    if (!barrel) return;
    const blastPos = new THREE.Vector3(barrel.x, barrel.y + 0.52, barrel.z);
    effects.explosion(blastPos);
    audio.playExplosion({ position: blastPos, listener: { pos: camera.position, yaw: ps.yaw } });

    const blastDist = camera.position.distanceTo(blastPos);
    if (blastDist < 16) {
      const k = 1 - blastDist / 16;
      ps.shake = Math.min(1.85, ps.shake + k * k * 1.45);
      ps.camPunchVelP += (Math.random() - 0.35) * k * 0.32;
      ps.camPunchVelR += (Math.random() - 0.5) * k * 0.44;
      addSuppression(k * 0.65);
    }

    bots.notifyShot(blastPos, attacker);
    world.destructibles?.damageInRadius(blastPos, 6.5, 160, {
      effects,
      audio,
      listener: { pos: camera.position, yaw: ps.yaw },
      onDestroy: onCrateDestroyed,
    });
    // Chain-trigger adjacent fuel barrels with staggered fuse
    world.hazards?.triggerInRadius(blastPos, 7.5, attacker, 0.18, barrelHooks);

    const hits = evaluateBlastHits(
      blastPos,
      BARREL_BLAST_RADIUS,
      BARREL_MAX_DAMAGE,
      BARREL_LETHAL_RADIUS,
      combatantsList,
      world.colliders
    );

    const attackerIsPlayer = !!attacker && attacker.kind === 'player';
    if (attackerIsPlayer && G.mode === 'playing') {
      handleProgressionEvent('barrel');
    }
    let anyHitBot = false;
    let anyKillBot = false;

    for (let i = 0; i < hits.length; i++) {
      if (G.mode !== 'playing') break;
      const hit = hits[i];
      const c = hit.combatant;
      if (!c) continue;
      if (c.kind === 'bot' && c.bot) {
        if (attacker && attacker !== c && !bots.isEnemy(attacker, c)) continue;
        const dmg = Math.round(hit.dmg);
        if (dmg <= 0) continue;
        const res = bots.damageBot(c.bot, dmg, attacker, {
          headshot: false,
          hitDir: hit.dir,
          weaponName: 'FUEL BARREL',
          explosiveBarrel: true,
        });
        if (res.hit) {
          _tmp.set(c.bot.pos.x, c.bot.pos.y + 1.1, c.bot.pos.z);
          if (attackerIsPlayer) {
            anyHitBot = true;
            if (res.killed) anyKillBot = true;
            player.damageDealt += dmg;
            emitDamageNumber(_tmp, dmg, 'blast');
          }
          effects.hitSpark(_tmp, hit.dir, res.killed ? [2.5, 0.62, 0.24] : [2.0, 0.48, 0.22], res.killed ? 16 : 9);
        }
      } else if (c.kind === 'player') {
        if (attacker && attacker !== player && !bots.isEnemy(attacker, player)) continue;
        const pDmg = attacker === player ? hit.dmg * 0.6 : hit.dmg * 0.85;
        if (pDmg > 0) {
          damagePlayer(pDmg, attacker, {
            headshot: false,
            explosiveBarrel: true,
            weaponName: 'FUEL BARREL',
            sourcePos: blastPos,
          });
        }
      }
    }

    if (anyHitBot && attackerIsPlayer) {
      hud.showHitmarker(false, anyKillBot);
      audio.hit({ headshot: false, kill: anyKillBot });
    }
  }

  const barrelHooks = {
    effects,
    audio,
    listener: _audioListener,
    onExplode: onBarrelExplode,
    onNavChange: onBarrelNavChange,
  };

  function handleBlastDamage(blast) {
    if (!blast || G.mode !== 'playing') return;
    const blastDist = camera.position.distanceTo(blast.pos);
    if (blastDist < 14) {
      const k = 1 - blastDist / 14;
      ps.shake = Math.min(1.6, ps.shake + k * k * 1.15);
      ps.camPunchVelP += (Math.random() - 0.35) * k * 0.25;
      ps.camPunchVelR += (Math.random() - 0.5) * k * 0.38;
      addSuppression(k * 0.42);
    }
    bots.notifyShot(blast.pos, blast.thrower);
    world.destructibles?.damageInRadius(blast.pos, blast.radius * 0.78, 145, {
      effects,
      audio,
      listener: { pos: camera.position, yaw: ps.yaw },
      onDestroy: onCrateDestroyed,
    });
    world.hazards?.triggerInRadius(blast.pos, blast.radius * 0.85, blast.thrower, 0.14, barrelHooks);

    const thrower = blast.thrower;
    const throwerIsPlayer = !!thrower && thrower.kind === 'player';
    let anyHitBot = false;
    let anyKillBot = false;

    for (let i = 0; i < blast.hits.length; i++) {
      if (G.mode !== 'playing') break;
      const hit = blast.hits[i];
      const c = hit.combatant;
      if (!c) continue;
      if (c.kind === 'bot' && c.bot) {
        if (thrower && thrower !== c && !bots.isEnemy(thrower, c)) continue;
        const dmg = Math.round(hit.dmg);
        if (dmg <= 0) continue;
        const res = bots.damageBot(c.bot, dmg, thrower, {
          headshot: false,
          hitDir: hit.dir,
          weaponName: 'FRAG GRENADE',
          grenade: true,
        });
        if (res.hit) {
          _tmp.set(c.bot.pos.x, c.bot.pos.y + 1.1, c.bot.pos.z);
          if (throwerIsPlayer) {
            anyHitBot = true;
            if (res.killed) anyKillBot = true;
            player.damageDealt += dmg;
            emitDamageNumber(_tmp, dmg, 'blast');
          }
          effects.hitSpark(_tmp, hit.dir, res.killed ? [2.3, 0.58, 0.26] : [1.9, 0.42, 0.22], res.killed ? 14 : 8);
        }
      } else if (c.kind === 'player') {
        if (thrower && thrower !== player && !bots.isEnemy(thrower, player)) continue;
        const selfDmg = hit.dmg * 0.65;
        if (selfDmg > 0) {
          damagePlayer(selfDmg, thrower, {
            headshot: false,
            grenade: true,
            weaponName: 'FRAG GRENADE',
            sourcePos: blast.pos,
          });
        }
      }
    }

    if (anyHitBot && throwerIsPlayer) {
      hud.showHitmarker(false, anyKillBot);
      audio.hit({ headshot: false, kill: anyKillBot });
    }
  }

  function checkBulletWhiz(origin, rayDir, rayEndDist) {
    if (!player.alive) return false;
    const cx = camera.position.x - origin.x;
    const cy = camera.position.y - origin.y;
    const cz = camera.position.z - origin.z;
    const shooterDist = Math.hypot(cx, cy, cz);
    if (shooterDist <= 3.0) return false;
    const proj = cx * rayDir.x + cy * rayDir.y + cz * rayDir.z;
    if (proj <= 1.5 || proj >= rayEndDist) return false;
    const px = origin.x + rayDir.x * proj;
    const py = origin.y + rayDir.y * proj;
    const pz = origin.z + rayDir.z * proj;
    const dx = px - camera.position.x;
    const dy = py - camera.position.y;
    const dz = pz - camera.position.z;
    const missDist = Math.hypot(dx, dy, dz);
    if (missDist >= 2.4 || missDist <= 0.05) return false;
    const rx = Math.cos(ps.yaw);
    const rz = -Math.sin(ps.yaw);
    const hLen = Math.hypot(dx, dz) || 1;
    const pan = clamp((dx * rx + dz * rz) / hLen, -1, 1);
    const proximity = 1 - missDist / 2.4;
    audio.playBulletWhiz(pan, proximity);
    // Directional flinch is visual only; a near miss never redirects a shot.
    ps.camPunchVelR += pan * proximity * 0.12;
    addSuppression(0.08 + proximity * proximity * 0.42);
    return true;
  }

  function startReload() {
    const w = getWeapon();
    if (!player.alive || ps.reloading || ps.mag >= w.magSize || ps.reserve <= 0 || G.mode !== 'playing') return;
    ps.reloading = true;
    ps.reloadT = 0;
    ps.shellReloadTimer = 0;
    ps.reloadIsEmpty = ps.mag === 0;
    ps.reloadDur = w.reloadType === 'shell' ? w.shellTime : (ps.reloadIsEmpty ? w.reloadEmpty : w.reloadTactical);
    ps.autoReloadTimer = 0;
    rig.startReload(ps.reloadDur, ps.reloadIsEmpty);
    if (w.reloadType === 'shell') audio.playShellInsert();
    else audio.startReload(ps.reloadDur, ps.reloadIsEmpty);
  }

  function finishReload() {
    const w = getWeapon();
    const need = w.magSize - ps.mag;
    const take = Math.min(need, ps.reserve);
    ps.mag += take;
    ps.reserve -= take;
    if (ps.ammoByWeapon[ps.weaponId]) {
      ps.ammoByWeapon[ps.weaponId].mag = ps.mag;
      ps.ammoByWeapon[ps.weaponId].reserve = ps.reserve;
    }
    ps.reloading = false;
    ps.reloadT = 0;
    ps.shellReloadTimer = 0;
    if (take > 0) hud.showHint('MAGAZINE READY // KEEP MOVING', 1.1);
    else hud.showHint('NO RESERVE AMMO', 1.4, true);
  }

  function fireShot() {
    if (G.mode !== 'playing' || !player.alive || ps.reloading) return false;
    if (ps.mag <= 0) return false;

    const w = getWeapon();
    ps.mag--;
    if (ps.ammoByWeapon[ps.weaponId]) ps.ammoByWeapon[ps.weaponId].mag = ps.mag;
    player.shots++;

    const yaw = ps.yaw;
    const pitch = ps.pitch;
    const cp = Math.cos(pitch);
    const baseDx = -Math.sin(yaw) * cp;
    const baseDy = Math.sin(pitch);
    const baseDz = -Math.cos(yaw) * cp;
    _right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    _tmp2.set(baseDx, baseDy, baseDz).normalize();
    _upv.crossVectors(_right, _tmp2).normalize();

    const adsAmt = clamp(rig.adsAmount, 0, 1);
    const spd = Math.hypot(ps.velX, ps.velZ);
    const moveSpread = clamp(spd / 5.0, 0, 1) * (w.moveSpreadHip + (w.moveSpreadAds - w.moveSpreadHip) * adsAmt);
    let spread = w.hipSpread + (w.adsSpread - w.hipSpread) * adsAmt + moveSpread + ps.bloom + (!ps.onGround ? w.airSpread : 0);
    if (ps.crouching) spread *= 0.72;

    const pellets = w.pellets || 1;
    const pelletSpread = (w.pelletSpread || 0) + ((w.pelletSpreadAds || 0) - (w.pelletSpread || 0)) * adsAmt;
    _origin.copy(camera.position);
    const muzzle = rig.getMuzzleWorld(_muzzlePos);

    const botHits = _botHits;
    botHits.clear();
    const crateHits = _crateHits;
    crateHits.clear();
    const barrelHits = _barrelHits;
    barrelHits.clear();
    _hitAggCount = 0;
    let tracerCount = 0;
    let decalCount = 0;
    let anyHit = false;
    let anyHead = false;
    let anyKill = false;
    let anyBarrelHit = false;

    for (let pi = 0; pi < pellets; pi++) {
      const ang = rand(0, Math.PI * 2);
      const cone = pellets > 1 ? Math.max(0.0005, spread + pelletSpread) : Math.max(0.0005, spread);
      const rad = Math.sqrt(Math.random()) * Math.tan(cone);
      _dir.set(baseDx, baseDy, baseDz).addScaledVector(_right, Math.cos(ang) * rad).addScaledVector(_upv, Math.sin(ang) * rad).normalize();

      const worldHit = raycastWorld(_origin, _dir, world.colliders, 150, _worldHit);
      const maxD = worldHit.hit ? worldHit.distance : 150;
      const ch = raycastCombatants(_origin, _dir, maxD, { excludeBot: null, includePlayer: false, shooter: player });
      let endPoint;

      if (ch) {
        endPoint = ch.point;
        if (ch.shielded) {
          effects.hitSpark(ch.point, _dir, [0.45, 1.75, 2.6], pellets > 1 ? 4 : 10);
        } else if (bots.isEnemy(player, ch.bot.combatant)) {
          const mult = ch.part === 'head' ? w.headMult : ch.part === 'legs' ? w.legMult : 1.0;
          const distSpan = Math.max(1, w.falloffEnd - w.falloffStart);
          const distT = clamp((ch.distance - w.falloffStart) / distSpan, 0, 1);
          const baseDmg = w.damage - distT * (w.damage - w.damageFar);
          const dmg = Math.round(baseDmg * mult);
          const prev = botHits.get(ch.bot);
          if (prev) {
            prev.dmg += dmg;
            if (ch.part === 'head') prev.headshot = true;
            prev.point.copy(ch.point);
            prev.dir.copy(_dir);
          } else {
            const e = nextHitAgg();
            e.dmg = dmg;
            e.headshot = ch.part === 'head';
            e.point.copy(ch.point);
            e.dir.copy(_dir);
            botHits.set(ch.bot, e);
          }
        }
      } else if (worldHit.hit) {
        endPoint = worldHit.point;
        const cCol = worldHit.collider;
        if (cCol && cCol.barrelId !== undefined && world.hazards) {
          const bMul = w.id === 'sniper' ? 1.35 : 1.0;
          const distSpan = Math.max(1, w.falloffEnd - w.falloffStart);
          const distT = clamp((worldHit.distance - w.falloffStart) / distSpan, 0, 1);
          const bDmg = (w.damage - distT * (w.damage - w.damageFar)) * bMul;
          barrelHits.set(cCol.barrelId, (barrelHits.get(cCol.barrelId) || 0) + bDmg);
          effects.hitSpark(worldHit.point, worldHit.normal, [2.6, 1.25, 0.35], 7);
        } else if (cCol && cCol.destructibleId !== undefined && world.destructibles) {
          const cMul = w.id === 'sniper' ? 1.25 : 1.0;
          const distSpan = Math.max(1, w.falloffEnd - w.falloffStart);
          const distT = clamp((worldHit.distance - w.falloffStart) / distSpan, 0, 1);
          const cDmg = (w.damage - distT * (w.damage - w.damageFar)) * cMul;
          const prevC = crateHits.get(cCol.destructibleId);
          if (prevC) {
            prevC.dmg += cDmg;
            prevC.point.copy(worldHit.point);
            prevC.normal.copy(worldHit.normal);
          } else {
            const e = nextHitAgg();
            e.dmg = cDmg;
            e.point.copy(worldHit.point);
            e.normal.copy(worldHit.normal);
            crateHits.set(cCol.destructibleId, e);
          }
        } else if (decalCount < 4) {
          effects.impact(worldHit.point, worldHit.normal, worldHit.surface);
          decalCount++;
        }
      } else {
        endPoint = _tmp.copy(_origin).addScaledVector(_dir, 95);
      }

      if (tracerCount < 5) {
        effects.tracer(muzzle, endPoint, w.flashScale || 1);
        tracerCount++;
      }
    }

    if (barrelHits.size > 0 && world.hazards) {
      _audioListener.yaw = ps.yaw;
      barrelHooks.listener = _audioListener;
      for (const [bid, dmg] of barrelHits.entries()) {
        const res = world.hazards.damage(bid, dmg, player, barrelHooks);
        if (res.hit) anyBarrelHit = true;
      }
    }

    if (crateHits.size > 0 && world.destructibles) {
      _audioListener.yaw = ps.yaw;
      for (const [cid, agg] of crateHits.entries()) {
        world.destructibles.damage(cid, agg.dmg, agg.point, agg.normal, _crateHooks);
      }
    }

    for (const [bot, agg] of botHits.entries()) {
      const res = bots.damageBot(bot, agg.dmg, player, { headshot: agg.headshot, hitDir: agg.dir, weaponName: w.name });
      if (res.hit) {
        anyHit = true;
        if (agg.headshot) anyHead = true;
        if (res.killed) anyKill = true;
        player.damageDealt += agg.dmg;
        emitDamageNumber(agg.point, agg.dmg, agg.headshot ? 'head' : 'body');
        effects.hitSpark(agg.point, agg.dir, res.killed ? [2.3, 0.58, 0.26] : [1.9, 0.42, 0.22], res.killed ? 14 : 8);
      }
    }
    if (anyHit) {
      player.hits++;
      hud.showHitmarker(anyHead, anyKill);
      audio.hit({ headshot: anyHead, kill: anyKill });
    } else if (anyBarrelHit) {
      hud.showHitmarker(false, false);
      audio.hit({ headshot: false, kill: false });
    }

    _playerVel.set(ps.velX, ps.velY, ps.velZ);
    effects.muzzleFlash(w.flashScale || 1);
    effects.ejectShell(rig.getEjectWorld(_tmp2), camera.quaternion, _playerVel, w.shellColor);
    rig.onFire(w);
    audio.playShot({ isPlayer: true, weapon: w.id });
    if (w.id === 'shotgun') audio.playPumpRack();
    else if (w.id === 'sniper') audio.playBoltCycle();
    bots.notifyShot(ps.pos, player);

    // Per-weapon recoil curve with velocity impulse climb & horizontal drift
    const moveFactor = 1 + clamp(spd / 5.5, 0, 1) * 0.14;
    const stanceMul = (1.12 - 0.32 * adsAmt) * (ps.crouching ? 0.68 : 1.0) * moveFactor * (!ps.onGround ? 1.32 : 1.0);
    const shotIdx = ps.burstCount;
    const firstShot = shotIdx === 0;
    const baseV = shotIdx === 0 ? w.recoilV[0] : shotIdx < 5 ? w.recoilV[1] : w.recoilV[2];
    // First round out of a fresh burst is the most accurate: tighter climb and drift.
    const vKick = baseV * stanceMul * (firstShot ? 0.88 : 1) * rand(0.9, 1.12);
    const hKick = firstShot
      ? rand(-w.recoilH[1], w.recoilH[1]) * 0.5 * stanceMul
      : shotIdx < 4
        ? (w.recoilH[0] + rand(-w.recoilH[1], w.recoilH[1])) * stanceMul
        : (Math.sin(shotIdx * 1.15) * w.recoilH[2] + rand(-w.recoilH[3], w.recoilH[3])) * stanceMul;

    ps.recoilVelPitch += vKick * 24;
    ps.recoilVelYaw += hKick * 24;
    ps.recoilRecoverDelay = (ps.fireMode === 'single' || w.modes.length <= 1) ? 0.065 : 0.095;

    // Visual punch scales with weapon heft and is reduced while aiming down sights.
    const cpMul = (w.camPunchMul || 1.0) * (1 - 0.4 * adsAmt) * (0.82 + 0.22 * (w.heft || 1));
    ps.camPunchVelP += vKick * 6.5 * cpMul;
    ps.camPunchVelY += hKick * 4.0 * cpMul;
    ps.camPunchVelR += rand(-1, 1) * 0.08 * stanceMul * cpMul;

    // When aimed, let visible recoil dominate over random dispersion.
    const aimedBloom = w.bloomPerShotAds * (w.defaultMode === 'auto' ? 0.55 : 1);
    const bloomAdd = w.bloomPerShotHip + (aimedBloom - w.bloomPerShotHip) * adsAmt;
    const bloomCap = w.bloomMaxHip + (w.bloomMaxAds - w.bloomMaxHip) * adsAmt;
    ps.bloom = Math.min(bloomCap, ps.bloom + bloomAdd);
    ps.barrelHeat = Math.min(12, ps.barrelHeat + 1);
    if (ps.barrelHeat === 3) ps.barrelSmokeTimer = 0; // first puff right as the barrel gets hot
    ps.burstCount++;
    ps.timeSinceShot = 0;
    ps.fireCooldown = w.fireInterval;
    if (ps.fireMode === 'single' || ps.fireMode === 'pump' || ps.fireMode === 'bolt') ps.singleFired = true;

    if (ps.mag === 0 && ps.reserve > 0) ps.autoReloadTimer = 0.28;
    return true;
  }

  function handleBotFire(bot, origin, dir, damage, intendedTarget, weaponMeta = null) {
    if (G.mode !== 'playing') return;
    const wId = (weaponMeta && weaponMeta.weaponId) || bot.weaponId || 'akm';
    const wName = (weaponMeta && weaponMeta.weaponName) || bot.weaponName || 'KALASAG-47';
    const botFlash = (WEAPON_BY_ID[wId] && WEAPON_BY_ID[wId].flashScale) || 1;
    _audioListener.yaw = ps.yaw;
    audio.playShot({ position: origin, listener: _audioListener, isPlayer: false, gain: 0.92, weapon: wId });

    const pellets = weaponMeta && weaponMeta.pellets > 1 ? weaponMeta.pellets : 1;
    const pelletSpread = (weaponMeta && weaponMeta.pelletSpread) || 0;
    const perRayDamage = pellets > 1
      ? ((weaponMeta && weaponMeta.pelletDamage) || damage / pellets)
      : damage;

    if (pellets <= 1) {
      const worldHit = raycastWorld(origin, dir, world.colliders, 125, _worldHit);
      const maxD = worldHit.hit ? worldHit.distance : 125;
      const ch = raycastCombatants(origin, dir, maxD, { excludeBot: bot, includePlayer: true, shooter: bot.combatant });
      let endPoint;
      let rayDist = 85;
      let hitPlayer = false;

      if (ch) {
        endPoint = ch.point;
        rayDist = ch.distance;
        if (ch.shielded) {
          effects.hitSpark(ch.point, dir, [0.45, 1.75, 2.6], 9);
        } else if (ch.kind === 'player') {
          if (bots.isEnemy(bot.combatant, player)) {
            hitPlayer = true;
            const mult = ch.part === 'head' ? 1.55 : ch.part === 'legs' ? 0.72 : 1.0;
            damagePlayer(perRayDamage * mult, bot.combatant, {
              headshot: ch.part === 'head',
              weaponName: wName,
              sourcePos: origin,
            });
            effects.hitSpark(ch.point, dir, [1.5, 0.55, 0.35], 6);
          }
        } else {
          const other = ch.bot;
          if (bots.isEnemy(bot.combatant, other.combatant)) {
            const mult = ch.part === 'head' ? 1.55 : ch.part === 'legs' ? 0.72 : 1.0;
            const res = bots.damageBot(other, perRayDamage * mult, bot.combatant, {
              headshot: ch.part === 'head',
              hitDir: dir,
              weaponName: wName,
            });
            if (res.hit) effects.hitSpark(ch.point, dir, [1.85, 0.55, 0.3], 7);
          }
        }
      } else if (worldHit.hit) {
        endPoint = worldHit.point;
        rayDist = worldHit.distance;
        const cCol = worldHit.collider;
        if (cCol && cCol.barrelId !== undefined && world.hazards) {
          _audioListener.yaw = ps.yaw;
          barrelHooks.listener = _audioListener;
          world.hazards.damage(cCol.barrelId, perRayDamage * 0.6, bot.combatant, barrelHooks);
          effects.hitSpark(worldHit.point, worldHit.normal, [2.4, 1.15, 0.3], 5);
        } else if (cCol && cCol.destructibleId !== undefined && world.destructibles) {
          _audioListener.yaw = ps.yaw;
          world.destructibles.damage(cCol.destructibleId, perRayDamage * 0.45, worldHit.point, worldHit.normal, _crateHooks);
        } else {
          effects.impact(worldHit.point, worldHit.normal, worldHit.surface);
        }
      } else {
        endPoint = _bEnd.copy(origin).addScaledVector(dir, 85);
      }
      if (!hitPlayer && bots.isEnemy(bot.combatant, player)) checkBulletWhiz(origin, dir, rayDist);
      effects.tracer(origin, endPoint, botFlash);
      return;
    }

    // Multi-pellet bot blast (e.g. BAGANI shotgun): aggregate per-target damage and cap decals/tracers
    _bRight.set(-dir.z, 0, dir.x);
    if (_bRight.lengthSq() < 1e-5) _bRight.set(1, 0, 0);
    _bRight.normalize();
    _bUp.crossVectors(_bRight, dir).normalize();

    const botHits = _botHits2;
    botHits.clear();
    const botCrateHits = _botCrateHits;
    botCrateHits.clear();
    const botBarrelHits = _botBarrelHits;
    botBarrelHits.clear();
    _hitAggCount = 0;
    let playerDmg = 0;
    let playerHead = false;
    let playerHit = false;
    let playerHitDirSet = false;
    let whizTriggered = false;
    let decalCount = 0;
    let tracerCount = 0;

    for (let pi = 0; pi < pellets; pi++) {
      const ang = rand(0, Math.PI * 2);
      const rad = Math.sqrt(Math.random()) * Math.tan(Math.max(0.0005, pelletSpread));
      _bDir.copy(dir).addScaledVector(_bRight, Math.cos(ang) * rad).addScaledVector(_bUp, Math.sin(ang) * rad).normalize();

      const worldHit = raycastWorld(origin, _bDir, world.colliders, 90, _worldHit);
      const maxD = worldHit.hit ? worldHit.distance : 90;
      const ch = raycastCombatants(origin, _bDir, maxD, { excludeBot: bot, includePlayer: true, shooter: bot.combatant });
      let endPoint;
      let rayDist = 65;

      if (ch) {
        endPoint = ch.point;
        rayDist = ch.distance;
        if (ch.shielded) {
          if (pi < 3) effects.hitSpark(ch.point, _bDir, [0.45, 1.75, 2.6], 4);
        } else if (ch.kind === 'player') {
          if (bots.isEnemy(bot.combatant, player)) {
            const mult = ch.part === 'head' ? 1.55 : ch.part === 'legs' ? 0.72 : 1.0;
            playerDmg += perRayDamage * mult;
            if (ch.part === 'head') playerHead = true;
            playerHit = true;
            _playerHitPoint.copy(ch.point);
            if (!playerHitDirSet) {
              _playerHitDir.copy(_bDir);
              playerHitDirSet = true;
            }
          }
        } else {
          const other = ch.bot;
          if (bots.isEnemy(bot.combatant, other.combatant)) {
            const mult = ch.part === 'head' ? 1.55 : ch.part === 'legs' ? 0.72 : 1.0;
            const prev = botHits.get(other);
            if (prev) {
              prev.dmg += perRayDamage * mult;
              if (ch.part === 'head') prev.headshot = true;
              prev.point.copy(ch.point);
            } else {
              const e = nextHitAgg();
              e.dmg = perRayDamage * mult;
              e.headshot = ch.part === 'head';
              e.point.copy(ch.point);
              e.dir.copy(_bDir);
              botHits.set(other, e);
            }
          }
        }
      } else if (worldHit.hit) {
        endPoint = worldHit.point;
        rayDist = worldHit.distance;
        const cCol = worldHit.collider;
        if (cCol && cCol.barrelId !== undefined && world.hazards) {
          botBarrelHits.set(cCol.barrelId, (botBarrelHits.get(cCol.barrelId) || 0) + perRayDamage * 0.6);
        } else if (cCol && cCol.destructibleId !== undefined && world.destructibles) {
          const prevC = botCrateHits.get(cCol.destructibleId);
          if (prevC) {
            prevC.dmg += perRayDamage * 0.45;
          } else {
            const e = nextHitAgg();
            e.dmg = perRayDamage * 0.45;
            e.point.copy(worldHit.point);
            e.normal.copy(worldHit.normal);
            botCrateHits.set(cCol.destructibleId, e);
          }
        } else if (decalCount < 3) {
          effects.impact(worldHit.point, worldHit.normal, worldHit.surface);
          decalCount++;
        }
      } else {
        endPoint = _bEnd.copy(origin).addScaledVector(_bDir, 65);
      }

      if (!whizTriggered && playerDmg <= 0 && (!ch || ch.kind !== 'player') && bots.isEnemy(bot.combatant, player)) {
        if (checkBulletWhiz(origin, _bDir, rayDist)) whizTriggered = true;
      }
      if (tracerCount < 4) {
        effects.tracer(origin, endPoint, botFlash);
        tracerCount++;
      }
    }

    if (botBarrelHits.size > 0 && world.hazards) {
      _audioListener.yaw = ps.yaw;
      barrelHooks.listener = _audioListener;
      for (const [bid, dmg] of botBarrelHits.entries()) {
        world.hazards.damage(bid, dmg, bot.combatant, barrelHooks);
      }
    }

    if (botCrateHits.size > 0 && world.destructibles) {
      _audioListener.yaw = ps.yaw;
      for (const [cid, agg] of botCrateHits.entries()) {
        world.destructibles.damage(cid, agg.dmg, agg.point, agg.normal, _crateHooks);
      }
    }

    if (playerDmg > 0 && G.mode === 'playing') {
      damagePlayer(playerDmg, bot.combatant, {
        headshot: playerHead,
        weaponName: wName,
        sourcePos: origin,
      });
      if (playerHit) effects.hitSpark(_playerHitPoint, playerHitDirSet ? _playerHitDir : dir, [1.5, 0.55, 0.35], 7);
    }

    for (const [other, agg] of botHits.entries()) {
      if (G.mode !== 'playing') break;
      const res = bots.damageBot(other, agg.dmg, bot.combatant, {
        headshot: agg.headshot,
        hitDir: agg.dir,
        weaponName: wName,
      });
      if (res.hit) effects.hitSpark(agg.point, agg.dir, [1.85, 0.55, 0.3], 8);
    }
  }

  function damagePlayer(amount, attacker, info = {}) {
    if (G.mode !== 'playing' || !player.alive || player.spawnShield > 0) return;
    if (attacker && attacker !== player && !bots.isEnemy(attacker, player)) return;
    let hpDamage = amount;
    if (player.armor > 0 && !info.headshot) {
      const prevArmor = player.armor;
      const absorbed = Math.min(player.armor, amount * 0.5);
      player.armor = Math.max(0, player.armor - absorbed);
      if (player.armor < 1e-6) player.armor = 0;
      hpDamage = amount - absorbed;
      const broken = prevArmor > 0 && player.armor === 0;
      hud.flashArmor(broken);
      if (broken) {
        audio.playArmorBreak();
        _tmp.set(
          ps.pos.x - Math.sin(ps.yaw) * 0.65,
          ps.pos.y + ps.eyeHeight - 0.18,
          ps.pos.z - Math.cos(ps.yaw) * 0.65
        );
        _tmp2.set(Math.sin(ps.yaw), 0.25, Math.cos(ps.yaw));
        effects.armorBreakSpark(_tmp, _tmp2);
      }
    }

    const srcPos = info.sourcePos || (attacker && attacker.bot && attacker.bot.pos) || null;
    if (srcPos && Number.isFinite(srcPos.x) && Number.isFinite(srcPos.z)) {
      const dx = srcPos.x - ps.pos.x;
      const dz = srcPos.z - ps.pos.z;
      if (dx * dx + dz * dz > 1e-4) {
        const sinY = Math.sin(ps.yaw);
        const cosY = Math.cos(ps.yaw);
        const fwdDot = dx * (-sinY) + dz * (-cosY);
        const rightDot = dx * cosY + dz * (-sinY);
        hud.showDamageDirection(Math.atan2(rightDot, fwdDot), clamp(amount / 28, 0.4, 1.0));
      }
    }

    player.hp = Math.max(0, player.hp - hpDamage);
    ps.lastDamageTime = G.elapsed;
    ps.damageAge = 0;
    G.damageFlash = Math.min(1, G.damageFlash + 0.56);
    ps.shake = Math.min(1.25, ps.shake + 0.52);
    ps.camPunchVelP += rand(0.05, 0.14);
    ps.camPunchVelR += rand(-0.22, 0.22);
    audio.hurt();
    if (player.hp <= 0) killPlayer(attacker, info);
  }

  function killPlayer(killer, info = {}) {
    if (!player.alive) return;
    cancelWeaponSwap();
    player.alive = false;
    player.hp = 0;
    player.deaths++;
    player.streak = 0;
    ps.multiKillCount = 0;
    ps.multiKillTimer = 0;
    ps.slideTimer = 0;
    ps.slideGraceTimer = 0;
    ps.slideCooldown = 0;
    ps.slideDustTimer = 0;
    ps.killFovKick = 0;
    ps.uavTimer = 0;
    ps.overdriveTimer = 0;
    ps.readyStreak = null;
    ps.streakAwarded.clear();
    ps.adrenaline = 0;
    bots.setUavReveal(false);
    progression.resetCombo();
    hud.updateCombo(1, 0);
    hud.updateStreakDock({
      streak: 0,
      uavTimer: 0,
      overdriveTimer: 0,
      readyReward: null,
      barrageActive: activeBarrages.length > 0,
    });
    ps.suppression = 0;
    ps.suppressHold = 0;
    hud.setSuppression(0);
    ps.reloading = false;
    ps.reloadT = 0;
    ps.shellReloadTimer = 0;
    ps.autoReloadTimer = 0;
    ps.respawnTimer = RESPAWN_TIME;
    ps.velX = 0;
    ps.velZ = 0;
    ps.velY = 0;
    ps.adsActive = false;
    ps.deathDrop = 0;
    ps.deathRoll = rand(-0.32, 0.32);
    ps.shake = 1.0;
    input.firing = false;
    input.ads = false;
    ps.singleFired = false;
    rig.cancelReload();
    audio.cancelReload();
    audio.death();
    hud.crosshair.style.opacity = '0';
    if (hud.scopeOverlay) hud.scopeOverlay.style.opacity = '0';
    hud.spawnShield.classList.add('is-hidden');
    if (killer && killer !== player) registerKill(killer, player, info);
    else if (killer === player) {
      if (settings.gameMode === 'conquest' && player.team) objectives.onKill(player.team);
      hud.addFeed(null, player, info, player);
      const standings = getStandings();
      hud.updateLeaderboard(standings);
      if (scoreboardOpen) refreshScoreboard();
    }
    if (G.mode !== 'playing') return;
    const killerLabel = killer === player
      ? (info.explosiveBarrel ? 'YOUR OWN BARREL' : 'YOUR OWN FRAG')
      : (killer ? killer.name : 'THE YARD');
    hud.showRespawn(killerLabel);
  }

  function registerKill(killer, victim, info = {}) {
    const killerIsPlayer = !!killer && killer.kind === 'player';
    const victimIsPlayer = !!victim && victim.kind === 'player';
    const w = getWeapon();
    const bonus = w.killBonus || 30;
    const isConquest = settings.gameMode === 'conquest';
    const isGunGame = settings.gameMode === 'gungame';

    // Capture pre-kill states (victim streak, leader status, first blood) before mutation
    const victimStreak = (!victimIsPlayer && victim && victim.bot) ? (botStreaks.get(victim.bot) || 0) : 0;
    const preStandings = killerIsPlayer && !victimIsPlayer ? getStandings() : null;
    const topOverall = preStandings ? preStandings[0] : null;
    const topBot = preStandings
      ? preStandings.find((s) => s.kind === 'bot' && (!isConquest || s.team !== 'blue'))
      : null;
    const isLeader =
      killerIsPlayer &&
      !victimIsPlayer &&
      !!victim &&
      !!victim.bot &&
      victim.bot.kills > 0 &&
      ((topOverall && topOverall.name === victim.name) || (topBot && topBot.name === victim.name));
    const isFirstBlood = !matchFirstBloodDone;
    if (killer && killer !== victim) {
      matchFirstBloodDone = true;
    }

    // Nemesis assignment when a bot eliminates the player
    if (victimIsPlayer && killer && killer.kind === 'bot') {
      ps.nemesisName = killer.name;
      bots.setNemesis(ps.nemesisName);
    }

    // Spot assist when an ally finishes an enemy spotted by the player
    if (!victimIsPlayer && victim && victim.bot && victim.bot.spottedTimer > 0 && victim.bot.spottedBy === player && !killerIsPlayer && killer && (!isConquest || !bots.isEnemy(killer, player))) {
      player.assists += 1;
      player.score += 25;
      hud.pushScoreEvent(25, 'SPOT ASSIST', 'blue');
      handleProgressionEvent('assist');
    }

    if (!victimIsPlayer && victim && victim.bot) {
      botStreaks.set(victim.bot, 0);
      if (victim.bot.pos && G.mode === 'playing') {
        pickups.spawnDrop(victim.bot.pos.x, victim.bot.pos.z);
      }
    }

    if (isConquest && G.mode === 'playing') {
      const victimTeam = victimIsPlayer ? player.team : (victim && (victim.team || (victim.bot && victim.bot.team)));
      if (victimTeam) objectives.onKill(victimTeam);
    }

    if (killer && killer !== victim) {
      if (killerIsPlayer) {
        player.kills++;
        player.streak++;
        player.bestStreak = Math.max(player.bestStreak, player.streak);
        player.score += 100;
        hud.pushScoreEvent(100, 'ENEMY ELIMINATED', 'amber');
        if (info.headshot) {
          player.headshotKills++;
          player.score += 25;
          hud.pushScoreEvent(25, 'HEADSHOT BONUS', 'amber');
        }
        if (info.explosiveBarrel) {
          player.score += 50;
          hud.pushScoreEvent(50, 'EXPLOSIVE BARREL KILL', 'danger');
        }
        ps.reserve += bonus;
        if (ps.ammoByWeapon[ps.weaponId]) ps.ammoByWeapon[ps.weaponId].reserve = ps.reserve;
        if (ps.multiKillTimer > 0) ps.multiKillCount++;
        else ps.multiKillCount = 1;
        ps.multiKillTimer = MULTIKILL_WINDOW;
        ps.grenadeKillAccum++;
        if (ps.grenadeKillAccum >= 2) {
          ps.grenadeKillAccum -= 2;
          if (ps.grenades < ps.maxGrenades) {
            ps.grenades = Math.min(ps.maxGrenades, ps.grenades + 1);
            hud.updateGrenades(ps.grenades, ps.maxGrenades);
          }
        }
        ps.smokeKillAccum++;
        if (ps.smokeKillAccum >= 2) {
          ps.smokeKillAccum -= 2;
          if (ps.smokes < ps.maxSmokes) {
            ps.smokes = Math.min(ps.maxSmokes, ps.smokes + 1);
            hud.updateSmokes(ps.smokes, ps.maxSmokes);
          }
        }
      } else if (killer.kind === 'bot') {
        killer.bot.kills++;
        botStreaks.set(killer.bot, (botStreaks.get(killer.bot) || 0) + 1);
      }
    }

    if (killerIsPlayer && !victimIsPlayer) {
      const vPos = victim && victim.bot ? victim.bot.pos : null;
      const distance = vPos
        ? Math.hypot(vPos.x - ps.pos.x, (vPos.y + 1.2) - (ps.pos.y + ps.eyeHeight), vPos.z - ps.pos.z)
        : 10;
      const isNemesis = !!ps.nemesisName && victim && victim.name === ps.nemesisName;
      if (isNemesis) {
        ps.nemesisName = null;
        bots.setNemesis(null);
      }

      const progRes = progression.recordKill({
        weaponId: ps.weaponId,
        headshot: !!info.headshot,
        distance,
        sliding: ps.slideTimer > 0 || ps.slideGraceTimer > 0,
        airborne: !ps.onGround,
        elevationY: ps.pos.y,
        isNemesis,
        isLeader,
        victimStreak,
        explosiveBarrel: !!info.explosiveBarrel,
        grenade: !!info.grenade,
        barrage: !!info.barrage,
        multiKill: ps.multiKillCount,
        playerStreak: player.streak,
        firstBlood: isFirstBlood,
      });

      audio.playKillChime(progRes.comboCount, !!info.headshot);
      if (vPos) {
        _tmp.set(vPos.x, vPos.y + (info.headshot ? 1.68 : 1.2), vPos.z);
        effects.killBurst(_tmp, !!info.headshot);
      }
      ps.killFovKick = info.headshot ? 2.6 : 1.9;

      for (const m of progRes.medals) {
        hud.pushMedal(m);
        audio.playMedalChime(m.tone);
        hud.pushScoreEvent(m.xp, m.name, m.tone === 'danger' ? 'danger' : m.tone === 'blue' ? 'blue' : 'amber');
      }
      for (const c of progRes.completedContracts) {
        hud.showHint(`CONTRACT COMPLETE // +${c.rewardXp} XP`, 2.4);
        audio.playMedalChime('gold');
        hud.pushScoreEvent(c.rewardXp, `CONTRACT: ${c.label}`, 'amber');
      }
      if (progRes.unlockedFinish) {
        hud.showHint(`MASTERY UNLOCKED // ${progRes.unlockedFinish.name}`, 2.6);
        audio.playMedalChime('gold');
      }
      if (progRes.rankedUp && progRes.newRank) {
        hud.showRankUp(progRes.newRank);
        audio.playRankUp();
      }
      hud.updateCombo(progRes.comboMult, progRes.comboFrac);
      hud.updateContracts(progression.getSummary().contracts);

      hud.showKillBanner(victim.name, !!info.headshot, player.streak, bonus, ps.multiKillCount);
      if (player.streak >= 3) hud.showStreakBanner(player.streak);
      if (ps.multiKillCount >= 2 || player.streak >= 3) {
        audio.playStreak(Math.max(ps.multiKillCount, player.streak));
      }
      if (!isGunGame) {
        hud.showHint(
          isConquest
            ? `+${bonus} RESERVE ROUNDS // -2 RED TICKETS`
            : `+${bonus} RESERVE ROUNDS // ${player.kills} / ${WIN_KILLS} ELIMINATIONS`,
          2.0
        );
      }

      // Killstreak Field Upgrades (3 UAV, 5 Overdrive Stim, 7 Foundry Barrage)
      if (player.streak >= 3 && !ps.streakAwarded.has(3)) {
        ps.streakAwarded.add(3);
        ps.uavTimer = 12.0;
        bots.setUavReveal(true);
        audio.playStreakReady('uav');
        hud.showHint('3 STREAK // RADAR PULSE ONLINE (12s)', 2.2);
      }
      if (player.streak >= 5 && !ps.streakAwarded.has(5)) {
        ps.streakAwarded.add(5);
        ps.readyStreak = 'overdrive';
        audio.playStreakReady('overdrive');
        hud.showHint('5 STREAK // PRESS V FOR OVERDRIVE STIM', 2.6);
      }
      if (player.streak >= 7 && !ps.streakAwarded.has(7)) {
        ps.streakAwarded.add(7);
        ps.readyStreak = 'barrage';
        audio.playStreakReady('barrage');
        hud.showHint('7 STREAK // PRESS V FOR FOUNDRY BARRAGE', 2.8);
      }
      hud.updateStreakDock({
        streak: player.streak,
        uavTimer: ps.uavTimer,
        overdriveTimer: ps.overdriveTimer,
        readyReward: ps.readyStreak,
        barrageActive: activeBarrages.length > 0,
      });
    }

    hud.addFeed(killer, victim, info, player);
    const standings = getStandings();
    if (standings[0]) {
      cachedLeader = isConquest ? 'BLUE' : (standings[0].kind === 'player' ? 'YOU' : standings[0].name);
      if (isConquest) {
        const topHostile = standings.find((s) => s.kind === 'bot' && s.team === 'red' && s.kills > 0);
        bots.setLeader(topHostile ? topHostile.name : null);
      } else {
        bots.setLeader(standings[0].kind === 'bot' && standings[0].kills > 0 ? standings[0].name : null);
      }
    }
    hud.updateLeaderboard(standings);
    if (scoreboardOpen) refreshScoreboard();

    if (isGunGame) {
      if (killerIsPlayer && !victimIsPlayer) {
        gg.tierKills++;
        if (gg.tierKills >= GUN_GAME_KILLS_PER_TIER) {
          gg.tier++;
          gg.tierKills = 0;
          if (gg.tier >= GUN_GAME_LADDER.length) {
            hud.updateGunGame({
              tier: gg.tier,
              totalTiers: GUN_GAME_LADDER.length,
              tierKills: 0,
              killsPerTier: GUN_GAME_KILLS_PER_TIER,
              weaponName: '',
            });
            endMatch(player, 'gungame');
            return;
          }
          const nextWid = GUN_GAME_LADDER[gg.tier];
          const nw = getWeapon(nextWid);
          // Seed the new tier's weapon before switching so the swap-in applies full ammo.
          ps.ammoByWeapon[nextWid] = { mag: nw.magSize, reserve: nw.startReserve, fireMode: nw.defaultMode };
          switchWeapon(nextWid, { instant: false, force: true });
          player.hp = Math.min(100, player.hp + 25);
          audio.playTierUp();
          hud.showHint(`TIER UP // ${nw.name}`, 2.0);
          hud.updateGunGame({
            tier: gg.tier,
            totalTiers: GUN_GAME_LADDER.length,
            tierKills: gg.tierKills,
            killsPerTier: GUN_GAME_KILLS_PER_TIER,
            weaponName: nw.name,
          });
        } else {
          hud.showHint(`TIER ${gg.tier + 1}/${GUN_GAME_LADDER.length} // ${gg.tierKills}/${GUN_GAME_KILLS_PER_TIER} KILLS`, 1.8);
          hud.updateGunGame({
            tier: gg.tier,
            totalTiers: GUN_GAME_LADDER.length,
            tierKills: gg.tierKills,
            killsPerTier: GUN_GAME_KILLS_PER_TIER,
            weaponName: getWeapon().name,
          });
        }
      } else if (killer && killer.kind === 'bot' && killer.bot.kills >= GUN_GAME_BOT_TARGET) {
        endMatch(killer, 'score');
      }
    } else if (!isConquest) {
      if (killerIsPlayer && player.kills >= WIN_KILLS) {
        endMatch(killer, 'score');
        return;
      }
      if (killer && killer.kind === 'bot' && killer.bot.kills >= WIN_KILLS) {
        endMatch(killer, 'score');
      }
    }
  }

  /* ----------------------------- Spawning / match flow ----------------------------- */
  function choosePlayerSpawn() {
    let best = world.spawnPoints[0];
    let bestScore = -Infinity;
    for (const sp of world.spawnPoints) {
      let minD = Infinity;
      for (const b of bots.bots) {
        if (!b.alive) continue;
        minD = Math.min(minD, Math.hypot(sp.x - b.pos.x, sp.z - b.pos.z));
      }
      if (!isFinite(minD)) minD = 20;
      const score = Math.min(minD, 22) + Math.random() * 3;
      if (score > bestScore) {
        bestScore = score;
        best = sp;
      }
    }
    ps.pos.set(best.x, 0, best.z);
    ps.yaw = best.yaw + rand(-0.16, 0.16);
    ps.pitch = 0;
    ps.velX = 0;
    ps.velZ = 0;
    ps.velY = 0;
    ps.onGround = true;
    syncPlayer();
  }

  function resetRecoilState() {
    ps.bloom = 0;
    ps.burstCount = 0;
    ps.timeSinceShot = 99;
    ps.recoilPitch = 0;
    ps.recoilYaw = 0;
    ps.recoilVelPitch = 0;
    ps.recoilVelYaw = 0;
    ps.recoilRecoverDelay = 0;
    ps.camPunchPitch = 0;
    ps.camPunchYaw = 0;
    ps.camPunchRoll = 0;
    ps.camPunchVelP = 0;
    ps.camPunchVelY = 0;
    ps.camPunchVelR = 0;
  }

  function respawnPlayer() {
    cancelWeaponSwap();
    choosePlayerSpawn();
    const w = getWeapon();
    ps.eyeHeight = 1.68;
    ps.crouching = false;
    ps.wantUncrouch = false;
    ps.sprinting = false;
    ps.adsActive = false;
    ps.slideTimer = 0;
    ps.slideGraceTimer = 0;
    ps.slideCooldown = 0;
    ps.slideDirX = 0;
    ps.slideDirZ = 0;
    ps.slideDustTimer = 0;
    ps.killFovKick = 0;
    ps.adrenaline = 0;
    ps.coyoteTimer = 0;
    ps.jumpBuffer = 0;
    ps.landDip = 0;
    ps.landDipVel = 0;
    ps.reloading = false;
    ps.reloadT = 0;
    ps.shellReloadTimer = 0;
    ps.swapTimer = 0;
    ps.reloadDur = w.reloadTactical;
    ps.reloadIsEmpty = false;
    ps.singleFired = false;
    ps.sprintOutTimer = 0;
    ps.mag = w.magSize;
    ps.reserve = Math.max(ps.reserve, w.startReserve);
    if (ps.ammoByWeapon[ps.weaponId]) {
      ps.ammoByWeapon[ps.weaponId].mag = ps.mag;
      ps.ammoByWeapon[ps.weaponId].reserve = ps.reserve;
    }
    ps.fireCooldown = 0;
    ps.autoReloadTimer = 0;
    ps.grenades = ps.maxGrenades;
    ps.grenadeCooldown = 0;
    ps.smokes = Math.max(ps.smokes, 1);
    ps.smokeCooldown = 0;
    ps.spotCooldown = 0;
    ps.suppression = 0;
    ps.suppressHold = 0;
    ps.suppressAudioCooldown = 0;
    hud.setSuppression(0);
    ps.multiKillCount = 0;
    ps.multiKillTimer = 0;
    resetRecoilState();
    ps.deathDrop = 0;
    ps.deathRoll = 0;
    ps.lean = 0;
    ps.shake = 0;
    ps.lastDamageTime = -99;
    ps.damageAge = 99;
    ps.spawnShield = SPAWN_SHIELD;
    ps.stamina = STAMINA_MAX;
    ps.staminaDelay = 0;
    ps.tacSprint = false;
    ps.exhausted = false;
    ps.shiftPrev = false;
    ps.shiftHold = 0;
    ps.tacTapQueued = false;
    ps.barrelHeat = 0;
    ps.barrelSmokeTimer = 0;
    ps.slideInitSpeed = SLIDE_INIT_SPEED;
    player.alive = true;
    player.hp = 100;
    player.armor = 0;
    player.maxArmor = 50;
    player.spawnShield = SPAWN_SHIELD;
    G.damageFlash = 0;
    input.firing = false;
    input.ads = false;
    keys.clear();
    rig.reset();
    rig.cancelReload();
    // Quick raise from low-ready after redeploying
    rig.setWeapon(ps.weaponId, { instant: false });
    hud.clearDamageIndicators();
    hud.hideRespawn();
    hud.updateGrenades(ps.grenades, ps.maxGrenades);
    hud.updateSmokes(ps.smokes, ps.maxSmokes);
    hud.crosshair.style.opacity = '';
    if (hud.scopeOverlay) hud.scopeOverlay.style.opacity = '0';
    hud.showHint(`REDEPLOYED // SPAWN SHIELD ${SPAWN_SHIELD.toFixed(1)}s`, 2.0);
    audio.respawn();
    syncPlayer();
    updateCamera(0.016);
  }

  function startMatch() {
    audio.init();
    audio.setVolume(settings.volume);
    audio.resume();
    cancelWeaponSwap();
    bots.setDifficulty(settings.difficulty);
    const isConquest = settings.gameMode === 'conquest';
    const isGunGame = settings.gameMode === 'gungame';

    G.mode = 'playing';
    G.elapsed = 0;
    G.timeLeft = MATCH_TIME;
    G.damageFlash = 0;
    G.winner = null;
    G.endReason = null;
    quality.warmup = 1.2;
    quality.windowTime = 0;
    quality.windowFrames = 0;
    quality.goodWindows = 0;
    matchFirstBloodDone = false;
    activeBarrages.length = 0;
    gg.tier = 0;
    gg.tierKills = 0;
    cachedLeader = isConquest ? 'BLUE' : 'YOU';
    setScoreboardOpen(false);

    Object.assign(player, {
      alive: true, hp: 100, armor: 0, maxArmor: 50, team: isConquest ? 'blue' : null,
      kills: 0, deaths: 0, streak: 0, bestStreak: 0, shots: 0, hits: 0,
      headshotKills: 0, damageDealt: 0, score: 0, captures: 0, assists: 0,
      spawnShield: SPAWN_SHIELD, x: 0, y: 0, z: 26.6, yaw: 0, eyeHeight: 1.68, scoped: false,
    });
    initLoadout({ overrideWeaponId: isGunGame ? GUN_GAME_LADDER[0] : null });
    const startW = getWeapon();
    ps.streakAwarded.clear();
    Object.assign(ps, {
      velX: 0, velZ: 0, velY: 0, yaw: 0, pitch: 0, eyeHeight: 1.68, onGround: true, crouching: false, wantUncrouch: false,
      sprinting: false, adsActive: false, lean: 0, swapTimer: 0, swapTarget: null,
      slideTimer: 0, slideGraceTimer: 0, slideCooldown: 0, slideDirX: 0, slideDirZ: 0, slideDustTimer: 0, slideInitSpeed: SLIDE_INIT_SPEED,
      stamina: STAMINA_MAX, staminaDelay: 0, tacSprint: false, exhausted: false, shiftPrev: false, shiftHold: 0, lastShiftTap: -9, tacTapQueued: false,
      barrelHeat: 0, barrelSmokeTimer: 0,
      coyoteTimer: 0, jumpBuffer: 0, landDip: 0, landDipVel: 0,
      reloading: false, reloadT: 0, reloadDur: startW.reloadTactical, reloadIsEmpty: false,
      singleFired: false, sprintOutTimer: 0,
      fireCooldown: 0, autoReloadTimer: 0, dryCooldown: 0,
      grenades: 2, maxGrenades: 2, grenadeCooldown: 0, grenadeKillAccum: 0,
      smokes: 1, maxSmokes: 2, smokeCooldown: 0, smokeKillAccum: 0,
      spotCooldown: 0,
      suppression: 0, suppressHold: 0, suppressAudioCooldown: 0,
      multiKillCount: 0, multiKillTimer: 0,
      killFovKick: 0, nemesisName: null,
      uavTimer: 0, overdriveTimer: 0, readyStreak: null, adrenaline: 0,
      respawnTimer: 0, lastDamageTime: -99, damageAge: 99, shake: 0, bobTime: 0, stepAccum: 0,
      deathDrop: 0, deathRoll: 0, jumpQueued: false,
    });
    resetRecoilState();
    ps.pos.set(0, 0, 26.6);
    syncPlayer();
    input.firing = false;
    input.ads = false;
    keys.clear();

    progression.startMatch(settings.gameMode);

    for (const b of bots.bots) botStreaks.set(b, 0);
    bots.setGameMode(settings.gameMode);
    bots.resetMatch();
    bots.setUavReveal(false);
    bots.setNemesis(null);
    bots.setLeader(null);
    bots.setActive(true);
    pickups.resetMatch();
    grenades.resetMatch();
    objectives.resetMatch(isConquest);
    world.hazards?.resetMatch();
    world.destructibles?.resetMatch();
    bots.nav.rebuild();
    choosePlayerSpawn();
    syncPlayer();

    effects.clear();
    rig.setFireMode(ps.fireMode);
    rig.setWeapon(ps.weaponId, { instant: true });
    rig.setFinish(progression.getWeaponMastery(ps.weaponId).finishId);
    rig.setShowcase(false);
    rig.setVisible(true);
    rig.reset();
    effects.setMuzzleParent(rig.viewRifle.userData.muzzle);
    camera.fov = getBaseFov();
    camera.updateProjectionMatrix();
    updateCamera(0.016);

    hud.resetForMatch();
    hud.setGameMode(settings.gameMode);
    hud.setActiveWeapon(startW);
    hud.setCrosshairStyle(settings.crosshairStyle, settings.crosshairColor);
    hud.setPerfVisible(settings.showPerf);
    hud.updateGrenades(ps.grenades, ps.maxGrenades);
    hud.updateSmokes(ps.smokes, ps.maxSmokes);
    hud.updateConquest(objectives.getState());
    hud.updateContracts(progression.getSummary().contracts);
    hud.updateCombo(1, 0);
    hud.updateStreakDock({
      streak: 0,
      uavTimer: 0,
      overdriveTimer: 0,
      readyReward: null,
      barrageActive: false,
    });
    if (isGunGame) {
      hud.updateGunGame({
        tier: gg.tier,
        totalTiers: GUN_GAME_LADDER.length,
        tierKills: gg.tierKills,
        killsPerTier: GUN_GAME_KILLS_PER_TIER,
        weaponName: startW.name,
      });
    }
    hud.menu.classList.add('is-hidden');
    hud.pause.classList.add('is-hidden');
    hud.hideEnd();
    hud.setHudVisible(true);
    hud.setPlayingChrome(true);
    hud.clearFeed();
    hud.updateLeaderboard(getStandings());
    hud.updateVitals(player, ps, false);
    hud.updateWeapon(player, ps, { adsAmount: 0, sprinting: false, moving: false, reloadDuration: ps.reloadDur, weapon: startW, scopeBlend: 0 });
    hud.updateTimer(G.timeLeft, cachedLeader);
    hud.showMatchStart();
    hud.showHint(
      isConquest
        ? 'CONQUEST // CAPTURE A, B & C TO BLEED RED TICKETS'
        : isGunGame
          ? `GUN GAME // TIER 1/${GUN_GAME_LADDER.length} (${startW.name}) — ${GUN_GAME_KILLS_PER_TIER} KILLS TO PROMOTE`
          : 'FREE-FOR-ALL // FIRST TO 20 ELIMINATIONS',
      3.0
    );
    requestLock();
  }

  function pauseGame() {
    if (G.mode !== 'playing') return;
    G.mode = 'paused';
    input.firing = false;
    input.ads = false;
    keys.clear();
    setScoreboardOpen(false);
    updateSettingsUI();
    hud.pause.classList.remove('is-hidden');
    hud.setPlayingChrome(false);
    bots.setTagsVisible(false);
    audio.suspend();
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        /* ignore */
      }
    }
  }

  function resumeGame() {
    if (G.mode !== 'paused') return;
    G.mode = 'playing';
    input.firing = false;
    input.ads = false;
    keys.clear();
    hud.pause.classList.add('is-hidden');
    hud.setPlayingChrome(true);
    bots.setTagsVisible(true);
    audio.resume();
    requestLock();
  }

  function endMatchByTime() {
    if (settings.gameMode === 'conquest') {
      const obj = objectives.getState();
      const winnerTeam = obj.blueTickets >= obj.redTickets ? 'blue' : 'red';
      endMatch(winnerTeam, 'time');
      return;
    }
    const standings = getStandings();
    const top = standings[0];
    endMatch(top, 'time');
  }

  function endMatch(winner, reason = 'score') {
    if (G.mode === 'ended') return;
    cancelWeaponSwap();
    G.mode = 'ended';
    G.winner = winner;
    G.endReason = reason;
    input.firing = false;
    input.ads = false;
    keys.clear();
    activeBarrages.length = 0;
    ps.uavTimer = 0;
    ps.overdriveTimer = 0;
    ps.readyStreak = null;
    ps.streakAwarded.clear();
    ps.adrenaline = 0;
    ps.nemesisName = null;
    setScoreboardOpen(false);
    bots.setUavReveal(false);
    bots.setNemesis(null);
    bots.setLeader(null);
    bots.setActive(false);
    objectives.setEnabled(false);
    hud.setSuppression(0);
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        /* ignore */
      }
    }
    hud.setPlayingChrome(false);
    hud.hideRespawn();
    hud.hideHint();
    hud.hideMatchStart();
    hud.setHudVisible(false);
    if (hud.scopeOverlay) hud.scopeOverlay.style.opacity = '0';
    rig.setVisible(false);

    const standings = getStandings();
    const isConquest = settings.gameMode === 'conquest';
    const isGunGame = settings.gameMode === 'gungame';
    const victory = isConquest
      ? winner === 'blue' || (winner && winner.team === 'blue')
      : (!!winner && winner.kind === 'player');
    const top = standings[0];
    const objState = objectives.getState();
    let reasonKicker;
    let title;
    let subtitle;
    if (isConquest) {
      const bT = Math.ceil(objState.blueTickets);
      const rT = Math.ceil(objState.redTickets);
      reasonKicker = reason === 'tickets' ? 'CONQUEST COMPLETE // TICKETS DEPLETED' : 'TIME EXPIRED // HIGHEST TICKETS';
      title = victory ? 'BLUE SQUAD VICTORY' : 'RED HOSTILES VICTORY';
      subtitle = victory
        ? `Foundry secured (${bT} vs ${rT} tickets). Your squad held the line.`
        : `Sectors lost (${bT} vs ${rT} tickets). Regroup and push A, B, and C.`;
    } else if (isGunGame) {
      if (reason === 'gungame') {
        reasonKicker = 'GUN GAME COMPLETE // ALL 5 TIERS CLEARED';
        title = 'ARSENAL MASTER';
        subtitle = 'Every foundry weapon mastered. The yard belongs to the Panday.';
      } else {
        reasonKicker = reason === 'time' ? 'TIME EXPIRED // HIGHEST SCORE WINS' : 'GUN GAME COMPLETE // RIVAL FINISHED';
        title = victory ? 'ARSENAL MASTER' : 'DEFEAT';
        subtitle = victory
          ? 'Time ran out with you leading the escalation.'
          : `${winner && winner.name ? winner.name : top.name} claimed the foundry yard.`;
      }
    } else {
      reasonKicker = reason === 'score' ? `MATCH COMPLETE // FIRST TO ${WIN_KILLS}` : 'TIME EXPIRED // LEADER WINS';
      title = victory ? 'VICTORY' : 'DEFEAT';
      if (reason === 'score') {
        subtitle = victory ? 'The yard is yours. For now.' : `${winner && winner.name ? winner.name : top.name} reached ${WIN_KILLS} first. The yard belongs to them.`;
      } else {
        subtitle = victory ? 'Time ran out with you on top. The yard is yours.' : `Time ran out. ${top.name === 'YOU' ? 'You' : top.name} led the yard.`;
      }
    }
    const acc = player.shots > 0 ? Math.round((player.hits / player.shots) * 100) : 0;
    const kd = player.deaths === 0 ? player.kills : player.kills / player.deaths;
    const stats = isConquest
      ? [
          { label: 'SCORE', value: player.score, accent: true },
          { label: 'CAPTURES', value: player.captures },
          { label: 'ELIMINATIONS', value: player.kills },
          { label: 'K/D RATIO', value: kd.toFixed(2) },
          { label: 'ASSISTS', value: player.assists },
          { label: 'ACCURACY', value: `${acc}%` },
        ]
      : [
          { label: 'ELIMINATIONS', value: player.kills, accent: true },
          { label: 'DEATHS', value: player.deaths },
          { label: 'K/D RATIO', value: kd.toFixed(2) },
          { label: 'BEST STREAK', value: player.bestStreak },
          { label: 'ACCURACY', value: `${acc}%` },
          { label: 'HEADSHOT KILLS', value: player.headshotKills },
        ];
    career.matches += 1;
    if (victory) career.wins += 1;
    career.kills += player.kills;
    career.deaths += player.deaths;
    career.headshots += player.headshotKills;
    career.bestStreak = Math.max(career.bestStreak, player.bestStreak);
    saveCareer();
    hud.updateCareer(career);

    const endProg = progression.recordEvent('match_end', { victory });
    if (endProg.rankedUp && endProg.newRank) {
      audio.playRankUp();
    }
    const progSummary = progression.getSummary();
    hud.updateEndProgression({
      rankInfo: endProg.rankInfo,
      matchXp: progSummary.matchXp,
      matchMedals: progSummary.matchMedals,
      completedContracts: progSummary.matchContractsCompleted,
    });
    hud.updateMenuProgression(progSummary, settings.weapon || DEFAULT_WEAPON_ID, WEAPON_FINISHES);
    hud.showEnd({ victory, kicker: reasonKicker, title, subtitle, standings, stats, player, career });
  }

  function enterMenu() {
    cancelWeaponSwap();
    G.mode = 'menu';
    G.menuTime = 0;
    G.damageFlash = 0;
    input.firing = false;
    input.ads = false;
    keys.clear();
    activeBarrages.length = 0;
    ps.uavTimer = 0;
    ps.overdriveTimer = 0;
    ps.readyStreak = null;
    ps.streakAwarded.clear();
    ps.adrenaline = 0;
    ps.nemesisName = null;
    ps.killFovKick = 0;
    ps.slideGraceTimer = 0;
    setScoreboardOpen(false);
    if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch {
        /* ignore */
      }
    }
    audio.resume();
    hud.menu.classList.remove('is-hidden');
    hud.pause.classList.add('is-hidden');
    hud.hideEnd();
    hud.setHudVisible(false);
    hud.setSuppression(0);
    hud.setGameMode(settings.gameMode);
    if (hud.scopeOverlay) hud.scopeOverlay.style.opacity = '0';
    hud.hideRespawn();
    hud.hideHint();
    hud.hideMatchStart();
    hud.setPlayingChrome(false);

    player.alive = false;
    player.hp = 100;
    player.armor = 0;
    player.maxArmor = 50;
    player.team = null;
    player.x = 0;
    player.y = 0;
    player.z = 26.6;
    player.spawnShield = 0;
    ps.pos.set(0, 0, 26.6);
    ps.suppression = 0;
    ps.suppressHold = 0;
    const menuWid = settings.weapon || DEFAULT_WEAPON_ID;
    rig.cancelReload();
    rig.setWeapon(menuWid, { instant: true });
    rig.setFinish(progression.getWeaponMastery(menuWid).finishId);
    rig.reset();
    rig.setShowcase(true);
    rig.setVisible(true);
    updateWeaponCardUI(menuWid);
    for (const b of bots.bots) botStreaks.set(b, 0);
    bots.setUavReveal(false);
    bots.setNemesis(null);
    bots.setLeader(null);
    bots.setActive(false);
    bots.setGameMode('ffa');
    bots.resetMatch();
    pickups.resetMatch();
    grenades.resetMatch();
    objectives.resetMatch(false);
    world.hazards?.resetMatch();
    world.destructibles?.resetMatch();
    bots.nav.rebuild();
    effects.clear();

    camera.fov = MENU_FOV;
    camera.updateProjectionMatrix();
    const a = 0.4;
    camera.position.set(Math.sin(a) * 21, 6.4, Math.cos(a) * 21);
    camera.lookAt(0, 2.9, -2.5);
    rig.update(0.016, {});
    updateSettingsUI();
  }

  const _wallNormal = { x: 0, z: 0 };
  const onShellBounce = (surface, speed) => {
    const g = clamp(speed / 5.5, 0.25, 1.0);
    if (g > 0.25) audio.playShellClink(surface, g);
  };

  function stepCamSpring(val, vel, stiffness, damping, dt) {
    const nextVel = vel + (-val * stiffness - vel * damping) * dt;
    return [val + nextVel * dt, nextVel];
  }

  /* ----------------------------- Player simulation ----------------------------- */
  function stepMovement(dt) {
    const fwd = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
    const strafe = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
    const len = Math.hypot(fwd, strafe);
    let wx = 0;
    let wz = 0;
    if (len > 0) {
      const nf = fwd / len;
      const ns = strafe / len;
      const sinY = Math.sin(ps.yaw);
      const cosY = Math.cos(ps.yaw);
      wx = -sinY * nf + cosY * ns;
      wz = -cosY * nf - sinY * ns;
    }

    if (ps.slideCooldown > 0) ps.slideCooldown = Math.max(0, ps.slideCooldown - dt);
    if (ps.slideTimer > 0 && !ps.onGround) ps.slideTimer = 0;

    const playerH = ps.crouching ? 1.24 : 1.72;
    if (ps.wantUncrouch && ps.crouching && ps.slideTimer <= 0 && canStandAt(ps.pos.x, ps.pos.y, ps.pos.z, PLAYER_RADIUS, 1.72, world.colliders)) {
      ps.crouching = false;
      ps.wantUncrouch = false;
    }

    const wasSprinting = ps.sprinting;
    const shift = keys.has('ShiftLeft') || keys.has('ShiftRight');
    // Double-tap Shift queues a tactical sprint; holding Shift while sprinting also engages it.
    if (shift && !ps.shiftPrev) {
      if (G.elapsed - ps.lastShiftTap < 0.32) ps.tacTapQueued = true;
      ps.lastShiftTap = G.elapsed;
    }
    ps.shiftPrev = shift;
    ps.sprinting = ps.slideTimer <= 0 && shift && fwd > 0 && len > 0 && !input.ads && !input.firing && !ps.reloading && !ps.crouching && ps.onGround;
    if (ps.sprinting) ps.shiftHold += dt;
    else ps.shiftHold = 0;
    if (!ps.sprinting) {
      ps.tacSprint = false;
    } else if (ps.tacTapQueued) {
      if (!ps.exhausted && ps.stamina > 8) ps.tacSprint = true;
    } else if (!ps.tacSprint && ps.shiftHold >= 0.55 && !ps.exhausted && ps.stamina > 8) {
      ps.tacSprint = true;
    }
    ps.tacTapQueued = false;
    if (wasSprinting && !ps.sprinting) ps.sprintOutTimer = 0.14 * getWeapon().heft;
    ps.adsActive = input.ads && !ps.reloading && !ps.sprinting && !ps.tacSprint && ps.swapTimer <= 0;

    const w = getWeapon();
    let speed = (ps.crouching ? 3.2 : ps.tacSprint ? TAC_SPRINT_SPEED : ps.sprinting ? 8.8 : ps.adsActive ? 4.0 : 6.0) * (w.moveMul || 1.0);
    if (ps.overdriveTimer > 0) speed *= 1.16;
    if (ps.reloading) speed *= 0.92;
    const tvx = wx * speed;
    const tvz = wz * speed;

    if (ps.slideTimer > 0) {
      ps.slideTimer = Math.max(0, ps.slideTimer - dt);
      const t = 1 - ps.slideTimer / SLIDE_DUR;
      const crouchSpd = 3.2 * (w.moveMul || 1.0);
      const slideSpd = crouchSpd + (ps.slideInitSpeed - crouchSpd) * Math.pow(1 - t, 1.45);
      if (len > 0) {
        const steer = 1 - Math.exp(-dt * 1.4);
        ps.slideDirX += (wx - ps.slideDirX) * steer;
        ps.slideDirZ += (wz - ps.slideDirZ) * steer;
        const sl = Math.hypot(ps.slideDirX, ps.slideDirZ);
        if (sl > 1e-4) {
          ps.slideDirX /= sl;
          ps.slideDirZ /= sl;
        }
      }
      ps.velX = ps.slideDirX * slideSpd;
      ps.velZ = ps.slideDirZ * slideSpd;
      ps.slideDustTimer -= dt;
      if (ps.onGround && ps.slideDustTimer <= 0) {
        ps.slideDustTimer = 0.085;
        _playerVel.set(ps.velX, ps.velY, ps.velZ);
        effects.slideDust(ps.pos, _playerVel);
      }
    } else if (ps.onGround) {
      // Crisp counter-strafe braking when stopping or reversing direction
      const dot = tvx * ps.velX + tvz * ps.velZ;
      const braking = len === 0 || dot < 0;
      const accel = braking ? 24.5 : 19.0;
      const k = 1 - Math.exp(-dt * accel);
      ps.velX += (tvx - ps.velX) * k;
      ps.velZ += (tvz - ps.velZ) * k;
    } else if (len > 0) {
      // Gentle air steering that preserves horizontal momentum without opposite input
      const airSpeed = Math.hypot(ps.velX, ps.velZ);
      const dot = tvx * ps.velX + tvz * ps.velZ;
      const k = 1 - Math.exp(-dt * 5.2);
      if (dot < 0 || airSpeed < speed) {
        ps.velX += (tvx - ps.velX) * k;
        ps.velZ += (tvz - ps.velZ) * k;
      } else {
        // Redirect momentum smoothly without draining forward speed
        const desiredLen = Math.max(airSpeed, speed);
        const targetX = wx * desiredLen;
        const targetZ = wz * desiredLen;
        ps.velX += (targetX - ps.velX) * k;
        ps.velZ += (targetZ - ps.velZ) * k;
      }
    }
    if (Math.abs(ps.velX) < 0.008) ps.velX = 0;
    if (Math.abs(ps.velZ) < 0.008) ps.velZ = 0;

    if (ps.onGround) ps.coyoteTimer = COYOTE_TIME;
    else ps.coyoteTimer = Math.max(0, ps.coyoteTimer - dt);

    if (ps.jumpQueued) {
      ps.jumpBuffer = JUMP_BUFFER;
      ps.jumpQueued = false;
    } else if (ps.jumpBuffer > 0) {
      ps.jumpBuffer = Math.max(0, ps.jumpBuffer - dt);
    }

    if (ps.jumpBuffer > 0 && ps.coyoteTimer > 0) {
      if (ps.slideTimer > 0) {
        // Cancel slide into a momentum hop carrying forward speed
        ps.slideTimer = 0;
      }
      ps.velY = JUMP_VEL;
      ps.onGround = false;
      ps.coyoteTimer = 0;
      ps.jumpBuffer = 0;
      if (ps.crouching && canStandAt(ps.pos.x, ps.pos.y, ps.pos.z, PLAYER_RADIUS, 1.72, world.colliders)) {
        ps.crouching = false;
        ps.wantUncrouch = false;
      }
      audio.jump();
    }

    const blocked = moveCircle(ps.pos, ps.velX * dt, ps.velZ * dt, PLAYER_RADIUS, world.colliders, 29.85, {
      minY: ps.pos.y,
      maxY: ps.pos.y + playerH,
      stepHeight: 0.28,
      outNormal: _wallNormal,
    });
    if (blocked) {
      const vn = ps.velX * _wallNormal.x + ps.velZ * _wallNormal.z;
      if (vn < 0) {
        ps.velX -= _wallNormal.x * vn;
        ps.velZ -= _wallNormal.z * vn;
        if (ps.slideTimer > 0) {
          const rem = Math.hypot(ps.velX, ps.velZ);
          if (rem < 1.8) ps.slideTimer = 0;
          else {
            ps.slideDirX = ps.velX / rem;
            ps.slideDirZ = ps.velZ / rem;
          }
        }
      }
    }

    resolveBodySeparation(ps.pos, PLAYER_RADIUS, bots.bots, world.colliders, 29.85, ps.pos.y, ps.pos.y + playerH);

    const vres = resolveVertical(ps.pos, ps.velY, dt, PLAYER_RADIUS, playerH, world.colliders, {
      gravity: GRAVITY,
      stepHeight: 0.28,
      wasOnGround: ps.onGround,
    });
    ps.velY = vres.velY;
    ps.onGround = vres.onGround;
    if (vres.landed && vres.impactSpeed > 2.2) {
      audio.land(vres.impactSpeed);
      rig.onLand(vres.impactSpeed);
      ps.landDipVel -= clamp(vres.impactSpeed / 12, 0.2, 1.1) * 1.1 * (0.75 + 0.35 * (w.heft || 1));
    }

    const eyeTarget = ps.slideTimer > 0 ? 0.96 : ps.crouching ? 1.12 : 1.68;
    ps.eyeHeight += (eyeTarget - ps.eyeHeight) * (1 - Math.exp(-dt * 12));

    const spd = Math.hypot(ps.velX, ps.velZ);
    if (ps.onGround && spd > 0.7 && ps.slideTimer <= 0) {
      ps.bobTime += dt * (ps.sprinting ? 11.8 : 8.8);
      ps.stepAccum += spd * dt;
      const stride = ps.sprinting ? 2.15 : 1.72;
      if (ps.stepAccum > stride) {
        ps.stepAccum = 0;
        audio.footstep(ps.sprinting);
      }
    }
  }

  function updateMovement(dt) {
    const steps = Math.max(1, Math.ceil(dt / (1 / 60)));
    const sdt = dt / steps;
    for (let i = 0; i < steps; i++) stepMovement(sdt);
  }

  function updateCamera(dt) {
    const spd = Math.hypot(ps.velX, ps.velZ);
    const moveK = ps.onGround && ps.slideTimer <= 0 ? clamp(spd / 5, 0, 1) : 0;
    const adsAmt = rig.adsAmount;
    const bob = Math.sin(ps.bobTime) * 0.022 * moveK * (1 - adsAmt * 0.76);
    const bobX = Math.cos(ps.bobTime * 0.5) * 0.011 * moveK * (1 - adsAmt * 0.82);
    const strafe = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
    const slideLean = ps.slideTimer > 0 ? -0.065 * clamp(ps.slideTimer / SLIDE_DUR, 0, 1) : 0;
    const leanTarget = strafe * -0.012 * clamp(spd / 4, 0, 1) * (1 - adsAmt * 0.65) + slideLean;
    ps.lean += (leanTarget - ps.lean) * (1 - Math.exp(-dt * 8));
    const sh = ps.shake;
    const shX = (Math.random() - 0.5) * 0.035 * sh;
    const shY = (Math.random() - 0.5) * 0.03 * sh;
    camera.position.set(ps.pos.x + bobX + shX, ps.pos.y + ps.eyeHeight + bob + shY + ps.landDip - ps.deathDrop, ps.pos.z);
    const roll = ps.lean + ps.camPunchRoll + (Math.random() - 0.5) * 0.018 * sh + ps.deathRoll * Math.min(1, ps.deathDrop / 0.5);
    camera.rotation.set(clamp(ps.pitch + ps.camPunchPitch, -1.48, 1.48), ps.yaw + ps.camPunchYaw, roll, 'YXZ');

    const targetFov = computeTargetFov();
    const nf = camera.fov + (targetFov - camera.fov) * (1 - Math.exp(-dt * 16));
    if (Math.abs(nf - camera.fov) > 0.003) {
      camera.fov = nf;
      camera.updateProjectionMatrix();
    }
  }

  function updateWeaponTimers(dt) {
    if (ps.fireCooldown > 0) ps.fireCooldown -= dt;
    if (ps.dryCooldown > 0) ps.dryCooldown -= dt;
    if (ps.sprintOutTimer > 0) ps.sprintOutTimer = Math.max(0, ps.sprintOutTimer - dt);
    if (ps.swapTimer > 0) ps.swapTimer = Math.max(0, ps.swapTimer - dt);
    if (ps.grenadeCooldown > 0) ps.grenadeCooldown = Math.max(0, ps.grenadeCooldown - dt);
    if (ps.smokeCooldown > 0) ps.smokeCooldown = Math.max(0, ps.smokeCooldown - dt);
    if (ps.spotCooldown > 0) ps.spotCooldown = Math.max(0, ps.spotCooldown - dt);
    if (ps.suppressAudioCooldown > 0) ps.suppressAudioCooldown = Math.max(0, ps.suppressAudioCooldown - dt);
    if (ps.reloading) {
      const w = getWeapon();
      const reloadDt = ps.overdriveTimer > 0 ? dt * 1.28 : dt;
      if (w.reloadType === 'shell') {
        ps.shellReloadTimer += reloadDt;
        if (ps.shellReloadTimer >= w.shellTime) {
          ps.shellReloadTimer -= w.shellTime;
          if (ps.mag < w.magSize && ps.reserve > 0) {
            ps.mag++;
            ps.reserve--;
            if (ps.ammoByWeapon[ps.weaponId]) {
              ps.ammoByWeapon[ps.weaponId].mag = ps.mag;
              ps.ammoByWeapon[ps.weaponId].reserve = ps.reserve;
            }
            rig.pulseShellLoad();
            if (ps.mag < w.magSize && ps.reserve > 0) audio.playShellInsert();
          }
          if (ps.mag >= w.magSize || ps.reserve <= 0) {
            ps.reloading = false;
            ps.reloadT = 0;
            ps.shellReloadTimer = 0;
            rig.cancelReload();
            hud.showHint('TUBE LOADED // READY', 1.0);
          }
        }
      } else {
        ps.reloadT += reloadDt;
        if (ps.reloadT >= ps.reloadDur) finishReload();
      }
    }
    if (ps.autoReloadTimer > 0) {
      ps.autoReloadTimer -= dt;
      if (ps.autoReloadTimer <= 0 && ps.mag === 0 && ps.reserve > 0 && !ps.reloading) startReload();
    }
  }

  const objHooks = {
    onNeutralized(flag, team, playerInside) {
      if (team === 'blue' && playerInside) {
        player.score += 100;
        hud.pushScoreEvent(100, 'FLAG NEUTRALIZED', 'blue');
      }
    },
    onCaptured(flag, team, playerInside) {
      if (team === 'blue') {
        audio.playObjectiveCapture(true);
        if (playerInside) {
          player.captures += 1;
          player.score += 250;
          hud.pushScoreEvent(250, 'FLAG CAPTURED', 'blue');
          handleProgressionEvent('capture');
        } else {
          hud.pushScoreEvent(50, 'SECTOR SECURED', 'blue');
        }
        hud.showHint(`SECTOR ${flag.id} SECURED BY BLUE SQUAD`, 2.0);
      } else {
        audio.playObjectiveCapture(false);
        hud.showHint(`SECTOR ${flag.id} LOST TO RED HOSTILES`, 2.0, true);
      }
    },
    onCaptureTick(progress) {
      audio.playObjectiveTick(progress);
    },
  };

  function updatePlaying(dt) {
    G.elapsed += dt;
    G.timeLeft -= dt;
    if (G.timeLeft <= 0) {
      G.timeLeft = 0;
      endMatchByTime();
      return;
    }
    if (player.spawnShield > 0) player.spawnShield = Math.max(0, player.spawnShield - dt);
    if (ps.multiKillTimer > 0) {
      ps.multiKillTimer -= dt;
      if (ps.multiKillTimer <= 0) {
        ps.multiKillTimer = 0;
        ps.multiKillCount = 0;
      }
    }
    if (ps.uavTimer > 0) {
      ps.uavTimer = Math.max(0, ps.uavTimer - dt);
      if (ps.uavTimer <= 0) bots.setUavReveal(false);
    }
    if (ps.overdriveTimer > 0) {
      ps.overdriveTimer = Math.max(0, ps.overdriveTimer - dt);
    }
    if (ps.slideTimer > 0) {
      ps.slideGraceTimer = 0.45;
    } else if (ps.slideGraceTimer > 0) {
      ps.slideGraceTimer = Math.max(0, ps.slideGraceTimer - dt);
    }
    if (ps.killFovKick > 0) {
      ps.killFovKick *= Math.exp(-dt * 9.5);
      if (ps.killFovKick < 0.01) ps.killFovKick = 0;
    }
    const adrenTarget = (player.alive && ps.overdriveTimer > 0)
      ? 0.75
      : (player.alive && player.streak >= 3)
        ? Math.min(0.28, (player.streak - 2) * 0.09)
        : 0;
    ps.adrenaline += (adrenTarget - ps.adrenaline) * (1 - Math.exp(-dt * 6.5));
    if (ps.adrenaline < 0.002 && adrenTarget === 0) ps.adrenaline = 0;

    const comboState = progression.tick(dt);

    // Tactical sprint stamina: drains while running, recovers after a short delay.
    if (ps.tacSprint) {
      ps.stamina = Math.max(0, ps.stamina - dt * 24);
      ps.staminaDelay = 0.6;
      if (ps.stamina <= 0) {
        ps.tacSprint = false;
        ps.exhausted = true;
      }
    } else {
      if (ps.staminaDelay > 0) ps.staminaDelay = Math.max(0, ps.staminaDelay - dt);
      else ps.stamina = Math.min(STAMINA_MAX, ps.stamina + dt * (ps.sprinting ? 9 : 15));
      if (ps.exhausted && ps.stamina >= 28) ps.exhausted = false;
    }

    if (ps.suppressHold > 0) {
      ps.suppressHold = Math.max(0, ps.suppressHold - dt);
    } else if (ps.suppression > 0) {
      ps.suppression = Math.max(0, ps.suppression - dt * 0.52);
    }
    ps.damageAge = G.elapsed - ps.lastDamageTime;
    G.damageFlash = Math.max(0, G.damageFlash - dt * 2.25);
    ps.shake *= Math.exp(-dt * 5.6);

    if (player.alive) {
      ps.timeSinceShot += dt;
      if (ps.recoilRecoverDelay > 0) ps.recoilRecoverDelay = Math.max(0, ps.recoilRecoverDelay - dt);

      // Integrate recoil velocity smoothly into camera aim and tracked uncompensated offset
      if (ps.recoilVelPitch !== 0 || ps.recoilVelYaw !== 0) {
        const decay = Math.exp(-dt * 24);
        const dP = (ps.recoilVelPitch * (1 - decay)) / 24;
        const dY = (ps.recoilVelYaw * (1 - decay)) / 24;
        ps.recoilVelPitch *= decay;
        ps.recoilVelYaw *= decay;
        if (Math.abs(ps.recoilVelPitch) < 1e-5) ps.recoilVelPitch = 0;
        if (Math.abs(ps.recoilVelYaw) < 1e-5) ps.recoilVelYaw = 0;
        ps.pitch = clamp(ps.pitch + dP, -1.46, 1.46);
        ps.yaw += dY;
        ps.recoilPitch = Math.max(0, ps.recoilPitch + dP);
        ps.recoilYaw += dY;
      }

      // Recover only remaining uncompensated recoil after firing stops / delay elapses
      if (ps.recoilRecoverDelay <= 0 && (!input.firing || ps.fireMode !== 'auto')) {
        if (ps.recoilPitch > 1e-5 || Math.abs(ps.recoilYaw) > 1e-5) {
          const recK = 1 - Math.exp(-dt * 8.5);
          const recP = ps.recoilPitch * recK;
          const recY = ps.recoilYaw * recK;
          ps.recoilPitch -= recP;
          ps.recoilYaw -= recY;
          ps.pitch = clamp(ps.pitch - recP, -1.46, 1.46);
          ps.yaw -= recY;
          if (ps.recoilPitch < 1e-5) ps.recoilPitch = 0;
          if (Math.abs(ps.recoilYaw) < 1e-5) ps.recoilYaw = 0;
        }
      }

      // 2nd-order visual camera punch & landing dip springs
      [ps.camPunchPitch, ps.camPunchVelP] = stepCamSpring(ps.camPunchPitch, ps.camPunchVelP, 260, 22, dt);
      [ps.camPunchYaw, ps.camPunchVelY] = stepCamSpring(ps.camPunchYaw, ps.camPunchVelY, 220, 20, dt);
      [ps.camPunchRoll, ps.camPunchVelR] = stepCamSpring(ps.camPunchRoll, ps.camPunchVelR, 190, 17, dt);
      [ps.landDip, ps.landDipVel] = stepCamSpring(ps.landDip, ps.landDipVel, 140, 15, dt);

      if (ps.timeSinceShot > 0.075) ps.bloom = Math.max(0, ps.bloom - dt * 0.068);
      if (ps.timeSinceShot > 0.34) ps.burstCount = 0;

      // Barrel heat: long bursts leave the muzzle smoking after the shooting stops.
      if (ps.barrelHeat > 0) {
        if (ps.timeSinceShot > 0.42) ps.barrelHeat = Math.max(0, ps.barrelHeat - dt * 1.7);
        if (ps.barrelHeat >= 2 && ps.timeSinceShot > 0.045) {
          ps.barrelSmokeTimer -= dt;
          if (ps.barrelSmokeTimer <= 0) {
            ps.barrelSmokeTimer = 0.09;
            const cpB = Math.cos(ps.pitch);
            _dir.set(-Math.sin(ps.yaw) * cpB, Math.sin(ps.pitch), -Math.cos(ps.yaw) * cpB);
            effects.muzzleSmoke(rig.getMuzzleWorld(_muzzlePos), _dir);
          }
        }
      }

      updateMovement(dt);
      updateCamera(dt);
      syncPlayer();
      updateWeaponTimers(dt);

      const canSingle = ps.fireMode === 'auto' || !ps.singleFired;
      if (input.firing && canSingle && !ps.reloading && !ps.sprinting && ps.sprintOutTimer <= 0 && ps.swapTimer <= 0) {
        if (ps.mag > 0) {
          if (ps.fireCooldown <= 1e-8) {
            // Carry only this frame's overshoot during a continuous burst.
            const carry = ps.fireMode === 'auto' && ps.timeSinceShot <= getWeapon().fireInterval + dt + 1e-8
              ? Math.min(dt, Math.max(0, -ps.fireCooldown)) : 0;
            if (fireShot()) ps.fireCooldown -= carry;
          }
        } else if (ps.reserve > 0) {
          if (ps.autoReloadTimer <= 0) startReload();
        } else if (ps.dryCooldown <= 0) {
          ps.dryCooldown = 0.55;
          audio.playDryFire();
          hud.showHint('OUT OF AMMO // NO RESERVE', 1.4, true);
        }
      }
      if (G.mode !== 'playing') return;

      if (player.hp < 100 && ps.damageAge > REGEN_DELAY) {
        player.hp = Math.min(100, player.hp + REGEN_RATE * dt);
      }
    } else {
      ps.adsActive = false;
      ps.sprinting = false;
      ps.deathDrop = Math.min(0.95, ps.deathDrop + dt * 2.2);
      ps.respawnTimer -= dt;
      hud.updateRespawn(ps.respawnTimer, RESPAWN_TIME);
      updateCamera(dt);
      if (ps.respawnTimer <= 0) respawnPlayer();
    }

    syncPlayer();
    const strafe = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
    const spd = Math.hypot(ps.velX, ps.velZ);
    rig.update(dt, {
      adsTarget: ps.adsActive ? 1 : 0,
      sprinting: ps.sprinting,
      tacSprinting: ps.tacSprint,
      moving: spd > 0.7,
      speed: spd,
      grounded: ps.onGround,
      crouching: ps.crouching,
      alive: player.alive,
      strafe,
    });
    // Scope glint: a scoped-in sniper shows a bright glint that bots can notice.
    player.scoped = player.alive && ps.weaponId === 'sniper' && rig.scopeBlend > 0.5;

    pickups.update(dt, worldTime, player, ps, handlePickup);
    _audioListener.yaw = ps.yaw;
    barrelHooks.listener = _audioListener;
    grenades.update(dt, combatantsList, _audioListener, handleBlastDamage);
    if (G.mode !== 'playing') return;
    world.hazards?.update(dt, barrelHooks);
    if (G.mode !== 'playing') return;
    updateBarrages(dt);
    if (G.mode !== 'playing') return;
    world.destructibles?.update(dt, world.colliders, {
      effects,
      audio,
      listener: _audioListener,
      onDestroy: onCrateDestroyed,
    });
    if (world.destructibles && world.destructibles.shadowDirty) {
      world.destructibles.shadowDirty = false;
      if (renderer.shadowMap.enabled) {
        renderer.shadowMap.needsUpdate = true;
        shadowRefreshCount++;
      }
    }

    bots.update(dt);
    if (G.mode !== 'playing') return;

    if (settings.gameMode === 'conquest') {
      objectives.update(dt, worldTime, combatantsList, camera, objHooks);
      hud.updateConquest(objectives.getState());
      const winnerTeam = objectives.getWinner();
      if (winnerTeam) {
        endMatch(winnerTeam, 'tickets');
        return;
      }
    }

    effects.update(dt, world.colliders, onShellBounce);
    world.update(worldTime, dt, camera);

    hud.tick(dt);
    hud.setDamageFlash(G.damageFlash);
    hud.setSuppression(ps.suppression);
    hud.updateCombo(comboState.comboMult, comboState.comboFrac);
    hud.updateStreakDock({
      streak: player.streak,
      uavTimer: ps.uavTimer,
      overdriveTimer: ps.overdriveTimer,
      readyReward: ps.readyStreak,
      barrageActive: activeBarrages.length > 0,
    });
    hud.updateVitals(player, ps, player.alive && player.hp < 100 && ps.damageAge > REGEN_DELAY);
    hud.updateShield(player.alive ? player.spawnShield : 0);
    hud.updateGrenades(ps.grenades, ps.maxGrenades);
    hud.updateSmokes(ps.smokes, ps.maxSmokes);
    hud.updateWeapon(player, ps, {
      adsAmount: rig.adsAmount,
      sprinting: ps.sprinting,
      tacSprinting: ps.tacSprint,
      moving: spd > 0.7,
      reloadDuration: ps.reloadDur,
      weapon: getWeapon(),
      scopeBlend: rig.scopeBlend,
    });
    hud.updateTimer(G.timeLeft, cachedLeader);
    hud.updateRadar(player, ps, bots.bots, world.colliders, worldTime, {
      pickups: pickups.getRadarItems(),
      grenades: grenades.getRadarItems(),
      objectives: objectives.getRadarObjectives(),
      barrels: world.hazards ? world.hazards.getRadarItems() : null,
      smokes: grenades.getRadarSmokes(),
      uavActive: ps.uavTimer > 0,
      nemesisName: ps.nemesisName,
    });
    if (scoreboardOpen) {
      scoreboardAccum += dt;
      if (scoreboardAccum >= 0.25) {
        scoreboardAccum = 0;
        refreshScoreboard();
      }
    }
    gradePass.uniforms.uTime.value = worldTime;
    gradePass.uniforms.uDamage.value = G.damageFlash;
    gradePass.uniforms.uSuppress.value = ps.suppression;
    gradePass.uniforms.uAdrenaline.value = ps.adrenaline;
  }

  function updateMenu(dt) {
    menuTime += dt;
    const a = 0.4 + Math.sin(menuTime * 0.055) * 0.34;
    const R = 21.0;
    camera.position.set(Math.sin(a) * R, 6.4 + Math.sin(menuTime * 0.1) * 0.25, Math.cos(a) * R);
    camera.lookAt(0, 2.9, -2.5);
    if (Math.abs(camera.fov - MENU_FOV) > 0.01) {
      camera.fov = MENU_FOV;
      camera.updateProjectionMatrix();
    }
    rig.update(dt, {});
    bots.update(dt);
    pickups.update(dt, worldTime, null, null, null);
    effects.update(dt);
    world.update(worldTime, dt, camera);
    gradePass.uniforms.uTime.value = worldTime;
    gradePass.uniforms.uDamage.value = 0;
    gradePass.uniforms.uSuppress.value = 0;
    gradePass.uniforms.uAdrenaline.value = 0;
  }

  function updateEnded(dt) {
    bots.update(dt);
    effects.update(dt);
    world.update(worldTime, dt, camera);
    gradePass.uniforms.uTime.value = worldTime;
    gradePass.uniforms.uDamage.value = 0;
    gradePass.uniforms.uSuppress.value = 0;
    gradePass.uniforms.uAdrenaline.value = 0;
  }

  /* ----------------------------- Resize / render loop ----------------------------- */
  function onResize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    applyRenderSize();
  }
  window.addEventListener('resize', onResize);

  function tuneQuality(rawDt) {
    if (quality.frozen || G.mode !== 'playing' || document.hidden) return;
    // Ignore hitches (tab switch, shader compile) so they never tank the resolution permanently.
    if (rawDt > 0.25) {
      quality.windowTime = 0;
      quality.windowFrames = 0;
      quality.warmup = Math.max(quality.warmup, 0.3);
      return;
    }
    const dt = Math.min(rawDt, 0.2);
    if (quality.warmup > 0) {
      quality.warmup -= dt;
      quality.windowTime = 0;
      quality.windowFrames = 0;
      return;
    }
    quality.windowTime += dt;
    quality.windowFrames++;
    if (quality.windowTime < 1.25) return;
    const avg = quality.windowTime / quality.windowFrames;
    quality.windowTime = 0;
    quality.windowFrames = 0;
    const boost = !!settings.highFps;
    const downThresh = boost ? 1 / 50 : quality.preset === 'low' ? 1 / 35 : 1 / 42;
    const upThresh = boost ? 1 / 58 : 1 / 56;
    if (avg > downThresh) {
      quality.goodWindows = 0;
      if (quality.scale > quality.minScale + 0.001) {
        quality.scale = Math.max(quality.minScale, quality.scale * 0.85);
        applyRenderSize();
      } else if (quality.preset !== 'low' && bloomPass.enabled && avg > 1 / 30) {
        bloomPass.enabled = false;
        quality.bloom = false;
        quality.bloomDropped = true;
      }
    } else if (avg < upThresh) {
      quality.goodWindows++;
      if (quality.goodWindows >= 4) {
        if (quality.bloomDropped && !boost && quality.preset !== 'low') {
          // FPS recovered: bring bloom back before spending the headroom on resolution.
          bloomPass.enabled = true;
          quality.bloom = true;
          quality.bloomDropped = false;
          quality.goodWindows = 0;
        } else if (quality.scale < quality.maxScale - 0.001) {
          quality.scale = Math.min(quality.maxScale, quality.scale + 0.05);
          quality.goodWindows = 0;
          applyRenderSize();
        }
      }
    } else {
      quality.goodWindows = 0;
    }
  }

  const clock = new THREE.Clock();
  let loadingHidden = false;

  function animate() {
    requestAnimationFrame(animate);
    const rawDt = clock.getDelta();
    const dt = Math.min(rawDt, 0.05);
    tuneQuality(rawDt);
    fpsAccum += rawDt;
    fpsFrames++;
    if (fpsAccum >= 0.75) {
      G.fps = Math.round(fpsFrames / fpsAccum);
      fpsAccum = 0;
      fpsFrames = 0;
    }
    if (rawDt > 0) {
      const rawMs = Math.min(rawDt * 1000, 250);
      frameMsSmoothed += (rawMs - frameMsSmoothed) * 0.15;
    }

    if (G.mode === 'playing') {
      worldTime += dt;
      G.worldTime = worldTime;
      updatePlaying(dt);
    } else if (G.mode === 'menu') {
      worldTime += dt;
      G.worldTime = worldTime;
      updateMenu(dt);
    } else if (G.mode === 'ended') {
      worldTime += dt;
      G.worldTime = worldTime;
      updateEnded(dt);
    } else {
      // Paused: keep the composited frame alive for resize / overlay blur
      gradePass.uniforms.uTime.value = worldTime;
    }

    renderer.info.reset();
    renderFrame();

    if (settings.showPerf && G.mode === 'playing') {
      perfHudAccum += rawDt;
      if (perfHudAccum >= 0.25) {
        perfHudAccum = 0;
        hud.updatePerf({
          fps: G.fps || Math.round(1000 / Math.max(1, frameMsSmoothed)),
          frameMs: frameMsSmoothed,
          calls: renderer.info.render.calls,
          preset: quality.preset,
        });
      }
    }

    if (!loadingHidden) {
      loadingHidden = true;
      setTimeout(() => hud.loading.classList.add('is-done'), 280);
    }
  }

  /* ----------------------------- Initial state ----------------------------- */
  syncPlayer();
  enterMenu();
  // Warm the first-person viewmodel shaders behind the loading overlay so the first
  // frame after DEPLOY does not hitch while pipelines compile.
  try {
    rig.setShowcase(false);
    rig.update(0.016, {});
    renderFrame();
    rig.setShowcase(true);
    rig.update(0.016, {});
    renderFrame();
  } catch {
    /* non-fatal */
  }
  animate();

  /* ----------------------------- Debug bridge (only with ?debug=1) ----------------------------- */
  if (debugMode) {
    const findBot = (name) => bots.bots.find((b) => b.def.name.toUpperCase() === String(name).toUpperCase());
    window.__bakal = {
      getState() {
        return {
          mode: G.mode,
          gameMode: settings.gameMode,
          elapsed: G.elapsed,
          timeLeft: G.timeLeft,
          difficulty: settings.difficulty,
          settings: { ...settings },
          player: {
            alive: player.alive, hp: player.hp, armor: player.armor, maxArmor: player.maxArmor, team: player.team,
            kills: player.kills, deaths: player.deaths, streak: player.streak,
            bestStreak: player.bestStreak, shots: player.shots, hits: player.hits, headshotKills: player.headshotKills,
            damageDealt: player.damageDealt, spawnShield: player.spawnShield,
            score: player.score, captures: player.captures, assists: player.assists,
          },
          ps: {
            pos: [ps.pos.x, ps.pos.y, ps.pos.z], yaw: ps.yaw, pitch: ps.pitch, mag: ps.mag, reserve: ps.reserve,
            reloading: ps.reloading, reloadT: ps.reloadT, reloadDur: ps.reloadDur, fireCooldown: ps.fireCooldown, ads: rig.adsAmount,
            sprinting: ps.sprinting, crouching: ps.crouching, onGround: ps.onGround, respawnTimer: ps.respawnTimer,
            recoilPitch: ps.recoilPitch, recoilYaw: ps.recoilYaw, bloom: ps.bloom, fireMode: ps.fireMode,
            weaponId: ps.weaponId, swapTimer: ps.swapTimer, scopeBlend: rig.scopeBlend,
            grenades: ps.grenades, smokes: ps.smokes, suppression: +ps.suppression.toFixed(3),
            sliding: ps.slideTimer > 0, multiKill: ps.multiKillCount, nemesisName: ps.nemesisName,
            stamina: +ps.stamina.toFixed(1), tacSprint: ps.tacSprint, exhausted: ps.exhausted,
            barrelHeat: +ps.barrelHeat.toFixed(1), scoped: !!player.scoped,
            adsActive: ps.adsActive, swapTarget: ps.swapTarget,
          },
          bots: bots.bots.map((b) => ({
            name: b.def.name, team: b.team, alive: b.alive, hp: b.hp, kills: b.kills, deaths: b.deaths, state: b.state,
            pos: [b.pos.x, b.pos.y, b.pos.z], target: b.target ? b.target.name : null, spawnShield: b.spawnShield,
            respawnTimer: b.respawnTimer, weaponId: b.weaponId, weaponName: b.weaponName,
            spottedTimer: +Math.max(0, b.spottedTimer).toFixed(2),
          })),
          pickups: pickups.getState(),
          grenades: grenades.getState(),
          destructibles: world.destructibles ? world.destructibles.getState() : null,
          hazards: world.hazards ? world.hazards.getState() : null,
          objectives: objectives.getState(),
          standings: getStandings(),
          audio: audio.getState(),
          progression: progression.getSummary(),
          streak: {
            uavTimer: +ps.uavTimer.toFixed(2),
            overdriveTimer: +ps.overdriveTimer.toFixed(2),
            readyStreak: ps.readyStreak,
            activeBarrages: activeBarrages.length,
            adrenaline: +ps.adrenaline.toFixed(3),
          },
          gunGame: {
            ...gg,
            killsPerTier: GUN_GAME_KILLS_PER_TIER,
            totalTiers: GUN_GAME_LADDER.length,
            weaponId: GUN_GAME_LADDER[gg.tier] || null,
            botTarget: GUN_GAME_BOT_TARGET,
          },
          difficultyLive: bots.difficultyKey,
          shadowUpdates: shadowRefreshCount,
          fps: G.fps,
          endReason: G.endReason,
          winner: G.winner ? (typeof G.winner === 'string' ? G.winner : (G.winner.kind === 'player' ? 'YOU' : G.winner.name)) : null,
        };
      },
      startMatch,
      pauseGame,
      resumeGame,
      endMatch,
      endMatchByTime,
      enterMenu,
      setGameMode(mode) {
        const next = GAME_MODES.has(mode) ? mode : 'ffa';
        settings.gameMode = next;
        updateSettingsUI();
        saveSettings();
        hud.setGameMode(next);
        return settings.gameMode;
      },
      switchWeapon(id, instant = true) { return switchWeapon(id, { instant }); },
      setGraphics(preset) { applyGraphicsPreset(preset, { persist: true }); updateSettingsUI(); return quality.preset; },
      setHighFps(on) { return setHighFpsSetting(on); },
      throwGrenade() { return throwPlayerGrenade(); },
      throwSmoke() { return throwPlayerSmoke(); },
      spotEnemy() { return spotEnemy(); },
      activateStreak() { return activateStreak(); },
      getProgression() { return progression.getSummary(); },
      setWeaponFinish(weaponId, finishId, force = false) {
        const wid = WEAPON_BY_ID[weaponId] ? weaponId : (settings.weapon || DEFAULT_WEAPON_ID);
        const res = progression.selectWeaponFinish(wid, finishId, force);
        if (res.ok && ((G.mode === 'menu' && (settings.weapon || DEFAULT_WEAPON_ID) === wid) || (G.mode !== 'menu' && ps.weaponId === wid))) {
          rig.setFinish(res.finishId);
        }
        updateSettingsUI();
        return { ...res, activeFinish: rig.getFinish() };
      },
      setDamageNumbers(on) { return setDamageNumbersSetting(on); },
      setFov(v) { return setFovSetting(v); },
      setCrosshair(style, color) {
        if (style && CROSSHAIR_STYLES.has(style)) settings.crosshairStyle = style;
        if (color && CROSSHAIR_COLORS.has(color)) settings.crosshairColor = color;
        updateSettingsUI();
        saveSettings();
        return { style: settings.crosshairStyle, color: settings.crosshairColor };
      },
      setPerfHud(on) { return setPerfHudSetting(on); },
      setScoreboard(on) { setScoreboardOpen(on); return scoreboardOpen; },
      getPickups() { return pickups; },
      getGrenades() { return grenades; },
      getDestructibles() { return world.destructibles; },
      getHazards() { return world.hazards; },
      getObjectives() { return objectives; },
      getCareer() { return { ...career }; },
      getWeapons() { return WEAPONS; },
      setAim(yaw, pitch) { ps.yaw = yaw; ps.pitch = pitch; resetRecoilState(); },
      lookAt(x, y, z) {
        const dx = x - ps.pos.x;
        const dz = z - ps.pos.z;
        const dy = y - (ps.pos.y + ps.eyeHeight);
        ps.yaw = Math.atan2(-dx, -dz);
        ps.pitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -1.4, 1.4);
        resetRecoilState();
        updateCamera(0.016);
      },
      teleport(x, z, yaw = null, y = 0) {
        ps.pos.set(x, y, z);
        if (yaw !== null) ps.yaw = yaw;
        ps.velX = 0; ps.velZ = 0; ps.velY = 0; ps.onGround = true;
        ps.slideTimer = 0; ps.slideGraceTimer = 0; ps.slideCooldown = 0;
        ps.coyoteTimer = 0; ps.jumpBuffer = 0; ps.landDip = 0; ps.landDipVel = 0; ps.wantUncrouch = false;
        syncPlayer();
        updateCamera(0.016);
      },
      fireOnce() {
        if (G.mode !== 'playing' || !player.alive || ps.reloading) return false;
        if (ps.mag <= 0) { startReload(); return false; }
        ps.fireCooldown = 0;
        ps.sprintOutTimer = 0;
        return fireShot();
      },
      setFireMode(mode) {
        const w = getWeapon();
        ps.fireMode = w.modes.includes(mode) ? mode : w.defaultMode;
        if (ps.ammoByWeapon[ps.weaponId]) ps.ammoByWeapon[ps.weaponId].fireMode = ps.fireMode;
        ps.singleFired = false;
        rig.setFireMode(ps.fireMode);
      },
      reload: startReload,
      finishReload() { if (ps.reloading) finishReload(); },
      setFiring(v) { input.firing = !!v; if (!v) ps.singleFired = false; },
      setAds(v) { input.ads = !!v; },
      setKey(code, down) {
        if (down) {
          keys.add(code);
          if (code === 'Space') { ps.jumpQueued = true; ps.jumpBuffer = JUMP_BUFFER; }
          if (code === 'KeyC' && player.alive) handleCrouchOrSlide();
          if (code === 'KeyG' && G.mode === 'playing' && player.alive) throwPlayerGrenade();
          if (code === 'KeyX' && G.mode === 'playing' && player.alive) throwPlayerSmoke();
          if (code === 'KeyE' && G.mode === 'playing' && player.alive) spotEnemy();
          if (code === 'KeyV' && G.mode === 'playing' && player.alive) activateStreak();
          if (code === 'Tab' && G.mode === 'playing') setScoreboardOpen(true);
          if (code === 'F3') setPerfHudSetting(!settings.showPerf);
          if (code === 'KeyR') startReload();
          if (code === 'KeyB') toggleFireMode();
          if (code === 'KeyF') rig.startInspect();
          if (G.mode === 'playing' && player.alive) {
            if (/^Digit[1-5]$/.test(code)) {
              const idx = Number(code.slice(5)) - 1;
              if (WEAPONS[idx]) switchWeapon(WEAPONS[idx].id);
            } else if (code === 'KeyQ') {
              switchWeapon(ps.prevWeaponId);
            }
          }
        } else {
          keys.delete(code);
          if (code === 'Tab') setScoreboardOpen(false);
        }
      },
      setDifficulty(key) {
        if (!DIFFICULTY[key]) return;
        settings.difficulty = key;
        updateSettingsUI();
        saveSettings();
      },
      setSensitivity(v) { settings.sensitivity = clamp(v, 0.3, 2.5); updateSettingsUI(); saveSettings(); },
      setVolume(v) { settings.volume = clamp(v, 0, 1); updateSettingsUI(); saveSettings(); },
      setBotPos(name, x, z) {
        const b = findBot(name);
        if (!b) return false;
        b.pos.set(x, 0, z);
        b.lastPos.copy(b.pos);
        b.model.group.position.copy(b.pos);
        return true;
      },
      setBotShield(name, seconds) { const b = findBot(name); if (b) b.spawnShield = seconds; },
      setPlayerShield(seconds) { player.spawnShield = seconds; },
      setBotsActive(v) { bots.setActive(!!v); },
      freezeBots(v) { bots.setActive(!v); },
      forceBotRespawn(name, shield = 0) {
        const b = findBot(name);
        if (!b) return false;
        bots.respawnBot(b);
        b.spawnShield = shield;
        return true;
      },
      damageBot(name, amount = 999, headshot = true) {
        const b = findBot(name);
        if (!b) return null;
        return bots.damageBot(b, amount, player, { headshot });
      },
      damagePlayer(amount, attackerName = 'TALON', headshot = false) {
        const b = findBot(attackerName) || bots.bots[0];
        damagePlayer(amount, b.combatant, { headshot });
      },
      setTimeLeft(sec) { G.timeLeft = sec; },
      /** Advance the full gameplay simulation without rendering (for automated tests). */
      simulate(seconds, dt = 1 / 60) {
        let t = 0;
        let guard = 0;
        while (t < seconds && G.mode === 'playing' && guard++ < 400000) {
          const step = Math.min(dt, seconds - t);
          worldTime += step;
          G.worldTime = worldTime;
          updatePlaying(step);
          t += step;
        }
        return { simulated: +t.toFixed(3), state: this.getState() };
      },
      renderNow() {
        renderer.info.reset();
        if (renderer.shadowMap.enabled) renderer.shadowMap.needsUpdate = true;
        renderFrame();
      },
      getComposer() { return composer; },
      getBloomPass() { return bloomPass; },
      getGradePass() { return gradePass; },
      setQuality(scale = 1, bloom = true) {
        quality.frozen = true;
        quality.scale = Math.max(0.35, Math.min(1, scale));
        bloomPass.enabled = !!bloom;
        applyRenderSize();
        return this.getQuality();
      },
      getQuality() {
        return {
          preset: quality.preset,
          useComposer,
          scale: quality.scale,
          pixelRatio: effectivePixelRatio(),
          bloom: bloomPass.enabled,
          highFps: !!settings.highFps,
          integrated: integratedGPU,
          gpu: glInfo,
          fps: G.fps,
          canvas: [renderer.domElement.width, renderer.domElement.height],
          calls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
        };
      },
      getStandings,
      getCamera() { return camera; },
      getRig() { return rig; },
      getAudio() { return audio; },
      renderer,
      scene,
      camera,
      world,
      bots,
      hud,
      THREE,
    };
  }
}

boot().catch((err) => {
  console.error('[BAKAL] boot failed', err);
  const loading = document.getElementById('loading');
  if (loading) {
    const copy = loading.querySelector('.loading-copy');
    if (copy) copy.textContent = 'FAILED TO START - WEBGL MAY BE DISABLED. TRY CHROME OR EDGE.';
  }
});
