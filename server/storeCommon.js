import { SEED_VERSION, TASK_PACKS } from './defaultTasks.js';
import { newId } from './ids.js';

/** Thrown when a save loses a race with another save; the caller reloads and tries again. */
export class Conflict extends Error {}

function fail(status, message) {
  const e = new Error(message);
  e.status = status;
  throw e;
}

/** Append tasks ('normal' or 'hard') to the pool, skipping case-insensitive duplicates. Returns how many were added. */
export function addTasks(doc, texts, level = 'normal') {
  const seen = new Set(doc.tasks.map((t) => t.text.toLowerCase()));
  let added = 0;
  for (const text of texts) {
    if (seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    doc.tasks.push({ id: newId(), text, level });
    added++;
  }
  return added;
}

export function freshTasks() {
  const doc = { tasks: [], seedVersion: SEED_VERSION };
  for (const pack of TASK_PACKS) addTasks(doc, pack.tasks, pack.level);
  return doc;
}

/** Applies built-in task packs released since this pool was created. Returns true if anything changed. */
export function upgradeTasks(doc) {
  if ((doc.seedVersion || 1) >= SEED_VERSION) return false;
  for (const pack of TASK_PACKS) {
    if (pack.version <= (doc.seedVersion || 1)) continue;
    const retired = new Set((pack.retire || []).map((t) => t.toLowerCase()));
    doc.tasks = doc.tasks.filter((t) => !retired.has(t.text.toLowerCase()));
    addTasks(doc, pack.tasks, pack.level);
  }
  doc.seedVersion = SEED_VERSION;
  return true;
}

const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

/** Validates a base64 data-URL photo. Returns { buf, ext, contentType }. */
export function decodeImage(dataUrl) {
  const m = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) fail(400, 'A photo is required.');
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > MAX_IMAGE_BYTES) fail(413, 'Photo is too large.');
  const ext = m[1] === 'jpg' ? 'jpeg' : m[1];
  return { buf, ext, contentType: `image/${ext}` };
}
