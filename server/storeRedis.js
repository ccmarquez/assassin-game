// Upstash Redis backend (HTTP, so it works from serverless functions).
//   assassin:game:<CODE>  hash { v, data }    one game; v goes up on every save
//   assassin:games        sorted set          game codes by creation time
//   assassin:tasks        hash { v, data }    the task pool { tasks, seedVersion }
//   assassin:img:<name>   string (base64)     a photo, served by /api/photos/<name>
//   assassin:tts:<key>    string (base64)     cached narrator audio
import { Redis } from '@upstash/redis';
import { redis as cfg } from './config.js';
import { SEED_VERSION } from './defaultTasks.js';
import { Conflict, freshTasks, upgradeTasks } from './storeCommon.js';

const r = new Redis({ url: cfg.url, token: cfg.token, automaticDeserialization: false });

const GAMES = 'assassin:games';
const TASKS = 'assassin:tasks';
const gameKey = (code) => `assassin:game:${code}`;
const imgKey = (name) => `assassin:img:${name}`;
const ttsKey = (key) => `assassin:tts:${key}`;
const TTS_TTL = 60 * 60 * 24 * 90;

// Compare-and-set: writes only if the stored version is still the one that was read
// (ARGV[1] '' = must not exist yet). Returns 1 on success, 0 if someone saved in between.
const CAS = `
local cur = redis.call('HGET', KEYS[1], 'v')
if ARGV[1] == '' then
  if cur then return 0 end
elseif cur ~= ARGV[1] then
  return 0
end
redis.call('HSET', KEYS[1], 'v', ARGV[3], 'data', ARGV[2])
if KEYS[2] and ARGV[4] then redis.call('ZADD', KEYS[2], ARGV[4], ARGV[5]) end
return 1`;

async function cas(keys, expected, data, next, extra = []) {
  const ok = await r.eval(CAS, keys, [expected == null ? '' : String(expected), JSON.stringify(data), String(next), ...extra]);
  if (Number(ok) !== 1) throw new Conflict();
}

async function readDoc(key) {
  // Raw replies (automaticDeserialization off) are an array; deserialized ones an object.
  const [v, data] = await r.hmget(key, 'v', 'data').then((x) => (!x ? [null, null] : Array.isArray(x) ? x : [x.v, x.data]));
  return v == null || data == null ? null : { version: Number(v), data: JSON.parse(data) };
}

export async function loadGame(code) {
  const doc = await readDoc(gameKey(code));
  return doc ? { game: doc.data, version: doc.version } : null;
}

export async function gameVersion(code) {
  const v = await r.hget(gameKey(code), 'v');
  return v == null ? null : Number(v);
}

/** version null inserts a new game. */
export async function saveGame(game, version) {
  if (version == null) await cas([gameKey(game.code), GAMES], null, game, 0, [String(game.createdAt), game.code]);
  else await cas([gameKey(game.code)], version, game, version + 1);
}

export async function listGames() {
  const codes = await r.zrange(GAMES, 0, 199, { rev: true });
  if (!codes.length) return [];
  const p = r.pipeline();
  for (const code of codes) p.hget(gameKey(code), 'data');
  return (await p.exec()).filter(Boolean).map((d) => JSON.parse(d));
}

export async function removeGame(code) {
  await r.del(gameKey(code));
  await r.zrem(GAMES, code);
}

/** The task pool, created from the built-in packs on first use and upgraded when new packs ship. */
export async function loadTasks() {
  for (let attempt = 0; attempt < 5; attempt++) {
    const doc = await readDoc(TASKS);
    try {
      if (!doc) {
        const fresh = freshTasks();
        await cas([TASKS], null, fresh, 0);
        return { tasks: fresh.tasks, version: 0 };
      }
      const pool = { tasks: doc.data.tasks || [], seedVersion: doc.data.seedVersion || 1 };
      if (!upgradeTasks(pool)) return { tasks: pool.tasks, version: doc.version };
      await cas([TASKS], doc.version, pool, doc.version + 1);
      return { tasks: pool.tasks, version: doc.version + 1 };
    } catch (e) {
      if (!(e instanceof Conflict)) throw e;
    }
  }
  throw new Error('The task pool is busy, try again.');
}

export async function saveTasks(tasks, version) {
  await cas([TASKS], version, { tasks, seedVersion: SEED_VERSION }, version + 1);
}

export async function putImage(name, buf) {
  await r.set(imgKey(name), buf.toString('base64'));
  return `/api/photos/${name}`;
}

export async function getImage(name) {
  const b64 = await r.get(imgKey(name));
  return b64 ? Buffer.from(b64, 'base64') : null;
}

export async function removeImage(url) {
  const m = /^\/api\/photos\/([\w.-]+)$/.exec(String(url || ''));
  if (m) await r.del(imgKey(m[1]));
}

export async function getAudio(key) {
  const b64 = await r.get(ttsKey(key));
  return b64 ? Buffer.from(b64, 'base64') : null;
}

export async function putAudio(key, buf) {
  await r.set(ttsKey(key), buf.toString('base64'), { ex: TTS_TTL });
}
