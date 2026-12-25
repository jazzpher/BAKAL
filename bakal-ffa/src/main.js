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
   BAKAL — Free-for-All Deathmatch
   Match rules: 7 combatants (you + 6 bots), first to 20 eliminations or the
   highest score when the 5:00 clock runs out. Everyone can shoot everyone.
   --------------------------------------------------------------------------- */

const WIN_KILLS = 20;
const MATCH_TIME = 300;
const BASE_FOV = 74;
const MENU_FOV = 50;
const GRAVITY = 20.0;
const JUMP_VEL = 7.15;
const COYOTE_TIME = 0.11;
const JUMP_BUFFER = 0.12;
const REGEN_DELAY = 4.2;
const REGEN_RATE = 16;
const RESPAWN_TIME = 3.0;
const SPAWN_SHIELD = 1.8;
const SETTINGS_KEY = 'bakal-settings-v1';
const GRAPHICS_PRESETS = new Set(['low', 'med', 'high']);
const debugMode = new URLSearchParams(window.location.search).has('debug');

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);

const settings = { difficulty: 'regular', sensitivity: 1, volume: 0.75, graphics: '', weapon: DEFAULT_WEAPON_ID };
try {
  const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
  if (raw && typeof raw === 'object') {
    if (DIFFICULTY[raw.difficulty]) settings.difficulty = raw.difficulty;
    if (Number.isFinite(raw.sensitivity)) settings.sensitivity = clamp(raw.sensitivity, 0.3, 2.5);
    if (Number.isFinite(raw.volume)) settings.volume = clamp(raw.volume, 0, 1);
    if (GRAPHICS_PRESETS.has(raw.graphics)) settings.graphics = raw.graphics;
    if (WEAPON_BY_ID[raw.weapon]) settings.weapon = raw.weapon;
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

/* Final display-referred grade: gentle split-tone, vignette, grain, hurt tint. */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    tBloom: { value: null },
    uBloom: { value: 0 },
    uTime: { value: 0 },
    uDamage: { value: 0 },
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
      vec2 q = (uv - 0.5) * vec2(1.14, 1.0);
      float vig = smoothstep(0.92, 0.32, length(q));
      col *= mix(0.76, 1.0, vig);
      col += vec3(1.0, 0.16, 0.07) * uDamage * (1.0 - vig) * 0.42;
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
    kind: 'player', name: 'YOU', color: '#ffb35f', hex: 0xffb35f,
    alive: false, x: 0, y: 0, z: 26.6, yaw: 0, eyeHeight: 1.68, spawnShield: 0, hp: 100,
    kills: 0, deaths: 0, streak: 0, bestStreak: 0, shots: 0, hits: 0, headshotKills: 0, damageDealt: 0,
  };

  const ps = {
    pos: new THREE.Vector3(0, 0, 26.6), velX: 0, velZ: 0, velY: 0, yaw: 0, pitch: 0,
    eyeHeight: 1.68, onGround: true, crouching: false, wantUncrouch: false, sprinting: false, adsActive: false, lean: 0,
    coyoteTimer: 0, jumpBuffer: 0, landDip: 0, landDipVel: 0,
    weaponId: settings.weapon || DEFAULT_WEAPON_ID, prevWeaponId: 'm416', swapTimer: 0, shellReloadTimer: 0,
    ammoByWeapon: {},
    mag: 30, reserve: 150, reloading: false, reloadT: 0, reloadDur: 2.45, reloadIsEmpty: false,
    fireMode: 'auto', singleFired: false, sprintOutTimer: 0,
    fireCooldown: 0, autoReloadTimer: 0, dryCooldown: 0,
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

  function initLoadout() {
    ps.ammoByWeapon = {};
    for (const w of WEAPONS) {
      ps.ammoByWeapon[w.id] = { mag: w.magSize, reserve: w.startReserve, fireMode: w.defaultMode };
    }
    const startId = WEAPON_BY_ID[settings.weapon] ? settings.weapon : DEFAULT_WEAPON_ID;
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
  let menuTime = 0;
  let worldTime = 0;
  let gradePass = null;
  let composer = null;
  let useComposer = true;
  let lastWheelTime = 0;
  let fpsAccum = 0;
  let fpsFrames = 0;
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
    const arr = [{ kind: 'player', name: 'YOU', color: player.color, kills: player.kills, deaths: player.deaths }];
    for (const b of bots.bots) arr.push({ kind: 'bot', name: b.def.name, color: b.def.color, kills: b.kills, deaths: b.deaths });
    return arr.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || (a.kind === 'player' ? -1 : 1));
  }

  /* ----------------------------- Bot manager ----------------------------- */
  const bots = new BotManager({
    scene, world, camera, audio, effects, textures, tagsEl: hud.tags,
    getPlayer: () => player,
    onBotFire: handleBotFire,
    onBotDeath: (bot, attacker, info) => registerKill(attacker, bot.combatant, info),
  });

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
    frozen: false,
    warmup: 1.8,
    windowTime: 0,
    windowFrames: 0,
    goodWindows: 0,
    bloom: true,
    frame: 0,
  };
  function effectivePixelRatio() {
    return Math.min(window.devicePixelRatio || 1, MAX_DPR) * quality.scale;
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

  function applyGraphicsPreset(preset, { persist = false } = {}) {
    const p = GRAPHICS_PRESETS.has(preset) ? preset : 'med';
    settings.graphics = p;
    quality.preset = p;
    quality.goodWindows = 0;
    quality.warmup = 1.2;
    if (p === 'low') {
      useComposer = false;
      bloomPass.enabled = false;
      quality.bloom = false;
      renderer.shadowMap.enabled = false;
      quality.scale = 0.82;
      quality.minScale = 0.55;
    } else if (p === 'med') {
      useComposer = true;
      bloomPass.enabled = true;
      quality.bloom = true;
      renderer.shadowMap.enabled = true;
      quality.scale = 0.85;
      quality.minScale = 0.55;
      renderer.shadowMap.needsUpdate = true;
    } else {
      useComposer = true;
      bloomPass.enabled = true;
      quality.bloom = true;
      renderer.shadowMap.enabled = true;
      quality.scale = integratedGPU ? 0.85 : 1.0;
      quality.minScale = 0.62;
      renderer.shadowMap.needsUpdate = true;
    }
    world.setQualityPreset(p);
    syncGradeBloom();
    applyRenderSize();
    if (persist) saveSettings();
  }
  applyGraphicsPreset(settings.graphics, { persist: false });

  function renderFrame(forceShadow = false) {
    syncGradeBloom();
    shadowTick++;
    // Static moon shadows: the whole yard is batched and bots use cheap blob
    // decals, so the shadow map is rendered once at startup instead of every
    // frame. LOW preset disables shadows and bypasses EffectComposer completely.
    if (renderer.shadowMap.enabled && (forceShadow || shadowTick <= 2)) {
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
  }

  function updateSettingsUI() {
    document.querySelectorAll('.segmented button[data-difficulty]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.difficulty === settings.difficulty);
    });
    document.querySelectorAll('.segmented button[data-graphics]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.graphics === settings.graphics);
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
    audio.setVolume(settings.volume);
    updateWeaponCardUI(settings.weapon);
  }

  document.querySelectorAll('.segmented button[data-difficulty]').forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.difficulty = btn.dataset.difficulty;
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
        rig.setShowcase(true);
      }
      audio.uiClick();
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
  function switchWeapon(id, { instant = false } = {}) {
    if (!WEAPON_BY_ID[id]) return false;
    if (id === ps.weaponId && !instant) return false;
    if (ps.ammoByWeapon[ps.weaponId]) {
      ps.ammoByWeapon[ps.weaponId].mag = ps.mag;
      ps.ammoByWeapon[ps.weaponId].reserve = ps.reserve;
      ps.ammoByWeapon[ps.weaponId].fireMode = ps.fireMode;
    }
    if (id !== ps.weaponId) ps.prevWeaponId = ps.weaponId;
    ps.weaponId = id;
    const w = getWeapon(id);
    if (!ps.ammoByWeapon[id]) {
      ps.ammoByWeapon[id] = { mag: w.magSize, reserve: w.startReserve, fireMode: w.defaultMode };
    }
    const st = ps.ammoByWeapon[id];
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
    input.ads = false;
    ps.adsActive = false;
    ps.swapTimer = instant ? 0 : 0.26;
    resetRecoilState();
    rig.setFireMode(ps.fireMode);
    rig.setWeapon(id, { instant });
    effects.setMuzzleParent(rig.viewRifle.userData.muzzle);
    hud.setActiveWeapon(w);
    if (!instant) {
      audio.cancelReload();
      audio.playWeaponSwap();
      hud.showHint(`${w.slot} // ${w.name}`, 1.0);
    }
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

  document.addEventListener('mousemove', (e) => {
    if (G.mode !== 'playing' || !player.alive) return;
    if (!debugMode && document.pointerLockElement !== canvas) return;
    const mx = clamp(e.movementX || 0, -260, 260);
    const my = clamp(e.movementY || 0, -260, 260);
    const zoom = clamp(camera.fov / BASE_FOV, 0.36, 1.0);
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
      else if (G.mode === 'paused') resumeGame();
      return;
    }
    if (G.mode !== 'playing') return;
    if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    keys.add(e.code);
    if (e.code === 'KeyR' && player.alive) startReload();
    else if (e.code === 'KeyB' && player.alive) toggleFireMode();
    else if (e.code === 'KeyF' && player.alive) rig.startInspect();
    else if (e.code === 'KeyQ' && player.alive) switchWeapon(ps.prevWeaponId);
    else if (e.code.startsWith('Digit') && player.alive) {
      const idx = parseInt(e.code.slice(5), 10) - 1;
      if (idx >= 0 && idx < WEAPONS.length) switchWeapon(WEAPONS[idx].id);
    } else if (e.code === 'KeyC' && player.alive) {
      if (!ps.crouching) {
        ps.crouching = true;
        ps.wantUncrouch = false;
      } else if (canStandAt(ps.pos.x, ps.pos.y, ps.pos.z, PLAYER_RADIUS, 1.72, world.colliders)) {
        ps.crouching = false;
        ps.wantUncrouch = false;
      } else {
        ps.wantUncrouch = true;
      }
    } else if (e.code === 'Space' && player.alive) {
      ps.jumpQueued = true;
      ps.jumpBuffer = JUMP_BUFFER;
    }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => {
    input.firing = false;
    input.ads = false;
    ps.singleFired = false;
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && G.mode === 'playing' && !debugMode) pauseGame();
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

  function raycastCombatants(origin, dir, maxDist, { excludeBot = null, includePlayer = false } = {}) {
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
      test('bot', b, b.pos, 0, b.spawnShield > 0);
    }
    if (includePlayer && player.alive) test('player', null, ps.pos, ps.eyeHeight, player.spawnShield > 0);
    if (best) {
      best.point = new THREE.Vector3(ox + dx * best.distance, oy + dy * best.distance, oz + dz * best.distance);
    }
    return best;
  }

  const _dir = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _upv = new THREE.Vector3();
  const _origin = new THREE.Vector3();
  const _muzzlePos = new THREE.Vector3();
  const _playerVel = new THREE.Vector3();
  const _tmp = new THREE.Vector3();
  const _tmp2 = new THREE.Vector3();
  const _worldHit = {
    distance: 0,
    hit: false,
    point: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    surface: 'concrete',
    collider: null,
    kind: 'world',
  };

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

    const spd = Math.hypot(ps.velX, ps.velZ);
    const moveSpread = clamp(spd / 5.0, 0, 1) * (ps.adsActive ? w.moveSpreadAds : w.moveSpreadHip);
    let spread = (ps.adsActive ? w.adsSpread : w.hipSpread) + moveSpread + ps.bloom + (!ps.onGround ? w.airSpread : 0);
    if (ps.crouching) spread *= 0.72;

    const pellets = w.pellets || 1;
    const pelletSpread = ps.adsActive ? (w.pelletSpreadAds || 0) : (w.pelletSpread || 0);
    _origin.copy(camera.position);
    const muzzle = rig.getMuzzleWorld(_muzzlePos);

    const botHits = new Map();
    let tracerCount = 0;
    let decalCount = 0;
    let anyHit = false;
    let anyHead = false;
    let anyKill = false;
    let smokeDirX = baseDx, smokeDirY = baseDy, smokeDirZ = baseDz;

    for (let pi = 0; pi < pellets; pi++) {
      const ang = rand(0, Math.PI * 2);
      const cone = pellets > 1 ? Math.max(0.0005, spread + pelletSpread) : Math.max(0.0005, spread);
      const rad = Math.sqrt(Math.random()) * Math.tan(cone);
      _dir.set(baseDx, baseDy, baseDz).addScaledVector(_right, Math.cos(ang) * rad).addScaledVector(_upv, Math.sin(ang) * rad).normalize();
      if (pi === 0) {
        smokeDirX = _dir.x;
        smokeDirY = _dir.y;
        smokeDirZ = _dir.z;
      }

      const worldHit = raycastWorld(_origin, _dir, world.colliders, 150, _worldHit);
      const maxD = worldHit.hit ? worldHit.distance : 150;
      const ch = raycastCombatants(_origin, _dir, maxD, { excludeBot: null, includePlayer: false });
      let endPoint;

      if (ch) {
        endPoint = ch.point;
        if (ch.shielded) {
          effects.hitSpark(ch.point, _dir, [0.45, 1.75, 2.6], pellets > 1 ? 4 : 10);
        } else {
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
            botHits.set(ch.bot, {
              dmg,
              headshot: ch.part === 'head',
              point: ch.point.clone(),
              dir: _dir.clone(),
            });
          }
        }
      } else if (worldHit.hit) {
        endPoint = worldHit.point;
        if (decalCount < 4) {
          effects.impact(worldHit.point, worldHit.normal, worldHit.surface);
          decalCount++;
        }
      } else {
        endPoint = _tmp.copy(_origin).addScaledVector(_dir, 95);
      }

      if (tracerCount < 5) {
        effects.tracer(muzzle, endPoint);
        tracerCount++;
      }
    }

    for (const [bot, agg] of botHits.entries()) {
      const res = bots.damageBot(bot, agg.dmg, player, { headshot: agg.headshot, hitDir: agg.dir, weaponName: w.name });
      if (res.hit) {
        anyHit = true;
        if (agg.headshot) anyHead = true;
        if (res.killed) anyKill = true;
        player.damageDealt += agg.dmg;
        effects.hitSpark(agg.point, agg.dir, res.killed ? [2.3, 0.58, 0.26] : [1.9, 0.42, 0.22], res.killed ? 14 : 8);
      }
    }
    if (anyHit) {
      player.hits++;
      hud.showHitmarker(anyHead, anyKill);
      audio.hit({ headshot: anyHead, kill: anyKill });
    }

    _dir.set(smokeDirX, smokeDirY, smokeDirZ);
    _playerVel.set(ps.velX, ps.velY, ps.velZ);
    effects.muzzleFlash();
    effects.muzzleSmoke(muzzle, _dir);
    effects.ejectShell(rig.getEjectWorld(_tmp2), camera.quaternion, _playerVel, w.shellColor);
    rig.onFire(w);
    audio.playShot({ isPlayer: true, weapon: w.id });
    if (w.id === 'shotgun') audio.playPumpRack();
    else if (w.id === 'sniper') audio.playBoltCycle();

    // Per-weapon recoil curve with velocity impulse climb & horizontal drift
    const moveFactor = 1 + clamp(spd / 5.5, 0, 1) * 0.14;
    const stanceMul = (ps.adsActive ? 0.86 : 1.12) * (ps.crouching ? 0.72 : 1.0) * moveFactor * (!ps.onGround ? 1.32 : 1.0);
    const shotIdx = ps.burstCount;
    const baseV = shotIdx === 0 ? w.recoilV[0] : shotIdx < 5 ? w.recoilV[1] : w.recoilV[2];
    const vKick = baseV * stanceMul * rand(0.9, 1.12);
    const hKick = shotIdx < 4
      ? (w.recoilH[0] + rand(-w.recoilH[1], w.recoilH[1])) * stanceMul
      : (Math.sin(shotIdx * 1.15) * w.recoilH[2] + rand(-w.recoilH[3], w.recoilH[3])) * stanceMul;

    ps.recoilVelPitch += vKick * 24;
    ps.recoilVelYaw += hKick * 24;
    ps.recoilRecoverDelay = (ps.fireMode === 'single' || w.modes.length <= 1) ? 0.065 : 0.095;

    const cpMul = w.camPunchMul || 1.0;
    ps.camPunchVelP += vKick * 6.5 * cpMul;
    ps.camPunchVelY += hKick * 4.0 * cpMul;
    ps.camPunchVelR += rand(-1, 1) * 0.08 * stanceMul * cpMul;

    const bloomAdd = ps.adsActive ? w.bloomPerShotAds : w.bloomPerShotHip;
    const bloomCap = ps.adsActive ? w.bloomMaxAds : w.bloomMaxHip;
    ps.bloom = Math.min(bloomCap, ps.bloom + bloomAdd);
    ps.burstCount++;
    ps.timeSinceShot = 0;
    ps.fireCooldown = w.fireInterval;
    if (ps.fireMode === 'single' || ps.fireMode === 'pump' || ps.fireMode === 'bolt') ps.singleFired = true;

    if (ps.mag === 0 && ps.reserve > 0) ps.autoReloadTimer = 0.28;
    return true;
  }

  function handleBotFire(bot, origin, dir, damage, intendedTarget) {
    if (G.mode !== 'playing') return;
    audio.playShot({ position: origin, listener: { pos: camera.position, yaw: ps.yaw }, isPlayer: false, gain: 0.92, weapon: 'akm' });

    const worldHit = raycastWorld(origin, dir, world.colliders, 125, _worldHit);
    const maxD = worldHit.hit ? worldHit.distance : 125;
    const ch = raycastCombatants(origin, dir, maxD, { excludeBot: bot, includePlayer: true });
    let endPoint;

    if (ch) {
      endPoint = ch.point;
      if (ch.shielded) {
        effects.hitSpark(ch.point, dir, [0.45, 1.75, 2.6], 9);
      } else if (ch.kind === 'player') {
        const mult = ch.part === 'head' ? 1.55 : ch.part === 'legs' ? 0.72 : 1.0;
        damagePlayer(damage * mult, bot.combatant, { headshot: ch.part === 'head' });
        effects.hitSpark(ch.point, dir, [1.5, 0.55, 0.35], 6);
      } else {
        const other = ch.bot;
        const mult = ch.part === 'head' ? 1.55 : ch.part === 'legs' ? 0.72 : 1.0;
        const res = bots.damageBot(other, damage * mult, bot.combatant, { headshot: ch.part === 'head', hitDir: dir });
        if (res.hit) effects.hitSpark(ch.point, dir, [1.85, 0.55, 0.3], 7);
      }
    } else if (worldHit.hit) {
      endPoint = worldHit.point;
      effects.impact(worldHit.point, worldHit.normal, worldHit.surface);
    } else {
      endPoint = _tmp.copy(origin).addScaledVector(dir, 85);
    }
    effects.tracer(origin, endPoint);
  }

  function damagePlayer(amount, attacker, info = {}) {
    if (G.mode !== 'playing' || !player.alive || player.spawnShield > 0) return;
    player.hp = Math.max(0, player.hp - amount);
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
    player.alive = false;
    player.hp = 0;
    player.deaths++;
    player.streak = 0;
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
    ps.reloading = false;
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
    if (G.mode !== 'playing') return;
    hud.showRespawn(killer ? killer.name : 'THE YARD');
  }

  function registerKill(killer, victim, info = {}) {
    const killerIsPlayer = !!killer && killer.kind === 'player';
    const victimIsPlayer = !!victim && victim.kind === 'player';
    const w = getWeapon();
    const bonus = w.killBonus || 30;
    if (killer && killer !== victim) {
      if (killerIsPlayer) {
        player.kills++;
        player.streak++;
        player.bestStreak = Math.max(player.bestStreak, player.streak);
        if (info.headshot) player.headshotKills++;
        ps.reserve += bonus;
        if (ps.ammoByWeapon[ps.weaponId]) ps.ammoByWeapon[ps.weaponId].reserve = ps.reserve;
      } else if (killer.kind === 'bot') {
        killer.bot.kills++;
      }
    }
    if (killerIsPlayer && !victimIsPlayer) {
      hud.showKillBanner(victim.name, !!info.headshot, player.streak, bonus);
      if (player.streak >= 3) hud.showStreakBanner(player.streak);
      hud.showHint(`+${bonus} RESERVE ROUNDS // ${player.kills} / ${WIN_KILLS} ELIMINATIONS`, 2.0);
    }
    hud.addFeed(killer, victim, info, player);
    const standings = getStandings();
    if (standings[0]) cachedLeader = standings[0].kind === 'player' ? 'YOU' : standings[0].name;
    hud.updateLeaderboard(standings);

    if (killerIsPlayer && player.kills >= WIN_KILLS) {
      endMatch(killer, 'score');
      return;
    }
    if (killer && killer.kind === 'bot' && killer.bot.kills >= WIN_KILLS) {
      endMatch(killer, 'score');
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
    choosePlayerSpawn();
    const w = getWeapon();
    ps.eyeHeight = 1.68;
    ps.crouching = false;
    ps.wantUncrouch = false;
    ps.sprinting = false;
    ps.adsActive = false;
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
    resetRecoilState();
    ps.deathDrop = 0;
    ps.deathRoll = 0;
    ps.lean = 0;
    ps.shake = 0;
    ps.lastDamageTime = -99;
    ps.damageAge = 99;
    ps.spawnShield = SPAWN_SHIELD;
    player.alive = true;
    player.hp = 100;
    player.spawnShield = SPAWN_SHIELD;
    G.damageFlash = 0;
    input.firing = false;
    input.ads = false;
    keys.clear();
    rig.reset();
    rig.cancelReload();
    hud.hideRespawn();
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
    bots.setDifficulty(settings.difficulty);

    G.mode = 'playing';
    G.elapsed = 0;
    G.timeLeft = MATCH_TIME;
    G.damageFlash = 0;
    G.winner = null;
    G.endReason = null;
    cachedLeader = 'YOU';

    Object.assign(player, {
      alive: true, hp: 100, kills: 0, deaths: 0, streak: 0, bestStreak: 0, shots: 0, hits: 0,
      headshotKills: 0, damageDealt: 0, spawnShield: SPAWN_SHIELD, x: 0, y: 0, z: 26.6, yaw: 0, eyeHeight: 1.68,
    });
    initLoadout();
    const startW = getWeapon();
    Object.assign(ps, {
      velX: 0, velZ: 0, velY: 0, yaw: 0, pitch: 0, eyeHeight: 1.68, onGround: true, crouching: false, wantUncrouch: false,
      sprinting: false, adsActive: false, lean: 0, coyoteTimer: 0, jumpBuffer: 0, landDip: 0, landDipVel: 0,
      reloading: false, reloadT: 0, reloadDur: startW.reloadTactical, reloadIsEmpty: false,
      singleFired: false, sprintOutTimer: 0,
      fireCooldown: 0, autoReloadTimer: 0, dryCooldown: 0,
      respawnTimer: 0, lastDamageTime: -99, damageAge: 99, shake: 0, bobTime: 0, stepAccum: 0,
      deathDrop: 0, deathRoll: 0, jumpQueued: false,
    });
    resetRecoilState();
    ps.pos.set(0, 0, 26.6);
    syncPlayer();
    input.firing = false;
    input.ads = false;
    keys.clear();

    bots.resetMatch();
    bots.setActive(true);
    choosePlayerSpawn();
    syncPlayer();

    effects.clear();
    rig.setFireMode(ps.fireMode);
    rig.setWeapon(ps.weaponId, { instant: true });
    rig.setShowcase(false);
    rig.setVisible(true);
    rig.reset();
    effects.setMuzzleParent(rig.viewRifle.userData.muzzle);
    camera.fov = BASE_FOV;
    camera.updateProjectionMatrix();
    updateCamera(0.016);

    hud.resetForMatch();
    hud.setActiveWeapon(startW);
    hud.menu.classList.add('is-hidden');
    hud.pause.classList.add('is-hidden');
    hud.hideEnd();
    hud.setHudVisible(true);
    hud.setPlayingChrome(true);
    hud.clearFeed();
    hud.updateLeaderboard(getStandings());
    hud.updateVitals(player, ps, false);
    hud.updateWeapon(player, ps, { adsAmount: 0, sprinting: false, moving: false, reloadDuration: ps.reloadDur, weapon: startW, scopeBlend: 0 });
    hud.updateTimer(G.timeLeft, 'YOU');
    hud.showMatchStart();
    hud.showHint('FREE-FOR-ALL // FIRST TO 20 ELIMINATIONS', 3.0);
    requestLock();
  }

  function pauseGame() {
    if (G.mode !== 'playing') return;
    G.mode = 'paused';
    input.firing = false;
    input.ads = false;
    keys.clear();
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
    const standings = getStandings();
    const top = standings[0];
    endMatch(top, 'time');
  }

  function endMatch(winner, reason = 'score') {
    if (G.mode === 'ended') return;
    G.mode = 'ended';
    G.winner = winner;
    G.endReason = reason;
    input.firing = false;
    input.ads = false;
    keys.clear();
    bots.setActive(false);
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
    const victory = !!winner && winner.kind === 'player';
    const top = standings[0];
    const reasonKicker = reason === 'score' ? `MATCH COMPLETE // FIRST TO ${WIN_KILLS}` : 'TIME EXPIRED // LEADER WINS';
    let subtitle;
    if (reason === 'score') {
      subtitle = victory ? 'The yard is yours. For now.' : `${winner && winner.name ? winner.name : top.name} reached ${WIN_KILLS} first. The yard belongs to them.`;
    } else {
      subtitle = victory ? 'Time ran out with you on top. The yard is yours.' : `Time ran out. ${top.name === 'YOU' ? 'You' : top.name} led the yard.`;
    }
    const acc = player.shots > 0 ? Math.round((player.hits / player.shots) * 100) : 0;
    const kd = player.deaths === 0 ? player.kills : player.kills / player.deaths;
    const stats = [
      { label: 'ELIMINATIONS', value: player.kills, accent: true },
      { label: 'DEATHS', value: player.deaths },
      { label: 'K/D RATIO', value: kd.toFixed(2) },
      { label: 'BEST STREAK', value: player.bestStreak },
      { label: 'ACCURACY', value: `${acc}%` },
      { label: 'HEADSHOT KILLS', value: player.headshotKills },
    ];
    hud.showEnd({ victory, kicker: reasonKicker, title: victory ? 'VICTORY' : 'DEFEAT', subtitle, standings, stats, player });
  }

  function enterMenu() {
    G.mode = 'menu';
    G.menuTime = 0;
    G.damageFlash = 0;
    input.firing = false;
    input.ads = false;
    keys.clear();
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
    if (hud.scopeOverlay) hud.scopeOverlay.style.opacity = '0';
    hud.hideRespawn();
    hud.hideHint();
    hud.hideMatchStart();
    hud.setPlayingChrome(false);

    player.alive = false;
    player.hp = 100;
    player.x = 0;
    player.y = 0;
    player.z = 26.6;
    player.spawnShield = 0;
    ps.pos.set(0, 0, 26.6);
    rig.cancelReload();
    rig.setWeapon(settings.weapon || DEFAULT_WEAPON_ID, { instant: true });
    rig.reset();
    rig.setShowcase(true);
    rig.setVisible(true);
    updateWeaponCardUI(settings.weapon || DEFAULT_WEAPON_ID);
    bots.setActive(false);
    bots.resetMatch();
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

    const playerH = ps.crouching ? 1.24 : 1.72;
    if (ps.wantUncrouch && ps.crouching && canStandAt(ps.pos.x, ps.pos.y, ps.pos.z, PLAYER_RADIUS, 1.72, world.colliders)) {
      ps.crouching = false;
      ps.wantUncrouch = false;
    }

    const wasSprinting = ps.sprinting;
    const shift = keys.has('ShiftLeft') || keys.has('ShiftRight');
    ps.sprinting = shift && fwd > 0 && len > 0 && !input.ads && !input.firing && !ps.reloading && !ps.crouching && ps.onGround;
    if (wasSprinting && !ps.sprinting && input.firing) ps.sprintOutTimer = 0.09;
    ps.adsActive = input.ads && !ps.reloading && !ps.sprinting;

    const w = getWeapon();
    let speed = (ps.crouching ? 2.65 : ps.sprinting ? 7.05 : ps.adsActive ? 3.35 : 4.95) * (w.moveMul || 1.0);
    if (ps.reloading) speed *= 0.92;
    const tvx = wx * speed;
    const tvz = wz * speed;

    if (ps.onGround) {
      // Crisp counter-strafe braking when stopping or reversing direction
      const dot = tvx * ps.velX + tvz * ps.velZ;
      const braking = len === 0 || dot < 0;
      const accel = braking ? 21.5 : 16.5;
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
      ps.landDipVel -= clamp(vres.impactSpeed / 12, 0.2, 1.1) * 1.1;
    }

    const eyeTarget = ps.crouching ? 1.12 : 1.68;
    ps.eyeHeight += (eyeTarget - ps.eyeHeight) * (1 - Math.exp(-dt * 12));

    const spd = Math.hypot(ps.velX, ps.velZ);
    if (ps.onGround && spd > 0.7) {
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
    const moveK = ps.onGround ? clamp(spd / 5, 0, 1) : 0;
    const adsAmt = rig.adsAmount;
    const bob = Math.sin(ps.bobTime) * 0.022 * moveK * (1 - adsAmt * 0.76);
    const bobX = Math.cos(ps.bobTime * 0.5) * 0.011 * moveK * (1 - adsAmt * 0.82);
    const strafe = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
    const leanTarget = strafe * -0.012 * clamp(spd / 4, 0, 1) * (1 - adsAmt * 0.65);
    ps.lean += (leanTarget - ps.lean) * (1 - Math.exp(-dt * 8));
    const sh = ps.shake;
    const shX = (Math.random() - 0.5) * 0.035 * sh;
    const shY = (Math.random() - 0.5) * 0.03 * sh;
    camera.position.set(ps.pos.x + bobX + shX, ps.pos.y + ps.eyeHeight + bob + shY + ps.landDip - ps.deathDrop, ps.pos.z);
    const roll = ps.lean + ps.camPunchRoll + (Math.random() - 0.5) * 0.018 * sh + ps.deathRoll * Math.min(1, ps.deathDrop / 0.5);
    camera.rotation.set(clamp(ps.pitch + ps.camPunchPitch, -1.48, 1.48), ps.yaw + ps.camPunchYaw, roll, 'YXZ');

    const w = getWeapon();
    let targetFov = BASE_FOV + ((w.adsFov || 54) - BASE_FOV) * adsAmt + rig.sprint * 1.8;
    if (!player.alive) targetFov = BASE_FOV;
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
    if (ps.reloading) {
      const w = getWeapon();
      if (w.reloadType === 'shell') {
        ps.shellReloadTimer += dt;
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
        ps.reloadT += dt;
        if (ps.reloadT >= ps.reloadDur) finishReload();
      }
    }
    if (ps.autoReloadTimer > 0) {
      ps.autoReloadTimer -= dt;
      if (ps.autoReloadTimer <= 0 && ps.mag === 0 && ps.reserve > 0 && !ps.reloading) startReload();
    }
  }

  function updatePlaying(dt) {
    G.elapsed += dt;
    G.timeLeft -= dt;
    if (G.timeLeft <= 0) {
      G.timeLeft = 0;
      endMatchByTime();
      return;
    }
    if (player.spawnShield > 0) player.spawnShield = Math.max(0, player.spawnShield - dt);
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

      updateMovement(dt);
      updateCamera(dt);
      syncPlayer();
      updateWeaponTimers(dt);

      const canSingle = ps.fireMode === 'auto' || !ps.singleFired;
      if (input.firing && canSingle && !ps.reloading && !ps.sprinting && ps.sprintOutTimer <= 0 && ps.swapTimer <= 0) {
        if (ps.mag > 0) {
          if (ps.fireCooldown <= 0) fireShot();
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
      moving: spd > 0.7,
      speed: spd,
      grounded: ps.onGround,
      crouching: ps.crouching,
      alive: player.alive,
      strafe,
    });

    bots.update(dt);
    if (G.mode !== 'playing') return;
    effects.update(dt, world.colliders, onShellBounce);
    world.update(worldTime, dt, camera);

    hud.setDamageFlash(G.damageFlash);
    hud.updateVitals(player, ps, player.alive && player.hp < 100 && ps.damageAge > REGEN_DELAY);
    hud.updateShield(player.alive ? player.spawnShield : 0);
    hud.updateWeapon(player, ps, {
      adsAmount: rig.adsAmount,
      sprinting: ps.sprinting,
      moving: spd > 0.7,
      reloadDuration: ps.reloadDur,
      weapon: getWeapon(),
      scopeBlend: rig.scopeBlend,
    });
    hud.updateTimer(G.timeLeft, cachedLeader);
    hud.drawRadar(player, ps, bots.bots, world.colliders, worldTime);
    gradePass.uniforms.uTime.value = worldTime;
    gradePass.uniforms.uDamage.value = G.damageFlash;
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
    effects.update(dt);
    world.update(worldTime, dt, camera);
    gradePass.uniforms.uTime.value = worldTime;
    gradePass.uniforms.uDamage.value = 0;
  }

  function updateEnded(dt) {
    bots.update(dt);
    effects.update(dt);
    world.update(worldTime, dt, camera);
    gradePass.uniforms.uTime.value = worldTime;
    gradePass.uniforms.uDamage.value = 0;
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
    if (quality.frozen || G.mode === 'paused' || document.hidden) return;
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
    const downThresh = quality.preset === 'low' ? 1 / 35 : 1 / 42;
    if (avg > downThresh) {
      quality.goodWindows = 0;
      if (quality.scale > quality.minScale + 0.001) {
        quality.scale = Math.max(quality.minScale, quality.scale * 0.85);
        applyRenderSize();
      } else if (quality.preset !== 'low' && bloomPass.enabled && avg > 1 / 30) {
        bloomPass.enabled = false;
        quality.bloom = false;
      }
    } else if (avg < 1 / 56) {
      quality.goodWindows++;
      const maxScale = quality.preset === 'low' ? 0.82 : quality.preset === 'med' ? 0.85 : (integratedGPU ? 0.85 : 1);
      if (quality.goodWindows >= 4 && quality.scale < maxScale - 0.001) {
        quality.scale = Math.min(maxScale, quality.scale + 0.05);
        quality.goodWindows = 0;
        applyRenderSize();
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
          elapsed: G.elapsed,
          timeLeft: G.timeLeft,
          difficulty: settings.difficulty,
          settings: { ...settings },
          player: {
            alive: player.alive, hp: player.hp, kills: player.kills, deaths: player.deaths, streak: player.streak,
            bestStreak: player.bestStreak, shots: player.shots, hits: player.hits, headshotKills: player.headshotKills,
            damageDealt: player.damageDealt, spawnShield: player.spawnShield,
          },
          ps: {
            pos: [ps.pos.x, ps.pos.y, ps.pos.z], yaw: ps.yaw, pitch: ps.pitch, mag: ps.mag, reserve: ps.reserve,
            reloading: ps.reloading, reloadT: ps.reloadT, reloadDur: ps.reloadDur, fireCooldown: ps.fireCooldown, ads: rig.adsAmount,
            sprinting: ps.sprinting, crouching: ps.crouching, onGround: ps.onGround, respawnTimer: ps.respawnTimer,
            recoilPitch: ps.recoilPitch, recoilYaw: ps.recoilYaw, bloom: ps.bloom, fireMode: ps.fireMode,
            weaponId: ps.weaponId, swapTimer: ps.swapTimer, scopeBlend: rig.scopeBlend,
          },
          bots: bots.bots.map((b) => ({
            name: b.def.name, alive: b.alive, hp: b.hp, kills: b.kills, deaths: b.deaths, state: b.state,
            pos: [b.pos.x, b.pos.y, b.pos.z], target: b.target ? b.target.name : null, spawnShield: b.spawnShield,
            respawnTimer: b.respawnTimer,
          })),
          standings: getStandings(),
          audio: audio.getState(),
          fps: G.fps,
          endReason: G.endReason,
          winner: G.winner ? (G.winner.kind === 'player' ? 'YOU' : G.winner.name) : null,
        };
      },
      startMatch,
      pauseGame,
      resumeGame,
      endMatch,
      endMatchByTime,
      enterMenu,
      switchWeapon(id, instant = true) { return switchWeapon(id, { instant }); },
      setGraphics(preset) { applyGraphicsPreset(preset, { persist: true }); updateSettingsUI(); return quality.preset; },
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
      teleport(x, z, yaw = null) {
        ps.pos.set(x, 0, z);
        if (yaw !== null) ps.yaw = yaw;
        ps.velX = 0; ps.velZ = 0; ps.velY = 0; ps.onGround = true;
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
          if (code === 'KeyC' && player.alive) {
            if (!ps.crouching) { ps.crouching = true; ps.wantUncrouch = false; }
            else if (canStandAt(ps.pos.x, ps.pos.y, ps.pos.z, PLAYER_RADIUS, 1.72, world.colliders)) {
              ps.crouching = false; ps.wantUncrouch = false;
            } else ps.wantUncrouch = true;
          }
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
        } else keys.delete(code);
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
      renderNow() { renderer.info.reset(); renderFrame(true); },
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
