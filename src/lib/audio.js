// All sounds are synthesized with Web Audio, so no audio files are needed.
// Each "sequence" plays on its own bus and returns a stop() that fades it out.
let ctx;
let master;
// Separate channels for music and sound effects, each with its own volume (0–1).
let musicBus;
let sfxBus;
let voiceIn; // narrator channel, created on first use by voiceBus()
const loadVol = (k, d) => {
  const v = typeof localStorage !== 'undefined' ? parseFloat(localStorage.getItem(`assassin:vol:${k}`)) : NaN;
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d;
};
const volumes = { music: loadVol('music', 0.8), effects: loadVol('effects', 1), voice: loadVol('voice', 1) };
// Perceived loudness is logarithmic: square the slider so the low end is usable.
const curve = (v) => v * v;

export const getVolume = (kind) => volumes[kind];
/** Narrator loudness (0–1) after the slider curve, for the browser speech engine. */
export const voiceLevel = () => curve(volumes.voice);
/** kind: 'music' | 'effects' | 'voice'; value 0–1. Saved for next time. */
export function setVolume(kind, value) {
  volumes[kind] = Math.min(1, Math.max(0, value));
  localStorage.setItem(`assassin:vol:${kind}`, String(volumes[kind]));
  const bus = { music: musicBus, effects: sfxBus, voice: voiceIn }[kind];
  if (bus) bus.gain.setTargetAtTime(curve(volumes[kind]), ctx.currentTime, 0.05);
}
let muted = typeof localStorage !== 'undefined' && localStorage.getItem('assassin:sound') === 'off';

export const isMuted = () => muted;
/** Mutes music and sound effects (the narrator voice has its own toggle). */
export function setMuted(value) {
  muted = value;
  localStorage.setItem('assassin:sound', value ? 'off' : 'on');
  if (master) master.gain.setTargetAtTime(value ? 0 : 1, ctx.currentTime, 0.05);
}

export function audioCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    // Compressor keeps the loud layered hits from clipping.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 8;
    comp.ratio.value = 10;
    comp.attack.value = 0.003;
    comp.release.value = 0.3;
    // Makeup gain + a brick-wall limiter: as loud as possible without distorting.
    const makeup = ctx.createGain();
    makeup.gain.value = 1.8;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -1;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.1;
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 1;
    master.connect(comp).connect(makeup).connect(limiter).connect(ctx.destination);
    musicBus = ctx.createGain();
    musicBus.gain.value = curve(volumes.music);
    musicBus.connect(master);
    sfxBus = ctx.createGain();
    sfxBus.gain.value = curve(volumes.effects);
    sfxBus.connect(master);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// Browsers only allow audio after a user gesture: unlock on the first tap/click.
if (typeof window !== 'undefined') {
  const unlock = () => audioCtx();
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });
}

/* ---------------- building blocks ---------------- */

const noiseCache = new Map();
function noise(c, seconds, decay = 0) {
  const k = `${seconds}:${decay}`;
  if (noiseCache.has(k)) return noiseCache.get(k);
  const buf = c.createBuffer(1, Math.ceil(c.sampleRate * seconds), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (decay ? Math.pow(1 - i / d.length, decay) : 1);
  noiseCache.set(k, buf);
  return buf;
}

function distortion(c, amount = 30) {
  const ws = c.createWaveShaper();
  const n = 1024;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / n) * 2 - 1;
    curve[i] = ((1 + amount) * x) / (1 + amount * Math.abs(x));
  }
  ws.curve = curve;
  return ws;
}

function env(c, out, t, { attack = 0.01, peak = 1, hold = 0, release = 0.5 }) {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.setValueAtTime(peak, t + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
  g.connect(out);
  return g;
}

function osc(c, type, freq, t, stop, dest) {
  const o = c.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.connect(dest);
  o.start(t);
  o.stop(stop);
  return o;
}

function noiseSrc(c, t, seconds, dest, decay = 0) {
  const s = c.createBufferSource();
  s.buffer = noise(c, seconds, decay);
  s.connect(dest);
  s.start(t);
  return s;
}

/** Deep, distant cannon boom. */
function boom(c, out, t, vol = 1) {
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(1000, t);
  lp.frequency.exponentialRampToValueAtTime(45, t + 2);
  lp.connect(env(c, out, t, { attack: 0.005, peak: 1.5 * vol, release: 2.6 }));
  noiseSrc(c, t, 2.8, lp, 2.5);
  const o = osc(c, 'sine', 120, t, t + 1.4, env(c, out, t, { attack: 0.005, peak: 1.3 * vol, release: 1.3 }));
  o.frequency.exponentialRampToValueAtTime(26, t + 1);
}

/** Massive hit: sub drop + cannon + crack + metallic ring. */
function impact(c, out, t, vol = 1) {
  boom(c, out, t, vol);
  const sub = osc(c, 'sine', 160, t, t + 2, env(c, out, t, { attack: 0.004, peak: 1.2 * vol, release: 1.9 }));
  sub.frequency.exponentialRampToValueAtTime(22, t + 1.6);
  const hp = c.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 2500;
  hp.connect(env(c, out, t, { attack: 0.001, peak: 0.7 * vol, release: 0.12 }));
  noiseSrc(c, t, 0.2, hp);
  [431, 1123, 1877, 2611, 3517].forEach((f, i) =>
    osc(c, 'sine', f, t, t + 2.2, env(c, out, t, { attack: 0.002, peak: (0.09 * vol) / (i + 1), release: 2 - i * 0.25 })),
  );
}

/** Cinematic "BRAAAM": detuned, distorted low brass cluster. */
function braam(c, out, t, dur = 4, vol = 0.5) {
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.Q.value = 4;
  lp.frequency.setValueAtTime(90, t);
  lp.frequency.exponentialRampToValueAtTime(2400, t + 0.18);
  lp.frequency.exponentialRampToValueAtTime(260, t + dur);
  const dist = distortion(c, 18);
  const g = env(c, out, t, { attack: 0.04, peak: vol, hold: dur * 0.25, release: dur * 0.75 });
  dist.connect(lp).connect(g);
  [36.7, 55, 73.4, 87.3, 110].forEach((f) =>
    [-9, 0, 9].forEach((cents) => {
      const o = osc(c, 'sawtooth', f, t, t + dur + 0.1, dist);
      o.detune.value = cents;
    }),
  );
}

/** Rising "whoop whoop" emergency alarm. */
function whoop(c, out, t, count = 4, vol = 0.3) {
  for (let i = 0; i < count; i++) {
    const s = t + i * 0.62;
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 3200;
    f.connect(env(c, out, s, { attack: 0.03, peak: vol, hold: 0.4, release: 0.12 }));
    for (const [type, mul] of [['sawtooth', 1], ['square', 1.01]]) {
      const o = osc(c, type, 260 * mul, s, s + 0.6, f);
      o.frequency.exponentialRampToValueAtTime(980 * mul, s + 0.5);
    }
  }
}

/** Air-raid siren: slow rise, wails, falls away. */
function siren(c, out, t, dur = 5, vol = 0.22) {
  const g = env(c, out, t, { attack: 0.8, peak: vol, hold: dur - 1.8, release: 1 });
  const f = c.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = 2400;
  f.connect(g);
  for (const mul of [1, 1.26]) {
    for (const type of ['sawtooth', 'triangle']) {
      const o = osc(c, type, 140 * mul, t, t + dur, f);
      const p = o.frequency;
      p.exponentialRampToValueAtTime(640 * mul, t + 1.6);
      let x = t + 1.6;
      let up = false;
      while (x + 1.4 < t + dur - 0.6) {
        x += 1.4;
        p.exponentialRampToValueAtTime((up ? 640 : 470) * mul, x);
        up = !up;
      }
      p.exponentialRampToValueAtTime(110 * mul, t + dur);
    }
  }
}

/** Heartbeat thumps; bpm glides from start to end. */
function heartbeat(c, out, t, beats, bpmFrom, bpmTo, vol = 0.9) {
  let s = t;
  for (let i = 0; i < beats; i++) {
    for (const [offset, v] of [[0, 1], [0.2, 0.7]]) {
      const o = osc(c, 'sine', 70, s + offset, s + offset + 0.3, env(c, out, s + offset, { attack: 0.005, peak: vol * v, release: 0.26 }));
      o.frequency.exponentialRampToValueAtTime(38, s + offset + 0.2);
    }
    const bpm = bpmFrom + ((bpmTo - bpmFrom) * i) / Math.max(1, beats - 1);
    s += 60 / bpm;
  }
  return s;
}

/** Hospital monitor: beeps, then a flatline tone. */
function ecg(c, out, t, intervals, flat = 1.6, vol = 0.18) {
  let s = t;
  for (const gap of intervals) {
    osc(c, 'sine', 988, s, s + 0.15, env(c, out, s, { attack: 0.005, peak: vol, hold: 0.08, release: 0.05 }));
    s += gap;
  }
  osc(c, 'sine', 988, s, s + flat + 0.1, env(c, out, s, { attack: 0.01, peak: vol, hold: flat - 0.1, release: 0.08 }));
  return s + flat;
}

/** Tension riser: filtered noise + pitch sweep that cuts off at the drop. */
function riser(c, out, t, dur, vol = 0.3) {
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 2;
  bp.frequency.setValueAtTime(200, t);
  bp.frequency.exponentialRampToValueAtTime(7000, t + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + dur - 0.02);
  g.gain.setValueAtTime(0.0001, t + dur);
  g.connect(out);
  bp.connect(g);
  noiseSrc(c, t, dur, bp);
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1800;
  const g2 = c.createGain();
  g2.gain.setValueAtTime(0.0001, t);
  g2.gain.exponentialRampToValueAtTime(vol * 0.5, t + dur - 0.02);
  g2.gain.setValueAtTime(0.0001, t + dur);
  lp.connect(g2).connect(out);
  const o = osc(c, 'sawtooth', 90, t, t + dur, lp);
  o.frequency.exponentialRampToValueAtTime(1400, t + dur);
}

/** Dark sustained tritone drone with a slowly breathing filter. */
function drone(c, out, t, dur, vol = 0.16) {
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 380;
  const lfo = c.createOscillator();
  const lfoGain = c.createGain();
  lfo.frequency.value = 0.18;
  lfoGain.gain.value = 220;
  lfo.connect(lfoGain).connect(lp.frequency);
  lfo.start(t);
  lfo.stop(t + dur);
  lp.connect(env(c, out, t, { attack: 1.5, peak: vol, hold: dur - 3.5, release: 2 }));
  [41.2, 58.3, 82.4, 116.5].forEach((f) => {
    osc(c, 'sawtooth', f, t, t + dur, lp).detune.value = Math.random() * 10 - 5;
  });
}

/** Funeral bell with inharmonic partials. */
function bell(c, out, t, vol = 0.35, fund = 98) {
  [[0.5, 1, 6], [1, 0.8, 5], [1.19, 0.5, 4], [1.56, 0.45, 3.5], [2, 0.4, 3], [2.51, 0.25, 2.4], [3.01, 0.2, 2], [4.1, 0.12, 1.5]].forEach(
    ([ratio, amp, decay]) =>
      osc(c, 'sine', fund * ratio, t, t + decay + 0.1, env(c, out, t, { attack: 0.003, peak: vol * amp, release: decay })),
  );
}

/** Choir-ish "aah" pad (sawtooth through vowel formants). */
function choir(c, out, t, dur, freqs, vol = 0.12) {
  const g = env(c, out, t, { attack: 1.2, peak: vol, hold: Math.max(0, dur - 3), release: 1.8 });
  const formants = [[730, 8], [1090, 10], [2440, 14]].map(([f, q]) => {
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = f;
    bp.Q.value = q;
    bp.connect(g);
    return bp;
  });
  freqs.forEach((f) =>
    [-12, 0, 12].forEach((cents) => {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = cents;
      const vib = c.createOscillator();
      const vibGain = c.createGain();
      vib.frequency.value = 5 + Math.random();
      vibGain.gain.value = f * 0.006;
      vib.connect(vibGain).connect(o.frequency);
      formants.forEach((bp) => o.connect(bp));
      o.start(t);
      vib.start(t);
      o.stop(t + dur);
      vib.stop(t + dur);
    }),
  );
}

/** Digital glitch: random bursts of noise and chirps. */
function glitch(c, out, t, dur = 0.4, vol = 0.2) {
  for (let s = t; s < t + dur; s += 0.03 + Math.random() * 0.05) {
    if (Math.random() < 0.5) {
      const hp = c.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1000 + Math.random() * 4000;
      hp.connect(env(c, out, s, { attack: 0.001, peak: vol, release: 0.03 }));
      noiseSrc(c, s, 0.05, hp);
    } else {
      osc(c, 'square', 200 + Math.random() * 2500, s, s + 0.04, env(c, out, s, { attack: 0.001, peak: vol * 0.5, release: 0.03 }));
    }
  }
}

/** Timpani-style drumroll with a crescendo. */
function drumroll(c, out, t, dur, vol = 0.7) {
  const n = Math.floor(dur / 0.055);
  for (let i = 0; i < n; i++) {
    const s = t + i * 0.055;
    const v = vol * (0.08 + 0.92 * Math.pow(i / n, 2));
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500;
    lp.connect(env(c, out, s, { attack: 0.002, peak: v * 0.8, release: 0.12 }));
    noiseSrc(c, s, 0.15, lp, 2);
    const o = osc(c, 'sine', 95, s, s + 0.2, env(c, out, s, { attack: 0.002, peak: v, release: 0.18 }));
    o.frequency.exponentialRampToValueAtTime(70, s + 0.15);
  }
}

/** Brass chord with a filter "blat". */
function brass(c, out, t, freqs, dur, vol = 0.14) {
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(300, t);
  lp.frequency.exponentialRampToValueAtTime(3400, t + 0.06);
  lp.frequency.exponentialRampToValueAtTime(1500, t + Math.min(dur, 0.5));
  lp.connect(env(c, out, t, { attack: 0.03, peak: vol, hold: Math.max(0, dur - 0.25), release: 0.25 }));
  freqs.forEach((f) =>
    [-6, 6].forEach((cents) => {
      osc(c, 'sawtooth', f, t, t + dur + 0.3, lp).detune.value = cents;
    }),
  );
}

/** Firework: whistle up, bang, crackle. */
function firework(c, out, t, vol = 0.4) {
  const w = osc(c, 'sine', 600, t, t + 0.7, env(c, out, t, { attack: 0.05, peak: vol * 0.25, hold: 0.5, release: 0.1 }));
  w.frequency.exponentialRampToValueAtTime(2400, t + 0.65);
  const bang = t + 0.7;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1400;
  lp.connect(env(c, out, bang, { attack: 0.002, peak: vol, release: 0.8 }));
  noiseSrc(c, bang, 1, lp, 3);
  for (let i = 0; i < 18; i++) {
    const s = bang + 0.2 + Math.random() * 1.1;
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3000;
    hp.connect(env(c, out, s, { attack: 0.001, peak: vol * 0.35, release: 0.03 }));
    noiseSrc(c, s, 0.05, hp);
  }
}

function sequence(build) {
  const c = audioCtx();
  if (!c) return () => {};
  const bus = c.createGain();
  bus.connect(sfxBus);
  build(c, bus, c.currentTime + 0.05);
  return () => {
    bus.gain.cancelScheduledValues(c.currentTime);
    bus.gain.setTargetAtTime(0, c.currentTime, 0.12);
    setTimeout(() => bus.disconnect(), 1500);
  };
}

/* ---------------- emergency sirens & crowd ---------------- */

/** Loud, horn-like output stage shared by the sirens. */
function hornChain(c, out, t, dur, vol) {
  const g = env(c, out, t, { attack: 0.04, peak: vol, hold: Math.max(0, dur - 0.34), release: 0.3 });
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 4200;
  const horn = c.createBiquadFilter();
  horn.type = 'peaking';
  horn.frequency.value = 1300;
  horn.Q.value = 1.4;
  horn.gain.value = 7;
  const grit = distortion(c, 6); // a little bite makes it cut through a noisy room
  horn.connect(grit).connect(lp).connect(g);
  return horn;
}

/** Emergency-broadcast beeps (two clashing tones): impossible to ignore. */
function alertTone(c, out, t, count = 3, vol = 0.4) {
  for (let i = 0; i < count; i++) {
    const x = t + i * 0.5;
    const g = env(c, out, x, { attack: 0.005, peak: vol, hold: 0.33, release: 0.03 });
    [853, 960].forEach((f) => osc(c, 'square', f, x, x + 0.4, g));
  }
  return t + count * 0.5;
}

/** Party air horn blasts for the victor. */
function airHorn(c, out, t, blasts = [0, 0.45, 0.9], vol = 0.45) {
  blasts.forEach((d, i) => {
    const x = t + d;
    const len = i === blasts.length - 1 ? 1.4 : 0.3;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3200;
    const grit = distortion(c, 12);
    grit.connect(lp).connect(env(c, out, x, { attack: 0.01, peak: vol, hold: len - 0.1, release: 0.1 }));
    [466, 554, 698].forEach((f) => {
      const o = osc(c, 'sawtooth', f * 0.97, x, x + len + 0.05, grit);
      o.frequency.linearRampToValueAtTime(f, x + 0.06);
    });
  });
}

/** Police patrol siren: slow "wail" sweeps, then the fast "yelp" (from yelpFrom, 0–1 of dur). */
function policeSiren(c, out, t, dur = 4, vol = 0.32, yelpFrom = 0.5) {
  const into = hornChain(c, out, t, dur, vol);
  const yelpStart = t + dur * yelpFrom;
  [['square', 1], ['sawtooth', 1.007]].forEach(([type, mul]) => {
    const p = osc(c, type, 650 * mul, t, t + dur + 0.05, into).frequency;
    let x = t;
    let up = true;
    while (x < yelpStart - 0.01) {
      x = Math.min(x + 0.9, yelpStart);
      p.linearRampToValueAtTime((up ? 1550 : 650) * mul, x);
      up = !up;
    }
    while (x < t + dur) {
      x += 0.16;
      p.linearRampToValueAtTime((up ? 1550 : 700) * mul, x);
      up = !up;
    }
  });
}

/** Ambulance "hi-lo" two-tone siren. */
function ambulanceSiren(c, out, t, dur = 4, vol = 0.32) {
  const into = hornChain(c, out, t, dur, vol);
  [['square', 1], ['triangle', 1.005]].forEach(([type, mul]) => {
    const o = osc(c, type, 960 * mul, t, t + dur + 0.05, into);
    for (let x = t, i = 0; x < t + dur; x += 0.5, i++) o.frequency.setValueAtTime((i % 2 ? 770 : 960) * mul, x);
  });
}

/** A crowd clapping. */
function applause(c, out, t, dur = 6, vol = 0.35) {
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1800;
  bp.Q.value = 0.7;
  bp.connect(env(c, out, t, { attack: 0.5, peak: vol, hold: Math.max(0, dur - 1.9), release: 1.4 }));
  for (let i = 0, n = Math.floor(dur * 26); i < n; i++) {
    const x = t + Math.random() * dur;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, x);
    g.gain.exponentialRampToValueAtTime(0.4 + Math.random() * 0.6, x + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, x + 0.05);
    g.connect(bp);
    noiseSrc(c, x, 0.06, g);
  }
}

/** A crowd cheering ("woo!"), with a few whistles. */
function cheer(c, out, t, dur = 5, vol = 0.25) {
  const g = env(c, out, t, { attack: 0.35, peak: vol, hold: Math.max(0, dur - 1.8), release: 1.4 });
  [[700, 1.2], [1200, 1.5], [2600, 2]].forEach(([f, q]) => {
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = q;
    bp.frequency.setValueAtTime(f * 0.8, t);
    bp.frequency.exponentialRampToValueAtTime(f * 1.15, t + 0.9);
    bp.frequency.exponentialRampToValueAtTime(f, t + dur);
    bp.connect(g);
    noiseSrc(c, t, dur + 0.1, bp);
  });
  [0.3, 1.1, 2.2].forEach((d, i) => {
    const x = t + d;
    const o = osc(c, 'sine', 1400, x, x + 0.7, env(c, out, x, { attack: 0.02, peak: vol * 0.35, hold: 0.3, release: 0.3 }));
    o.frequency.exponentialRampToValueAtTime(2600 + i * 200, x + 0.3);
    o.frequency.exponentialRampToValueAtTime(1800, x + 0.65);
  });
}

/** Bright "ta-da-da-DAAA" victory tune with chimes. */
function victoryTune(c, out, t, vol = 0.14) {
  const notes = [[523.3, 0, 0.14], [523.3, 0.16, 0.14], [523.3, 0.32, 0.14], [659.3, 0.48, 0.5], [587.3, 1.0, 0.3], [659.3, 1.32, 0.3], [784, 1.64, 1.4]];
  notes.forEach(([f, d, len]) => brass(c, out, t + d, [f, f * 1.5], len, vol));
  [1046.5, 1318.5, 1568, 2093].forEach((f, i) => bell(c, out, t + 1.7 + i * 0.12, 0.08, f / 2));
}

/* ---------------- public sounds ---------------- */

export const STRIKE_TIMELINE = { reveal: 4500, duel: 7500, mission: 10000, end: 16000 };

/** ~16s: loud police siren (so everyone looks up), BRAAAM on the photo reveal, impact on the names. */
export const strikeSequence = () =>
  sequence((c, out, t) => {
    alertTone(c, out, t, 2, 0.4);
    policeSiren(c, out, t + 0.9, 3.6, 0.55, 0.45);
    heartbeat(c, out, t + 0.5, 7, 100, 170, 0.7);
    riser(c, out, t + 2.1, 2.4, 0.3);
    impact(c, out, t + 4.5, 1);
    braam(c, out, t + 4.5, 5, 0.5);
    drone(c, out, t + 4.9, 11, 0.15);
    glitch(c, out, t + 7.2, 0.3, 0.18);
    impact(c, out, t + 7.5, 0.75);
    glitch(c, out, t + 10, 0.6, 0.12);
    boom(c, out, t + 13.5, 0.8);
  });

export const DEATH_TIMELINE = { blackout: 4600, rise: 5000, fallen: 7300, name: 9600, end: 16500 };

/** ~16s: ambulance + police sirens, slowing heart + flatline, silence, then cannons with funeral bells. */
export const deathSequence = () =>
  sequence((c, out, t) => {
    alertTone(c, out, t, 2, 0.4);
    ambulanceSiren(c, out, t + 0.9, 3.7, 0.55);
    policeSiren(c, out, t + 1.1, 3.5, 0.25, 0);
    heartbeat(c, out, t + 0.1, 5, 110, 45, 0.7);
    ecg(c, out, t + 0.2, [0.55, 0.6, 0.7, 0.85], 1.6, 0.16);
    // 4.6–5.0: dead silence
    impact(c, out, t + 5, 1);
    braam(c, out, t + 5, 7, 0.5);
    bell(c, out, t + 5.2, 0.35);
    drone(c, out, t + 5, 11, 0.16);
    choir(c, out, t + 5.6, 10, [110, 130.8, 164.8], 0.1); // A minor requiem
    boom(c, out, t + 7.3, 1);
    bell(c, out, t + 7.4, 0.3, 87.3);
    boom(c, out, t + 9.6, 1);
    bell(c, out, t + 9.7, 0.3, 73.4);
  });

export const VICTOR_TIMELINE = { reveal: 4600, board: 10500 };

/** ~12s: drumroll and riser, then cannon volley, brass fanfare, choir and fireworks. */
export const victorSequence = () =>
  sequence((c, out, t) => {
    drumroll(c, out, t, 4.5, 0.7);
    riser(c, out, t + 1.6, 3, 0.25);
    const r = t + 4.6;
    impact(c, out, r, 1);
    boom(c, out, r + 0.35, 0.8);
    boom(c, out, r + 0.7, 0.7);
    const G = [196, 246.9, 293.7];
    const C = [261.6, 329.6, 392, 523.3];
    const F = [349.2, 440, 523.3, 698.5];
    brass(c, out, r + 0.05, G, 0.16);
    brass(c, out, r + 0.25, G, 0.16);
    brass(c, out, r + 0.45, G, 0.16);
    brass(c, out, r + 0.7, C, 2.2, 0.16);
    brass(c, out, r + 3, F, 0.7, 0.15);
    brass(c, out, r + 3.8, [...C, 659.3], 3.2, 0.17);
    choir(c, out, r, 8, [130.8, 196, 261.6, 329.6], 0.1);
    [1, 2.3, 3.1, 4.4, 5.6, 6.5].forEach((d, i) => firework(c, out, r + d, 0.35 - i * 0.02));
    airHorn(c, out, r + 0.1);
    cheer(c, out, r + 0.2, 7, 0.4);
    applause(c, out, r + 0.4, 9, 0.5);
    victoryTune(c, out, r + 6.8, 0.13);
  });

/** Phone: someone was struck or fell; look at the big screen. */
export const screenAlert = (kind = 'hit') =>
  sequence((c, out, t) => {
    const s = alertTone(c, out, t, 2, 0.45);
    if (kind === 'death') ambulanceSiren(c, out, s, 3, 0.6);
    else policeSiren(c, out, s, 3, 0.6, 0.3);
  });

/** Phone: the game has a victor. */
export const victorJingle = () =>
  sequence((c, out, t) => {
    airHorn(c, out, t);
    victoryTune(c, out, t + 1.6, 0.16);
    applause(c, out, t + 0.3, 5, 0.5);
    cheer(c, out, t + 0.3, 4.5, 0.4);
  });

/** Ominous opening when the host starts the game. */
export const huntBegins = () =>
  sequence((c, out, t) => {
    whoop(c, out, t, 2, 0.22);
    impact(c, out, t + 1.3, 1);
    braam(c, out, t + 1.3, 5, 0.5);
  });

/** Phone: short alarm when you've been struck. */
export const struckAlarm = () =>
  sequence((c, out, t) => {
    const s = alertTone(c, out, t, 3, 0.45);
    policeSiren(c, out, s, 3, 0.6, 0.3);
    impact(c, out, s + 3, 0.9);
  });

/** Phone: flatline when you fall. */
export const fallenAlarm = () =>
  sequence((c, out, t) => {
    const a = alertTone(c, out, t, 3, 0.45);
    ambulanceSiren(c, out, a, 3, 0.6);
    const s = ecg(c, out, a + 3, [0.5, 0.65, 0.9], 2, 0.25);
    impact(c, out, s, 1);
    bell(c, out, s + 0.1, 0.35);
  });

/** A single cannon boom (tutorial). */
export const cannon = (delay = 0, volume = 1) => sequence((c, out, t) => boom(c, out, t + delay, volume));

/** True once the browser has allowed audio (after the first tap/click). */
const running = () => ctx && ctx.state === 'running';
/** True once sound is unlocked; browsers need one tap/click/key first. */
export const audioRunning = () => Boolean(running());

/* ---------------- narrator voice chain ---------------- */

function impulse(c, seconds, decay) {
  const len = Math.floor(c.sampleRate * seconds);
  const buf = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}
/** Where narration audio goes: warm EQ plus a dark, cavernous reverb. Not affected by mute. */
export function voiceBus() {
  const c = audioCtx();
  if (!c) return null;
  if (!voiceIn) {
    voiceIn = c.createGain();
    voiceIn.gain.value = curve(volumes.voice);
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 70;
    const warmth = c.createBiquadFilter();
    warmth.type = 'lowshelf';
    warmth.frequency.value = 220;
    warmth.gain.value = 4;
    const dry = c.createGain();
    dry.gain.value = 0.95;
    const pre = c.createDelay();
    pre.delayTime.value = 0.035;
    const verb = c.createConvolver();
    verb.buffer = impulse(c, 3, 2.6);
    const dark = c.createBiquadFilter();
    dark.type = 'lowpass';
    dark.frequency.value = 2600;
    const wet = c.createGain();
    wet.gain.value = 0.35;
    voiceIn.connect(hp).connect(warmth);
    warmth.connect(dry).connect(c.destination);
    warmth.connect(pre).connect(verb).connect(dark).connect(wet).connect(c.destination);
  }
  return voiceIn;
}

/* ---------------- music loops ---------------- */

/**
 * Runs a step sequencer. build(c, bus) returns { step, play(t, n), sources? }.
 * Returns { stop(), setVolume(v) }.
 */
function loop(build, volume = 1) {
  const c = audioCtx();
  if (!c) return { stop() {}, setVolume() {} };
  const bus = c.createGain();
  bus.gain.setValueAtTime(0.0001, c.currentTime);
  bus.gain.exponentialRampToValueAtTime(volume, c.currentTime + 2.5);
  bus.connect(musicBus);
  const { step, play, sources = [] } = build(c, bus);
  let next = c.currentTime + 0.1;
  let n = 0;
  const tick = () => {
    while (next < c.currentTime + 1.2) {
      play(next, n++);
      next += step;
    }
  };
  tick();
  const timer = setInterval(tick, 200);
  return {
    stop() {
      clearInterval(timer);
      bus.gain.cancelScheduledValues(c.currentTime);
      bus.gain.setTargetAtTime(0, c.currentTime, 0.35);
      setTimeout(() => {
        sources.forEach((s) => {
          try {
            s.stop();
          } catch {
            /* already stopped */
          }
        });
        bus.disconnect();
      }, 2500);
    },
    setVolume(v) {
      bus.gain.cancelScheduledValues(c.currentTime);
      bus.gain.setTargetAtTime(Math.max(v, 0.0001), c.currentTime, 0.3);
    },
  };
}

function echo(c, out, time = 0.36, feedback = 0.42, tone = 2200) {
  const input = c.createGain();
  const d = c.createDelay(2);
  d.delayTime.value = time;
  const fb = c.createGain();
  fb.gain.value = feedback;
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = tone;
  input.connect(out);
  input.connect(d).connect(lp).connect(fb).connect(d);
  lp.connect(out);
  return input;
}

function thump(c, out, t, vol) {
  const o = osc(c, 'sine', 90, t, t + 0.35, env(c, out, t, { attack: 0.004, peak: vol, release: 0.3 }));
  o.frequency.exponentialRampToValueAtTime(40, t + 0.25);
}
function hat(c, out, t, vol) {
  const hp = c.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 7000;
  hp.connect(env(c, out, t, { attack: 0.001, peak: vol, release: 0.05 }));
  noiseSrc(c, t, 0.08, hp);
}
function pluck(c, out, t, freq, vol, type = 'sawtooth', decay = 0.25, cutoff = 900) {
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(cutoff * 2.5, t);
  lp.frequency.exponentialRampToValueAtTime(cutoff * 0.4, t + decay);
  lp.connect(env(c, out, t, { attack: 0.004, peak: vol, release: decay }));
  osc(c, type, freq, t, t + decay + 0.05, lp);
}
function pad(c, out, t, freqs, dur, vol, cutoff = 900) {
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = cutoff;
  lp.connect(env(c, out, t, { attack: dur * 0.3, peak: vol, hold: dur * 0.4, release: dur * 0.4 }));
  freqs.forEach((f) =>
    [-8, 8].forEach((cents) => {
      osc(c, 'sawtooth', f, t, t + dur + 0.1, lp).detune.value = cents;
    }),
  );
}
function ping(c, out, t, freq = 1568, vol = 0.07) {
  osc(c, 'sine', freq, t, t + 1.3, env(c, out, t, { attack: 0.003, peak: vol, release: 1.2 }));
}

const N = { A2: 110, C3: 130.8, D3: 146.8, E3: 164.8, F3: 174.6, G3: 196, A3: 220, Bb3: 233.1, C4: 261.6, D4: 293.7, E4: 329.6, F4: 349.2, G4: 392, A4: 440 };

/** Lobby: cool spy-thriller groove (pulsing bass, ticking hats, echoing arpeggio, sonar). */
export const lobbyLoop = () =>
  loop((c, bus) => {
    const space = echo(c, bus, 0.47, 0.45);
    const prog = [
      { bass: 55, notes: [N.A3, N.C4, N.E4] },
      { bass: 43.65, notes: [N.F3, N.A3, N.C4] },
      { bass: 65.4, notes: [N.C4, N.E4, N.G4] },
      { bass: 41.2, notes: [N.E3, N.G3, N.Bb3 * 1.0595] },
    ];
    const step = 60 / 100 / 4;
    return {
      step,
      play(t, n) {
        const s = n % 16;
        const bar = Math.floor(n / 16);
        const ch = prog[bar % prog.length];
        if (s === 0 || s === 8) thump(c, bus, t, 0.45);
        if ([0, 3, 6, 8, 11, 14].includes(s)) pluck(c, bus, t, ch.bass * 2, 0.22, 'sawtooth', 0.22, 500);
        if (s % 2 === 0) hat(c, bus, t, s % 4 === 2 ? 0.05 : 0.022);
        if (s % 2 === 1 && bar >= 1) pluck(c, space, t, ch.notes[(s >> 1) % 3] * 2, 0.07, 'square', 0.18, 1800);
        if (s === 0) pad(c, bus, t, ch.notes, 16 * step, 0.035, 1000);
        if (s === 0 && bar % 4 === 3) ping(c, space, t + 8 * step, 1975, 0.05);
      },
    };
  }, 1.1);

/** In-game tension bed: clock tick-tock, slow heartbeat, dark drone, sonar. */
export const arenaLoop = () =>
  loop((c, bus) => {
    const space = echo(c, bus, 0.7, 0.4, 1600);
    const step = 60 / 84 / 2;
    return {
      step,
      play(t, n) {
        const s = n % 16;
        if (s % 2 === 0) {
          osc(c, 'sine', s % 4 === 0 ? 2100 : 1600, t, t + 0.05, env(c, bus, t, { attack: 0.001, peak: 0.05, release: 0.04 }));
          hat(c, bus, t, 0.02);
        }
        if (s === 0 || s === 1) thump(c, bus, t + (s ? 0.05 : 0), s ? 0.22 : 0.32);
        if (n % 32 === 0) drone(c, bus, t, 32 * step + 2, 0.07);
        if (s === 0 && n % 64 === 48) ping(c, space, t, 1175, 0.05);
      },
    };
  }, 0.7);

/** Story slideshow: slow, cinematic minor progression with an echoing pluck arpeggio. */
export const storyLoop = () =>
  loop((c, bus) => {
    const space = echo(c, bus, 0.62, 0.38, 2000);
    const prog = [
      [N.D3, N.F3, N.A3],
      [N.Bb3 / 2, N.D3, N.F3],
      [N.F3, N.A3, N.C4],
      [N.C3, N.E3, N.G3],
    ];
    const step = 60 / 72 / 2;
    const pattern = [0, 1, 2, 1, 0, 2, 1, 2];
    return {
      step,
      play(t, n) {
        const s = n % 8;
        const ch = prog[Math.floor(n / 8) % prog.length];
        if (s === 0) pad(c, bus, t, ch, 8 * step, 0.03, 800);
        pluck(c, space, t, ch[pattern[s]] * 2, 0.04, 'triangle', 0.6, 1400);
        if (s === 0 || s === 4) thump(c, bus, t, 0.18);
      },
    };
  }, 0.55);

/** Home screen: rain against the windows and a low building hum. */
export const homeAmbience = () =>
  loop((c, bus) => {
    const rain = c.createBufferSource();
    rain.buffer = noise(c, 4);
    rain.loop = true;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2500;
    bp.Q.value = 0.6;
    const rg = c.createGain();
    rg.gain.value = 0.05;
    rain.connect(bp).connect(rg).connect(bus);
    rain.start();
    const hum = c.createOscillator();
    hum.frequency.value = 50;
    const hg = c.createGain();
    hg.gain.value = 0.03;
    hum.connect(hg).connect(bus);
    hum.start();
    return {
      step: 1,
      sources: [rain, hum],
      play(t, n) {
        if (n % 9 === 4) ping(c, bus, t, 2637, 0.012); // a drip somewhere
      },
    };
  }, 1);

/* ---------------- sound effects ---------------- */

/** Soft UI click. */
export function uiClick() {
  if (!running()) return;
  sequence((c, out, t) => {
    osc(c, 'sine', 2200, t, t + 0.04, env(c, out, t, { attack: 0.001, peak: 0.05, release: 0.03 }));
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 4000;
    hp.connect(env(c, out, t, { attack: 0.001, peak: 0.05, release: 0.02 }));
    noiseSrc(c, t, 0.03, hp);
  });
}

function whooshAt(c, out, t, dur = 0.7, vol = 0.25) {
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 1.2;
  bp.frequency.setValueAtTime(300, t);
  bp.frequency.exponentialRampToValueAtTime(3200, t + dur * 0.55);
  bp.frequency.exponentialRampToValueAtTime(700, t + dur);
  bp.connect(env(c, out, t, { attack: dur * 0.5, peak: vol, release: dur * 0.5 }));
  noiseSrc(c, t, dur + 0.1, bp);
}
export const whoosh = (vol = 0.25) => sequence((c, out, t) => whooshAt(c, out, t, 0.7, vol));

function shutterAt(c, out, t) {
  [0, 0.085].forEach((d, i) => {
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1800;
    hp.connect(env(c, out, t + d, { attack: 0.001, peak: i ? 0.25 : 0.35, release: 0.05 }));
    noiseSrc(c, t + d, 0.08, hp);
  });
  osc(c, 'sine', 140, t, t + 0.1, env(c, out, t, { attack: 0.002, peak: 0.25, release: 0.08 }));
}
/** Camera shutter. */
export const shutter = () => sequence((c, out, t) => shutterAt(c, out, t));

/** Opening a secret mission: whoosh plus a shimmering two-note sting. */
export const missionReveal = () =>
  sequence((c, out, t) => {
    whooshAt(c, out, t, 0.5, 0.18);
    const space = echo(c, out, 0.25, 0.35, 3000);
    bell(c, space, t + 0.35, 0.12, 659.3);
    bell(c, space, t + 0.55, 0.1, 698.5);
    osc(c, 'sine', 82.4, t + 0.35, t + 1.6, env(c, out, t + 0.35, { attack: 0.02, peak: 0.25, release: 1.2 }));
  });

/** One beep per second while "Mission done" is held; pitch climbs with each second. */
export const holdTick = (n) =>
  sequence((c, out, t) => {
    const f = 523.3 * Math.pow(2, n / 5);
    osc(c, 'square', f, t, t + 0.09, env(c, out, t, { attack: 0.002, peak: 0.07, release: 0.08 }));
  });

/** Frozen: an icy shimmer falling in pitch over a cold whoosh. */
export const freezeSound = () =>
  sequence((c, out, t) => {
    whooshAt(c, out, t, 1.2, 0.25);
    [2093, 1760, 1568, 1319, 1047].forEach((f, i) => bell(c, out, t + 0.1 + i * 0.12, 0.09, f));
    impact(c, out, t + 0.75, 0.5);
  });

/** A strike is contested, or ruled on: two gavel knocks. */
export const gavel = () =>
  sequence((c, out, t) => {
    impact(c, out, t, 0.7);
    impact(c, out, t + 0.28, 0.9);
  });

/** Strike sent to the big screen: rising digital chirps and a confirmation thud. */
export const strikeSent = () =>
  sequence((c, out, t) => {
    [880, 1175, 1568].forEach((f, i) => osc(c, 'square', f, t + i * 0.09, t + i * 0.09 + 0.08, env(c, out, t + i * 0.09, { attack: 0.002, peak: 0.06, release: 0.07 })));
    impact(c, out, t + 0.32, 0.5);
  });

/** Lobby: someone joined. Scanner sweep, two-tone confirm, low thud. */
export const playerJoined = () =>
  sequence((c, out, t) => {
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 6;
    bp.frequency.setValueAtTime(400, t);
    bp.frequency.exponentialRampToValueAtTime(3000, t + 0.45);
    bp.connect(env(c, out, t, { attack: 0.05, peak: 0.12, hold: 0.3, release: 0.1 }));
    osc(c, 'sawtooth', 220, t, t + 0.5, bp);
    osc(c, 'sine', 1318.5, t + 0.5, t + 0.62, env(c, out, t + 0.5, { attack: 0.003, peak: 0.08, release: 0.1 }));
    osc(c, 'sine', 1975.5, t + 0.64, t + 0.85, env(c, out, t + 0.64, { attack: 0.003, peak: 0.08, release: 0.2 }));
    thump(c, out, t + 0.5, 0.6);
  });

/** Joined successfully (on the player's phone). */
export const joinConfirmed = () =>
  sequence((c, out, t) => {
    [659.3, 987.8, 1318.5].forEach((f, i) => osc(c, 'triangle', f, t + i * 0.1, t + i * 0.1 + 0.3, env(c, out, t + i * 0.1, { attack: 0.005, peak: 0.12, release: 0.28 })));
    thump(c, out, t, 0.5);
  });

/** Something went wrong. */
export const deny = () =>
  sequence((c, out, t) => {
    [220, 174.6].forEach((f, i) => osc(c, 'square', f, t + i * 0.14, t + i * 0.14 + 0.12, env(c, out, t + i * 0.14, { attack: 0.003, peak: 0.07, release: 0.1 })));
  });

/** Phone: the hunt has begun. */
export const phoneHuntBegins = () =>
  sequence((c, out, t) => {
    whoop(c, out, t, 1, 0.2);
    impact(c, out, t + 0.6, 0.7);
  });

/** Distant thunder outside (only if audio is already unlocked). */
export function thunder(vol = 0.5) {
  if (!running()) return;
  sequence((c, out, t) => {
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(700, t);
    lp.frequency.exponentialRampToValueAtTime(90, t + 3.5);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.08);
    for (let x = t + 0.3; x < t + 3; x += 0.25 + Math.random() * 0.3) g.gain.exponentialRampToValueAtTime(vol * (0.3 + Math.random() * 0.7), x);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 4);
    lp.connect(g).connect(out);
    noiseSrc(c, t, 4.2, lp, 1.2);
  });
}

/** Typewriter key (quiet). */
export function typeTick() {
  if (!running()) return;
  sequence((c, out, t) => {
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2500 + Math.random() * 1500;
    bp.Q.value = 3;
    bp.connect(env(c, out, t, { attack: 0.001, peak: 0.08, release: 0.025 }));
    noiseSrc(c, t, 0.04, bp);
  });
}

/** Tutorial scene change: whoosh and a soft low hit. */
export const sceneChange = () =>
  sequence((c, out, t) => {
    whooshAt(c, out, t, 0.6, 0.2);
    boom(c, out, t + 0.45, 0.45);
  });

/** Story slideshow: sound for each slide as it appears. */
export const storySfx = (kind) =>
  sequence((c, out, t) => {
    whooshAt(c, out, t, 0.6, 0.18);
    if (kind === 'strike') {
      shutterAt(c, out, t + 0.45);
      impact(c, out, t + 0.6, 0.5);
    } else if (kind === 'death') {
      boom(c, out, t + 0.4, 0.8);
      bell(c, out, t + 0.5, 0.25, 87.3);
    } else if (kind === 'victor') {
      impact(c, out, t + 0.4, 0.8);
      brass(c, out, t + 0.5, [261.6, 329.6, 392, 523.3], 2.2, 0.12);
    } else if (kind === 'awards' || kind === 'intro') {
      braam(c, out, t + 0.3, 3, 0.25);
    } else {
      osc(c, 'sine', 65.4, t + 0.3, t + 1.5, env(c, out, t + 0.3, { attack: 0.05, peak: 0.25, release: 1 }));
    }
  });

/** Play a soft click for every button press anywhere in the app. */
export function installUiSounds() {
  document.addEventListener(
    'click',
    (e) => {
      if (e.target.closest?.('button, a.btn')) uiClick();
    },
    true,
  );
}
