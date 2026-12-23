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
import { BotManager, DIFFICULTY } from './bots.js';
import { HUD } from './hud.js';
import { PLAYER_RADIUS, raySphere, moveCircle } from './physics.js';

/* ---------------------------------------------------------------------------
   BAKAL — Free-for-All Deathmatch
   Match rules: 7 combatants (you + 6 bots), first to 20 eliminations or the
   highest score when the 5:00 clock runs out. Everyone can shoot everyone.
   --------------------------------------------------------------------------- */

const WIN_KILLS = 20;
const MATCH_TIME = 300;
const RELOAD_TIME = 2.35;
const SHOT_INTERVAL = 0.1;
const BASE_FOV = 74;
const ADS_FOV = 56;
const MENU_FOV = 50;
const REGEN_DELAY = 4.2;
const REGEN_RATE = 16;
const RESPAWN_TIME = 3.0;
const SPAWN_SHIELD = 1.8;
const SETTINGS_KEY = 'bakal-settings-v1';
const debugMode = new URLSearchParams(window.location.search).has('debug');

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);

const settings = { difficulty: 'regular', sensitivity: 1, volume: 0.75 };
try {
  const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
  if (raw && typeof raw === 'object') {
    if (DIFFICULTY[raw.difficulty]) settings.difficulty = raw.difficulty;
    if (Number.isFinite(raw.sensitivity)) settings.sensitivity = clamp(raw.sensitivity, 0.3, 2.5);
    if (Number.isFinite(raw.volume)) settings.volume = clamp(raw.volume, 0, 1);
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
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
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

  const textures = createTextures(renderer);
  const world = createWorld(scene, renderer, textures);
  const audio = new AudioEngine();
  audio.setVolume(settings.volume);
  const hud = new HUD();
  const effects = new Effects(scene, textures);
  const rig = new WeaponRig(camera, textures);
  effects.setMuzzleParent(rig.viewRifle.userData.muzzle);
  camera.add(rig.root);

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
    alive: false, x: 0, y: 0, z: 26.6, eyeHeight: 1.68, spawnShield: 0, hp: 100,
    kills: 0, deaths: 0, streak: 0, bestStreak: 0, shots: 0, hits: 0, headshotKills: 0, damageDealt: 0,
  };

  const ps = {
    pos: new THREE.Vector3(0, 0, 26.6), velX: 0, velZ: 0, velY: 0, yaw: 0, pitch: 0,
    eyeHeight: 1.68, onGround: true, crouching: false, sprinting: false, adsActive: false, lean: 0,
    mag: 30, reserve: 150, reloading: false, reloadT: 0, fireCooldown: 0, autoReloadTimer: 0, dryCooldown: 0,
    bloom: 0, recoilPitch: 0, recoilYaw: 0, respawnTimer: 0, lastDamageTime: -99, damageAge: 99,
    shake: 0, bobTime: 0, stepAccum: 0, deathDrop: 0, deathRoll: 0, jumpQueued: false,
  };

  const input = { firing: false, ads: false };
  const keys = new Set();
  let menuTime = 0;
  let worldTime = 0;
  let gradePass = null;
  let composer = null;
  let fpsAccum = 0;
  let fpsFrames = 0;

  function syncPlayer() {
    player.x = ps.pos.x;
    player.y = ps.pos.y;
    player.z = ps.pos.z;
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
  composer = new EffectComposer(renderer);
  const MAX_DPR = integratedGPU ? 1.0 : 1.5;
  // Adaptive resolution: integrated GPUs start slightly soft and settle on the
  // highest internal resolution that still holds a responsive frame rate.
  const quality = {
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
  function renderFrame(forceShadow = false) {
    syncGradeBloom();
    shadowTick++;
    // Static moon shadows: the whole yard is batched and bots use cheap blob
    // decals, so the shadow map is rendered once at startup instead of every
    // frame. That removes a second scene pass (~140 casters) from every frame.
    if (forceShadow || shadowTick <= 2) {
      renderer.shadowMap.needsUpdate = true;
    }
    composer.render();
  }

  /* ----------------------------- Settings UI ----------------------------- */
  function updateSettingsUI() {
    document.querySelectorAll('.segmented button[data-difficulty]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.difficulty === settings.difficulty);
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
  }

  document.querySelectorAll('.segmented button[data-difficulty]').forEach((btn) => {
    btn.addEventListener('click', () => {
      settings.difficulty = btn.dataset.difficulty;
      updateSettingsUI();
      saveSettings();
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
  document.addEventListener('mousemove', (e) => {
    if (G.mode !== 'playing' || !player.alive) return;
    if (!debugMode && document.pointerLockElement !== canvas) return;
    const mx = clamp(e.movementX || 0, -260, 260);
    const my = clamp(e.movementY || 0, -260, 260);
    const zoom = 1 - rig.adsAmount * 0.28;
    const sens = 0.00215 * settings.sensitivity * zoom;
    ps.yaw -= mx * sens;
    ps.pitch = clamp(ps.pitch - my * sens, -1.46, 1.46);
    rig.addLook(mx, my);
  });

  document.addEventListener('mousedown', (e) => {
    if (G.mode !== 'playing') return;
    if (!debugMode && document.pointerLockElement !== canvas) return;
    if (debugMode && e.target && e.target.closest && e.target.closest('button, input, .overlay')) return;
    if (!player.alive) return;
    if (e.button === 0) {
      input.firing = true;
      if (ps.mag === 0 && ps.reserve > 0 && !ps.reloading) startReload();
      else if (ps.mag === 0 && ps.reserve === 0) {
        audio.playDryFire();
        hud.showHint('OUT OF AMMO // NO RESERVE', 1.5, true);
      }
    } else if (e.button === 2) {
      input.ads = true;
    }
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button === 0) input.firing = false;
    if (e.button === 2) input.ads = false;
  });
  window.addEventListener('contextmenu', (e) => e.preventDefault());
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
    else if (e.code === 'KeyC' && player.alive) ps.crouching = !ps.crouching;
    else if (e.code === 'Space' && player.alive) ps.jumpQueued = true;
  });
  window.addEventListener('keyup', (e) => keys.delete(e.code));
  window.addEventListener('blur', () => {
    input.firing = false;
    input.ads = false;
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
  const _tmp = new THREE.Vector3();
  const _tmp2 = new THREE.Vector3();

  function startReload() {
    if (!player.alive || ps.reloading || ps.mag >= 30 || ps.reserve <= 0 || G.mode !== 'playing') return;
    ps.reloading = true;
    ps.reloadT = 0;
    ps.autoReloadTimer = 0;
    rig.startReload(RELOAD_TIME);
    audio.startReload(RELOAD_TIME);
  }

  function finishReload() {
    const need = 30 - ps.mag;
    const take = Math.min(need, ps.reserve);
    ps.mag += take;
    ps.reserve -= take;
    ps.reloading = false;
    ps.reloadT = 0;
    if (take > 0) hud.showHint('MAGAZINE READY // KEEP MOVING', 1.1);
    else hud.showHint('NO RESERVE AMMO', 1.4, true);
  }

  function fireShot() {
    if (G.mode !== 'playing' || !player.alive || ps.reloading) return false;
    if (ps.mag <= 0) return false;

    ps.mag--;
    player.shots++;

    const yaw = ps.yaw + ps.recoilYaw;
    const pitch = ps.pitch + ps.recoilPitch;
    const cp = Math.cos(pitch);
    _dir.set(-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp).normalize();
    _right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    _upv.crossVectors(_right, _dir).normalize();

    const spread = (ps.adsActive ? 0.0062 : 0.0155) + ps.bloom + (ps.sprinting ? 0.02 : 0) + (!ps.onGround ? 0.016 : 0) + (ps.crouching ? -0.0025 : 0);
    const ang = rand(0, Math.PI * 2);
    const rad = Math.sqrt(Math.random()) * Math.tan(Math.max(0.001, spread));
    _dir.addScaledVector(_right, Math.cos(ang) * rad).addScaledVector(_upv, Math.sin(ang) * rad).normalize();

    _origin.copy(camera.position);
    const worldHit = world.raycastWorld(_origin, _dir, 150);
    const maxD = worldHit.hit ? worldHit.distance : 150;
    const ch = raycastCombatants(_origin, _dir, maxD, { excludeBot: null, includePlayer: false });
    const muzzle = rig.getMuzzleWorld(new THREE.Vector3());
    let endPoint;

    if (ch) {
      endPoint = ch.point;
      if (ch.shielded) {
        effects.hitSpark(ch.point, _dir, [0.45, 1.75, 2.6], 10);
      } else {
        const mult = ch.part === 'head' ? 1.72 : ch.part === 'legs' ? 0.67 : 1.0;
        const dmg = Math.round(36 * mult);
        const res = bots.damageBot(ch.bot, dmg, player, { headshot: ch.part === 'head' });
        if (res.hit) {
          player.hits++;
          player.damageDealt += dmg;
          hud.showHitmarker(ch.part === 'head', res.killed);
          audio.hit({ headshot: ch.part === 'head', kill: res.killed });
          effects.hitSpark(ch.point, _dir, res.killed ? [2.3, 0.58, 0.26] : [1.9, 0.42, 0.22], res.killed ? 14 : 8);
        }
      }
    } else if (worldHit.hit) {
      endPoint = worldHit.point;
      effects.impact(worldHit.point, worldHit.normal, worldHit.surface);
    } else {
      endPoint = _tmp.copy(_origin).addScaledVector(_dir, 95);
    }

    effects.tracer(muzzle, endPoint);
    effects.muzzleFlash();
    effects.ejectShell(rig.getEjectWorld(_tmp2), camera.quaternion);
    rig.onFire();
    audio.playShot({ isPlayer: true });

    const kick = (ps.adsActive ? 0.0052 : 0.0088) * (ps.crouching ? 0.82 : 1) * rand(0.82, 1.18);
    ps.recoilPitch = Math.min(0.18, ps.recoilPitch + kick);
    ps.recoilYaw += rand(-0.0048, 0.0048) * (ps.adsActive ? 0.65 : 1);
    ps.bloom = Math.min(0.03, ps.bloom + (ps.adsActive ? 0.0021 : 0.0041));
    ps.fireCooldown = SHOT_INTERVAL;

    if (ps.mag === 0 && ps.reserve > 0) ps.autoReloadTimer = 0.28;
    return true;
  }

  function handleBotFire(bot, origin, dir, damage, intendedTarget) {
    if (G.mode !== 'playing') return;
    audio.playShot({ position: origin, listener: { pos: camera.position, yaw: ps.yaw }, isPlayer: false, gain: 0.92 });

    const worldHit = world.raycastWorld(origin, dir, 125);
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
        const res = bots.damageBot(other, damage * mult, bot.combatant, { headshot: ch.part === 'head' });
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
    ps.recoilPitch += rand(-0.004, 0.012);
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
    rig.cancelReload();
    audio.cancelReload();
    audio.death();
    hud.crosshair.style.opacity = '0';
    hud.spawnShield.classList.add('is-hidden');
    if (killer && killer !== player) registerKill(killer, player, info);
    if (G.mode !== 'playing') return;
    hud.showRespawn(killer ? killer.name : 'THE YARD');
  }

  function registerKill(killer, victim, info = {}) {
    const killerIsPlayer = !!killer && killer.kind === 'player';
    const victimIsPlayer = !!victim && victim.kind === 'player';
    if (killer && killer !== victim) {
      if (killerIsPlayer) {
        player.kills++;
        player.streak++;
        player.bestStreak = Math.max(player.bestStreak, player.streak);
        if (info.headshot) player.headshotKills++;
        ps.reserve += 30;
      } else if (killer.kind === 'bot') {
        killer.bot.kills++;
      }
    }
    if (killerIsPlayer && !victimIsPlayer) {
      hud.showKillBanner(victim.name, !!info.headshot, player.streak, 30);
      if (player.streak >= 3) hud.showStreakBanner(player.streak);
      hud.showHint(`+30 RESERVE ROUNDS // ${player.kills} / ${WIN_KILLS} ELIMINATIONS`, 2.0);
    }
    hud.addFeed(killer, victim, info, player);
    const standings = getStandings();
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

  function respawnPlayer() {
    choosePlayerSpawn();
    ps.eyeHeight = 1.68;
    ps.crouching = false;
    ps.sprinting = false;
    ps.adsActive = false;
    ps.reloading = false;
    ps.reloadT = 0;
    ps.mag = 30;
    ps.reserve = Math.max(ps.reserve, 150);
    ps.fireCooldown = 0;
    ps.autoReloadTimer = 0;
    ps.bloom = 0;
    ps.recoilPitch = 0;
    ps.recoilYaw = 0;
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

    Object.assign(player, {
      alive: true, hp: 100, kills: 0, deaths: 0, streak: 0, bestStreak: 0, shots: 0, hits: 0,
      headshotKills: 0, damageDealt: 0, spawnShield: SPAWN_SHIELD, x: 0, y: 0, z: 26.6, eyeHeight: 1.68,
    });
    Object.assign(ps, {
      velX: 0, velZ: 0, velY: 0, yaw: 0, pitch: 0, eyeHeight: 1.68, onGround: true, crouching: false,
      sprinting: false, adsActive: false, lean: 0, mag: 30, reserve: 150, reloading: false, reloadT: 0,
      fireCooldown: 0, autoReloadTimer: 0, dryCooldown: 0, bloom: 0, recoilPitch: 0, recoilYaw: 0,
      respawnTimer: 0, lastDamageTime: -99, damageAge: 99, shake: 0, bobTime: 0, stepAccum: 0,
      deathDrop: 0, deathRoll: 0, jumpQueued: false,
    });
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
    rig.setShowcase(false);
    rig.setVisible(true);
    rig.reset();
    camera.fov = BASE_FOV;
    camera.updateProjectionMatrix();
    updateCamera(0.016);

    hud.resetForMatch();
    hud.menu.classList.add('is-hidden');
    hud.pause.classList.add('is-hidden');
    hud.hideEnd();
    hud.setHudVisible(true);
    hud.setPlayingChrome(true);
    hud.clearFeed();
    hud.updateLeaderboard(getStandings());
    hud.updateVitals(player, ps, false);
    hud.updateWeapon(player, ps, { adsAmount: 0, sprinting: false, moving: false, reloadDuration: RELOAD_TIME });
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
    rig.reset();
    rig.setShowcase(true);
    rig.setVisible(true);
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

  /* ----------------------------- Player simulation ----------------------------- */
  function updateMovement(dt) {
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
    const shift = keys.has('ShiftLeft') || keys.has('ShiftRight');
    ps.sprinting = shift && fwd > 0 && len > 0 && !input.ads && !ps.reloading && !ps.crouching && ps.onGround;
    ps.adsActive = input.ads && !ps.reloading && !ps.sprinting;

    let speed = ps.crouching ? 2.65 : ps.sprinting ? 7.05 : ps.adsActive ? 3.35 : 4.95;
    if (ps.reloading) speed *= 0.92;
    const tvx = wx * speed;
    const tvz = wz * speed;
    const accel = ps.onGround ? 14 : 4.2;
    const k = 1 - Math.exp(-dt * accel);
    ps.velX += (tvx - ps.velX) * k;
    ps.velZ += (tvz - ps.velZ) * k;
    if (Math.abs(ps.velX) < 0.008) ps.velX = 0;
    if (Math.abs(ps.velZ) < 0.008) ps.velZ = 0;

    if (ps.jumpQueued) {
      if (ps.onGround) {
        ps.velY = 5.85;
        ps.onGround = false;
        ps.crouching = false;
        audio.jump();
      }
      ps.jumpQueued = false;
    }

    const bx = ps.pos.x;
    const bz = ps.pos.z;
    const blocked = moveCircle(ps.pos, ps.velX * dt, ps.velZ * dt, PLAYER_RADIUS, world.colliders, 29.85);
    if (blocked) {
      const movedX = ps.pos.x - bx;
      const movedZ = ps.pos.z - bz;
      if (Math.abs(ps.velX * dt) > 1e-6 && Math.abs(movedX) < Math.abs(ps.velX * dt) * 0.3) ps.velX *= 0.18;
      if (Math.abs(ps.velZ * dt) > 1e-6 && Math.abs(movedZ) < Math.abs(ps.velZ * dt) * 0.3) ps.velZ *= 0.18;
    }

    if (!ps.onGround || ps.velY > 0) {
      ps.velY -= 17.5 * dt;
      ps.pos.y += ps.velY * dt;
      if (ps.pos.y <= 0) {
        if (ps.velY < -3.2) audio.land();
        ps.pos.y = 0;
        ps.velY = 0;
        ps.onGround = true;
      }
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

  function updateCamera(dt) {
    const spd = Math.hypot(ps.velX, ps.velZ);
    const moveK = ps.onGround ? clamp(spd / 5, 0, 1) : 0;
    const adsAmt = rig.adsAmount;
    const bob = Math.sin(ps.bobTime) * 0.022 * moveK * (1 - adsAmt * 0.72);
    const bobX = Math.cos(ps.bobTime * 0.5) * 0.011 * moveK * (1 - adsAmt * 0.8);
    const strafe = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
    const leanTarget = strafe * -0.012 * clamp(spd / 4, 0, 1) * (1 - adsAmt * 0.6);
    ps.lean += (leanTarget - ps.lean) * (1 - Math.exp(-dt * 8));
    const sh = ps.shake;
    const shX = (Math.random() - 0.5) * 0.035 * sh;
    const shY = (Math.random() - 0.5) * 0.03 * sh;
    camera.position.set(ps.pos.x + bobX + shX, ps.pos.y + ps.eyeHeight + bob + shY - ps.deathDrop, ps.pos.z);
    const roll = ps.lean + (Math.random() - 0.5) * 0.018 * sh + ps.deathRoll * Math.min(1, ps.deathDrop / 0.5);
    camera.rotation.set(ps.pitch + ps.recoilPitch, ps.yaw + ps.recoilYaw, roll, 'YXZ');

    let targetFov = BASE_FOV + (ADS_FOV - BASE_FOV) * adsAmt + rig.sprint * 1.8;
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
    if (ps.reloading) {
      ps.reloadT += dt;
      if (ps.reloadT >= RELOAD_TIME) finishReload();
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
      const rec = Math.exp(-dt * 6.2);
      ps.recoilPitch *= rec;
      ps.recoilYaw *= rec;
      ps.bloom = Math.max(0, ps.bloom - dt * 0.055);

      updateMovement(dt);
      updateCamera(dt);
      syncPlayer();
      updateWeaponTimers(dt);

      if (input.firing && !ps.reloading && !ps.sprinting) {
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
    rig.update(dt, {
      adsTarget: ps.adsActive ? 1 : 0,
      sprinting: ps.sprinting,
      moving: Math.hypot(ps.velX, ps.velZ) > 0.7,
      speed: Math.hypot(ps.velX, ps.velZ),
      grounded: ps.onGround,
      crouching: ps.crouching,
      alive: player.alive,
    });

    bots.update(dt);
    if (G.mode !== 'playing') return;
    effects.update(dt);
    world.update(worldTime, dt, camera);

    const spd = Math.hypot(ps.velX, ps.velZ);
    hud.setDamageFlash(G.damageFlash);
    hud.updateVitals(player, ps, player.alive && player.hp < 100 && ps.damageAge > REGEN_DELAY);
    hud.updateShield(player.alive ? player.spawnShield : 0);
    hud.updateWeapon(player, ps, { adsAmount: rig.adsAmount, sprinting: ps.sprinting, moving: spd > 0.7, reloadDuration: RELOAD_TIME });
    const standings = getStandings();
    hud.updateTimer(G.timeLeft, standings[0].kind === 'player' ? 'YOU' : standings[0].name);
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
    if (avg > 1 / 42) {
      // Below ~42 fps: shrink internal resolution proportionally (0.85x keeps
      // the steps even) until the floor, which converges in 3 windows on iGPUs.
      quality.goodWindows = 0;
      if (quality.scale > quality.minScale + 0.001) {
        quality.scale = Math.max(quality.minScale, quality.scale * 0.85);
        applyRenderSize();
      } else if (bloomPass.enabled && avg > 1 / 20) {
        // Last resort on very slow GPUs: drop the cheap bloom pass to keep the
        // game responsive. It is only sacrificed once resolution is at the floor.
        bloomPass.enabled = false;
        quality.bloom = false;
      }
    } else if (avg < 1 / 56) {
      // Only climb back up after four consecutive near-60 fps windows, so the
      // resolution never visibly oscillates around the target.
      quality.goodWindows++;
      if (quality.goodWindows >= 4 && quality.scale < 0.999) {
        quality.scale = Math.min(1, quality.scale + 0.05);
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
            reloading: ps.reloading, reloadT: ps.reloadT, fireCooldown: ps.fireCooldown, ads: rig.adsAmount,
            sprinting: ps.sprinting, crouching: ps.crouching, onGround: ps.onGround, respawnTimer: ps.respawnTimer,
            recoilPitch: ps.recoilPitch, bloom: ps.bloom,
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
      setAim(yaw, pitch) { ps.yaw = yaw; ps.pitch = pitch; ps.recoilPitch = 0; ps.recoilYaw = 0; },
      lookAt(x, y, z) {
        const dx = x - ps.pos.x;
        const dz = z - ps.pos.z;
        const dy = y - (ps.pos.y + ps.eyeHeight);
        ps.yaw = Math.atan2(-dx, -dz);
        ps.pitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -1.4, 1.4);
        ps.recoilPitch = 0;
        ps.recoilYaw = 0;
        updateCamera(0.016);
      },
      teleport(x, z, yaw = null) {
        ps.pos.set(x, 0, z);
        if (yaw !== null) ps.yaw = yaw;
        ps.velX = 0; ps.velZ = 0; ps.velY = 0; ps.onGround = true;
        syncPlayer();
        updateCamera(0.016);
      },
      fireOnce() {
        if (G.mode !== 'playing' || !player.alive || ps.reloading) return false;
        if (ps.mag <= 0) { startReload(); return false; }
        ps.fireCooldown = 0;
        return fireShot();
      },
      reload: startReload,
      finishReload() { if (ps.reloading) finishReload(); },
      setFiring(v) { input.firing = !!v; },
      setAds(v) { input.ads = !!v; },
      setKey(code, down) {
        if (down) {
          keys.add(code);
          if (code === 'Space') ps.jumpQueued = true;
          if (code === 'KeyC' && player.alive) ps.crouching = !ps.crouching;
          if (code === 'KeyR') startReload();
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
