import { useRedis } from './config.js';
import { newId } from './ids.js';
import { decodeImage } from './storeCommon.js';

export { Conflict, addTasks } from './storeCommon.js';
export { newId };

const impl = useRedis ? await import('./storeRedis.js') : await import('./storeFile.js');

export const backend = useRedis ? 'redis' : 'file';
export const { loadGame, gameVersion, saveGame, listGames, removeGame, loadTasks, saveTasks, getAudio, putAudio } = impl;
/** Local folder served at /uploads (file backend only). */
export const UPLOAD_DIR = impl.UPLOAD_DIR || null;
/** Photo bytes by name (Redis backend only; the file backend serves /uploads directly). */
export const getImage = impl.getImage || (async () => null);

/** Saves a base64 data-URL photo and returns its URL. */
export async function saveImage(dataUrl, prefix) {
  const { buf, ext, contentType } = decodeImage(dataUrl);
  return impl.putImage(`${prefix}-${newId(8)}.${ext}`, buf, contentType);
}

/** Best effort: a photo that can't be deleted is only wasted space. */
export async function deleteImages(urls) {
  await Promise.all(
    urls.filter(Boolean).map((url) => impl.removeImage(url).catch((e) => console.error('Could not delete photo', url, e.message))),
  );
}
