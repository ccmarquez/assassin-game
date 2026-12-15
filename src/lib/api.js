async function request(url, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(url, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(data.error || `Request failed (${res.status})`);
    e.status = res.status; // network failures throw without a status
    throw e;
  }
  // A screen that changed something checks for the new state at once instead of at its next poll.
  if (method !== 'GET') window.dispatchEvent(new Event(GAME_CHANGED));
  return data;
}

export const GAME_CHANGED = 'assassin:changed';

const playerHeaders = (token) => ({ 'x-player-token': token });

let infoPromise = null;

export const api = {
  info: () =>
    (infoPromise ||= request('/api/info').catch((e) => {
      infoPromise = null;
      throw e;
    })),
  createGame: () => request('/api/games', { method: 'POST' }),
  getGame: (code) => request(`/api/games/${encodeURIComponent(code)}`),
  /** Polling: v = version held, since = last announcement seen. */
  pollGame: (code, v, since) =>
    request(`/api/games/${encodeURIComponent(code)}${v == null ? '' : `?v=${encodeURIComponent(v)}&since=${encodeURIComponent(since ?? 0)}`}`),
  join: (code, body) => request(`/api/games/${encodeURIComponent(code)}/join`, { method: 'POST', body }),
  start: (code) => request(`/api/games/${code}/start`, { method: 'POST' }),
  end: (code, password) => request(`/api/games/${code}/end`, { method: 'POST', headers: { 'x-admin-password': password } }),
  rejoin: (code, playerId) => request(`/api/games/${code}/rejoin`, { method: 'POST', body: { playerId } }),
  rejoinStatus: (code, id, secret) => request(`/api/games/${code}/rejoin/${id}?secret=${encodeURIComponent(secret)}`),
  decideRejoin: (code, id, approve) => request(`/api/games/${code}/rejoin/${id}/decision`, { method: 'POST', body: { approve } }),
  me: (code, token) => request(`/api/games/${code}/me`, { headers: playerHeaders(token) }),
  hit: (code, token, body) => request(`/api/games/${code}/hits`, { method: 'POST', body, headers: playerHeaders(token) }),
  contest: (code, token, hitId) =>
    request(`/api/games/${code}/hits/${encodeURIComponent(hitId)}/contest`, { method: 'POST', headers: playerHeaders(token) }),
  ruling: (code, hitId, undo) => request(`/api/games/${code}/hits/${encodeURIComponent(hitId)}/ruling`, { method: 'POST', body: { undo } }),
  swap: (code, token, targetId) =>
    request(`/api/games/${code}/missions/${encodeURIComponent(targetId)}/swap`, { method: 'POST', headers: playerHeaders(token) }),
};

export function adminApi(password) {
  const headers = { 'x-admin-password': password };
  return {
    check: () => request('/api/admin/check', { headers }),
    tasks: () => request('/api/admin/tasks', { headers }),
    addTasks: (tasks, mode = 'append', level = 'normal') => request('/api/admin/tasks', { method: 'POST', body: { tasks, mode, level }, headers }),
    setLevel: (id, level) => request(`/api/admin/tasks/${id}`, { method: 'PATCH', body: { level }, headers }),
    restoreBuiltin: () => request('/api/admin/tasks/builtin', { method: 'POST', headers }),
    deleteTask: (id) => request(`/api/admin/tasks/${id}`, { method: 'DELETE', headers }),
    clearTasks: (level) => request(`/api/admin/tasks?level=${level}`, { method: 'DELETE', headers }),
    games: () => request('/api/admin/games', { headers }),
    report: (code) => request(`/api/admin/games/${code}/report`, { headers }),
    endGame: (code) => request(`/api/admin/games/${code}/end`, { method: 'POST', headers }),
    deleteGame: (code) => request(`/api/admin/games/${code}`, { method: 'DELETE', headers }),
    voidHit: (code, hitId) => request(`/api/admin/games/${code}/hits/${hitId}`, { method: 'DELETE', headers }),
    kick: (code, playerId) => request(`/api/admin/games/${code}/players/${playerId}`, { method: 'DELETE', headers }),
  };
}

// Player identity is kept per game on this device.
const key = (code) => `assassin:player:${code.toUpperCase()}`;
export const session = {
  get: (code) => {
    try {
      return JSON.parse(localStorage.getItem(key(code)));
    } catch {
      return null;
    }
  },
  set: (code, value) => localStorage.setItem(key(code), JSON.stringify(value)),
  clear: (code) => localStorage.removeItem(key(code)),
};
