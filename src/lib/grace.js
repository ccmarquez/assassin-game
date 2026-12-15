import { useEffect, useMemo, useState } from 'react';
import { STRIKE_TIMELINE } from './audio.js';

/**
 * Breathing time after a strike that fells someone (or ends the game): the struck player can
 * contest before any screen announces the fall or the victor. The server already counts the fall;
 * this only holds back the announcement. The 20 seconds start once the big screen has finished
 * showing STRIKE DETECTED, so the room actually gets 20 seconds to object.
 */
export const PAUSE_MS = 20000;
export const GRACE_MS = STRIKE_TIMELINE.end + PAUSE_MS;

const pendingOn = (state, playerId) => state.hits.some((h) => h.targetId === playerId && h.contest?.status === 'pending');

/** Server time when this player's fall may be announced: 0 = now, Infinity = waiting for the host's ruling. */
export function fallRevealAt(state, playerId) {
  const d = state.deaths?.find((x) => x.playerId === playerId);
  if (!d) return 0;
  if (pendingOn(state, playerId)) return Infinity;
  const hit = state.hits.find((h) => h.id === d.hitId);
  return hit?.contest?.status === 'upheld' ? 0 : d.at + GRACE_MS;
}

/** Server time when the victor may be announced (a game the host ended is announced at once). */
export function victorRevealAt(state) {
  if (state.status !== 'ended' || state.endReason === 'host') return 0;
  if (state.hits.some((h) => h.contest?.status === 'pending')) return Infinity;
  const last = lastHit(state);
  const own = !last || last.contest?.status === 'upheld' ? 0 : Math.max(state.endedAt || 0, last.at) + GRACE_MS;
  return Math.max(own, ...state.players.filter((p) => !p.alive).map((p) => fallRevealAt(state, p.id)));
}

export const lastHit = (state) => state.hits.reduce((a, h) => (!a || h.at > a.at ? h : a), null);

/**
 * The state as screens should show it right now: players whose fall isn't announced yet look alive
 * (marked onHold, dead photo hidden) and the victor stays unknown.
 */
export function veil(state, now) {
  const hidden = new Set();
  if (!state) return { view: state, hidden, victorHidden: false };
  for (const p of state.players) if (!p.alive && fallRevealAt(state, p.id) > now) hidden.add(p.id);
  const victorHidden = victorRevealAt(state) > now;
  if (!hidden.size && !victorHidden) return { view: state, hidden, victorHidden };
  const view = {
    ...state,
    players: state.players.map((p) => (hidden.has(p.id) ? { ...p, alive: true, deadPhoto: null, onHold: true } : p)),
    rankings: state.rankings.map((r) => (hidden.has(r.playerId) ? { ...r, alive: true } : r)),
    deaths: state.deaths.filter((d) => !hidden.has(d.playerId)),
    winnerId: victorHidden ? null : state.winnerId,
  };
  return { view, hidden, victorHidden };
}

/** Server-clock "now", ticking only while an announcement is being held back. */
export function useServerNow(state) {
  const skew = useMemo(() => (state?.now ? state.now - Date.now() : 0), [state]);
  const [now, setNow] = useState(() => Date.now() + skew);
  const current = Date.now() + skew;
  const waiting =
    !!state &&
    ((state.deaths || []).some((d) => d.at + GRACE_MS > current) ||
      (state.status === 'ended' && state.endReason !== 'host' && (state.endedAt || 0) + GRACE_MS > current));
  useEffect(() => {
    setNow(Date.now() + skew);
    if (!waiting) return undefined;
    const t = setInterval(() => setNow(Date.now() + skew), 250);
    return () => clearInterval(t);
  }, [skew, waiting]);
  return Math.max(now, waiting ? 0 : current);
}

/** Whole seconds left until `until` (server time), for countdowns. */
export const secsLeft = (until, now) => (until === Infinity ? null : Math.max(0, Math.ceil((until - now) / 1000)));
