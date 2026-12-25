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
