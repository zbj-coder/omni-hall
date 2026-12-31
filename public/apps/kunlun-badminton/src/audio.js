const SAMPLES = ['smash_heavy', 'hit_clear', 'hit_drive', 'hit_net', 'hit_frame',
  'shoe_squeak', 'net_cord', 'out_call', 'shuttle_change'];
const MUTE_KEY = 'shuttle-blade-muted';
const BGM_KEY = 'shuttle-blade-bgm-enabled';
const BGM_GAIN = 0.12;
const STEP = 60 / 112 / 2; // 112 BPM，八分音符
// Dm9 / Bbmaj7 / Fadd9 / C6，低音与上方和弦分开编排
const CHORDS = [
  [73.42, 220, 261.63, 329.63, 349.23],
  [58.27, 220, 233.08, 293.66, 349.23],
  [87.31, 196, 220, 261.63, 349.23],
  [65.41, 196, 220, 261.63, 329.63]
];

function level(value, max = 1, fallback = 1) {
  return Number.isFinite(value) ? Math.max(0, Math.min(max, value)) : fallback;
}

function parseQuality(raw) {
  const numeric = typeof raw === 'number' ? raw : raw?.value;
  const value = level(numeric, 1.3, raw === 'parry' ? 1.2 : (raw === 'perfect' || raw === 'sweetspot') ? 1 : 0.5);
  const parry = raw === 'parry' || !!raw?.parry || value >= 1.15;
  const perfect = parry || raw === 'perfect' || !!raw?.perfect || value >= 0.88;
  return { value, perfect, parry };
}

export function createAudio() {
  let ctx = null;
  let master = null;
  let whiteNoise = null;
  let muted = false;
  let bgmEnabled = true;
  let bgmRequested = true;
  let bgmBus = null;
  let timer = null;
  let unlocked = false;

  try {
    muted = localStorage.getItem(MUTE_KEY) === '1';
    const saved = localStorage.getItem(BGM_KEY);
    bgmEnabled = saved !== '0' && saved !== 'false';
  } catch (_) { /* 隐私模式下使用内存设置 */ }

  function ensureContext() {
    if (ctx) return ctx;
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    try {
      ctx = new AudioCtx();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.85;
      master.connect(ctx.destination);
      ctx.onstatechange = syncBgm;
    } catch (_) {
      ctx = null;
    }
    return ctx;
  }

  // 旧接口可在手势解锁的同一帧排入哨声、击球等，保留原有行为。
  function ready() {
    const c = unlocked && !muted ? ctx : null;
    if (!c || c.state === 'closed') return null;
    if (c.state === 'suspended') c.resume().catch(() => {});
    return c;
  }

  // 新增的环境音不尝试自行解锁，也不积压暂停期间的事件。
  function active() {
    return unlocked && !muted && ctx.state === 'running' ? ctx : null;
  }

  function unlock() {
    if (!ctx && typeof navigator !== 'undefined' && navigator.userActivation?.hasBeenActive === false) return;
    const c = ensureContext();
    if (!c || c.state === 'closed') return;
    if (c.state === 'suspended' || c.state === 'interrupted') {
      c.resume().then(syncBgm).catch(() => {});
    }
    if (!unlocked) {
      unlocked = true;
      initSamples(c);
      // 移动端首次手势需启动一个音源。
      const pulse = c.createOscillator();
      const silent = c.createGain();
      silent.gain.value = 0;
      pulse.connect(silent).connect(master);
      pulse.start();
      pulse.stop(c.currentTime + 0.01);
    }
    syncBgm();
  }

  // 振荡器和滤波噪声共用包络。hold 用于延长和弦、人声和气流的主体。
  function envelope(c, node, { start, duration, gain, attack = 0.003, hold = 0, bus = master }) {
    const g = c.createGain();
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(gain, start + attack);
    if (hold) g.gain.linearRampToValueAtTime(gain * 0.72, start + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    node.connect(g).connect(bus);
  }

  function sweep(param, { freq, endFreq = freq, start, duration, glide = duration }) {
    param.setValueAtTime(freq, start);
    if (endFreq !== freq) param.exponentialRampToValueAtTime(endFreq, start + glide);
  }

  function tone(c, opts) {
    const osc = c.createOscillator();
    osc.type = opts.type || 'sine';
    sweep(osc.frequency, opts);
    envelope(c, osc, opts);
    osc.start(opts.start);
    osc.stop(opts.start + opts.duration);
  }

  function noise(c, opts) {
    // 复用同一段白噪声，每个音源随机取样，避免鼓点和掌声反复分配缓冲区。
    if (!whiteNoise) {
      whiteNoise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate);
      const data = whiteNoise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    const src = c.createBufferSource();
    src.buffer = whiteNoise;
    const filter = c.createBiquadFilter();
    filter.type = opts.filter || 'bandpass';
    filter.Q.value = opts.q ?? 1.2;
    sweep(filter.frequency, opts);
    src.connect(filter);
    envelope(c, filter, opts);
    src.start(opts.start, Math.random() * (whiteNoise.duration - opts.duration));
    src.stop(opts.start + opts.duration);
  }

  function whoosh(c, start, speed) {
    const duration = 0.34 - 0.075 * speed;
    noise(c, {
      start, duration, gain: 0.21 * speed, attack: duration * 0.21, hold: duration * 0.19,
      freq: 1700 + 1250 * speed, endFreq: 380, glide: duration * 0.74, q: 0.85
    });
  }

  function playWhoosh(speed = 1) {
    const c = active();
    const power = level(speed, 2);
    if (c && power) whoosh(c, c.currentTime, power);
  }

  function playSwingWhoosh(isBurst = false) {
    const c = active();
    if (!c) return;
    noise(c, { start: c.currentTime, duration: isBurst ? 0.19 : 0.13,
      gain: isBurst ? 0.36 : 0.24, attack: 0.022, hold: 0.015,
      freq: isBurst ? 5200 : 3900, endFreq: 560, q: 0.9 });
  }

  function playUnderhit() {
    const c = active();
    if (!c) return;
    const start = c.currentTime;
    noise(c, { start, duration: 0.065, gain: 0.24, freq: 1450, endFreq: 420, q: 0.7 });
    tone(c, { start, duration: 0.09, gain: 0.13, freq: 270, endFreq: 115, type: 'triangle' });
  }

  const samples = new Map();
  let hall = null;

  async function loadSample(c, name) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch('./assets/sfx/' + name + '.mp3', { signal: controller.signal });
      if (!response.ok) return null;
      return await c.decodeAudioData(await response.arrayBuffer());
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  function initSamples(c) {
    for (const name of SAMPLES) samples.set(name, loadSample(c, name));
    // 共用短立体声反射，留出直达声的起音。
    if (!c.createConvolver) return;
    const ir = c.createBuffer(2, Math.floor(c.sampleRate * 0.32), c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let i = Math.floor(c.sampleRate * (0.014 + ch * 0.005)); i < data.length; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 4;
      }
    }
    hall = c.createConvolver();
    hall.buffer = ir;
    const wet = c.createGain();
    wet.gain.value = 0.14;
    hall.connect(wet).connect(master);
  }

  async function sample(name, volume, highlight, fallback) {
    if (!unlocked || muted || !volume) return;
    const buffer = await samples.get(name);
    if (muted || ctx.state === 'closed') return;
    if (!buffer) return fallback();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = 0.96 + Math.random() * 0.09;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    if (highlight) {
      const shelf = ctx.createBiquadFilter();
      shelf.type = 'highshelf';
      shelf.frequency.value = 3800;
      shelf.gain.value = 1.8;
      src.connect(shelf).connect(gain);
    } else src.connect(gain);
    gain.connect(master);
    if (hall) gain.connect(hall);
    src.start();
  }

  function playHit(shotType, quality, opts = {}) {
    const { value, perfect } = parseQuality(quality);
    const heavy = shotType === 'smash' || shotType === 'burst';
    const name = opts.isFrameShot ? 'hit_frame' : heavy ? 'smash_heavy'
      : shotType === 'net' || shotType === 'drop' ? 'hit_net'
      : shotType === 'drive' ? 'hit_drive' : 'hit_clear';
    const highlight = !opts.isFrameShot && (perfect || heavy || opts.timingGrade === 'sweetspot');
    const power = level(opts.power ?? opts.intensity, 1.5);
    const volume = (0.46 + value * 0.29) * power * (highlight ? 1.16 : 1);
    sample(name, Math.min(1, volume), highlight, () => {
      if (opts.isFrameShot) return playNet();
      synthHit(shotType === 'net' ? 'drop' : shotType, quality);
    });
  }

  function playShoeSqueak(intensity = 0.8) {
    const power = level(intensity, 1, 0.8);
    sample('shoe_squeak', 0.46 * power, false, () => synthSqueak(power));
  }

  function playNetCord() { sample('net_cord', 0.65, false, playNet); }
  function playOutCall() { sample('out_call', 0.78, false, playWhistle); }

  function playBounce() {
    const c = ready();
    if (c) tone(c, { start: c.currentTime, freq: 420, endFreq: 130, duration: 0.09, gain: 0.13 });
  }

  function playShuttleChange() {
    sample('shuttle_change', 0.55, false, () => {
      const c = ready();
      if (!c) return;
      noise(c, { start: c.currentTime, freq: 3400, endFreq: 900, duration: 0.24, gain: 0.15 });
      playBounce();
    });
  }

  function synthHit(shotType, quality) {
    const c = ready();
    if (!c) return;
    const t = c.currentTime;
    const { value, perfect, parry } = parseQuality(quality);
    const power = 0.85 + value * 0.26;
    const bright = 0.92 + value * 0.16;
    const strike = (freq, endFreq, duration, gain, delay = 0, type = 'sine') =>
      tone(c, { start: t + delay, freq: freq * bright, endFreq, duration, gain: gain * power, type });
    const snap = (freq, duration, gain) =>
      noise(c, { start: t, freq: freq * bright, endFreq: freq * 0.5, duration, gain: gain * power, attack: 0.001 });

    switch (shotType) {
      case 'clear':
        // 绷线高频瞬态，轻微错开的回弹泛音。
        snap(5100, 0.065, 0.21);
        strike(1480, 1100, 0.15, 0.105, 0, 'triangle');
        strike(2980, 2510, 0.12, 0.056);
        strike(570, 360, 0.14, 0.09);
        strike(1190, 1320, 0.24, 0.056, 0.029);
        break;
      case 'drop':
        // 切削摩擦之后是短促木腔双共振。
        noise(c, { start: t, freq: 2700 * bright, endFreq: 1250, q: 2.8, attack: 0.012, duration: 0.085, gain: 0.087 * power });
        strike(680, 515, 0.065, 0.056, 0.008, 'triangle');
        strike(345, 270, 0.105, 0.068, 0.012);
        break;
      case 'serve':
        snap(2900, 0.046, 0.13);
        strike(910, 675, 0.085, 0.085, 0, 'triangle');
        strike(380, 235, 0.08, 0.07);
        break;
      case 'smash': {
        const force = parry ? 1.42 : perfect ? 1.28 : 1;
        snap(5800, 0.055, 0.29);
        strike(1720, 980, 0.1, 0.11, 0, 'triangle');
        strike(236, 72, 0.16, 0.24);
        tone(c, { start: t + 0.006, freq: 125, endFreq: 43, glide: 0.09, duration: 0.26 * force, gain: 0.23 * force });
        whoosh(c, t + 0.009, 1.15 * force);
        if (perfect) {
          noise(c, { start: t + 0.017, freq: 2600, endFreq: 280, q: 0.65, duration: 0.34, gain: 0.22 * force });
          strike(2050, 2980, 0.2, 0.06, 0.021);
        }
        break;
      }
      case 'net_kill':
        // 极短的高频裂响，紧接拍线弹回的尖音。
        snap(8100, 0.036, 0.39);
        strike(3540, 1370, 0.052, 0.15, 0, 'triangle');
        strike(5900, 4270, 0.044, 0.075, 0.004);
        strike(780, 235, 0.073, 0.13);
        break;
      case 'dive_save':
        // 胶底滑动的宽带摩擦与断续尖啸，叠加低沉的触球声。
        noise(c, { start: t, freq: 3200, endFreq: 550, q: 0.8, attack: 0.009, hold: 0.085, duration: 0.32, gain: 0.23 * power });
        strike(1160, 1920, 0.085, 0.078, 0.006, 'triangle');
        strike(1730, 890, 0.14, 0.066, 0.061, 'triangle');
        noise(c, { start: t + 0.024, filter: 'lowpass', freq: 920, endFreq: 260, duration: 0.14, gain: 0.32 * power });
        strike(275, 78, 0.19, 0.29, 0.024);
        break;
      case 'burst':
        // 上扬聚能、延迟爆破与非整数倍的金属滑音。
        noise(c, { start: t, freq: 440, endFreq: 6100, glide: 0.09, duration: 0.21, gain: 0.32, attack: 0.07 });
        strike(125, 640, 0.16, 0.19, 0, 'triangle');
        // 快速下潜后保持次低频，让冲击与金属刃鸣错开起峰。
        tone(c, { start: t + 0.065, freq: 178, endFreq: 48, glide: 0.068, hold: 0.095, duration: 0.62, gain: 0.42 });
        strike(315, 96, 0.19, 0.14, 0.069, 'triangle');
        noise(c, { start: t + 0.082, freq: 7200, endFreq: 1280, glide: 0.19, q: 6, attack: 0.014, hold: 0.055, duration: 0.42, gain: 0.32 * power });
        noise(c, { start: t + 0.065, freq: 4600, endFreq: 240, glide: 0.35, duration: 0.72, gain: 0.45, q: 0.6 });
        [880, 1450, 2310, 3720].forEach((f, i) => {
          tone(c, {
            start: t + 0.048 + i * 0.009, freq: f * bright, endFreq: f * 1.82,
            glide: 0.18, attack: 0.035, duration: 0.76 - i * 0.09, gain: 0.069 - i * 0.014
          });
        });
        whoosh(c, t + 0.16, 1.65);
        break;
      case 'drive':
      default:
        snap(3100, 0.038, 0.18);
        strike(960, 540, 0.072, 0.13, 0, 'triangle');
        strike(390, 185, 0.094, 0.18);
        strike(630, 840, 0.046, 0.063, 0.011);
    }

    if (parry) {
      [1860, 2940, 4430, 6180].forEach((f, i) => {
        tone(c, { freq: f, endFreq: f * 0.985, start: t + 0.002 * i, duration: 0.52 - i * 0.07, gain: 0.084 - i * 0.016 });
      });
      noise(c, { start: t, duration: 0.16, gain: 0.15, filter: 'highpass', freq: 2600, q: 0.9 });
    }
  }

  function playNet() {
    const c = ready();
    if (!c) return;
    const t = c.currentTime;
    // 触网闷响
    noise(c, { start: t, duration: 0.16, gain: 0.34, filter: 'lowpass', freq: 320, endFreq: 150, q: 0.9 });
    tone(c, { freq: 148, endFreq: 68, start: t, duration: 0.15, gain: 0.32, type: 'sine' });
    tone(c, { freq: 240, endFreq: 120, start: t, duration: 0.08, gain: 0.1, type: 'triangle' });
  }

  function playWhistle() {
    const c = ready();
    if (!c) return;
    const t = c.currentTime;
    const dur = 0.42;
    // 裁判哨：双频哨音 + 气流颤音
    [2440, 2590].forEach((f, i) => {
      const osc = c.createOscillator();
      const g = c.createGain();
      const lfo = c.createOscillator();
      const lfoGain = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f * 0.97, t);
      osc.frequency.linearRampToValueAtTime(f, t + 0.06);
      osc.frequency.setValueAtTime(f, t + dur - 0.08);
      osc.frequency.linearRampToValueAtTime(f * 0.94, t + dur);

      lfo.type = 'sine';
      lfo.frequency.value = 27 + i * 3;
      lfoGain.gain.value = 0.055;
      lfo.connect(lfoGain).connect(g.gain);

      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.14, t + 0.025);
      g.gain.setValueAtTime(0.14, t + dur - 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      osc.connect(g).connect(master);
      osc.start(t);
      lfo.start(t);
      osc.stop(t + dur + 0.02);
      lfo.stop(t + dur + 0.02);
    });
    noise(c, { start: t, duration: dur, gain: 0.055, filter: 'bandpass', freq: 2500, q: 2.5 });
  }

  function playScore(isMine) {
    const c = ready();
    if (!c) return;
    const t = c.currentTime;
    const notes = isMine ? [784, 1047, 1319] : [587, 466];
    notes.forEach((f, i) => {
      tone(c, {
        freq: f, start: t + i * 0.075, duration: 0.24,
        gain: isMine ? 0.14 : 0.10, type: 'triangle', attack: 0.006
      });
      tone(c, {
        freq: f * 2, start: t + i * 0.075, duration: 0.16,
        gain: 0.04, type: 'sine', attack: 0.004
      });
    });
  }

  function synthSqueak(intensity) {
    const c = active();
    const power = level(intensity, 1, 0.6);
    if (!c || !power) return;
    const start = c.currentTime;
    const duration = 0.07 + 0.06 * power;
    const freq = 1120 + 340 * power + Math.random() * 110;
    tone(c, {
      start, freq, endFreq: freq * 1.46, glide: duration * 0.52, duration,
      attack: 0.009, hold: duration * 0.32, gain: 0.051 * power
    });
    noise(c, { start, freq: freq * 1.8, endFreq: freq, duration, attack: 0.012, q: 7, gain: 0.19 * power });
  }

  function playMatchPointHeartbeat() {
    const c = active();
    if (!c) return;
    const t = c.currentTime;
    for (const [delay, freq, gain] of [[0, 94, 0.32], [0.19, 112, 0.22]]) {
      const start = t + delay;
      tone(c, { start, freq, endFreq: 46, glide: 0.09, duration: 0.28, gain, attack: 0.012 });
      tone(c, { start, freq: freq * 2, endFreq: 105, duration: 0.12, gain: gain * 0.34, attack: 0.007 });
    }
  }

  function playCrowdCheer(intensity = 1) {
    const c = active();
    const power = level(intensity, 1.5);
    if (!c || !power) return;
    const t = c.currentTime;
    // 低频看台声、中频人声和高频掌声错峰涌起。
    noise(c, { start: t, duration: 2.15, gain: 0.25 * power, freq: 340, endFreq: 560, q: 0.65, attack: 0.23, hold: 0.48 });
    noise(c, { start: t + 0.07, duration: 1.9, gain: 0.21 * power, freq: 760, endFreq: 1460, q: 0.9, attack: 0.31, hold: 0.35 });
    noise(c, { start: t + 0.15, duration: 1.56, gain: 0.064 * power, freq: 3100, endFreq: 2100, q: 0.8, attack: 0.28, hold: 0.29 });
    [316, 381, 453, 543, 636].forEach((freq, i) => {
      tone(c, {
        start: t + 0.05 * i, freq, endFreq: freq * (1.12 + Math.random() * 0.16),
        glide: 0.67, type: 'triangle', duration: 1.48, attack: 0.23, hold: 0.22, gain: 0.021 * power
      });
    });
    const count = Math.ceil(20 * power);
    for (let i = 0; i < count; i++) {
      const phase = (i + Math.random()) / count;
      noise(c, {
        start: t + 0.1 + phase * 1.64, duration: 0.068, attack: 0.001,
        gain: (0.04 + 0.12 * Math.sin(phase * Math.PI)) * power,
        freq: 1200 + Math.random() * 2100, q: 0.85
      });
    }
  }

  function playEmote() {
    const c = active();
    if (!c) return;
    const t = c.currentTime;
    tone(c, { start: t, freq: 530, endFreq: 1080, glide: 0.052, duration: 0.14, gain: 0.11, attack: 0.009 });
    tone(c, { start: t + 0.06, freq: 1190, endFreq: 1580, glide: 0.04, duration: 0.13, gain: 0.052 });
  }

  function playUiClick() {
    const c = active();
    if (!c) return;
    const start = c.currentTime;
    tone(c, { start, freq: 1160, endFreq: 680, duration: 0.044, gain: 0.065, attack: 0.002 });
    noise(c, { start, freq: 3000, duration: 0.022, gain: 0.049, attack: 0.001 });
  }

  function musicStep(c, bus, step, start) {
    const beat = step % 8;
    const [bass, ...chord] = CHORDS[Math.floor(step / 8)];
    if (beat === 0) {
      for (const freq of chord) {
        tone(c, { bus, start, freq, duration: STEP * 9, attack: 0.19, hold: STEP * 6, gain: 0.079 });
      }
    }
    if (beat === 0 || beat === 3 || beat === 4 || beat === 6) {
      tone(c, {
        bus, start, freq: beat === 3 ? bass * 1.5 : bass, type: 'triangle',
        duration: STEP * 1.8, gain: 0.17, attack: 0.017, hold: 0.11
      });
    }
    if (beat === 0 || beat === 4 || step === 27) {
      tone(c, { bus, start, freq: 132, endFreq: 49, glide: 0.075, duration: 0.29, gain: 0.43, attack: 0.005 });
    }
    if (beat === 2 || beat === 6) {
      noise(c, { bus, start, freq: 1800, endFreq: 910, q: 0.7, duration: 0.16, gain: 0.24 });
      tone(c, { bus, start, freq: 205, endFreq: 140, duration: 0.13, gain: 0.085 });
    }
    if (beat % 2 === 1) {
      noise(c, { bus, start, freq: 7100, q: 1.3, duration: beat === 7 ? 0.11 : 0.068, gain: 0.095 });
      if (beat === 3 || beat === 7) {
        tone(c, { bus, start, freq: chord[beat === 3 ? 1 : 2] * 2, attack: 0.012, duration: 0.38, gain: 0.058 });
      }
    }
  }

  // 每次播放有独立总线。停止时淡出已排入的音符，快速重启也不会重新放大旧和弦。
  function syncBgm() {
    const c = active();
    if (!c || !bgmEnabled || !bgmRequested) {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
        bgmBus.gain.setTargetAtTime(0, ctx.currentTime, 0.012);
        bgmBus = null;
      }
      return;
    }
    if (timer !== null) return;

    const bus = c.createGain();
    bgmBus = bus;
    bus.gain.value = 0;
    bus.gain.setTargetAtTime(BGM_GAIN, c.currentTime, 0.09);
    bus.connect(master);
    let step = 0;
    let next = c.currentTime + 0.025;
    function schedule() {
      const now = c.currentTime;
      // 标签页恢复时跳过错过的节拍，不在同一帧补播。
      if (next < now) {
        const skipped = Math.ceil((now - next) / STEP);
        next += skipped * STEP;
        step = (step + skipped) % (CHORDS.length * 8);
      }
      while (next < now + 0.12) {
        musicStep(c, bus, step, next);
        next += STEP;
        step = (step + 1) % (CHORDS.length * 8);
      }
    }
    schedule();
    timer = setInterval(schedule, 40);
  }

  return {
    unlock,
    playHit,
    playNet,
    playNetCord,
    playOutCall,
    playShuttleChange,
    playBounce,
    playWhistle,
    playScore,
    playCheer() { playCrowdCheer(); },
    playShoeSqueak,
    playWhoosh,
    playSwingWhoosh,
    playUnderhit,
    playMatchPointHeartbeat,
    playCrowdCheer,
    playEmote,
    playUiClick,
    setMuted(value) {
      muted = !!value;
      if (master && ctx) master.gain.setTargetAtTime(muted ? 0 : 0.85, ctx.currentTime, 0.01);
      syncBgm();
      try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (_) { /* ignore */ }
    },
    isMuted() { return muted; },
    setBgmEnabled(enabled) {
      bgmEnabled = !!enabled;
      bgmRequested = bgmEnabled;
      syncBgm();
      try { localStorage.setItem(BGM_KEY, bgmEnabled ? '1' : '0'); } catch (_) { /* ignore */ }
    },
    isBgmEnabled() { return bgmEnabled; },
    startBgm() {
      bgmRequested = true;
      syncBgm();
    },
    stopBgm() {
      bgmRequested = false;
      syncBgm();
    }
  };
}
