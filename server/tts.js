// Optional human-like narrator via an AI text-to-speech service.
//   ELEVENLABS_API_KEY  -> ElevenLabs (most human). ELEVENLABS_VOICE_ID overrides the voice
//                          (default: "George", a British storytelling voice).
//   OPENAI_API_KEY      -> OpenAI gpt-4o-mini-tts, "fable" voice, steered to a cheeky British game-show host.
// Without a key the browser's own voice is used instead. Generated audio is cached
// in DATA_DIR/tts so each line is only paid for once.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA_DIR = path.resolve(process.env.DATA_DIR || 'data');
const CACHE_DIR = path.join(DATA_DIR, 'tts');
fs.mkdirSync(CACHE_DIR, { recursive: true });

const ELEVEN_KEY = process.env.ELEVENLABS_API_KEY;
const ELEVEN_VOICE = process.env.ELEVENLABS_VOICE_ID || 'JBFqnCBsd6RMkjVDRZzb';
const OPENAI_KEY = process.env.OPENAI_API_KEY;

export const provider = ELEVEN_KEY ? 'elevenlabs' : OPENAI_KEY ? 'openai' : null;

const STYLE =
  'Voice: a cheeky, quick-witted British game-show host with a dark sense of humour, roasting the players at a party game. ' +
  'Tone: playful, theatrical and mock-dramatic, with great comic timing; deadpan on the jokes, big energy on the announcements. ' +
  'Pacing: lively and quick, short pauses only before punchlines.';

const pending = new Map();

function fail(status, message) {
  const e = new Error(message);
  e.status = status;
  throw e;
}

async function generate(text) {
  if (provider === 'elevenlabs') {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${ELEVEN_VOICE}?output_format=mp3_44100_128`, {
      method: 'POST',
      headers: { 'xi-api-key': ELEVEN_KEY, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({
        text,
        model_id: 'eleven_multilingual_v2',
        voice_settings: { stability: 0.35, similarity_boost: 0.8, style: 0.55, use_speaker_boost: true, speed: 1.1 },
      }),
    });
    if (!res.ok) fail(502, `ElevenLabs error ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
  if (provider === 'openai') {
    const res = await fetch('https://api.openai.com/v1/audio/speech', {
      method: 'POST',
      headers: { Authorization: `Bearer ${OPENAI_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-4o-mini-tts', voice: 'fable', input: text, instructions: STYLE, response_format: 'mp3' }),
    });
    if (!res.ok) fail(502, `OpenAI error ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }
  fail(404, 'AI narrator is not configured.');
}

/** Returns the path of an mp3 for this text, generating and caching it if needed. */
export async function speak(text) {
  if (!provider) fail(404, 'AI narrator is not configured.');
  const hash = crypto.createHash('sha256').update(`v5-host:${provider}:${ELEVEN_VOICE}:${text}`).digest('hex').slice(0, 32);
  const file = path.join(CACHE_DIR, `${hash}.mp3`);
  if (fs.existsSync(file)) return file;
  if (!pending.has(hash)) {
    pending.set(
      hash,
      generate(text)
        .then((buf) => fs.promises.writeFile(file, buf))
        .finally(() => pending.delete(hash)),
    );
  }
  await pending.get(hash);
  return file;
}
