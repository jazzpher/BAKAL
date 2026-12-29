/* ---------------------------------------------------------------------------
   BAKAL sound workshop. Synthesizes punchy, PUBG-inspired AKM 7.62×39 gunshot
   buffers synchronously into Float32Arrays at boot (zero external files, zero
   async loading). Uses 1-3 Web Audio nodes per live gunshot with voice capping
   and automatic onended cleanup for ultra-low CPU overhead.
   --------------------------------------------------------------------------- */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);
const MASTER_SCALE = 0.85;

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function softClip(x, drive = 1) {
  const v = x * drive;
  return v >= 0 ? Math.tanh(v) : Math.tanh(v * 0.88) / 0.88;
}

class Biquad {
  constructor(sr, type, freq, q = 0.707, gainDb = 0) {
    const f = clamp(freq, 20, sr * 0.45);
    const Q = Math.max(0.2, q);
    const w0 = (2 * Math.PI * f) / sr;
    const cosW = Math.cos(w0);
    const sinW = Math.sin(w0);
    const alpha = sinW / (2 * Q);
    let b0, b1, b2, a0, a1, a2;

    if (type === 'lp') {
      b0 = (1 - cosW) * 0.5;
      b1 = 1 - cosW;
      b2 = b0;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else if (type === 'hp') {
      b0 = (1 + cosW) * 0.5;
      b1 = -(1 + cosW);
      b2 = b0;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else if (type === 'bp') {
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosW;
      a2 = 1 - alpha;
    } else {
      // peaking
      const A = Math.pow(10, gainDb / 40);
      b0 = 1 + alpha * A;
      b1 = -2 * cosW;
      b2 = 1 - alpha * A;
      a0 = 1 + alpha / A;
      a1 = -2 * cosW;
      a2 = 1 - alpha / A;
    }

    const inv = 1 / a0;
    this.b0 = b0 * inv;
    this.b1 = b1 * inv;
    this.b2 = b2 * inv;
    this.a1 = a1 * inv;
    this.a2 = a2 * inv;
    this.z1 = 0;
    this.z2 = 0;
  }

  process(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

function envAD(t, attack, decay) {
  if (t < 0) return 0;
  if (t < attack) return t / Math.max(0.00005, attack);
  return Math.exp(-(t - attack) / Math.max(0.0005, decay));
}

function sanitizeAndNormalize(channels, targetPeak = 0.96) {
  let peak = 0;
  for (let c = 0; c < channels.length; c++) {
    const d = channels[c];
    for (let i = 0; i < d.length; i++) {
      const s = Number.isFinite(d[i]) ? d[i] : 0;
      d[i] = s;
      const a = Math.abs(s);
      if (a > peak) peak = a;
    }
  }
  if (peak > 1e-6) {
    const scale = targetPeak / peak;
    for (let c = 0; c < channels.length; c++) {
      const d = channels[c];
      for (let i = 0; i < d.length; i++) d[i] *= scale;
    }
  }
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.volume = 0.75;
    this.reloadBus = null;
    this.ambientStarted = false;
    this.ambientTimer = null;
    this.shotsPlayed = 0;
    this.activeBotShots = 0;
    this.shotCloseBuffers = [];
    this.shotDistBuffers = [];
    this.shellClinkBuffers = [];
    this.weaponPools = {};
    this._closeIdx = 0;
    this._distIdx = 0;
    this._clinkIdx = 0;
    this._lastClinkTime = 0;
    this.explosionBuffers = [];
    this.grenadeThrowBuffers = [];
    this.grenadeBounceBuffers = [];
    this.pickupBuffers = {};
    this.armorBreakBuffer = null;
    this.slideBuffers = [];
    this.streakBuffers = [];
    this.whizBuffers = [];
    this.woodHitBuffers = [];
    this.woodBreakBuffers = [];
    this.barrelHissBuffers = [];
    this.smokePopBuffers = [];
    this.killChimeBuffer = null;
    this.rankUpBuffer = null;
    this._explosionIdx = 0;
    this._throwIdx = 0;
    this._bounceIdx = 0;
    this._slideIdx = 0;
    this._whizIdx = 0;
    this._woodHitIdx = 0;
    this._woodBreakIdx = 0;
    this._lastGrenadeBounceTime = 0;
    this._lastSlideTime = 0;
    this._lastWhizTime = 0;
    this._lastWoodHitTime = 0;
    this._lastSuppressTime = 0;
    this.activeExplosions = 0;
    this.activeWhizzes = 0;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC({ latencyHint: 'interactive' });
    } catch {
      this.ctx = new AC();
    }
    const ctx = this.ctx;

    // Punchy, dry PUBG-style dynamics bus
    this.master = ctx.createGain();
    this.master.gain.value = this.volume * MASTER_SCALE;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -12;
    this.compressor.knee.value = 10;
    this.compressor.ratio.value = 5;
    this.compressor.attack.value = 0.002;
    this.compressor.release.value = 0.14;
    this.master.connect(this.compressor);
    this.compressor.connect(ctx.destination);

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 1;
    this.sfxBus.connect(this.master);
    this.uiBus = ctx.createGain();
    this.uiBus.gain.value = 0.82;
    this.uiBus.connect(this.master);
    this.ambientBus = ctx.createGain();
    this.ambientBus.gain.value = 0.68;
    this.ambientBus.connect(this.master);

    // Restrained outdoor slap-back reverb so gunshots stay raw & punchy
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._makeImpulse(1.9, 2.8);
    this.reverbGain = ctx.createGain();
    this.reverbGain.gain.value = 0.28;
    this.reverb.connect(this.reverbGain);
    this.reverbGain.connect(this.master);

    this.noiseBuffer = this._makeNoise(2.6, false);
    this.pinkBuffer = this._makeNoise(3.2, true);

    // Pre-synthesize PUBG AKM buffers synchronously
    this.shotCloseBuffers = [];
    for (let i = 0; i < 6; i++) this.shotCloseBuffers.push(this._synthAKMClose(1103 + i * 7919));
    this.shotDistBuffers = [];
    for (let i = 0; i < 4; i++) this.shotDistBuffers.push(this._synthAKMDistant(4201 + i * 6133));
    this.shellClinkBuffers = [];
    for (let i = 0; i < 2; i++) this.shellClinkBuffers.push(this._synthShellClink(8819 + i * 3571));

    // Pre-synthesize distinct procedural pools for the remaining 4 weapons
    this.weaponPools = {
      akm: { close: this.shotCloseBuffers, dist: this.shotDistBuffers },
      m416: {
        close: Array.from({ length: 4 }, (_, i) => this._synthWeaponClose(2111 + i * 6217, {
          dur: 0.48, fStart: 280, fEnd: 85, crackFreq: 2800, crackHP: 2200, bark1: 1180, bark2: 2450,
          bodyGain: 0.72, barkGain: 0.92, crackGain: 0.95, tailCutoff: 1150, tailGain: 0.16, bufferPing: 1.0,
        })),
        dist: Array.from({ length: 2 }, (_, i) => this._synthWeaponDist(5101 + i * 4421, {
          dur: 0.65, fStart: 220, fEnd: 88, bpFreq: 1320, tailDecay: 0.14,
        })),
      },
      mp5: {
        close: Array.from({ length: 4 }, (_, i) => this._synthWeaponClose(3313 + i * 4993, {
          dur: 0.38, fStart: 210, fEnd: 92, crackFreq: 2100, crackHP: 1850, bark1: 960, bark2: 1950,
          bodyGain: 0.62, barkGain: 0.76, crackGain: 0.80, tailCutoff: 1000, tailGain: 0.11, bufferPing: 0.6,
        })),
        dist: Array.from({ length: 2 }, (_, i) => this._synthWeaponDist(6101 + i * 3319, {
          dur: 0.52, fStart: 190, fEnd: 96, bpFreq: 1120, tailDecay: 0.10,
        })),
      },
      shotgun: {
        close: Array.from({ length: 3 }, (_, i) => this._synthWeaponClose(7307 + i * 5413, {
          dur: 0.72, fStart: 165, fEnd: 40, crackFreq: 1550, crackHP: 1100, bark1: 420, bark2: 880,
          bodyGain: 1.28, barkGain: 1.15, crackGain: 0.88, tailCutoff: 760, tailGain: 0.28, bodyDecay: 0.072,
        })),
        dist: Array.from({ length: 2 }, (_, i) => this._synthWeaponDist(8101 + i * 3793, {
          dur: 0.88, fStart: 145, fEnd: 48, bpFreq: 620, tailDecay: 0.22,
        })),
      },
      sniper: {
        close: Array.from({ length: 3 }, (_, i) => this._synthWeaponClose(9403 + i * 7127, {
          dur: 0.82, fStart: 210, fEnd: 52, crackFreq: 3100, crackHP: 1950, bark1: 680, bark2: 1620,
          bodyGain: 1.18, barkGain: 1.12, crackGain: 1.12, tailCutoff: 980, tailGain: 0.34, bodyDecay: 0.062,
        })),
        dist: Array.from({ length: 2 }, (_, i) => this._synthWeaponDist(9701 + i * 5519, {
          dur: 0.95, fStart: 175, fEnd: 56, bpFreq: 860, tailDecay: 0.26,
        })),
      },
    };

    // Pre-synthesize AAA combat tactical SFX buffers synchronously (clean, finite, peak <= 0.96)
    this.explosionBuffers = [];
    for (let i = 0; i < 2; i++) this.explosionBuffers.push(this._synthExplosion(12347 + i * 8191));
    this.grenadeThrowBuffers = [this._synthGrenadeThrow(15401)];
    this.grenadeBounceBuffers = [];
    for (let i = 0; i < 2; i++) this.grenadeBounceBuffers.push(this._synthGrenadeBounce(18211 + i * 5387));
    this.pickupBuffers = {
      health: this._synthPickup(21011, 'health'),
      armor: this._synthPickup(22109, 'armor'),
      ammo: this._synthPickup(23201, 'ammo'),
      drop: this._synthPickup(24317, 'drop'),
    };
    this.armorBreakBuffer = this._synthArmorBreak(26713);
    this.slideBuffers = [this._synthSlide(28909)];
    this.streakBuffers = [
      this._synthStreak(31219, false),
      this._synthStreak(35729, true),
    ];
    this.whizBuffers = [];
    for (let i = 0; i < 2; i++) this.whizBuffers.push(this._synthBulletWhiz(38431 + i * 4951));
    this.woodHitBuffers = [];
    for (let i = 0; i < 2; i++) this.woodHitBuffers.push(this._synthWoodHit(41801 + i * 3517));
    this.woodBreakBuffers = [];
    for (let i = 0; i < 2; i++) this.woodBreakBuffers.push(this._synthWoodBreak(47209 + i * 6211));
    this.barrelHissBuffers = [this._synthBarrelHiss(51823)];
    this.smokePopBuffers = [this._synthSmokePop(56377)];
    this.killChimeBuffer = this._synthKillChime(61403);
    this.rankUpBuffer = this._synthRankUp(64919);

    this._startAmbient();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  }

  /* ----------------------- Procedural PUBG AKM DSP ----------------------- */

  _synthAKMClose(seed) {
    const sr = this.ctx.sampleRate;
    const dur = 0.6;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(2, len, sr);
    const outL = buf.getChannelData(0);
    const outR = buf.getChannelData(1);
    const rng = mulberry32(seed);
    const p = 0.97 + rng() * 0.06;

    // Layer filters
    const crackHP = new Biquad(sr, 'hp', 1650 * p, 0.7);
    const crackBP = new Biquad(sr, 'bp', 2850 * p, 1.05);
    const powderLP = new Biquad(sr, 'lp', 460 * p, 0.85);
    const powderHP = new Biquad(sr, 'hp', 120 * p, 0.7);
    const bark1 = new Biquad(sr, 'bp', 790 * p, 1.9);
    const bark2 = new Biquad(sr, 'bp', 1540 * p, 2.2);
    const gritBP = new Biquad(sr, 'bp', 3150 * p, 1.1);

    // Dry stamped-steel receiver + heavy bolt carrier cycle (short & damped, no gong)
    const housing1 = new Biquad(sr, 'bp', 1050 * p, 3.6);
    const housing2 = new Biquad(sr, 'bp', 1880 * p, 3.8);
    const boltBack1 = new Biquad(sr, 'bp', 1980 * p, 3.0);
    const boltBack2 = new Biquad(sr, 'bp', 3250 * p, 3.2);
    const boltFwd1 = new Biquad(sr, 'bp', 1480 * p, 3.2);
    const boltFwd2 = new Biquad(sr, 'bp', 2780 * p, 3.4);

    // Outdoor slapback tail filters
    const tailLBP = new Biquad(sr, 'bp', 520 * p, 0.65);
    const tailRBP = new Biquad(sr, 'bp', 540 * p, 0.65);
    const tailLP = new Biquad(sr, 'lp', 980, 0.7);
    const dcL = new Biquad(sr, 'hp', 28, 0.707);
    const dcR = new Biquad(sr, 'hp', 28, 0.707);

    // Pre-generate mono raw tail burst for stereo early reflections
    const monoTail = new Float32Array(len);
    const slapTimes = [0.03, 0.062, 0.104, 0.158];
    const slapGains = [0.22, 0.15, 0.10, 0.065];
    const slapOffL = slapTimes.map((s) => Math.floor((s + (rng() - 0.5) * 0.005) * sr));
    const slapOffR = slapTimes.map((s) => Math.floor((s + 0.004 + (rng() - 0.5) * 0.006) * sr));

    let bodyPhase = 0;
    let boltPhase1 = 0;
    let boltPhase2 = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;
      const w2 = rng() * 2 - 1;

      // 1. 0-5 ms Supersonic crack / muzzle blast
      const eCrack = envAD(t, 0.00025, 0.0042) * 1.15 + envAD(t, 0.0004, 0.013) * 0.45;
      const crack = softClip(crackHP.process(w) * 1.35 + crackBP.process(w2) * 0.9, 2.2) * eCrack * 0.86;

      // 2. 0-55 ms Heavy 7.62x39 chest thump ("DUG / THOK")
      const fBody = (62 + 178 * Math.exp(-t / 0.014)) * p;
      bodyPhase += (2 * Math.PI * fBody) / sr;
      const eBody = envAD(t, 0.0004, 0.038);
      const subBody = (Math.sin(bodyPhase) * 0.92 + Math.sin(bodyPhase * 2.02) * 0.28) * eBody;
      const eRoar = envAD(t, 0.0008, 0.062);
      const roar = softClip(powderLP.process(powderHP.process(w)) * 2.8, 1.9) * eRoar;
      const thump = softClip(subBody * 1.18 + roar * 0.72, 1.45) * 0.95;

      // 3. 2-68 ms Throaty AKM bark + coarse upper-mid grit
      const eBark = envAD(t - 0.0012, 0.0011, 0.036);
      const eGrit = envAD(t - 0.0006, 0.0008, 0.022);
      const barkRaw = bark1.process(w) * 2.6 + bark2.process(w2) * 2.2;
      const bark = softClip(barkRaw * 1.55, 2.0) * eBark * 1.18 + softClip(gritBP.process(w) * 2.1, 1.7) * eGrit * 0.48;

      // 4. Dry stamped-steel housing snap + heavy bolt carrier cycle
      const eHouse = envAD(t - 0.001, 0.0004, 0.012);
      let mech = (housing1.process(w) * 0.52 + housing2.process(w2) * 0.42) * eHouse * 0.48;

      const tBack = t - 0.026;
      if (tBack >= 0 && tBack < 0.08) {
        const eBack = envAD(tBack, 0.0006, 0.009);
        boltPhase1 += (2 * Math.PI * (128 + 88 * Math.exp(-tBack / 0.008)) * p) / sr;
        mech += (boltBack1.process(w) * 0.65 + boltBack2.process(w2) * 0.48 + Math.sin(boltPhase1) * 0.16) * eBack * 0.38;
      }

      const tFwd = t - 0.056;
      if (tFwd >= 0 && tFwd < 0.09) {
        const eFwd = envAD(tFwd, 0.0007, 0.011);
        boltPhase2 += (2 * Math.PI * (96 + 82 * Math.exp(-tFwd / 0.01)) * p) / sr;
        mech += (boltFwd1.process(w) * 0.7 + boltFwd2.process(w2) * 0.44 + Math.sin(boltPhase2) * 0.22) * eFwd * 0.42;
      }

      // Source signal for early slapback reflections
      const coreMono = crack * 0.72 + thump * 0.68 + bark * 1.0;
      monoTail[i] = coreMono;

      // 5. Dry outdoor decaying report bed (20-560 ms)
      const eTail = envAD(t - 0.014, 0.01, 0.135);
      const tailNoise = tailLP.process(w * 0.55 + w2 * 0.45) * eTail * 0.26;
      const tailBedL = tailLBP.process(tailNoise * 1.05);
      const tailBedR = tailRBP.process(tailNoise * 0.98 + w * eTail * 0.04);

      let reflL = 0;
      let reflR = 0;
      for (let k = 0; k < slapTimes.length; k++) {
        const il = i - slapOffL[k];
        if (il >= 0) reflL += monoTail[il] * slapGains[k];
        const ir = i - slapOffR[k];
        if (ir >= 0) reflR += monoTail[ir] * slapGains[k];
      }

      const microWidth = (rng() - 0.5) * 0.03 * eBark;
      const sL = softClip(coreMono + mech * 0.92 + tailBedL + reflL * 0.62 + microWidth, 1.38);
      const sR = softClip(coreMono + mech * 1.08 + tailBedR + reflR * 0.62 - microWidth, 1.38);

      // Gentle tail fade-out on final 30 ms to guarantee click-free end
      const fade = t > dur - 0.03 ? Math.max(0, (dur - t) / 0.03) : 1;
      outL[i] = dcL.process(sL) * fade;
      outR[i] = dcR.process(sR) * fade;
    }

    sanitizeAndNormalize([outL, outR], 0.96);
    return buf;
  }

  _synthAKMDistant(seed) {
    const sr = this.ctx.sampleRate;
    const dur = 0.78;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);
    const rng = mulberry32(seed);
    const p = 0.95 + rng() * 0.1;

    const crackBP = new Biquad(sr, 'bp', 2600 * p, 0.9);
    const crackHP = new Biquad(sr, 'hp', 1600 * p, 0.7);
    const bodyBP = new Biquad(sr, 'bp', 560 * p, 1.05);
    const lowLP = new Biquad(sr, 'lp', 420 * p, 0.8);
    const tailBP = new Biquad(sr, 'bp', 490 * p, 0.72);
    const dc = new Biquad(sr, 'hp', 32, 0.707);

    const core = new Float32Array(len);
    const slaps = [0.035, 0.082, 0.145, 0.225];
    const gains = [0.32, 0.22, 0.14, 0.09];
    const offsets = slaps.map((s) => Math.floor((s + (rng() - 0.5) * 0.008) * sr));

    let phase = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;

      const eCrack = envAD(t, 0.0005, 0.0075);
      const crack = softClip((crackBP.process(w) * 1.4 + crackHP.process(w) * 0.65), 1.9) * eCrack * 0.78;

      const fBody = (58 + 102 * Math.exp(-t / 0.025)) * p;
      phase += (2 * Math.PI * fBody) / sr;
      const eBoom = envAD(t, 0.002, 0.085);
      const boom = (Math.sin(phase) * 0.5 + bodyBP.process(w) * 1.55 + lowLP.process(w) * 1.1) * eBoom * 0.75;

      core[i] = crack + boom;

      let refl = 0;
      for (let k = 0; k < slaps.length; k++) {
        const idx = i - offsets[k];
        if (idx >= 0) refl += core[idx] * gains[k];
      }
      const eTail = envAD(t - 0.02, 0.015, 0.19);
      const tail = tailBP.process(w * 0.8) * eTail * 0.34;
      const fade = t > dur - 0.04 ? Math.max(0, (dur - t) / 0.04) : 1;
      out[i] = dc.process(softClip(core[i] + refl * 0.68 + tail, 1.35)) * fade;
    }

    sanitizeAndNormalize([out], 0.94);
    return buf;
  }

  _synthShellClink(seed) {
    const sr = this.ctx.sampleRate;
    const dur = 0.22;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);
    const rng = mulberry32(seed);
    const p = 0.96 + rng() * 0.09;

    const f1 = 4200 * p;
    const f2 = 6800 * p * (0.98 + rng() * 0.04);
    const f3 = 9400 * p * (0.97 + rng() * 0.06);
    const bp = new Biquad(sr, 'bp', 5600 * p, 2.0);

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const e1 = envAD(t, 0.0003, 0.055);
      const e2 = envAD(t, 0.0003, 0.038);
      const e3 = envAD(t, 0.0003, 0.022);
      const ping =
        Math.sin(2 * Math.PI * f1 * t) * e1 * 0.42 +
        Math.sin(2 * Math.PI * f2 * t) * e2 * 0.36 +
        Math.sin(2 * Math.PI * f3 * t) * e3 * 0.24 +
        bp.process(rng() * 2 - 1) * envAD(t, 0.0002, 0.0035) * 0.7;
      const fade = t > dur - 0.015 ? Math.max(0, (dur - t) / 0.015) : 1;
      out[i] = ping * fade;
    }

    sanitizeAndNormalize([out], 0.85);
    return buf;
  }

  _synthWeaponClose(seed, cfg) {
    const sr = this.ctx.sampleRate;
    const dur = cfg.dur;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(2, len, sr);
    const outL = buf.getChannelData(0);
    const outR = buf.getChannelData(1);
    const rng = mulberry32(seed);
    const p = 0.97 + rng() * 0.06;

    const crackHP = new Biquad(sr, 'hp', cfg.crackHP * p, 0.7);
    const crackBP = new Biquad(sr, 'bp', cfg.crackFreq * p, 1.05);
    const powderLP = new Biquad(sr, 'lp', Math.max(240, cfg.fStart * 1.9) * p, 0.85);
    const bark1 = new Biquad(sr, 'bp', cfg.bark1 * p, 1.85);
    const bark2 = new Biquad(sr, 'bp', cfg.bark2 * p, 2.0);
    const tailL = new Biquad(sr, 'lp', cfg.tailCutoff, 0.7);
    const tailR = new Biquad(sr, 'lp', cfg.tailCutoff * 1.04, 0.7);
    const mechBP = new Biquad(sr, 'bp', 2450 * p, 4.2);
    const dcL = new Biquad(sr, 'hp', 28, 0.707);
    const dcR = new Biquad(sr, 'hp', 28, 0.707);

    const monoTail = new Float32Array(len);
    const slapOffL = [Math.floor(0.032 * sr), Math.floor(0.072 * sr), Math.floor(0.128 * sr)];
    const slapOffR = [Math.floor(0.038 * sr), Math.floor(0.081 * sr), Math.floor(0.141 * sr)];
    const bodyDecay = cfg.bodyDecay || 0.036;
    let bodyPhase = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;
      const w2 = rng() * 2 - 1;

      const eCrack = envAD(t, 0.0002, 0.004) + envAD(t, 0.0004, 0.012) * 0.42;
      const crack = softClip(crackHP.process(w) * 1.2 + crackBP.process(w2) * 0.9, 2.0) * eCrack * cfg.crackGain;

      const fBody = (cfg.fEnd + (cfg.fStart - cfg.fEnd) * Math.exp(-t / 0.016)) * p;
      bodyPhase += (2 * Math.PI * fBody) / sr;
      const eBody = envAD(t, 0.0004, bodyDecay);
      const roar = softClip(powderLP.process(w) * 2.4, 1.8) * envAD(t, 0.0008, bodyDecay * 1.55);
      const thump = softClip((Math.sin(bodyPhase) * 0.92 + Math.sin(bodyPhase * 2) * 0.25) * eBody + roar * 0.65, 1.4) * cfg.bodyGain;

      const eBark = envAD(t - 0.001, 0.001, bodyDecay * 0.95);
      const bark = softClip((bark1.process(w) * 2.4 + bark2.process(w2) * 2.0) * 1.4, 1.9) * eBark * cfg.barkGain;

      let ping = 0;
      if (cfg.bufferPing) {
        const tp = t - 0.036;
        if (tp > 0) ping = mechBP.process(w) * envAD(tp, 0.0005, 0.009) * 0.22 * cfg.bufferPing;
      }

      const dry = crack + thump + bark + ping;
      monoTail[i] = dry * envAD(t, 0.004, dur * 0.28);

      let earlyL = 0;
      let earlyR = 0;
      for (let s = 0; s < slapOffL.length; s++) {
        const g = [0.24, 0.14, 0.08][s] * cfg.tailGain * 3.0;
        if (i >= slapOffL[s]) earlyL += monoTail[i - slapOffL[s]] * g;
        if (i >= slapOffR[s]) earlyR += monoTail[i - slapOffR[s]] * g;
      }
      const tailNoise = envAD(t - 0.02, 0.015, dur * 0.24) * cfg.tailGain;
      const fade = t > dur - 0.025 ? Math.max(0, (dur - t) / 0.025) : 1;
      outL[i] = softClip(dcL.process(dry + tailL.process(earlyL + w * tailNoise * 0.35)), 1.25) * fade;
      outR[i] = softClip(dcR.process(dry + tailR.process(earlyR + w2 * tailNoise * 0.35)), 1.25) * fade;
    }

    sanitizeAndNormalize([outL, outR], 0.95);
    return buf;
  }

  _synthWeaponDist(seed, cfg) {
    const sr = this.ctx.sampleRate;
    const dur = cfg.dur;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);
    const rng = mulberry32(seed);
    const p = 0.96 + rng() * 0.08;
    const bp = new Biquad(sr, 'bp', cfg.bpFreq * p, 0.9);
    const lp = new Biquad(sr, 'lp', Math.min(2800, cfg.bpFreq * 2.1), 0.7);
    const dc = new Biquad(sr, 'hp', 32, 0.707);
    let phase = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;
      const f = (cfg.fEnd + (cfg.fStart - cfg.fEnd) * Math.exp(-t / 0.022)) * p;
      phase += (2 * Math.PI * f) / sr;
      const body = Math.sin(phase) * envAD(t, 0.002, cfg.tailDecay * 0.38) * 0.75;
      const pop = bp.process(w) * envAD(t, 0.001, 0.024) * 2.2;
      const echo = lp.process(w) * envAD(t - 0.04, 0.02, cfg.tailDecay) * 0.55;
      const fade = t > dur - 0.04 ? Math.max(0, (dur - t) / 0.04) : 1;
      out[i] = softClip(dc.process(body + pop + echo), 1.35) * fade;
    }

    sanitizeAndNormalize([out], 0.92);
    return buf;
  }

  /* ----------------------- Procedural Combat Tactical SFX DSP ----------------------- */

  _synthExplosion(seed) {
    const sr = this.ctx.sampleRate;
    const dur = 1.35;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(2, len, sr);
    const outL = buf.getChannelData(0);
    const outR = buf.getChannelData(1);
    const rng = mulberry32(seed);
    const p = 0.95 + rng() * 0.1;

    // Layer 1: Supersonic blast shock-front crack
    const snapHP = new Biquad(sr, 'hp', 1950 * p, 0.72);
    const snapBP = new Biquad(sr, 'bp', 3150 * p, 0.95);
    // Layer 2: Sub-bass pressure rumble (35-110 Hz)
    const subLP = new Biquad(sr, 'lp', 125 * p, 0.85);
    const subHP = new Biquad(sr, 'hp', 34, 0.707);
    // Layer 3: Mid-range concussive blast & fireball roar
    const blastBP1 = new Biquad(sr, 'bp', 285 * p, 0.85);
    const blastBP2 = new Biquad(sr, 'bp', 730 * p, 1.05);
    const blastBP3 = new Biquad(sr, 'bp', 1520 * p, 1.15);
    const roarLP = new Biquad(sr, 'lp', 580 * p, 0.72);
    // Foundry wall reflections & DC blockers
    const reflL = new Biquad(sr, 'lp', 1120, 0.7);
    const reflR = new Biquad(sr, 'lp', 1060, 0.7);
    const dcL = new Biquad(sr, 'hp', 24, 0.707);
    const dcR = new Biquad(sr, 'hp', 24, 0.707);

    const monoCore = new Float32Array(len);
    const slapTimes = [0.042, 0.094, 0.168, 0.268];
    const slapGains = [0.28, 0.19, 0.12, 0.07];
    const slapOffL = slapTimes.map((s) => Math.floor((s + (rng() - 0.5) * 0.008) * sr));
    const slapOffR = slapTimes.map((s) => Math.floor((s + 0.006 + (rng() - 0.5) * 0.009) * sr));

    let subPhase1 = 0;
    let subPhase2 = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;
      const w2 = rng() * 2 - 1;

      // 1. Sharp shock-front snap (decayed below -80 dB by 0.22s)
      let snap = 0;
      if (t < 0.22) {
        const eSnap = envAD(t, 0.0002, 0.0085) * 1.2 + envAD(t - 0.003, 0.0008, 0.028) * 0.52;
        snap = softClip(snapHP.process(w) * 1.3 + snapBP.process(w2) * 0.95, 2.2) * eSnap * 0.78;
      }

      // 2. Layered sub-bass pressure wave (35-110 Hz)
      const fSub1 = (38 + 72 * Math.exp(-t / 0.052)) * p;
      const fSub2 = (35 + 34 * Math.exp(-t / 0.115)) * p;
      subPhase1 += (2 * Math.PI * fSub1) / sr;
      subPhase2 += (2 * Math.PI * fSub2) / sr;
      const eSub = envAD(t, 0.0018, 0.31);
      const subTone = (Math.sin(subPhase1) * 0.88 + Math.sin(subPhase2) * 0.52 + Math.sin(subPhase1 * 2) * 0.22) * eSub;
      const subNoise = subLP.process(subHP.process(w)) * envAD(t, 0.004, 0.38) * 2.6;
      const pressure = softClip(subTone * 1.15 + subNoise * 0.65, 1.45) * 1.05;

      // 3. Mid-range concussive blast crack + fireball roar
      let concuss = 0;
      if (t < 0.85) {
        const eBlast = envAD(t, 0.0007, 0.14);
        const blastRaw = blastBP1.process(w) * 2.5 + blastBP2.process(w2) * 2.1 + blastBP3.process(w) * 1.5;
        concuss = softClip(blastRaw * 1.45, 2.15) * eBlast * 0.92;
      }
      const eRoar = envAD(t - 0.008, 0.014, 0.34);
      const roar = softClip(roarLP.process(w * 0.6 + w2 * 0.4) * 2.4, 1.7) * eRoar * 0.62;

      const core = snap + pressure + concuss + roar;
      monoCore[i] = core;

      let earlyL = 0;
      let earlyR = 0;
      for (let k = 0; k < slapTimes.length; k++) {
        const il = i - slapOffL[k];
        if (il >= 0) earlyL += monoCore[il] * slapGains[k];
        const ir = i - slapOffR[k];
        if (ir >= 0) earlyR += monoCore[ir] * slapGains[k];
      }

      const width = (rng() - 0.5) * 0.045 * eRoar;
      outL[i] = core + reflL.process(earlyL) * 0.72 + width;
      outR[i] = core + reflR.process(earlyR) * 0.72 - width;
    }

    // 4. Metallic foundry debris & shrapnel scatter tail (0.13s - 1.24s)
    const debrisCount = 14;
    for (let d = 0; d < debrisCount; d++) {
      const startSec = 0.13 + Math.pow(rng(), 1.35) * 0.98;
      const startIdx = Math.floor(startSec * sr);
      const decay = 0.016 + rng() * 0.04;
      const hitDur = Math.min(len - startIdx, Math.floor((decay * 4.5 + 0.014) * sr));
      if (hitDur <= 16) continue;
      const f1 = (1350 + rng() * 2650) * p;
      const f2 = f1 * (1.48 + rng() * 0.68);
      const pan = rng() * 2 - 1;
      const amp = (0.13 + rng() * 0.14) * Math.max(0.32, 1 - startSec * 0.48);
      const ampL = amp * Math.cos((pan + 1) * Math.PI * 0.25);
      const ampR = amp * Math.sin((pan + 1) * Math.PI * 0.25);
      const bp = new Biquad(sr, 'bp', f1 * 1.15, 3.2);
      for (let j = 0; j < hitDur; j++) {
        const td = j / sr;
        const e = envAD(td, 0.00035, decay);
        const ping =
          Math.sin(2 * Math.PI * f1 * td) * e * 0.48 +
          Math.sin(2 * Math.PI * f2 * td) * envAD(td, 0.0003, decay * 0.62) * 0.34 +
          bp.process(rng() * 2 - 1) * envAD(td, 0.0002, 0.004) * 0.65;
        const idx = startIdx + j;
        outL[idx] += ping * ampL;
        outR[idx] += ping * ampR;
      }
    }

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const fade = t > dur - 0.11 ? Math.max(0, (dur - t) / 0.11) : 1;
      outL[i] = dcL.process(softClip(outL[i], 1.32)) * fade;
      outR[i] = dcR.process(softClip(outR[i], 1.32)) * fade;
    }

    sanitizeAndNormalize([outL, outR], 0.95);
    return buf;
  }

  _synthGrenadeThrow(seed) {
    const sr = this.ctx.sampleRate;
    const dur = 0.36;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);
    const rng = mulberry32(seed);
    const p = 0.96 + rng() * 0.08;

    const pinBP = new Biquad(sr, 'bp', 3550 * p, 3.6);
    const detentBP = new Biquad(sr, 'bp', 2150 * p, 4.2);
    const clothBP = new Biquad(sr, 'bp', 590 * p, 0.95);
    const airBP = new Biquad(sr, 'bp', 1480 * p, 1.05);
    const dc = new Biquad(sr, 'hp', 35, 0.707);

    const fPin1 = 2960 * p;
    const fPin2 = 4860 * p;
    let armPhase = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;

      // Crisp pin-pull metallic ring + detent click
      const tp = t - 0.002;
      const ePin = envAD(tp, 0.00025, 0.017);
      const pin =
        (Math.sin(2 * Math.PI * fPin1 * Math.max(0, tp)) * 0.46 +
          Math.sin(2 * Math.PI * fPin2 * Math.max(0, tp)) * 0.32 +
          pinBP.process(w) * 1.45) * ePin * 0.85;
      const detent = detentBP.process(w) * envAD(t - 0.026, 0.0003, 0.0075) * 1.25;

      // Cloth & arm swing whoosh
      const tw = t - 0.046;
      let whoosh = 0;
      if (tw > 0) {
        const eWhoosh = envAD(tw, 0.068, 0.095);
        const fArm = (68 + 82 * Math.exp(-tw / 0.075)) * p;
        armPhase += (2 * Math.PI * fArm) / sr;
        whoosh = (clothBP.process(w) * 1.55 + airBP.process(w) * 0.95 + Math.sin(armPhase) * 0.24) * eWhoosh * 0.72;
      }

      const fade = t > dur - 0.025 ? Math.max(0, (dur - t) / 0.025) : 1;
      out[i] = dc.process(softClip(pin + detent + whoosh, 1.25)) * fade;
    }

    sanitizeAndNormalize([out], 0.90);
    return buf;
  }

  _synthGrenadeBounce(seed) {
    const sr = this.ctx.sampleRate;
    const dur = 0.26;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);
    const rng = mulberry32(seed);
    const p = 0.95 + rng() * 0.1;

    const impactBP = new Biquad(sr, 'bp', 940 * p, 1.85);
    const ringBP = new Biquad(sr, 'bp', 2850 * p, 3.0);
    const dc = new Biquad(sr, 'hp', 42, 0.707);

    const f1 = 1190 * p;
    const f2 = 1970 * p * (0.98 + rng() * 0.04);
    const f3 = 3190 * p * (0.97 + rng() * 0.06);
    const f4 = 4720 * p;
    let knockPhase = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;

      const fKnock = (122 + 195 * Math.exp(-t / 0.012)) * p;
      knockPhase += (2 * Math.PI * fKnock) / sr;
      const knock = (Math.sin(knockPhase) * 0.65 + impactBP.process(w) * 1.35) * envAD(t, 0.00035, 0.018);

      const canister =
        Math.sin(2 * Math.PI * f1 * t) * envAD(t, 0.0003, 0.062) * 0.42 +
        Math.sin(2 * Math.PI * f2 * t) * envAD(t, 0.0003, 0.046) * 0.34 +
        Math.sin(2 * Math.PI * f3 * t) * envAD(t, 0.00025, 0.03) * 0.24 +
        Math.sin(2 * Math.PI * f4 * t) * envAD(t, 0.0002, 0.018) * 0.16;

      // Secondary spoon / pull-ring micro-chatter 22 ms after contact
      const tc = t - 0.022;
      let chatter = 0;
      if (tc > 0) {
        chatter =
          (Math.sin(2 * Math.PI * (2640 * p) * tc) * 0.25 +
            Math.sin(2 * Math.PI * (4180 * p) * tc) * 0.18 +
            ringBP.process(w) * 0.55) * envAD(tc, 0.00025, 0.014) * 0.5;
      }

      const fade = t > dur - 0.02 ? Math.max(0, (dur - t) / 0.02) : 1;
      out[i] = dc.process(softClip(knock * 0.8 + canister + chatter, 1.3)) * fade;
    }

    sanitizeAndNormalize([out], 0.90);
    return buf;
  }

  _synthPickup(seed, type = 'ammo') {
    const sr = this.ctx.sampleRate;
    const dur = type === 'health' ? 0.42 : type === 'armor' ? 0.38 : type === 'drop' ? 0.4 : 0.34;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(2, len, sr);
    const outL = buf.getChannelData(0);
    const outR = buf.getChannelData(1);
    const rng = mulberry32(seed);

    const dcL = new Biquad(sr, 'hp', 36, 0.707);
    const dcR = new Biquad(sr, 'hp', 36, 0.707);

    if (type === 'health') {
      const latchBP = new Biquad(sr, 'bp', 2100, 3.2);
      const hissBP = new Biquad(sr, 'bp', 3600, 1.5);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const w = rng() * 2 - 1;
        const latch = latchBP.process(w) * envAD(t, 0.0004, 0.011) * 0.55;
        const hiss = hissBP.process(w) * envAD(t - 0.01, 0.008, 0.08) * 0.12;

        const t1 = t - 0.006;
        const n1 = t1 > 0 ? (Math.sin(2 * Math.PI * 587.33 * t1) * 0.65 + Math.sin(2 * Math.PI * 1174.66 * t1) * 0.22) * envAD(t1, 0.003, 0.13) : 0;
        const t2 = t - 0.072;
        const n2 = t2 > 0 ? (Math.sin(2 * Math.PI * 880.0 * t2) * 0.7 + Math.sin(2 * Math.PI * 1760.0 * t2) * 0.2) * envAD(t2, 0.003, 0.15) : 0;
        const t3 = t - 0.132;
        const n3 = t3 > 0 ? Math.sin(2 * Math.PI * 1174.66 * t3) * envAD(t3, 0.005, 0.145) * 0.42 : 0;

        const fade = t > dur - 0.03 ? Math.max(0, (dur - t) / 0.03) : 1;
        outL[i] = dcL.process((latch + hiss + n1 * 0.96 + n2 * 1.04 + n3 * 0.92) * 0.78) * fade;
        outR[i] = dcR.process((latch + hiss + n1 * 1.04 + n2 * 0.96 + n3 * 1.08) * 0.78) * fade;
      }
    } else if (type === 'armor') {
      const strapBP1 = new Biquad(sr, 'bp', 1750, 1.4);
      const strapBP2 = new Biquad(sr, 'bp', 3450, 1.6);
      const plateBP1 = new Biquad(sr, 'bp', 1260, 2.8);
      const plateBP2 = new Biquad(sr, 'bp', 2620, 3.6);
      let seatPhase = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const w = rng() * 2 - 1;
        // Kevlar strap cinch rip
        const strap = (strapBP1.process(w) * 1.1 + strapBP2.process(w) * 0.85) * envAD(t, 0.008, 0.052) * 0.58;
        // Heavy ceramic plate snap & chest seat thump
        const tp = t - 0.072;
        let plate = 0;
        if (tp > 0) {
          const fSeat = 76 + 142 * Math.exp(-tp / 0.018);
          seatPhase += (2 * Math.PI * fSeat) / sr;
          plate =
            (Math.sin(seatPhase) * 0.72 + plateBP1.process(w) * 1.45 + plateBP2.process(w) * 0.9) *
            envAD(tp, 0.0005, 0.042) * 0.95;
        }
        // Tactical steel buckle lock chime
        const tb = t - 0.118;
        let buckle = 0;
        if (tb > 0) {
          buckle =
            (Math.sin(2 * Math.PI * 1046.5 * tb) * 0.44 + Math.sin(2 * Math.PI * 1568.0 * tb) * 0.34) *
            envAD(tb, 0.0012, 0.078) * 0.65;
        }
        const fade = t > dur - 0.025 ? Math.max(0, (dur - t) / 0.025) : 1;
        outL[i] = dcL.process(softClip(strap * 1.06 + plate + buckle * 0.94, 1.25)) * fade;
        outR[i] = dcR.process(softClip(strap * 0.94 + plate + buckle * 1.06, 1.25)) * fade;
      }
    } else if (type === 'drop') {
      const grabBP = new Biquad(sr, 'bp', 1850, 2.2);
      const claspBP = new Biquad(sr, 'bp', 3100, 3.8);
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const w = rng() * 2 - 1;
        const grab = grabBP.process(w) * envAD(t, 0.001, 0.028) * 0.8 + claspBP.process(w) * envAD(t - 0.015, 0.0004, 0.015) * 0.7;
        const t1 = t - 0.02;
        const c1 = t1 > 0 ? (Math.sin(2 * Math.PI * 659.25 * t1) * 0.62 + Math.sin(2 * Math.PI * 1318.5 * t1) * 0.22) * envAD(t1, 0.002, 0.095) : 0;
        const t2 = t - 0.078;
        const c2 = t2 > 0 ? (Math.sin(2 * Math.PI * 987.77 * t2) * 0.65 + Math.sin(2 * Math.PI * 1975.5 * t2) * 0.18) * envAD(t2, 0.002, 0.12) : 0;
        const t3 = t - 0.132;
        const c3 = t3 > 0 ? Math.sin(2 * Math.PI * 1318.5 * t3) * envAD(t3, 0.003, 0.14) * 0.46 : 0;
        const fade = t > dur - 0.025 ? Math.max(0, (dur - t) / 0.025) : 1;
        outL[i] = dcL.process(softClip(grab + c1 * 1.04 + c2 * 0.96 + c3 * 1.05, 1.2)) * fade;
        outR[i] = dcR.process(softClip(grab + c1 * 0.96 + c2 * 1.04 + c3 * 0.95, 1.2)) * fade;
      }
    } else {
      // 'ammo': crisp metallic steel magazine clack + brass cartridge rattle
      const clack1A = new Biquad(sr, 'bp', 1450, 3.2);
      const clack1B = new Biquad(sr, 'bp', 2850, 4.0);
      const clack2A = new Biquad(sr, 'bp', 1120, 3.6);
      const clack2B = new Biquad(sr, 'bp', 2380, 4.6);
      let body1 = 0;
      let body2 = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const w = rng() * 2 - 1;
        body1 += (2 * Math.PI * (90 + 95 * Math.exp(-t / 0.015))) / sr;
        const hit1 = (clack1A.process(w) * 1.45 + clack1B.process(w) * 1.1 + Math.sin(body1) * 0.45) * envAD(t, 0.0004, 0.024);

        // Quick brass cartridge shimmer ticks
        const tr1 = t - 0.052;
        const tr2 = t - 0.071;
        const tr3 = t - 0.09;
        const rattleL =
          (tr1 > 0 ? Math.sin(2 * Math.PI * 4250 * tr1) * envAD(tr1, 0.0002, 0.016) * 0.34 : 0) +
          (tr3 > 0 ? Math.sin(2 * Math.PI * 6850 * tr3) * envAD(tr3, 0.0002, 0.013) * 0.24 : 0);
        const rattleR =
          (tr2 > 0 ? Math.sin(2 * Math.PI * 5620 * tr2) * envAD(tr2, 0.0002, 0.015) * 0.32 : 0) +
          (tr3 > 0 ? Math.sin(2 * Math.PI * 4980 * tr3) * envAD(tr3, 0.0002, 0.014) * 0.2 : 0);

        const t2 = t - 0.112;
        let hit2 = 0;
        if (t2 > 0) {
          body2 += (2 * Math.PI * (72 + 86 * Math.exp(-t2 / 0.018))) / sr;
          hit2 = (clack2A.process(w) * 1.5 + clack2B.process(w) * 1.15 + Math.sin(body2) * 0.58) * envAD(t2, 0.0004, 0.032) * 1.1;
        }
        const fade = t > dur - 0.025 ? Math.max(0, (dur - t) / 0.025) : 1;
        outL[i] = dcL.process(softClip(hit1 + hit2 + rattleL, 1.3)) * fade;
        outR[i] = dcR.process(softClip(hit1 * 0.95 + hit2 * 1.05 + rattleR, 1.3)) * fade;
      }
    }

    sanitizeAndNormalize([outL, outR], 0.90);
    return buf;
  }

  _synthArmorBreak(seed) {
    const sr = this.ctx.sampleRate;
    const dur = 0.48;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(2, len, sr);
    const outL = buf.getChannelData(0);
    const outR = buf.getChannelData(1);
    const rng = mulberry32(seed);

    const crackHP = new Biquad(sr, 'hp', 2300, 0.72);
    const crackBP = new Biquad(sr, 'bp', 4100, 1.2);
    const ripBP = new Biquad(sr, 'bp', 1380, 1.1);
    const dcL = new Biquad(sr, 'hp', 34, 0.707);
    const dcR = new Biquad(sr, 'hp', 34, 0.707);

    let punchPhase = 0;
    let dropPhase = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;
      const w2 = rng() * 2 - 1;

      const fPunch = 88 + 255 * Math.exp(-t / 0.016);
      punchPhase += (2 * Math.PI * fPunch) / sr;
      const punch = Math.sin(punchPhase) * envAD(t, 0.0004, 0.048) * 0.85;

      const crack = softClip(crackHP.process(w) * 1.45 + crackBP.process(w2) * 1.2, 2.35) * envAD(t, 0.0002, 0.016) * 0.98;
      const rip = softClip(ripBP.process(w * 0.65 + w2 * 0.35) * 1.9, 1.75) * envAD(t - 0.01, 0.006, 0.085) * 0.68;

      // Distinct ballistic-shield-down pitch drop cue
      const td = t - 0.008;
      let shieldDrop = 0;
      if (td > 0) {
        const fDrop = 135 + 410 * Math.exp(-td / 0.052);
        dropPhase += (2 * Math.PI * fDrop) / sr;
        shieldDrop = (Math.sin(dropPhase) * 0.55 + Math.sin(dropPhase * 2.01) * 0.22) * envAD(td, 0.003, 0.165) * 0.62;
      }

      const width = (rng() - 0.5) * 0.06 * envAD(t, 0.001, 0.07);
      outL[i] = punch + crack + rip * 0.96 + shieldDrop + width;
      outR[i] = punch + crack + rip * 1.04 + shieldDrop - width;
    }

    // 8 brittle ceramic plate shard fracture ticks across stereo field
    const shardTimes = [0.008, 0.021, 0.036, 0.052, 0.073, 0.096, 0.124, 0.156];
    for (let s = 0; s < shardTimes.length; s++) {
      const startIdx = Math.floor((shardTimes[s] + rng() * 0.005) * sr);
      const decay = 0.011 + rng() * 0.022;
      const hitDur = Math.min(len - startIdx, Math.floor((decay * 4.5 + 0.01) * sr));
      if (hitDur <= 12) continue;
      const f1 = 3100 + rng() * 3800;
      const f2 = f1 * (1.37 + rng() * 0.42);
      const pan = (s % 2 === 0 ? -1 : 1) * (0.28 + rng() * 0.55);
      const amp = 0.42 - s * 0.032;
      const ampL = amp * Math.cos((pan + 1) * Math.PI * 0.25);
      const ampR = amp * Math.sin((pan + 1) * Math.PI * 0.25);
      const bp = new Biquad(sr, 'bp', f1, 4.0);
      for (let j = 0; j < hitDur; j++) {
        const ts = j / sr;
        const e = envAD(ts, 0.0002, decay);
        const shard =
          Math.sin(2 * Math.PI * f1 * ts) * e * 0.44 +
          Math.sin(2 * Math.PI * f2 * ts) * envAD(ts, 0.0002, decay * 0.55) * 0.32 +
          bp.process(rng() * 2 - 1) * envAD(ts, 0.00015, 0.003) * 0.85;
        outL[startIdx + j] += shard * ampL;
        outR[startIdx + j] += shard * ampR;
      }
    }

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const fade = t > dur - 0.035 ? Math.max(0, (dur - t) / 0.035) : 1;
      outL[i] = dcL.process(softClip(outL[i], 1.38)) * fade;
      outR[i] = dcR.process(softClip(outR[i], 1.38)) * fade;
    }

    sanitizeAndNormalize([outL, outR], 0.95);
    return buf;
  }

  _synthSlide(seed) {
    const sr = this.ctx.sampleRate;
    const dur = 0.54;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(2, len, sr);
    const outL = buf.getChannelData(0);
    const outR = buf.getChannelData(1);
    const rng = mulberry32(seed);
    const p = 0.95 + rng() * 0.1;

    const dropBP = new Biquad(sr, 'bp', 880 * p, 1.4);
    const gritHiL = new Biquad(sr, 'bp', 2350 * p, 0.95);
    const gritHiR = new Biquad(sr, 'bp', 2480 * p, 0.95);
    const sandHP = new Biquad(sr, 'hp', 3100 * p, 0.7);
    const sandLP = new Biquad(sr, 'lp', 6200, 0.75);
    const gritLoL = new Biquad(sr, 'bp', 690 * p, 0.9);
    const gritLoR = new Biquad(sr, 'bp', 730 * p, 0.9);
    const clothBP = new Biquad(sr, 'bp', 390 * p, 0.8);
    const dcL = new Biquad(sr, 'hp', 38, 0.707);
    const dcR = new Biquad(sr, 'hp', 38, 0.707);

    let kneePhase = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const wC = rng() * 2 - 1;
      const wL = wC * 0.62 + (rng() * 2 - 1) * 0.38;
      const wR = wC * 0.62 + (rng() * 2 - 1) * 0.38;

      // Knee-pad contact drop thump
      const fKnee = (46 + 78 * Math.exp(-t / 0.022)) * p;
      kneePhase += (2 * Math.PI * fKnee) / sr;
      const drop = (Math.sin(kneePhase) * 0.62 + dropBP.process(wC) * 0.85) * envAD(t, 0.002, 0.032) * 0.65;

      // Velocity-decaying concrete scrape (bright fast grit -> rougher slower drag)
      const vCurve = Math.pow(Math.max(0, 1 - t / 0.52), 0.72);
      const eSlide = t < 0.042 ? t / 0.042 : Math.pow(Math.max(0, 1 - (t - 0.042) / 0.48), 1.32);
      const hiWeight = 0.25 + 0.75 * vCurve;
      const loWeight = 0.45 + 0.55 * (1 - vCurve * 0.4);
      const sand = sandLP.process(sandHP.process(wC)) * hiWeight * 0.52;
      const cloth = clothBP.process(wC) * 0.72;

      const sL = drop + (gritHiL.process(wL) * hiWeight * 1.15 + gritLoL.process(wL) * loWeight * 1.1 + sand + cloth) * eSlide * 0.72;
      const sR = drop + (gritHiR.process(wR) * hiWeight * 1.15 + gritLoR.process(wR) * loWeight * 1.1 + sand + cloth) * eSlide * 0.72;
      outL[i] = sL;
      outR[i] = sR;
    }

    // Scattered tiny concrete gravel ticks under sliding boots/kneepads
    for (let g = 0; g < 10; g++) {
      const startSec = 0.055 + rng() * 0.34;
      const startIdx = Math.floor(startSec * sr);
      const hitDur = Math.min(len - startIdx, Math.floor(0.014 * sr));
      if (hitDur <= 8) continue;
      const fg = 2200 + rng() * 3400;
      const bp = new Biquad(sr, 'bp', fg, 2.8);
      const amp = 0.22 + rng() * 0.18;
      const isLeft = rng() < 0.5;
      for (let j = 0; j < hitDur; j++) {
        const tg = j / sr;
        const tick = bp.process(rng() * 2 - 1) * envAD(tg, 0.0002, 0.0032) * amp;
        outL[startIdx + j] += tick * (isLeft ? 1 : 0.45);
        outR[startIdx + j] += tick * (isLeft ? 0.45 : 1);
      }
    }

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const fade = t > dur - 0.04 ? Math.max(0, (dur - t) / 0.04) : 1;
      outL[i] = dcL.process(softClip(outL[i], 1.22)) * fade;
      outR[i] = dcR.process(softClip(outR[i], 1.22)) * fade;
    }

    sanitizeAndNormalize([outL, outR], 0.90);
    return buf;
  }

  _synthStreak(seed, highTier = false) {
    const sr = this.ctx.sampleRate;
    const dur = highTier ? 0.74 : 0.56;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(2, len, sr);
    const outL = buf.getChannelData(0);
    const outR = buf.getChannelData(1);
    const rng = mulberry32(seed);

    const clangBP = new Biquad(sr, 'bp', 2350, 2.8);
    const dcL = new Biquad(sr, 'hp', 30, 0.707);
    const dcR = new Biquad(sr, 'hp', 30, 0.707);

    let subPhase = 0;
    let subPhase3 = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;

      // Hit 1: Forged-steel root + fifth punch
      subPhase += (2 * Math.PI * (55 + 58 * Math.exp(-t / 0.025))) / sr;
      const e1 = envAD(t, 0.0015, 0.14);
      const h1L =
        (Math.sin(subPhase) * 0.55 +
          Math.sin(2 * Math.PI * 220 * t) * 0.42 +
          Math.sin(2 * Math.PI * 330 * t) * 0.34 +
          Math.sin(2 * Math.PI * 660 * t) * 0.18 +
          Math.sin(2 * Math.PI * 995 * t) * envAD(t, 0.0005, 0.055) * 0.22 +
          clangBP.process(w) * envAD(t, 0.0004, 0.018) * 0.8) * e1;
      const h1R =
        (Math.sin(subPhase) * 0.55 +
          Math.sin(2 * Math.PI * 220.6 * t) * 0.42 +
          Math.sin(2 * Math.PI * 329.4 * t) * 0.34 +
          Math.sin(2 * Math.PI * 661.2 * t) * 0.18 +
          Math.sin(2 * Math.PI * 1002 * t) * envAD(t, 0.0005, 0.055) * 0.22 +
          clangBP.process(w) * envAD(t, 0.0004, 0.018) * 0.8) * e1;

      // Hit 2: Rising industrial steel accent
      const t2 = t - 0.092;
      let h2L = 0;
      let h2R = 0;
      if (t2 > 0) {
        const e2 = envAD(t2, 0.0018, highTier ? 0.16 : 0.21);
        h2L =
          (Math.sin(2 * Math.PI * 293.66 * t2) * 0.45 +
            Math.sin(2 * Math.PI * 440.0 * t2) * 0.38 +
            Math.sin(2 * Math.PI * 880.0 * t2) * 0.22) * e2;
        h2R =
          (Math.sin(2 * Math.PI * 294.4 * t2) * 0.45 +
            Math.sin(2 * Math.PI * 439.1 * t2) * 0.38 +
            Math.sin(2 * Math.PI * 881.5 * t2) * 0.22) * e2;
      }

      // Hit 3 (5+ streak): Heavy anvil octave stinger
      const t3 = t - 0.188;
      let h3L = 0;
      let h3R = 0;
      if (highTier && t3 > 0) {
        subPhase3 += (2 * Math.PI * (82.41 + 48 * Math.exp(-t3 / 0.03))) / sr;
        const e3 = envAD(t3, 0.002, 0.26);
        const shimmer = envAD(t3, 0.001, 0.11);
        h3L =
          (Math.sin(subPhase3) * 0.5 +
            Math.sin(2 * Math.PI * 329.63 * t3) * 0.46 +
            Math.sin(2 * Math.PI * 493.88 * t3) * 0.38 +
            Math.sin(2 * Math.PI * 659.25 * t3) * 0.28 +
            Math.sin(2 * Math.PI * 1318.5 * t3) * shimmer * 0.22) * e3;
        h3R =
          (Math.sin(subPhase3) * 0.5 +
            Math.sin(2 * Math.PI * 330.6 * t3) * 0.46 +
            Math.sin(2 * Math.PI * 492.7 * t3) * 0.38 +
            Math.sin(2 * Math.PI * 660.9 * t3) * 0.28 +
            Math.sin(2 * Math.PI * 1321.0 * t3) * shimmer * 0.22) * e3;
      }

      const fade = t > dur - 0.05 ? Math.max(0, (dur - t) / 0.05) : 1;
      outL[i] = dcL.process(softClip(h1L + h2L + h3L, 1.3)) * fade;
      outR[i] = dcR.process(softClip(h1R + h2R + h3R, 1.3)) * fade;
    }

    sanitizeAndNormalize([outL, outR], 0.92);
    return buf;
  }

  _synthBulletWhiz(seed) {
    const sr = this.ctx.sampleRate;
    const dur = 0.22;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);
    const rng = mulberry32(seed);
    const p = 0.92 + rng() * 0.16;

    const crackHP = new Biquad(sr, 'hp', 2350 * p, 0.72);
    const crackBP = new Biquad(sr, 'bp', 4450 * p, 1.15);
    const airHiBP = new Biquad(sr, 'bp', 2450 * p, 1.4);
    const airLoBP = new Biquad(sr, 'bp', 820 * p, 1.2);
    const dc = new Biquad(sr, 'hp', 65, 0.707);

    let whizPhase = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;

      // Supersonic ballistic N-wave crack at closest approach
      const tc = t - 0.016;
      const snap = softClip(crackHP.process(w) * 1.35 + crackBP.process(w) * 1.15, 2.3) * envAD(tc, 0.00025, 0.0055) * 0.95;

      // Physical sigmoid Doppler drop + air shear tear
      const doppler = 1 / (1 + Math.exp((t - 0.024) * 58));
      const fWhiz = (520 + 2950 * doppler) * p;
      whizPhase += (2 * Math.PI * fWhiz) / sr;
      const ePass = t < 0.022 ? Math.pow(t / 0.022, 1.5) : Math.exp(-(t - 0.022) / 0.048);
      const whistle = (Math.sin(whizPhase) * 0.36 + Math.sin(whizPhase * 1.98) * 0.12) * ePass;
      const airTear = (airHiBP.process(w) * doppler * 1.25 + airLoBP.process(w) * (1 - doppler * 0.6) * 1.15) * ePass * 0.75;

      const fade = t > dur - 0.02 ? Math.max(0, (dur - t) / 0.02) : 1;
      out[i] = dc.process(softClip(snap + whistle + airTear, 1.35)) * fade;
    }

    sanitizeAndNormalize([out], 0.93);
    return buf;
  }

  _synthWoodHit(seed) {
    const sr = this.ctx.sampleRate;
    const dur = 0.22;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);
    const rng = mulberry32(seed);
    const p = 0.92 + rng() * 0.16;

    const thudBP = new Biquad(sr, 'bp', 235 * p, 2.2);
    const bodyBP = new Biquad(sr, 'bp', 620 * p, 2.4);
    const snapBP = new Biquad(sr, 'bp', 2100 * p, 1.5);
    const dc = new Biquad(sr, 'hp', 45, 0.707);

    let ph = 0;
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;
      ph += (2 * Math.PI * (145 * p + 95 * Math.exp(-t / 0.012))) / sr;
      const thump = (Math.sin(ph) * 0.55 + thudBP.process(w) * 1.4) * envAD(t, 0.0008, 0.032);
      const knock = bodyBP.process(w) * envAD(t, 0.0005, 0.024) * 1.15;
      const splinter = snapBP.process(w) * envAD(t, 0.0003, 0.011) * 0.95;
      const fade = t > dur - 0.025 ? Math.max(0, (dur - t) / 0.025) : 1;
      out[i] = dc.process(softClip(thump + knock + splinter, 1.4)) * fade;
    }
    sanitizeAndNormalize([out], 0.90);
    return buf;
  }

  _synthWoodBreak(seed) {
    const sr = this.ctx.sampleRate;
    const dur = 0.72;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(2, len, sr);
    const outL = buf.getChannelData(0);
    const outR = buf.getChannelData(1);
    const rng = mulberry32(seed);

    const crackBP = new Biquad(sr, 'bp', 980, 1.3);
    const lowBP = new Biquad(sr, 'bp', 220, 1.8);
    const dcL = new Biquad(sr, 'hp', 40, 0.707);
    const dcR = new Biquad(sr, 'hp', 40, 0.707);

    // Heavy initial timber crunch + split
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;
      const crunch = (lowBP.process(w) * 1.35 * envAD(t, 0.001, 0.085) + crackBP.process(w) * 1.5 * envAD(t, 0.0006, 0.055));
      outL[i] = crunch * (0.94 + rng() * 0.08);
      outR[i] = crunch * (0.94 + rng() * 0.08);
    }

    // 14 tumbling board clatter impacts
    for (let k = 0; k < 14; k++) {
      const t0 = 0.025 + Math.pow(rng(), 1.35) * 0.56;
      const s0 = Math.floor(t0 * sr);
      const hLen = Math.min(len - s0, Math.floor((0.032 + rng() * 0.045) * sr));
      if (hLen < 12) continue;
      const bp = new Biquad(sr, 'bp', 340 + rng() * 1450, 2.5 + rng() * 1.8);
      const amp = (0.32 + rng() * 0.35) * (1 - t0 * 0.65);
      const pan = rng() * 1.6 - 0.8;
      const gL = Math.cos(((pan + 1) * Math.PI) / 4);
      const gR = Math.sin(((pan + 1) * Math.PI) / 4);
      for (let j = 0; j < hLen; j++) {
        const tj = j / sr;
        const val = bp.process(rng() * 2 - 1) * envAD(tj, 0.0005, 0.012 + (j / hLen) * 0.008) * amp;
        outL[s0 + j] += val * gL;
        outR[s0 + j] += val * gR;
      }
    }

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const fade = t > dur - 0.05 ? Math.max(0, (dur - t) / 0.05) : 1;
      outL[i] = dcL.process(softClip(outL[i], 1.45)) * fade;
      outR[i] = dcR.process(softClip(outR[i], 1.45)) * fade;
    }
    sanitizeAndNormalize([outL, outR], 0.94);
    return buf;
  }

  _synthBarrelHiss(seed) {
    const sr = this.ctx.sampleRate;
    const dur = 0.75;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(2, len, sr);
    const outL = buf.getChannelData(0);
    const outR = buf.getChannelData(1);
    const rng = mulberry32(seed);
    const hissBP = new Biquad(sr, 'bp', 2400, 0.9);
    const sizzleHP = new Biquad(sr, 'hp', 4800, 0.7);
    const bodyLP = new Biquad(sr, 'lp', 420, 0.8);

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;
      const ramp = Math.min(1, t / 0.04) * (0.65 + 0.55 * (t / dur));
      const flutter = 0.78 + 0.22 * Math.sin(t * 78) + 0.14 * Math.sin(t * 143);
      const val = (hissBP.process(w) * 1.15 + sizzleHP.process(w) * 0.55 + bodyLP.process(w) * 0.65) * ramp * flutter;
      const fade = t > dur - 0.03 ? Math.max(0, (dur - t) / 0.03) : 1;
      outL[i] = softClip(val * 1.2, 1.3) * fade;
      outR[i] = softClip(val * (0.94 + rng() * 0.12) * 1.2, 1.3) * fade;
    }
    sanitizeAndNormalize([outL, outR], 0.92);
    return buf;
  }

  _synthSmokePop(seed) {
    const sr = this.ctx.sampleRate;
    const dur = 0.9;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(2, len, sr);
    const outL = buf.getChannelData(0);
    const outR = buf.getChannelData(1);
    const rng = mulberry32(seed);
    const rushBP = new Biquad(sr, 'bp', 1450, 0.75);
    const airHP = new Biquad(sr, 'hp', 3400, 0.7);

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;
      const pop = Math.sin(2 * Math.PI * (150 - t * 90) * t) * envAD(t, 0.002, 0.065) * 1.45;
      const rushEnv = Math.min(1, t / 0.05) * Math.exp(-t * 2.1);
      const rush = (rushBP.process(w) * 1.05 + airHP.process(w) * 0.42) * rushEnv;
      const fade = t > dur - 0.08 ? Math.max(0, (dur - t) / 0.08) : 1;
      const s = softClip(pop + rush, 1.35) * fade;
      outL[i] = s;
      outR[i] = s * (0.94 + rng() * 0.12);
    }
    sanitizeAndNormalize([outL, outR], 0.92);
    return buf;
  }

  _synthKillChime(seed) {
    const sr = this.ctx.sampleRate;
    const dur = 0.44;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(2, len, sr);
    const outL = buf.getChannelData(0);
    const outR = buf.getChannelData(1);
    const rng = mulberry32(seed);

    const strikeBP1 = new Biquad(sr, 'bp', 2850, 3.2);
    const strikeBP2 = new Biquad(sr, 'bp', 5200, 4.0);
    const dcL = new Biquad(sr, 'hp', 32, 0.707);
    const dcR = new Biquad(sr, 'hp', 32, 0.707);

    let subPhase = 0;
    const monoPing = new Float32Array(len);
    const slapOffL = Math.floor(0.032 * sr);
    const slapOffR = Math.floor(0.041 * sr);

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;

      // Subtle low confirm chest punch
      const fSub = 78 + 128 * Math.exp(-t / 0.015);
      subPhase += (2 * Math.PI * fSub) / sr;
      const punch = Math.sin(subPhase) * envAD(t, 0.0005, 0.052) * 0.52;

      // Crisp forged-steel striker transient
      const transient = (strikeBP1.process(w) * 1.15 + strikeBP2.process(w) * 0.85) * envAD(t, 0.0002, 0.0085) * 0.62;

      // Forged-steel harmonic ping (A5 root + 5th + octave + bell partial)
      const eRoot = envAD(t, 0.0008, 0.165);
      const eFifth = envAD(t, 0.001, 0.13);
      const eOct = envAD(t, 0.0007, 0.10);
      const eBell = envAD(t, 0.0004, 0.046);

      const pingL =
        Math.sin(2 * Math.PI * 879.2 * t) * eRoot * 0.54 +
        Math.sin(2 * Math.PI * 1319.6 * t) * eFifth * 0.32 +
        Math.sin(2 * Math.PI * 1758.8 * t) * eOct * 0.22 +
        Math.sin(2 * Math.PI * 2486.0 * t) * eBell * 0.16;
      const pingR =
        Math.sin(2 * Math.PI * 880.8 * t) * eRoot * 0.54 +
        Math.sin(2 * Math.PI * 1317.4 * t) * eFifth * 0.32 +
        Math.sin(2 * Math.PI * 1761.2 * t) * eOct * 0.22 +
        Math.sin(2 * Math.PI * 2493.0 * t) * eBell * 0.16;

      monoPing[i] = (pingL + pingR) * 0.5 + transient * 0.4;
      const slapL = i >= slapOffL ? monoPing[i - slapOffL] * 0.16 : 0;
      const slapR = i >= slapOffR ? monoPing[i - slapOffR] * 0.16 : 0;

      const fade = t > dur - 0.035 ? Math.max(0, (dur - t) / 0.035) : 1;
      outL[i] = dcL.process(softClip(punch + transient * 0.96 + pingL + slapL, 1.18)) * fade;
      outR[i] = dcR.process(softClip(punch + transient * 1.04 + pingR + slapR, 1.18)) * fade;
    }

    sanitizeAndNormalize([outL, outR], 0.92);
    return buf;
  }

  _synthRankUp(seed) {
    const sr = this.ctx.sampleRate;
    const dur = 0.86;
    const len = Math.floor(sr * dur);
    const buf = this.ctx.createBuffer(2, len, sr);
    const outL = buf.getChannelData(0);
    const outR = buf.getChannelData(1);
    const rng = mulberry32(seed);

    const anvilBP1 = new Biquad(sr, 'bp', 2150, 3.0);
    const anvilBP2 = new Biquad(sr, 'bp', 3850, 3.8);
    const shimmerBP = new Biquad(sr, 'bp', 4800, 1.8);
    const dcL = new Biquad(sr, 'hp', 28, 0.707);
    const dcR = new Biquad(sr, 'hp', 28, 0.707);

    let sub1 = 0;
    let sub3 = 0;

    for (let i = 0; i < len; i++) {
      const t = i / sr;
      const w = rng() * 2 - 1;
      const w2 = rng() * 2 - 1;

      // Note 1: Industrial forged-anvil root strike (D4 + A4 + sub punch)
      sub1 += (2 * Math.PI * (58 + 54 * Math.exp(-t / 0.028))) / sr;
      const e1 = envAD(t, 0.0012, 0.20);
      const clang1 = (anvilBP1.process(w) * 1.1 + anvilBP2.process(w2) * 0.75) * envAD(t, 0.0004, 0.022) * 0.65;
      const n1L = (Math.sin(sub1) * 0.48 + Math.sin(2 * Math.PI * 293.66 * t) * 0.44 + Math.sin(2 * Math.PI * 440.0 * t) * 0.34 + Math.sin(2 * Math.PI * 587.33 * t) * 0.20) * e1 + clang1;
      const n1R = (Math.sin(sub1) * 0.48 + Math.sin(2 * Math.PI * 294.4 * t) * 0.44 + Math.sin(2 * Math.PI * 439.2 * t) * 0.34 + Math.sin(2 * Math.PI * 588.6 * t) * 0.20) * e1 + clang1;

      // Note 2: Ascending steel strike (F#4 + D5 + A5)
      const t2 = t - 0.115;
      let n2L = 0;
      let n2R = 0;
      if (t2 > 0) {
        const e2 = envAD(t2, 0.0014, 0.22);
        const clang2 = anvilBP2.process(w) * envAD(t2, 0.0004, 0.016) * 0.48;
        n2L = (Math.sin(2 * Math.PI * 369.99 * t2) * 0.44 + Math.sin(2 * Math.PI * 587.33 * t2) * 0.38 + Math.sin(2 * Math.PI * 880.0 * t2) * 0.24) * e2 + clang2;
        n2R = (Math.sin(2 * Math.PI * 370.9 * t2) * 0.44 + Math.sin(2 * Math.PI * 586.2 * t2) * 0.38 + Math.sin(2 * Math.PI * 881.8 * t2) * 0.24) * e2 + clang2;
      }

      // Note 3: Triumphant forged-anvil chord + bright shimmer tail
      const t3 = t - 0.235;
      let n3L = 0;
      let n3R = 0;
      if (t3 > 0) {
        sub3 += (2 * Math.PI * (73.42 + 46 * Math.exp(-t3 / 0.032))) / sr;
        const e3 = envAD(t3, 0.0018, 0.34);
        const eShim = envAD(t3, 0.014, 0.36);
        const clang3 = (anvilBP1.process(w2) * 0.9 + anvilBP2.process(w) * 0.85) * envAD(t3, 0.0004, 0.024) * 0.6;
        const air = shimmerBP.process(w * 0.5 + w2 * 0.5) * envAD(t3, 0.018, 0.28) * 0.22;
        const vib = 1 + 0.002 * Math.sin(2 * Math.PI * 5.8 * t3);
        n3L =
          (Math.sin(sub3) * 0.46 +
            Math.sin(2 * Math.PI * 293.66 * t3) * 0.34 +
            Math.sin(2 * Math.PI * 440.0 * t3) * 0.38 +
            Math.sin(2 * Math.PI * 587.33 * t3) * 0.42 +
            Math.sin(2 * Math.PI * 739.99 * t3) * 0.34) * e3 +
          (Math.sin(2 * Math.PI * 1174.66 * vib * t3) * 0.24 +
            Math.sin(2 * Math.PI * 1479.98 * t3) * 0.16 +
            Math.sin(2 * Math.PI * 1760.0 * t3) * 0.18 +
            Math.sin(2 * Math.PI * 2349.32 * t3) * 0.10) * eShim +
          clang3 + air * 0.95;
        n3R =
          (Math.sin(sub3) * 0.46 +
            Math.sin(2 * Math.PI * 294.2 * t3) * 0.34 +
            Math.sin(2 * Math.PI * 439.1 * t3) * 0.38 +
            Math.sin(2 * Math.PI * 588.4 * t3) * 0.42 +
            Math.sin(2 * Math.PI * 741.4 * t3) * 0.34) * e3 +
          (Math.sin(2 * Math.PI * 1176.5 * vib * t3) * 0.24 +
            Math.sin(2 * Math.PI * 1477.5 * t3) * 0.16 +
            Math.sin(2 * Math.PI * 1763.0 * t3) * 0.18 +
            Math.sin(2 * Math.PI * 2353.0 * t3) * 0.10) * eShim +
          clang3 + air * 1.05;
      }

      const fade = t > dur - 0.07 ? Math.max(0, (dur - t) / 0.07) : 1;
      outL[i] = dcL.process(softClip(n1L + n2L + n3L, 1.24)) * fade;
      outR[i] = dcR.process(softClip(n1R + n2R + n3R, 1.24)) * fade;
    }

    sanitizeAndNormalize([outL, outR], 0.93);
    return buf;
  }

  setVolume(v) {
    this.volume = clamp(v, 0, 1);
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.volume * MASTER_SCALE, this.ctx.currentTime, 0.035);
    }
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  getState() {
    const pools = {};
    for (const [k, v] of Object.entries(this.weaponPools)) {
      pools[k] = { close: v.close.length, dist: v.dist.length };
    }
    return {
      ready: !!this.ctx,
      state: this.ctx ? this.ctx.state : 'not-created',
      shotsPlayed: this.shotsPlayed,
      sampleRate: this.ctx ? this.ctx.sampleRate : 0,
      closeBuffers: this.shotCloseBuffers.length,
      distBuffers: this.shotDistBuffers.length,
      explosionBuffers: this.explosionBuffers.length,
      barrelHissBuffers: this.barrelHissBuffers.length,
      smokePopBuffers: this.smokePopBuffers.length,
      killChimeBuffers: this.killChimeBuffer ? 1 : 0,
      rankUpBuffers: this.rankUpBuffer ? 1 : 0,
      weaponPools: pools,
      activeBotShots: this.activeBotShots,
    };
  }

  /* ----------------------------- Buffers ----------------------------- */

  _makeNoise(seconds, pink = false) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    if (!pink) {
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } else {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      }
    }
    return buf;
  }

  _makeImpulse(duration, decay) {
    const ctx = this.ctx;
    const len = Math.floor(ctx.sampleRate * duration);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    const sr = ctx.sampleRate;
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const white = Math.random() * 2 - 1;
        lp += (white - lp) * 0.32;
        d[i] = lp * Math.pow(1 - t, decay) * 0.65;
      }
      const taps = [0.028, 0.055, 0.095, 0.145, 0.215, 0.305];
      taps.forEach((time, j) => {
        const idx = Math.floor((time + ch * 0.005 + Math.random() * 0.007) * sr);
        if (idx < len) {
          const amp = (0.58 - j * 0.08) * (j % 2 === 0 ? 1 : -1) * (ch === 0 ? 1 : 0.88);
          d[idx] += amp;
          if (idx + 1 < len) d[idx + 1] += amp * 0.5;
        }
      });
    }
    return buf;
  }

  /* ----------------------------- Node helpers ----------------------------- */

  _gain(v = 1) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    return g;
  }

  _env(param, t, peak, attack, decay) {
    const p = Math.max(0.0002, peak);
    param.setValueAtTime(0.0001, t);
    param.exponentialRampToValueAtTime(p, t + attack);
    param.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  _osc(type, f0, f1, t, dur, peak, dest, attack = 0.002) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, f0), t);
    if (f1 && f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = this._gain(0.0001);
    this._env(g.gain, t, peak, attack, dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(t);
    osc.stop(t + attack + dur + 0.04);
    return { osc, g };
  }

  _noiseBand(t, dur, type, freq, q, peak, dest, attack = 0.001, buffer = this.noiseBuffer, delay = 0, rate = 1) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = rate;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this._gain(0.0001);
    this._env(g.gain, t + delay, peak, attack, dur);
    src.connect(f);
    f.connect(g);
    g.connect(dest);
    src.start(t + delay, Math.random() * Math.max(0.01, buffer.duration - 0.2));
    src.stop(t + delay + attack + dur + 0.04);
    return { src, f, g };
  }

  /* ----------------------------- The AKM report ----------------------------- */

  /**
   * Play one pre-synthesized PUBG-style AKM 7.62×39 report.
   * Uses 1-3 nodes total with round-robin buffer variation and voice capping.
   */
  playShot({ position = null, listener = null, isPlayer = false, gain = 1, weapon = 'akm' } = {}) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const wp = this.weaponPools[weapon] || this.weaponPools.akm;
    const closePool = wp ? wp.close : this.shotCloseBuffers;
    const distPool = wp ? wp.dist : this.shotDistBuffers;
    if (!closePool.length || !distPool.length) return;
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.002;

    if (isPlayer) {
      const buf = closePool[this._closeIdx++ % closePool.length];
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = rand(0.975, 1.028);

      const out = this._gain(0.88 * gain * rand(0.95, 1.04));
      src.connect(out);
      out.connect(this.sfxBus);

      const send = this._gain(weapon === 'sniper' ? 0.22 : weapon === 'shotgun' ? 0.18 : 0.12);
      out.connect(send);
      send.connect(this.reverb);

      src.onended = () => {
        try {
          src.disconnect();
          out.disconnect();
          send.disconnect();
        } catch {
          /* already disconnected */
        }
      };
      this.shotsPlayed++;
      src.start(now);
      return;
    }

    // Spatialized bot shot
    let pan = 0;
    let distance = 12;
    let delay = 0;
    let spatialGain = 0.56;
    let cutoff = 12000;
    if (position && listener) {
      const dx = position.x - listener.pos.x;
      const dy = position.y - (listener.pos.y + 1.65);
      const dz = position.z - listener.pos.z;
      distance = Math.hypot(dx, dy, dz);
      if (distance > 65 || this.activeBotShots >= 10) return;
      const hDist = Math.hypot(dx, dz) || 1;
      const rx = Math.cos(listener.yaw);
      const rz = -Math.sin(listener.yaw);
      pan = clamp(((dx * rx + dz * rz) / hDist) * 0.88, -1, 1);
      spatialGain = 0.78 / (1 + distance * 0.068);
      cutoff = clamp(18500 / (1 + distance * 0.06), 1450, 18500);
      delay = Math.min(0.16, distance / 343);
    } else if (this.activeBotShots >= 10) {
      return;
    }

    const finalGain = spatialGain * gain * rand(0.94, 1.05);
    if (finalGain <= 0.002) return;

    const useDist = distance > 14;
    const pool = useDist ? distPool : closePool;
    const buf = useDist
      ? pool[this._distIdx++ % pool.length]
      : pool[this._closeIdx++ % pool.length];

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rand(0.975, 1.028);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cutoff;
    lp.Q.value = 0.45;

    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;

    const out = this._gain(finalGain);
    const send = this._gain(0.2);

    src.connect(lp);
    lp.connect(panner);
    panner.connect(out);
    out.connect(this.sfxBus);
    out.connect(send);
    send.connect(this.reverb);

    this.activeBotShots++;
    this.shotsPlayed++;
    src.onended = () => {
      this.activeBotShots = Math.max(0, this.activeBotShots - 1);
      try {
        src.disconnect();
        lp.disconnect();
        panner.disconnect();
        out.disconnect();
        send.disconnect();
      } catch {
        /* already disconnected */
      }
    };
    src.start(now + delay);
  }

  /* ----------------------------- Mechanical and UI sounds ----------------------------- */

  _click(t, { freq = 1500, q = 3, peak = 0.25, dur = 0.035, dest = this.sfxBus, type = 'bandpass', buffer = this.noiseBuffer, attack = 0.0009, delay = 0 } = {}) {
    return this._noiseBand(t, dur, type, freq, q, peak, dest, attack, buffer, delay);
  }

  _tone(t, { f0 = 120, f1 = 60, dur = 0.1, peak = 0.3, type = 'sine', dest = this.sfxBus, attack = 0.002 } = {}) {
    return this._osc(type, f0, f1, t, dur, peak, dest, attack);
  }

  playFireModeSwitch() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.002;
    this._click(t, { freq: 1850, q: 3.4, peak: 0.28, dur: 0.028, dest: this.sfxBus });
    this._click(t + 0.018, { freq: 1120, q: 4.0, peak: 0.22, dur: 0.024, dest: this.sfxBus });
    this._tone(t + 0.016, { f0: 320, f1: 180, dur: 0.028, peak: 0.11, dest: this.sfxBus, type: 'triangle' });
  }

  playPumpRack() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.16;
    // Slide back (chk-chk)
    this._click(t, { freq: 1150, q: 2.2, peak: 0.34, dur: 0.055, dest: this.sfxBus });
    this._click(t + 0.018, { freq: 620, q: 2.6, peak: 0.24, dur: 0.06, dest: this.sfxBus });
    this._tone(t + 0.01, { f0: 190, f1: 120, dur: 0.05, peak: 0.12, dest: this.sfxBus, type: 'triangle' });
    // Slide forward lock
    this._click(t + 0.19, { freq: 1480, q: 2.8, peak: 0.38, dur: 0.05, dest: this.sfxBus });
    this._click(t + 0.215, { freq: 880, q: 3.4, peak: 0.28, dur: 0.04, dest: this.sfxBus });
    this._tone(t + 0.2, { f0: 250, f1: 140, dur: 0.045, peak: 0.14, dest: this.sfxBus, type: 'triangle' });
  }

  playBoltCycle() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.24;
    // Lift handle
    this._click(t, { freq: 2100, q: 4.5, peak: 0.26, dur: 0.032, dest: this.sfxBus });
    // Pull back
    this._click(t + 0.14, { freq: 1380, q: 3.2, peak: 0.30, dur: 0.06, dest: this.sfxBus });
    // Push forward
    this._click(t + 0.36, { freq: 1620, q: 3.8, peak: 0.32, dur: 0.045, dest: this.sfxBus });
    // Lock down
    this._click(t + 0.48, { freq: 940, q: 4.2, peak: 0.28, dur: 0.032, dest: this.sfxBus });
    this._tone(t + 0.48, { f0: 260, f1: 150, dur: 0.035, peak: 0.12, dest: this.sfxBus, type: 'triangle' });
  }

  playShellInsert() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.005;
    this._click(t, { freq: 1280, q: 2.8, peak: 0.28, dur: 0.042, dest: this.sfxBus });
    this._click(t + 0.048, { freq: 2240, q: 4.8, peak: 0.22, dur: 0.022, dest: this.sfxBus });
    this._tone(t + 0.03, { f0: 210, f1: 130, dur: 0.036, peak: 0.10, dest: this.sfxBus, type: 'sine' });
  }

  playWeaponSwap() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.004;
    this._click(t, { freq: 720, q: 1.6, peak: 0.20, dur: 0.065, dest: this.sfxBus });
    this._click(t + 0.09, { freq: 1650, q: 3.2, peak: 0.18, dur: 0.03, dest: this.sfxBus });
  }

  playShellClink(surface = 'concrete', gain = 1) {
    if (!this.ctx || this.ctx.state !== 'running' || !this.shellClinkBuffers.length) return;
    const now = this.ctx.currentTime;
    if (now - this._lastClinkTime < 0.045) return;
    this._lastClinkTime = now;

    const buf = this.shellClinkBuffers[this._clinkIdx++ % this.shellClinkBuffers.length];
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const isMetal = surface === 'metal';
    const isWood = surface === 'wood';
    src.playbackRate.value = (isMetal ? 1.12 : isWood ? 0.82 : 1.0) * rand(0.94, 1.08);

    const g = this._gain(clamp((isMetal ? 0.15 : isWood ? 0.07 : 0.1) * gain, 0.02, 0.22));
    src.connect(g);
    g.connect(this.sfxBus);
    src.onended = () => {
      try {
        src.disconnect();
        g.disconnect();
      } catch {
        /* noop */
      }
    };
    src.start(now + 0.002);
  }

  startReload(duration = 2.45, isEmpty = true) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.cancelReload();
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.02;
    const bus = this._gain(1);
    bus.connect(this.sfxBus);
    this.reloadBus = bus;

    // Magazine paddle release latch
    this._click(t + 0.06 * duration, { freq: 1750, q: 4, peak: 0.25, dur: 0.028, dest: bus });
    this._tone(t + 0.06 * duration, { f0: 230, f1: 125, dur: 0.055, peak: 0.16, dest: bus });

    // AKM rock-out magazine slide
    const outT = t + (isEmpty ? 0.17 : 0.19) * duration;
    this._click(outT, { freq: 860, q: 1.5, peak: 0.17, dur: 0.12, dest: bus, attack: 0.014 });
    this._click(outT + 0.045, { freq: 1380, q: 2.0, peak: 0.11, dur: 0.075, dest: bus, attack: 0.01 });

    // Fresh magazine rocks in & locks with a heavy steel clunk
    const inT = t + (isEmpty ? 0.51 : 0.61) * duration;
    this._tone(inT, { f0: 118, f1: 56, dur: 0.11, peak: 0.54, dest: bus, attack: 0.002 });
    this._click(inT, { freq: 940, q: 4.5, peak: 0.38, dur: 0.036, dest: bus });
    this._click(inT + 0.006, { freq: 2050, q: 6.5, peak: 0.22, dur: 0.085, dest: bus, attack: 0.001 });
    this._click(inT + 0.035, { freq: 1580, q: 3.8, peak: 0.18, dur: 0.026, dest: bus });

    // Charging handle rack & bolt slam only on empty reload
    if (isEmpty) {
      const pullT = t + 0.69 * duration;
      this._click(pullT, { freq: 1920, q: 2.6, peak: 0.36, dur: 0.046, dest: bus });
      this._tone(pullT, { f0: 540, f1: 310, dur: 0.03, peak: 0.11, dest: bus, type: 'triangle' });
      this._click(pullT + 0.045, { freq: 1150, q: 2.4, peak: 0.22, dur: 0.045, dest: bus });
      const slamT = t + 0.78 * duration;
      this._click(slamT, { freq: 1340, q: 3.2, peak: 0.48, dur: 0.04, dest: bus });
      this._click(slamT + 0.006, { freq: 2450, q: 5.5, peak: 0.24, dur: 0.09, dest: bus, attack: 0.001 });
      this._tone(slamT, { f0: 142, f1: 68, dur: 0.075, peak: 0.34, dest: bus });
    }

    setTimeout(() => {
      if (this.reloadBus === bus) {
        try {
          bus.disconnect();
        } catch {
          /* noop */
        }
        this.reloadBus = null;
      }
    }, (duration + 0.8) * 1000);
  }

  cancelReload() {
    if (this.reloadBus && this.ctx) {
      const bus = this.reloadBus;
      this.reloadBus = null;
      try {
        bus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.015);
      } catch {
        /* noop */
      }
      setTimeout(() => {
        try {
          bus.disconnect();
        } catch {
          /* noop */
        }
      }, 160);
    }
  }

  playDryFire() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.003;
    this._click(t, { freq: 2200, q: 4.5, peak: 0.3, dur: 0.028, dest: this.sfxBus });
    this._tone(t, { f0: 740, f1: 520, dur: 0.022, peak: 0.07, dest: this.sfxBus, type: 'triangle' });
  }

  playBoltRack() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + 0.03;
    this._click(t, { freq: 1900, q: 2.6, peak: 0.35, dur: 0.045, dest: this.uiBus });
    this._tone(t, { f0: 620, f1: 350, dur: 0.03, peak: 0.1, dest: this.uiBus, type: 'triangle' });
    this._click(t + 0.075, { freq: 1300, q: 3.2, peak: 0.42, dur: 0.04, dest: this.uiBus });
    this._click(t + 0.08, { freq: 2450, q: 5.5, peak: 0.22, dur: 0.09, dest: this.uiBus });
    this._tone(t + 0.075, { f0: 138, f1: 72, dur: 0.07, peak: 0.26, dest: this.uiBus });
  }

  hit({ headshot = false, kill = false } = {}) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.002;
    this._osc('triangle', 1480, 1420, t, 0.034, 0.16, this.uiBus, 0.001);
    this._osc('sine', 2260, 2200, t, 0.03, 0.12, this.uiBus, 0.001);
    if (headshot) {
      this._osc('sine', 3220, 3120, t + 0.012, 0.105, 0.2, this.uiBus, 0.001);
      this._noiseBand(t, 0.09, 'bandpass', 3600, 10, 0.12, this.uiBus, 0.001);
    }
    if (kill) {
      this._osc('sine', 190, 82, t + 0.035, 0.13, 0.28, this.uiBus, 0.003);
      this._osc('triangle', 2460, 2390, t + 0.045, 0.16, 0.12, this.uiBus, 0.001);
    }
  }

  hurt() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.002;
    this._osc('sine', 102, 44, t, 0.17, 0.34, this.sfxBus, 0.004);
    this._noiseBand(t, 0.13, 'bandpass', 390, 0.85, 0.25, this.sfxBus, 0.003, this.pinkBuffer);
  }

  death() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.005;
    this._osc('sine', 130, 36, t, 0.75, 0.32, this.uiBus, 0.01);
    this._osc('triangle', 195, 52, t, 0.55, 0.12, this.uiBus, 0.01);
    this._noiseBand(t, 0.45, 'lowpass', 420, 0.5, 0.16, this.uiBus, 0.01, this.pinkBuffer);
  }

  respawn() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.01;
    this._osc('sine', 180, 380, t, 0.32, 0.09, this.uiBus, 0.08);
    this._noiseBand(t, 0.4, 'bandpass', 900, 0.8, 0.07, this.uiBus, 0.12, this.pinkBuffer);
  }

  footstep(sprinting = false) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.002;
    const p = rand(0.9, 1.12);
    this._noiseBand(t, sprinting ? 0.085 : 0.07, 'bandpass', 290 * p, 1.0, sprinting ? 0.17 : 0.115, this.sfxBus, 0.004, this.pinkBuffer);
    this._noiseBand(t + 0.008, 0.035, 'bandpass', 1750 * p, 1.8, sprinting ? 0.055 : 0.038, this.sfxBus, 0.002);
    this._osc('sine', 92 * p, 52 * p, t, 0.055, sprinting ? 0.15 : 0.1, this.sfxBus, 0.003);
  }

  jump() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.002;
    this._noiseBand(t, 0.1, 'bandpass', 520, 0.8, 0.07, this.sfxBus, 0.012, this.pinkBuffer);
  }

  land(impactSpeed = 5) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.002;
    const k = clamp(impactSpeed / 8.5, 0.35, 1.35);
    this._osc('sine', 78 + 14 * k, 38, t, 0.12 + 0.04 * k, 0.22 * k, this.sfxBus, 0.003);
    this._noiseBand(t, 0.09, 'bandpass', 320 + 60 * k, 0.9, 0.14 * k, this.sfxBus, 0.003, this.pinkBuffer);
  }

  uiHover() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.001;
    this._osc('sine', 960, 880, t, 0.022, 0.035, this.uiBus, 0.002);
  }

  uiClick() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.001;
    this._click(t, { freq: 1900, q: 2.6, peak: 0.16, dur: 0.028, dest: this.uiBus });
    this._tone(t, { f0: 360, f1: 220, dur: 0.032, peak: 0.06, dest: this.uiBus, type: 'triangle' });
  }

  uiBack() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.001;
    this._click(t, { freq: 900, q: 2.4, peak: 0.12, dur: 0.03, dest: this.uiBus });
    this._tone(t, { f0: 240, f1: 160, dur: 0.04, peak: 0.05, dest: this.uiBus, type: 'triangle' });
  }

  /* ----------------------- Tactical combat SFX ----------------------- */

  _spatialize(position, listener) {
    if (!position || !listener) return null;
    const lpos = listener.pos || listener;
    if (typeof lpos.x !== 'number' || typeof lpos.z !== 'number') return null;
    const dx = (position.x || 0) - lpos.x;
    const dy = (position.y || 0) - (lpos.y || 0);
    const dz = (position.z || 0) - lpos.z;
    const distance = Math.hypot(dx, dy, dz);
    const hDist = Math.hypot(dx, dz) || 1;
    const yaw = listener.yaw || 0;
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const nearFade = Math.min(1, distance / 2.5);
    const pan = clamp(((dx * rx + dz * rz) / hDist) * 0.88 * nearFade, -1, 1);
    return { distance, pan };
  }

  playExplosion({ position = null, listener = null, gain = 1.0 } = {}) {
    if (!this.ctx || this.ctx.state !== 'running' || !this.explosionBuffers.length) return;
    if (this.activeExplosions >= 6) return;

    let pan = 0;
    let spatialGain = 0.96;
    let cutoff = 17500;
    let delay = 0;
    let revSend = 0.36;

    const sp = this._spatialize(position, listener);
    if (sp) {
      if (sp.distance > 90) return;
      pan = sp.pan;
      spatialGain = clamp(1.12 / (1 + Math.max(0, sp.distance - 3.2) * 0.055), 0.06, 1.12);
      cutoff = clamp(17500 / (1 + sp.distance * 0.048), 850, 17500);
      delay = Math.min(0.18, sp.distance / 343);
      revSend = clamp(0.32 + sp.distance * 0.008, 0.32, 0.58);
    }

    const finalGain = clamp(spatialGain * gain * rand(0.95, 1.05), 0.004, 1.35);
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.002;
    const buf = this.explosionBuffers[this._explosionIdx++ % this.explosionBuffers.length];

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rand(0.95, 1.05);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cutoff;
    lp.Q.value = 0.45;

    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;

    const out = this._gain(finalGain);
    const send = this._gain(revSend);

    src.connect(lp);
    lp.connect(panner);
    panner.connect(out);
    out.connect(this.sfxBus);
    out.connect(send);
    send.connect(this.reverb);

    this.activeExplosions++;
    src.onended = () => {
      this.activeExplosions = Math.max(0, this.activeExplosions - 1);
      try {
        src.disconnect();
        lp.disconnect();
        panner.disconnect();
        out.disconnect();
        send.disconnect();
      } catch {
        /* already disconnected */
      }
    };
    src.start(now + delay);
  }

  playGrenadeThrow() {
    if (!this.ctx || this.ctx.state !== 'running' || !this.grenadeThrowBuffers.length) return;
    const ctx = this.ctx;
    const buf = this.grenadeThrowBuffers[this._throwIdx++ % this.grenadeThrowBuffers.length];
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rand(0.97, 1.04);

    const out = this._gain(0.52 * rand(0.95, 1.05));
    src.connect(out);
    out.connect(this.sfxBus);
    src.onended = () => {
      try {
        src.disconnect();
        out.disconnect();
      } catch {
        /* noop */
      }
    };
    src.start(ctx.currentTime + 0.002);
  }

  playGrenadeBounce(position = null, listener = null, speed = 4) {
    if (!this.ctx || this.ctx.state !== 'running' || !this.grenadeBounceBuffers.length) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (now - this._lastGrenadeBounceTime < 0.038) return;

    let pan = 0;
    let spatialGain = 0.52;
    let cutoff = 13500;
    const sp = this._spatialize(position, listener);
    if (sp) {
      if (sp.distance > 42) return;
      pan = sp.pan;
      spatialGain = 0.72 / (1 + sp.distance * 0.085);
      cutoff = clamp(13500 / (1 + sp.distance * 0.075), 1100, 13500);
    }

    const velScale = clamp((speed - 0.5) / 9.5, 0.14, 1.0);
    const finalGain = clamp(spatialGain * velScale * rand(0.92, 1.08), 0.015, 0.65);
    this._lastGrenadeBounceTime = now;

    const buf = this.grenadeBounceBuffers[this._bounceIdx++ % this.grenadeBounceBuffers.length];
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rand(0.93, 1.1) * (0.94 + velScale * 0.12);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cutoff;
    lp.Q.value = 0.5;

    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;

    const out = this._gain(finalGain);
    const send = this._gain(0.18);

    src.connect(lp);
    lp.connect(panner);
    panner.connect(out);
    out.connect(this.sfxBus);
    out.connect(send);
    send.connect(this.reverb);

    src.onended = () => {
      try {
        src.disconnect();
        lp.disconnect();
        panner.disconnect();
        out.disconnect();
        send.disconnect();
      } catch {
        /* noop */
      }
    };
    src.start(now + 0.002);
  }

  playPickup(type = 'ammo') {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const buf = this.pickupBuffers[type] || this.pickupBuffers.ammo;
    if (!buf) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rand(0.985, 1.015);

    const out = this._gain(0.54);
    src.connect(out);
    out.connect(this.uiBus);
    src.onended = () => {
      try {
        src.disconnect();
        out.disconnect();
      } catch {
        /* noop */
      }
    };
    src.start(ctx.currentTime + 0.002);
  }

  playArmorBreak() {
    if (!this.ctx || this.ctx.state !== 'running' || !this.armorBreakBuffer) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.armorBreakBuffer;
    src.playbackRate.value = rand(0.96, 1.04);

    const out = this._gain(0.72);
    const send = this._gain(0.16);
    src.connect(out);
    out.connect(this.sfxBus);
    out.connect(send);
    send.connect(this.reverb);

    src.onended = () => {
      try {
        src.disconnect();
        out.disconnect();
        send.disconnect();
      } catch {
        /* noop */
      }
    };
    src.start(ctx.currentTime + 0.002);
  }

  playSlide() {
    if (!this.ctx || this.ctx.state !== 'running' || !this.slideBuffers.length) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (now - this._lastSlideTime < 0.18) return;
    this._lastSlideTime = now;

    const buf = this.slideBuffers[this._slideIdx++ % this.slideBuffers.length];
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rand(0.95, 1.06);

    const out = this._gain(0.48 * rand(0.94, 1.06));
    src.connect(out);
    out.connect(this.sfxBus);
    src.onended = () => {
      try {
        src.disconnect();
        out.disconnect();
      } catch {
        /* noop */
      }
    };
    src.start(now + 0.002);
  }

  playStreak(count = 2) {
    if (!this.ctx || this.ctx.state !== 'running' || !this.streakBuffers.length) return;
    const ctx = this.ctx;
    const tier = count >= 5 && this.streakBuffers.length > 1 ? 1 : 0;
    const buf = this.streakBuffers[tier];
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = clamp(0.96 + Math.min(Math.max(0, count - 2), 6) * 0.032, 0.96, 1.18);

    const out = this._gain(0.42);
    const send = this._gain(0.24);
    src.connect(out);
    out.connect(this.uiBus);
    out.connect(send);
    send.connect(this.reverb);

    src.onended = () => {
      try {
        src.disconnect();
        out.disconnect();
        send.disconnect();
      } catch {
        /* noop */
      }
    };
    src.start(ctx.currentTime + 0.002);
  }

  playBulletWhiz(pan = 0, proximity = 0.5) {
    if (!this.ctx || this.ctx.state !== 'running' || !this.whizBuffers.length) return;
    if (this.activeWhizzes >= 4) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (now - this._lastWhizTime < 0.065) return;
    this._lastWhizTime = now;

    const buf = this.whizBuffers[this._whizIdx++ % this.whizBuffers.length];
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rand(0.9, 1.14);

    const panner = ctx.createStereoPanner();
    panner.pan.value = clamp(pan, -1, 1);

    const out = this._gain(rand(0.21, 0.26) + proximity * 0.3);
    src.connect(panner);
    panner.connect(out);
    out.connect(this.sfxBus);

    this.activeWhizzes++;
    src.onended = () => {
      this.activeWhizzes = Math.max(0, this.activeWhizzes - 1);
      try {
        src.disconnect();
        panner.disconnect();
        out.disconnect();
      } catch {
        /* noop */
      }
    };
    src.start(now + 0.002);
  }

  playWoodHit(position = null, listener = null) {
    if (!this.ctx || this.ctx.state !== 'running' || !this.woodHitBuffers.length) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (now - this._lastWoodHitTime < 0.045) return;
    this._lastWoodHitTime = now;

    let pan = 0;
    let spatialGain = 0.45;
    const sp = this._spatialize(position, listener);
    if (sp) {
      if (sp.distance > 58) return;
      pan = sp.pan;
      spatialGain = clamp(0.55 / (1 + sp.distance * 0.085), 0.03, 0.55);
    }

    const src = ctx.createBufferSource();
    src.buffer = this.woodHitBuffers[this._woodHitIdx++ % this.woodHitBuffers.length];
    src.playbackRate.value = rand(0.9, 1.14);

    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    const out = this._gain(spatialGain);
    src.connect(panner);
    panner.connect(out);
    out.connect(this.sfxBus);

    src.onended = () => {
      try { src.disconnect(); panner.disconnect(); out.disconnect(); } catch { /* noop */ }
    };
    src.start(now + 0.002);
  }

  playWoodBreak(position = null, listener = null) {
    if (!this.ctx || this.ctx.state !== 'running' || !this.woodBreakBuffers.length) return;
    const ctx = this.ctx;
    let pan = 0;
    let spatialGain = 0.72;
    let cutoff = 12000;
    const sp = this._spatialize(position, listener);
    if (sp) {
      if (sp.distance > 70) return;
      pan = sp.pan;
      spatialGain = clamp(0.85 / (1 + Math.max(0, sp.distance - 2.5) * 0.06), 0.06, 0.85);
      cutoff = clamp(12000 / (1 + sp.distance * 0.045), 1100, 12000);
    }

    const src = ctx.createBufferSource();
    src.buffer = this.woodBreakBuffers[this._woodBreakIdx++ % this.woodBreakBuffers.length];
    src.playbackRate.value = rand(0.92, 1.08);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = cutoff;
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    const out = this._gain(spatialGain);
    const send = this._gain(0.26);

    src.connect(lp);
    lp.connect(panner);
    panner.connect(out);
    out.connect(this.sfxBus);
    out.connect(send);
    send.connect(this.reverb);

    src.onended = () => {
      try { src.disconnect(); lp.disconnect(); panner.disconnect(); out.disconnect(); send.disconnect(); } catch { /* noop */ }
    };
    src.start(ctx.currentTime + 0.002);
  }

  playBarrelHiss(position = null, listener = null) {
    if (!this.ctx || this.ctx.state !== 'running' || !this.barrelHissBuffers.length) return;
    const ctx = this.ctx;
    let pan = 0;
    let gain = 0.56;
    const sp = this._spatialize(position, listener);
    if (sp) {
      if (sp.distance > 65) return;
      pan = sp.pan;
      gain = clamp(0.72 / (1 + sp.distance * 0.065), 0.05, 0.72);
    }
    const src = ctx.createBufferSource();
    src.buffer = this.barrelHissBuffers[0];
    src.playbackRate.value = rand(0.94, 1.08);
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    const out = this._gain(gain);
    src.connect(panner);
    panner.connect(out);
    out.connect(this.sfxBus);
    src.onended = () => {
      try { src.disconnect(); panner.disconnect(); out.disconnect(); } catch { /* noop */ }
    };
    src.start(ctx.currentTime + 0.002);
  }

  playSmokePop({ position = null, listener = null } = {}) {
    if (!this.ctx || this.ctx.state !== 'running' || !this.smokePopBuffers.length) return;
    const ctx = this.ctx;
    let pan = 0;
    let gain = 0.62;
    const sp = this._spatialize(position, listener);
    if (sp) {
      if (sp.distance > 70) return;
      pan = sp.pan;
      gain = clamp(0.78 / (1 + sp.distance * 0.055), 0.05, 0.78);
    }
    const src = ctx.createBufferSource();
    src.buffer = this.smokePopBuffers[0];
    src.playbackRate.value = rand(0.95, 1.05);
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    const out = this._gain(gain);
    const send = this._gain(0.22);
    src.connect(panner);
    panner.connect(out);
    out.connect(this.sfxBus);
    out.connect(send);
    send.connect(this.reverb);
    src.onended = () => {
      try { src.disconnect(); panner.disconnect(); out.disconnect(); send.disconnect(); } catch { /* noop */ }
    };
    src.start(ctx.currentTime + 0.002);
  }

  playSpotPing() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.002;
    this._osc('triangle', 1480, 1520, t, 0.055, 0.14, this.uiBus, 0.002);
    this._osc('sine', 1960, 2040, t + 0.058, 0.09, 0.16, this.uiBus, 0.002);
  }

  playObjectiveTick(progress = 0.5) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const p = clamp(progress, 0, 1);
    const freq = 520 + p * 420;
    const t = this.ctx.currentTime + 0.002;
    this._osc('sine', freq, freq * 1.04, t, 0.085, 0.11, this.uiBus, 0.004);
  }

  playObjectiveCapture(friendly = true) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.002;
    if (friendly) {
      // Heroic 3-note rising brass/synth chord
      this._osc('triangle', 392, 392, t, 0.42, 0.16, this.uiBus, 0.012);
      this._osc('triangle', 493.88, 493.88, t + 0.08, 0.44, 0.16, this.uiBus, 0.012);
      this._osc('sawtooth', 587.33, 587.33, t + 0.16, 0.52, 0.09, this.uiBus, 0.016);
      this._osc('sine', 784, 784, t + 0.16, 0.55, 0.14, this.uiBus, 0.014);
    } else {
      // Deep 2-tone warning horn
      this._osc('sawtooth', 196, 185, t, 0.34, 0.14, this.uiBus, 0.015);
      this._osc('sawtooth', 155.56, 146.83, t + 0.22, 0.42, 0.15, this.uiBus, 0.015);
    }
  }

  playSuppressionPulse() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (now - this._lastSuppressTime < 0.24) return;
    this._lastSuppressTime = now;
    this._osc('sine', 72, 48, now + 0.002, 0.18, 0.18, this.sfxBus, 0.008);
  }

  playKillChime(comboCount = 1, isHeadshot = false) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.002;
    const ladder = [1.0, 1.122, 1.26, 1.498, 1.682, 2.0];
    const n = Number.isFinite(comboCount) ? Math.floor(comboCount) : 1;
    const rate = ladder[Math.min(5, Math.max(0, n - 1))];

    if (this.killChimeBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.killChimeBuffer;
      src.playbackRate.value = rate;
      const out = this._gain(0.48);
      const send = this._gain(0.22);
      src.connect(out);
      out.connect(this.uiBus);
      out.connect(send);
      send.connect(this.reverb);
      src.onended = () => {
        try {
          src.disconnect();
          out.disconnect();
          send.disconnect();
        } catch {
          /* noop */
        }
      };
      src.start(t);
    }

    if (isHeadshot) {
      // Crisp high-frequency crystalline "dink" crunch transient
      const hsMul = clamp(0.92 + rate * 0.16, 1.0, 1.28);
      this._osc('sine', 2980 * hsMul, 2820 * hsMul, t, 0.115, 0.18, this.uiBus, 0.0008);
      this._osc('triangle', 4420 * hsMul, 4160 * hsMul, t + 0.004, 0.082, 0.11, this.uiBus, 0.0006);
      this._noiseBand(t, 0.028, 'bandpass', 5400, 3.6, 0.20, this.uiBus, 0.0005);
    }
  }

  playMedalChime(tone = 'amber') {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.002;
    // Crisp metallic badge stamp transient
    this._noiseBand(t, 0.018, 'bandpass', 3250, 4.0, 0.09, this.uiBus, 0.0006);

    if (tone === 'gold') {
      // Rich celebratory major triad + shimmer
      this._osc('triangle', 659.25, 662, t, 0.14, 0.13, this.uiBus, 0.002);
      this._osc('triangle', 830.61, 834, t + 0.055, 0.16, 0.13, this.uiBus, 0.002);
      this._osc('triangle', 987.77, 992, t + 0.11, 0.24, 0.14, this.uiBus, 0.002);
      this._osc('sine', 1318.5, 1326, t + 0.11, 0.26, 0.11, this.uiBus, 0.002);
    } else if (tone === 'danger') {
      // Assertive forged-steel triad with heavy punch
      this._osc('triangle', 293.66, 290, t, 0.16, 0.13, this.uiBus, 0.002);
      this._osc('triangle', 587.33, 590, t, 0.15, 0.13, this.uiBus, 0.002);
      this._osc('triangle', 880.0, 885, t + 0.052, 0.18, 0.13, this.uiBus, 0.002);
      this._osc('sine', 1174.66, 1182, t + 0.105, 0.24, 0.12, this.uiBus, 0.002);
    } else if (tone === 'blue') {
      // Clean tactical double-harmonic
      this._osc('triangle', 698.46, 702, t, 0.12, 0.12, this.uiBus, 0.002);
      this._osc('sine', 1396.91, 1404, t, 0.10, 0.07, this.uiBus, 0.002);
      this._osc('triangle', 1046.5, 1052, t + 0.068, 0.18, 0.13, this.uiBus, 0.002);
      this._osc('sine', 1567.98, 1575, t + 0.068, 0.16, 0.08, this.uiBus, 0.002);
    } else {
      // Default amber: crisp double-harmonic steel sting
      this._osc('triangle', 587.33, 591, t, 0.12, 0.13, this.uiBus, 0.002);
      this._osc('sine', 1174.66, 1180, t, 0.10, 0.08, this.uiBus, 0.002);
      this._osc('triangle', 880.0, 886, t + 0.065, 0.19, 0.14, this.uiBus, 0.002);
      this._osc('sine', 1760.0, 1770, t + 0.065, 0.16, 0.08, this.uiBus, 0.002);
    }
  }

  playRankUp() {
    if (!this.ctx || this.ctx.state !== 'running' || !this.rankUpBuffer) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.rankUpBuffer;
    const out = this._gain(0.58);
    const send = this._gain(0.34);
    src.connect(out);
    out.connect(this.uiBus);
    out.connect(send);
    send.connect(this.reverb);
    src.onended = () => {
      try {
        src.disconnect();
        out.disconnect();
        send.disconnect();
      } catch {
        /* noop */
      }
    };
    src.start(ctx.currentTime + 0.002);
  }

  playStreakReady(id) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.002;

    if (id === 'uav') {
      // Double sonar radar pulse
      this._osc('sine', 1320, 1345, t, 0.14, 0.15, this.uiBus, 0.003);
      this._osc('sine', 2640, 2670, t, 0.085, 0.07, this.uiBus, 0.002);
      this._noiseBand(t, 0.02, 'bandpass', 3400, 4.5, 0.08, this.uiBus, 0.001);
      this._osc('sine', 1760, 1795, t + 0.165, 0.21, 0.17, this.uiBus, 0.003);
      this._osc('sine', 3520, 3560, t + 0.165, 0.11, 0.08, this.uiBus, 0.002);
    } else if (id === 'overdrive') {
      // Rising adrenaline synth swell + sub thump
      this._osc('sine', 94, 42, t, 0.24, 0.30, this.uiBus, 0.004);
      this._osc('triangle', 220, 660, t + 0.01, 0.36, 0.14, this.uiBus, 0.10);
      this._osc('sawtooth', 330, 990, t + 0.01, 0.36, 0.065, this.uiBus, 0.12);
      if (this.pinkBuffer) {
        this._noiseBand(t + 0.01, 0.34, 'bandpass', 1450, 1.4, 0.12, this.uiBus, 0.12, this.pinkBuffer);
      }
      this._osc('sine', 880, 1320, t + 0.31, 0.16, 0.13, this.uiBus, 0.004);
    } else if (id === 'barrage') {
      // Tactical radio confirmation double-chirp
      this._noiseBand(t, 0.022, 'bandpass', 2450, 2.6, 0.14, this.uiBus, 0.001);
      this._osc('triangle', 1180, 1480, t + 0.018, 0.055, 0.13, this.uiBus, 0.002);
      this._osc('triangle', 1480, 1880, t + 0.095, 0.072, 0.14, this.uiBus, 0.002);
      this._osc('sine', 940, 920, t + 0.185, 0.095, 0.12, this.uiBus, 0.003);
      this._noiseBand(t + 0.275, 0.024, 'bandpass', 2150, 2.4, 0.12, this.uiBus, 0.001);
    } else {
      this._osc('triangle', 880, 1174.66, t, 0.12, 0.13, this.uiBus, 0.002);
      this._osc('sine', 1318.5, 1340, t + 0.08, 0.16, 0.13, this.uiBus, 0.002);
    }
  }

  playArtilleryWhistle(position = null, listener = null) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    let pan = 0;
    let gain = 0.44;
    const sp = this._spatialize(position, listener);
    if (sp) {
      if (sp.distance > 95) return;
      pan = sp.pan;
      gain = clamp(0.66 / (1 + Math.max(0, sp.distance - 4) * 0.042), 0.05, 0.66);
    }

    const ctx = this.ctx;
    const t = ctx.currentTime + 0.002;
    const dur = 0.70;
    const p = rand(0.96, 1.04);

    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    const out = this._gain(gain);
    const send = this._gain(0.26);
    panner.connect(out);
    out.connect(this.sfxBus);
    out.connect(send);
    send.connect(this.reverb);

    // Falling Doppler mortar whistle (1450Hz -> 420Hz)
    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(1450 * p, t);
    osc1.frequency.exponentialRampToValueAtTime(420 * p, t + dur);
    const g1 = this._gain(0.0001);
    g1.gain.setValueAtTime(0.0001, t);
    g1.gain.exponentialRampToValueAtTime(0.40, t + dur * 0.80);
    g1.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc1.connect(g1);
    g1.connect(panner);

    // Subtle harmonic air-flute overtone
    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(2900 * p, t);
    osc2.frequency.exponentialRampToValueAtTime(840 * p, t + dur);
    const g2 = this._gain(0.0001);
    g2.gain.setValueAtTime(0.0001, t);
    g2.gain.exponentialRampToValueAtTime(0.12, t + dur * 0.76);
    g2.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc2.connect(g2);
    g2.connect(panner);

    // Falling wind shear hiss
    let noiseSrc = null;
    let bp = null;
    let gN = null;
    const nBuf = this.pinkBuffer || this.noiseBuffer;
    if (nBuf) {
      noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = nBuf;
      noiseSrc.loop = true;
      bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 1.6;
      bp.frequency.setValueAtTime(2400 * p, t);
      bp.frequency.exponentialRampToValueAtTime(720 * p, t + dur);
      gN = this._gain(0.0001);
      gN.gain.setValueAtTime(0.0001, t);
      gN.gain.exponentialRampToValueAtTime(0.34, t + dur * 0.84);
      gN.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      noiseSrc.connect(bp);
      bp.connect(gN);
      gN.connect(panner);
      noiseSrc.start(t, Math.random() * Math.max(0.01, nBuf.duration - 0.2));
      noiseSrc.stop(t + dur + 0.04);
    }

    osc1.onended = () => {
      try {
        osc1.disconnect();
        g1.disconnect();
        osc2.disconnect();
        g2.disconnect();
        if (noiseSrc) noiseSrc.disconnect();
        if (bp) bp.disconnect();
        if (gN) gN.disconnect();
        panner.disconnect();
        out.disconnect();
        send.disconnect();
      } catch {
        /* noop */
      }
    };

    osc1.start(t);
    osc2.start(t);
    osc1.stop(t + dur + 0.04);
    osc2.stop(t + dur + 0.04);
  }

  playTierUp() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.002;
    // Crisp ascending 2-note Gun Game promotion chime
    this._osc('triangle', 659.25, 665, t, 0.11, 0.15, this.uiBus, 0.002);
    this._osc('sine', 1318.5, 1330, t, 0.095, 0.10, this.uiBus, 0.002);
    this._noiseBand(t, 0.022, 'bandpass', 2200, 3.2, 0.10, this.uiBus, 0.001);
    this._osc('triangle', 987.77, 1002, t + 0.092, 0.18, 0.17, this.uiBus, 0.002);
    this._osc('sine', 1975.5, 1995, t + 0.092, 0.16, 0.11, this.uiBus, 0.002);
    this._noiseBand(t + 0.092, 0.024, 'bandpass', 3100, 3.6, 0.11, this.uiBus, 0.001);
  }

  /* ----------------------------- Industrial ambience ----------------------------- */

  _startAmbient() {
    if (this.ambientStarted || !this.ctx) return;
    this.ambientStarted = true;
    const ctx = this.ctx;
    const t = ctx.currentTime;

    const droneGain = this._gain(0.036);
    droneGain.connect(this.ambientBus);
    for (const [freq, type, gainVal] of [
      [55, 'sine', 0.75],
      [82.4, 'triangle', 0.24],
      [110.3, 'sine', 0.2],
      [164.8, 'sine', 0.06],
    ]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      const g = this._gain(gainVal);
      o.connect(g);
      g.connect(droneGain);
      o.start(t);
    }
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.11;
    const lfoGain = this._gain(0.011);
    lfo.connect(lfoGain);
    lfoGain.connect(droneGain.gain);
    lfo.start(t);

    const wind = ctx.createBufferSource();
    wind.buffer = this.pinkBuffer;
    wind.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 420;
    windFilter.Q.value = 0.55;
    const windGain = this._gain(0.12);
    wind.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(this.ambientBus);
    wind.start(t);
    const windLfo = ctx.createOscillator();
    windLfo.frequency.value = 0.075;
    const windLfoGain = this._gain(0.045);
    windLfo.connect(windLfoGain);
    windLfoGain.connect(windGain.gain);
    windLfo.start(t);

    this.ambientTimer = setInterval(() => {
      if (!this.ctx || this.ctx.state !== 'running') return;
      if (Math.random() < 0.7) this._distantClank();
    }, 9500);
  }

  _distantClank() {
    const ctx = this.ctx;
    const t = ctx.currentTime + rand(0, 0.8);
    const pan = rand(-0.85, 0.85);
    const panner = ctx.createStereoPanner();
    panner.pan.value = pan;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = rand(900, 2200);
    const out = this._gain(rand(0.032, 0.06));
    panner.connect(lp);
    lp.connect(out);
    out.connect(this.ambientBus);
    const send = this._gain(0.6);
    out.connect(send);
    send.connect(this.reverb);
    const base = rand(520, 1150);
    this._noiseBand(t, rand(0.3, 0.65), 'bandpass', base, rand(6, 12), 0.5, panner, 0.008);
    this._noiseBand(t + 0.01, 0.4, 'bandpass', base * 1.63, 10, 0.28, panner, 0.008);
    this._osc('sine', base * 0.5, base * 0.47, t, 0.35, 0.07, panner, 0.01);
    setTimeout(() => {
      try {
        panner.disconnect();
        out.disconnect();
        send.disconnect();
      } catch {
        /* noop */
      }
    }, 4200);
  }
}
