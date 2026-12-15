// Local backend: everything in DATA_DIR (db.json, uploads/, tts/). One process only.
import fs from 'node:fs';
import path from 'node:path';
import { Conflict, freshTasks, upgradeTasks } from './storeCommon.js';

const DATA_DIR = path.resolve(process.env.DATA_DIR || 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const TTS_DIR = path.join(DATA_DIR, 'tts');
const DB_FILE = path.join(DATA_DIR, 'db.json');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(TTS_DIR, { recursive: true });

function load() {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch {
    return { ...freshTasks(), games: {} };
  }
  const loaded = { tasks: parsed.tasks || [], games: parsed.games || {}, seedVersion: parsed.seedVersion || 1 };
  if (upgradeTasks(loaded)) fs.writeFileSync(DB_FILE, JSON.stringify(loaded));
  return loaded;
}

const db = load();
const versions = new Map();
let tasksVersion = 0;

let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE);
  }, 150);
}

export async function loadGame(code) {
  const game = db.games[code];
  return game ? { game: structuredClone(game), version: versions.get(code) || 0 } : null;
}

export async function gameVersion(code) {
  return db.games[code] ? versions.get(code) || 0 : null;
}

/** version null inserts a new game. */
export async function saveGame(game, version) {
  const exists = Boolean(db.games[game.code]);
  if (version == null ? exists : !exists || (versions.get(game.code) || 0) !== version) throw new Conflict();
  db.games[game.code] = game;
  versions.set(game.code, version == null ? 0 : version + 1);
  persist();
}

export async function listGames() {
  return Object.values(db.games).sort((a, b) => b.createdAt - a.createdAt);
}

export async function removeGame(code) {
  delete db.games[code];
  versions.delete(code);
  persist();
}

export async function loadTasks() {
  return { tasks: db.tasks.map((t) => ({ ...t })), version: tasksVersion };
}

export async function saveTasks(tasks, version) {
  if (version !== tasksVersion) throw new Conflict();
  db.tasks = tasks;
  tasksVersion++;
  persist();
}

export async function putImage(name, buf) {
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return `/uploads/${name}`;
}

export async function removeImage(url) {
  if (!url?.startsWith('/uploads/')) return;
  await fs.promises.rm(path.join(UPLOAD_DIR, path.basename(url)), { force: true });
}

export async function getAudio(key) {
  return fs.promises.readFile(path.join(TTS_DIR, `${key}.mp3`)).catch(() => null);
}

export async function putAudio(key, buf) {
  await fs.promises.writeFile(path.join(TTS_DIR, `${key}.mp3`), buf);
}
