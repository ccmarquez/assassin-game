import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { SEED_VERSION, TASK_PACKS } from './defaultTasks.js';

const DATA_DIR = path.resolve(process.env.DATA_DIR || 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const newId = (bytes = 6) => crypto.randomBytes(bytes).toString('hex');

/** Append tasks ('normal' or 'hard') to the pool, skipping case-insensitive duplicates. Returns how many were added. */
export function addTasks(db, texts, level = 'normal') {
  const seen = new Set(db.tasks.map((t) => t.text.toLowerCase()));
  let added = 0;
  for (const text of texts) {
    if (seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    db.tasks.push({ id: newId(), text, level });
    added++;
  }
  return added;
}

function load() {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch {
    const fresh = { tasks: [], games: {}, seedVersion: SEED_VERSION };
    for (const pack of TASK_PACKS) addTasks(fresh, pack.tasks, pack.level);
    return fresh;
  }
  const loaded = { tasks: parsed.tasks || [], games: parsed.games || {}, seedVersion: parsed.seedVersion || 1 };
  // Apply any built-in task packs released since this database was created.
  for (const pack of TASK_PACKS) {
    if (pack.version <= loaded.seedVersion) continue;
    const retired = new Set((pack.retire || []).map((t) => t.toLowerCase()));
    loaded.tasks = loaded.tasks.filter((t) => !retired.has(t.text.toLowerCase()));
    addTasks(loaded, pack.tasks, pack.level);
  }
  if (loaded.seedVersion !== SEED_VERSION) {
    loaded.seedVersion = SEED_VERSION;
    fs.writeFileSync(DB_FILE, JSON.stringify(loaded));
  }
  return loaded;
}

export const db = load();

let saveTimer = null;
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE);
  }, 150);
}

const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

/** Persist a base64 data-URL image and return its public URL. */
export function saveImage(dataUrl, prefix) {
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) {
    const e = new Error('A photo is required.');
    e.status = 400;
    throw e;
  }
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_IMAGE_BYTES) {
    const e = new Error('Photo is too large.');
    e.status = 413;
    throw e;
  }
  const ext = m[1] === 'jpg' ? 'jpeg' : m[1];
  const name = `${prefix}-${newId(8)}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return `/uploads/${name}`;
}

export function deleteImage(url) {
  if (!url?.startsWith('/uploads/')) return;
  const file = path.join(UPLOAD_DIR, path.basename(url));
  fs.rm(file, { force: true }, () => {});
}
