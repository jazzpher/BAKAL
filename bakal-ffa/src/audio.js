/* ---------------------------------------------------------------------------
   BAKAL sound workshop. Every report, clack, ping and footstep is synthesized
   with Web Audio at runtime. The rifle is built around a layered "alloy clang":
   a short low thump, a hard crack, seven tuned metal resonances and a mechanical
   bolt clack riding on top. No sample packs, no external audio files.
   --------------------------------------------------------------------------- */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);
const MASTER_SCALE = 0.8;

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.volume = 0.75;
    this.reloadBus = null;
    this.ambientStarted = false;
    this.ambientTimer = null;
    this.shotsPlayed = 0;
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

    this.master = ctx.createGain();
    this.master.gain.value = this.volume * MASTER_SCALE;
    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.value = -13;
    this.compressor.knee.value = 18;
    this.compressor.ratio.value = 5;
    this.compressor.attack.value = 0.003;
    this.compressor.release.value = 0.2;
    this.master.connect(this.compressor);
    this.compressor.connect(ctx.destination);

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 1;
    this.sfxBus.connect(this.master);
    this.uiBus = ctx.createGain();
    this.uiBus.gain.value = 0.82;
    this.uiBus.connect(this.master);
    this.ambientBus = ctx.createGain();
    this.ambientBus.gain.value = 0.75;
    this.ambientBus.connect(this.master);

    // Outdoor slap-back / steel-yard tail
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = this._makeImpulse(2.2, 2.5);
    this.reverbGain = ctx.createGain();
    this.reverbGain.gain.value = 0.5;
    this.reverb.connect(this.reverbGain);
    this.reverbGain.connect(this.master);

    this.noiseBuffer = this._makeNoise(2.6, false);
    this.pinkBuffer = this._makeNoise(3.2, true);

    this._startAmbient();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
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
    return {
      ready: !!this.ctx,
      state: this.ctx ? this.ctx.state : 'not-created',
      shotsPlayed: this.shotsPlayed,
      sampleRate: this.ctx ? this.ctx.sampleRate : 0,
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
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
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
      // Diffuse yard tail
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const white = Math.random() * 2 - 1;
        lp += (white - lp) * 0.34;
        d[i] = lp * Math.pow(1 - t, decay) * 0.7;
      }
      // Early metal-wall reflections
      const taps = [0.028, 0.047, 0.079, 0.112, 0.167, 0.231, 0.319, 0.44];
      taps.forEach((time, j) => {
        const idx = Math.floor((time + ch * 0.006 + Math.random() * 0.008) * sr);
        if (idx < len) {
          const amp = (0.72 - j * 0.075) * (j % 2 === 0 ? 1 : -1) * (ch === 0 ? 1 : 0.86);
          d[idx] += amp;
          if (idx + 1 < len) d[idx + 1] += amp * 0.55;
          if (idx + 2 < len) d[idx + 2] += amp * 0.22;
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

  _filter(type, freq, q = 0.7, gain = 0) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    if (gain) f.gain.value = gain;
    return f;
  }

  _env(param, t, peak, attack, decay) {
    const p = Math.max(0.0002, peak);
    param.setValueAtTime(0.0001, t);
    param.exponentialRampToValueAtTime(p, t + attack);
    param.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  _noise(t, dur, dest, buffer = this.noiseBuffer, rate = 1, offset = null) {
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.playbackRate.value = rate;
    src.connect(dest);
    const off = offset === null ? Math.random() * Math.max(0.01, buffer.duration - 0.2) : offset;
    src.start(t, off);
    src.stop(t + dur + 0.04);
    return src;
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

  /* ----------------------------- The rifle report ----------------------------- */

  /**
   * Play one 7.62 report. Pass position + listener to spatialize a bot's shot.
   * listener = { pos: Vector3-like, yaw: number }
   */
  playShot({ position = null, listener = null, isPlayer = false, gain = 1 } = {}) {
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') return;
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.002;

    let spatial = false;
    let pan = 0;
    let distance = 0;
    let delay = 0;
    let spatialGain = 1;
    let cutoff = 19000;
    if (position && listener) {
      spatial = true;
      const dx = position.x - listener.pos.x;
      const dy = position.y - (listener.pos.y + 1.65);
      const dz = position.z - listener.pos.z;
      distance = Math.hypot(dx, dy, dz);
      const hDist = Math.hypot(dx, dz) || 1;
      // Right vector for yaw where forward = (-sin(yaw), 0, -cos(yaw))
      const rx = Math.cos(listener.yaw);
      const rz = -Math.sin(listener.yaw);
      pan = clamp(((dx * rx + dz * rz) / hDist) * 0.86, -1, 1);
      spatialGain = 0.68 / (1 + distance * 0.09);
      cutoff = clamp(18500 / (1 + distance * 0.065), 1250, 18500);
      delay = Math.min(0.16, distance / 343);
    } else if (position) {
      spatial = true;
      spatialGain = 0.52;
      cutoff = 7000;
    }

    const baseGain = isPlayer ? 0.74 * gain : spatialGain * gain;
    if (baseGain <= 0.0005) return;

    const input = this._gain(1);
    let tail = input;
    if (spatial) {
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      input.connect(panner);
      tail = panner;
    }
    if (cutoff < 17000) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = cutoff;
      lp.Q.value = 0.4;
      tail.connect(lp);
      tail = lp;
    }
    const out = this._gain(baseGain);
    tail.connect(out);
    out.connect(this.sfxBus);
    const send = this._gain(spatial ? 0.26 : 0.32);
    out.connect(send);
    send.connect(this.reverb);

    const t = now + delay;
    const pitch = rand(0.965, 1.04);
    const vary = () => rand(0.9, 1.12);
    this.shotsPlayed++;

    // 1. Chest-thumping low end
    this._osc('sine', 128 * pitch, 43 * pitch, t, 0.155, 0.95, input, 0.0025);
    this._osc('triangle', 82 * pitch, 48 * pitch, t, 0.095, 0.32, input, 0.003);

    // 2. Powder punch in the low mids
    this._noiseBand(t, 0.115, 'bandpass', 205 * pitch, 0.72, 0.95, input, 0.0025);
    this._noiseBand(t, 0.085, 'bandpass', 470 * pitch, 1.0, 0.5, input, 0.002);

    // 3. Hard muzzle crack and sizzle
    this._noiseBand(t, 0.047, 'highpass', 2500 * pitch, 0.7, 0.62, input, 0.0009);
    this._noiseBand(t, 0.06, 'bandpass', 3900 * pitch, 0.75, 0.3, input, 0.001);
    this._noiseBand(t, 0.09, 'highpass', 6500, 0.6, 0.085, input, 0.001);

    // 4. Alloy clang: tuned metal resonances + a short tonal ring
    const clang = this._gain(0.92);
    clang.connect(input);
    const partials = [
      [735, 7, 0.32, 0.26],
      [1140, 10, 0.43, 0.235],
      [1685, 13, 0.5, 0.205],
      [2350, 12, 0.4, 0.17],
      [3240, 15, 0.3, 0.14],
      [4390, 11, 0.22, 0.105],
      [5620, 9, 0.13, 0.08],
    ];
    for (const [freq, q, peak, dur] of partials) {
      const f = freq * pitch * rand(0.985, 1.015);
      this._noiseBand(t, dur * vary(), 'bandpass', f, q, peak * vary(), clang, 0.0012);
    }
    this._osc('triangle', 1510 * pitch, 1470 * pitch, t, 0.15, 0.095, clang, 0.001);
    this._osc('triangle', 2280 * pitch, 2240 * pitch, t, 0.115, 0.06, clang, 0.001);

    // 5. Steel bolt carrier cycling just behind the report
    this._noiseBand(t, 0.024, 'bandpass', 1550 * pitch, 2.4, 0.27, input, 0.001, this.noiseBuffer, 0.03);
    this._noiseBand(t, 0.02, 'bandpass', 2920 * pitch, 3.8, 0.16, input, 0.001, this.noiseBuffer, 0.06);
    this._osc('square', 1020 * pitch, 880 * pitch, t + 0.031, 0.018, 0.032, input, 0.001);

    // 6. Open-yard tail
    this._noiseBand(t, 0.4, 'bandpass', 315 * pitch, 0.55, 0.26, input, 0.005, this.pinkBuffer);
    this._noiseBand(t + 0.015, 0.46, 'lowpass', 720, 0.5, 0.17, input, 0.015, this.pinkBuffer);

    // Auto-disconnect the shot's input after the tail dies so nodes can be collected.
    const cleanupMs = (delay + 1.15) * 1000;
    setTimeout(() => {
      try {
        input.disconnect();
        out.disconnect();
        send.disconnect();
        clang.disconnect();
      } catch {
        /* already disconnected */
      }
    }, cleanupMs);
  }

  /* ----------------------------- Mechanical and UI sounds ----------------------------- */

  _click(t, { freq = 1500, q = 3, peak = 0.25, dur = 0.035, dest = this.sfxBus, type = 'bandpass', buffer = this.noiseBuffer, attack = 0.0009, delay = 0 } = {}) {
    return this._noiseBand(t, dur, type, freq, q, peak, dest, attack, buffer, delay);
  }

  _tone(t, { f0 = 120, f1 = 60, dur = 0.1, peak = 0.3, type = 'sine', dest = this.sfxBus, attack = 0.002 } = {}) {
    return this._osc(type, f0, f1, t, dur, peak, dest, attack);
  }

  startReload(duration = 2.35) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.cancelReload();
    const ctx = this.ctx;
    const t = ctx.currentTime + 0.02;
    const bus = this._gain(1);
    bus.connect(this.sfxBus);
    this.reloadBus = bus;

    // Magazine release: small latch and spring
    this._click(t + 0.07 * duration, { freq: 1750, q: 4, peak: 0.24, dur: 0.028, dest: bus });
    this._tone(t + 0.07 * duration, { f0: 220, f1: 130, dur: 0.055, peak: 0.16, dest: bus });
    this._click(t + 0.095 * duration, { freq: 900, q: 2.2, peak: 0.11, dur: 0.04, dest: bus });

    // Old magazine sliding out
    this._click(t + 0.2 * duration, { freq: 820, q: 1.3, peak: 0.15, dur: 0.13, dest: bus, attack: 0.018 });
    this._click(t + 0.27 * duration, { freq: 1350, q: 1.8, peak: 0.1, dur: 0.085, dest: bus, attack: 0.012 });

    // Fresh magazine seats with a heavy steel clunk
    const inT = t + 0.5 * duration;
    this._tone(inT, { f0: 112, f1: 58, dur: 0.11, peak: 0.5, dest: bus, attack: 0.002 });
    this._click(inT, { freq: 940, q: 5, peak: 0.36, dur: 0.036, dest: bus });
    this._click(inT + 0.004, { freq: 2100, q: 9, peak: 0.22, dur: 0.11, dest: bus, attack: 0.001 });
    this._click(inT + 0.035, { freq: 1580, q: 4, peak: 0.16, dur: 0.026, dest: bus });

    // Charging handle pulled back and released
    const pullT = t + 0.7 * duration;
    this._click(pullT, { freq: 1900, q: 2.4, peak: 0.34, dur: 0.046, dest: bus });
    this._tone(pullT, { f0: 560, f1: 320, dur: 0.03, peak: 0.1, dest: bus, type: 'triangle' });
    this._click(pullT + 0.045, { freq: 1100, q: 2.2, peak: 0.2, dur: 0.05, dest: bus });
    const slamT = t + 0.79 * duration;
    this._click(slamT, { freq: 1320, q: 3.2, peak: 0.44, dur: 0.04, dest: bus });
    this._click(slamT + 0.006, { freq: 2450, q: 8, peak: 0.24, dur: 0.14, dest: bus, attack: 0.001 });
    this._tone(slamT, { f0: 135, f1: 70, dur: 0.07, peak: 0.3, dest: bus });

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
    this._click(t, { freq: 1900, q: 2.4, peak: 0.35, dur: 0.045, dest: this.uiBus });
    this._tone(t, { f0: 620, f1: 350, dur: 0.03, peak: 0.1, dest: this.uiBus, type: 'triangle' });
    this._click(t + 0.075, { freq: 1300, q: 3.2, peak: 0.42, dur: 0.04, dest: this.uiBus });
    this._click(t + 0.08, { freq: 2500, q: 8, peak: 0.22, dur: 0.12, dest: this.uiBus });
    this._tone(t + 0.075, { f0: 138, f1: 72, dur: 0.07, peak: 0.26, dest: this.uiBus });
  }

  hit({ headshot = false, kill = false } = {}) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.002;
    this._osc('triangle', 1480, 1420, t, 0.034, 0.16, this.uiBus, 0.001);
    this._osc('sine', 2260, 2200, t, 0.03, 0.12, this.uiBus, 0.001);
    if (headshot) {
      this._osc('sine', 3220, 3120, t + 0.012, 0.105, 0.2, this.uiBus, 0.001);
      this._noiseBand(t, 0.09, 'bandpass', 3600, 12, 0.12, this.uiBus, 0.001);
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

  land() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.002;
    this._osc('sine', 82, 42, t, 0.12, 0.25, this.sfxBus, 0.003);
    this._noiseBand(t, 0.09, 'bandpass', 360, 0.9, 0.16, this.sfxBus, 0.003, this.pinkBuffer);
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

    // Low furnace drone
    const droneGain = this._gain(0.04);
    droneGain.connect(this.ambientBus);
    for (const [freq, type, gainVal] of [
      [55, 'sine', 0.75],
      [82.4, 'triangle', 0.26],
      [110.3, 'sine', 0.22],
      [164.8, 'sine', 0.07],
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
    const lfoGain = this._gain(0.012);
    lfo.connect(lfoGain);
    lfoGain.connect(droneGain.gain);
    lfo.start(t);

    // Soft moving air
    const wind = ctx.createBufferSource();
    wind.buffer = this.pinkBuffer;
    wind.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 420;
    windFilter.Q.value = 0.55;
    const windGain = this._gain(0.14);
    wind.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(this.ambientBus);
    wind.start(t);
    const windLfo = ctx.createOscillator();
    windLfo.frequency.value = 0.075;
    const windLfoGain = this._gain(0.05);
    windLfo.connect(windLfoGain);
    windLfoGain.connect(windGain.gain);
    windLfo.start(t);

    // Occasional far-off steel groan / clank from the yard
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
    const out = this._gain(rand(0.035, 0.065));
    panner.connect(lp);
    lp.connect(out);
    out.connect(this.ambientBus);
    const send = this._gain(0.8);
    out.connect(send);
    send.connect(this.reverb);
    const base = rand(520, 1150);
    this._noiseBand(t, rand(0.3, 0.65), 'bandpass', base, rand(6, 13), 0.55, panner, 0.008);
    this._noiseBand(t + 0.01, 0.4, 'bandpass', base * 1.63, 11, 0.3, panner, 0.008);
    this._osc('sine', base * 0.5, base * 0.47, t, 0.35, 0.08, panner, 0.01);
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
