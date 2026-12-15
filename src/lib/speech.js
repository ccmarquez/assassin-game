// The narrator: a cheeky, darkly funny British game-show host.
// 1. If the server has an AI voice configured (ElevenLabs/OpenAI), play that through a
//    dark reverb.
// 2. Otherwise use the most human-sounding British voice this browser has, spoken slowly
//    phrase by phrase with dramatic pauses.
import { audioCtx, voiceBus, voiceLevel } from './audio.js';

let aiVoice = null; // null = unknown yet
const infoReady = fetch('/api/info')
  .then((r) => r.json())
  .then((i) => {
    aiVoice = i.tts || false;
  })
  .catch(() => {
    aiVoice = false;
  });

export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

/* ---------------- browser voice ---------------- */

// Most human-like first. "Natural" (Edge) and "Premium"/"Enhanced" (Apple) voices are
// neural voices that sound far less robotic than the defaults.
const PREFERRED = [
  /Microsoft (Ryan|Thomas|Oliver|Alfie|Elliot|Ethan|Noah).*Natural.*United Kingdom/i,
  /Microsoft .*Natural.*United Kingdom/i,
  /^(Daniel|Oliver|Arthur|Jamie) \((Premium|Enhanced)\)/i,
  /Google UK English Male/i,
  /^Arthur/i,
  /^Daniel/i,
  /^Oliver/i,
  /Microsoft (George|Ryan)/i,
];
let chosen;

function pickVoice() {
  if (chosen !== undefined) return chosen;
  const voices = window.speechSynthesis?.getVoices() || [];
  if (!voices.length) return null; // voices load asynchronously; try again next time
  const gb = voices.filter((v) => /en[-_]GB/i.test(v.lang));
  chosen =
    PREFERRED.map((re) => voices.find((v) => re.test(v.name) && /en[-_]GB/i.test(v.lang)) || voices.find((v) => re.test(v.name))).find(Boolean) ||
    gb.find((v) => /male/i.test(v.name)) ||
    gb[0] ||
    voices.find((v) => v.lang?.toLowerCase().startsWith('en')) ||
    null;
  return chosen;
}
if (canSpeak()) window.speechSynthesis.addEventListener?.('voiceschanged', () => (chosen = undefined));

const isNeural = (v) => !!v && /Natural|Premium|Enhanced|Online/i.test(v.name);

/** Which voice the narrator will use, for display in admin. */
export async function narratorInfo() {
  await infoReady;
  if (aiVoice) return { kind: 'ai', label: aiVoice === 'elevenlabs' ? 'AI narrator (ElevenLabs)' : 'AI narrator (OpenAI)' };
  const v = pickVoice();
  return { kind: 'browser', label: v ? `${v.name} (${v.lang})` : 'Default browser voice', neural: isNeural(v), british: !!v && /en[-_]GB/i.test(v.lang) };
}

/** Split into phrases, each with the pause that should follow it. */
function phrases(text) {
  const parts = text.match(/[^,;:.!?…—]+(?:\.\.\.|…|[,;:.!?—])*/g) || [text];
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => ({
      text: p,
      pause: /(\.\.\.|…)$/.test(p) ? 300 : /[.!?]$/.test(p) ? 190 : /—$/.test(p) ? 160 : /[,;:]$/.test(p) ? 80 : 0,
    }));
}

// Overall narration speed: every line is spoken this much faster than its base rate.
const SPEED = 1.3;
const AI_SPEED = 1.0;

function browserSpeak(text, { rate = 0.84, pitch = 0.85 } = {}, onEnd) {
  if (!canSpeak()) {
    const t = setTimeout(onEnd, 1500 + text.length * 70);
    return () => clearTimeout(t);
  }
  const voice = pickVoice();
  const neural = isNeural(voice);
  // Neural voices sound unnatural when pitch-shifted hard, so soften the shift for them.
  const p = neural ? 1 - (1 - pitch) * 0.35 : pitch;
  const r = Math.min(1.8, rate * SPEED + (neural ? 0.05 : 0));
  const queue = phrases(text);
  let stopped = false;
  let timer;
  const next = (i) => {
    if (stopped) return;
    if (i >= queue.length) return onEnd();
    const u = new SpeechSynthesisUtterance(queue[i].text);
    if (voice) u.voice = voice;
    u.lang = voice?.lang || 'en-GB';
    u.rate = r;
    u.pitch = p;
    u.volume = voiceLevel();
    u.onend = () => {
      timer = setTimeout(() => next(i + 1), queue[i].pause);
    };
    u.onerror = u.onend;
    window.speechSynthesis.speak(u);
  };
  next(0);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/* ---------------- AI voice ---------------- */

const buffers = new Map();
function aiBuffer(text) {
  if (!buffers.has(text)) {
    buffers.set(
      text,
      fetch(`/api/tts?text=${encodeURIComponent(text)}`)
        .then((r) => {
          if (!r.ok) throw new Error('tts unavailable');
          return r.arrayBuffer();
        })
        .then((b) => audioCtx().decodeAudioData(b))
        .catch((e) => {
          buffers.delete(text);
          throw e;
        }),
    );
  }
  return buffers.get(text);
}

/** Warm the AI voice cache for lines that are about to be spoken. */
export function preloadSpeech(texts) {
  infoReady.then(() => {
    if (aiVoice) texts.forEach((t) => aiBuffer(t).catch(() => {}));
  });
}

/* ---------------- public API ---------------- */

const active = new Set();

/**
 * Speak text in the narrator voice. Calls onEnd once when finished.
 * Returns a cancel function that stops this line immediately.
 */
export function speak(text, opts = {}) {
  let done = false;
  let stop = () => {};
  let fallback;
  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(fallback);
    active.delete(cancel);
    opts.onEnd?.();
  };
  // Safety net in case an engine never reports the end.
  fallback = setTimeout(finish, 6000 + text.length * 120);

  const viaBrowser = () => {
    if (!done) stop = browserSpeak(text, opts, finish);
  };
  infoReady.then(() => {
    if (done) return;
    if (!aiVoice) return viaBrowser();
    aiBuffer(text)
      .then((buf) => {
        if (done) return;
        const c = audioCtx();
        const src = c.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = AI_SPEED; // a touch faster than the provider's own top speed
        src.connect(voiceBus());
        src.onended = finish;
        src.start();
        stop = () => {
          try {
            src.stop();
          } catch {
            /* already stopped */
          }
        };
        clearTimeout(fallback);
        fallback = setTimeout(finish, (buf.duration / AI_SPEED) * 1000 + 2000);
      })
      .catch(viaBrowser);
  });

  function cancel() {
    done = true;
    clearTimeout(fallback);
    active.delete(cancel);
    stop();
    if (canSpeak()) window.speechSynthesis.cancel();
  }
  active.add(cancel);
  return cancel;
}

/** Stop all narration. */
export function stopSpeech() {
  [...active].forEach((c) => c());
  if (canSpeak()) window.speechSynthesis.cancel();
}
