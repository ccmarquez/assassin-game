import { useEffect, useRef, useState } from 'react';
import { api, GAME_CHANGED } from './api.js';

const POLL_MS = 2000;
const HIDDEN_POLL_MS = 10000;
/** After a long sleep, old announcements are skipped rather than replayed. */
const STALE_EVENT_MS = 2 * 60 * 1000;

/**
 * Subscribes to a game. Returns { state, loading, connected, epoch }.
 * epoch goes up on every (re)connection, so callers can reload anything they fetched.
 * state === null means the game does not exist.
 * onEvent receives announcements: join | start | hit | ended | void | kick | contest | …
 * Uses Socket.IO pushes when the server runs as one long-lived process, and polling on Vercel.
 */
export function useGame(code, onEvent) {
  const [state, setState] = useState(undefined);
  const [connected, setConnected] = useState(true);
  const [epoch, setEpoch] = useState(0);
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    if (!code) return undefined;
    const key = String(code).toUpperCase();
    const out = { setState, setConnected, setEpoch, onEvent: (e) => handler.current?.(e) };
    let stop = () => {};
    let stopped = false;
    api
      .info()
      .then((i) => i.live)
      .catch(() => 'poll')
      .then(async (mode) => {
        const watch = mode === 'socket' ? await watchSocket(key, out) : watchPoll(key, out);
        if (stopped) watch();
        else stop = watch;
      });
    return () => {
      stopped = true;
      stop();
    };
  }, [code]);

  return { state, loading: state === undefined, connected, epoch };
}

async function watchSocket(code, { setState, setConnected, setEpoch, onEvent }) {
  const { io } = await import('socket.io-client');
  const socket = io();
  socket.on('connect', () => {
    socket.emit('watch', code);
    setConnected(true);
    setEpoch((n) => n + 1);
  });
  socket.on('disconnect', () => setConnected(false));
  socket.on('state', (s) => setState(s));
  socket.on('event', onEvent);
  return () => socket.disconnect();
}

function watchPoll(code, { setState, setConnected, setEpoch, onEvent }) {
  let version = null;
  let seq = null;
  let timer = null;
  let busy = false;
  let again = false;
  let stopped = false;
  let online = false;
  let failures = 0;

  const schedule = () => {
    clearTimeout(timer);
    if (!stopped) timer = setTimeout(tick, document.hidden ? HIDDEN_POLL_MS : POLL_MS);
  };

  async function tick() {
    if (stopped) return;
    if (busy) {
      again = true;
      return;
    }
    busy = true;
    clearTimeout(timer);
    try {
      const s = await api.pollGame(code, version, seq);
      if (stopped) return;
      failures = 0;
      if (!online) {
        online = true;
        setConnected(true);
        setEpoch((n) => n + 1);
      }
      if (!s.unchanged) {
        const { events = [], version: v, ...next } = s;
        if (seq != null) for (const e of events) if (next.now - e.at < STALE_EVENT_MS) onEvent(e);
        version = v;
        seq = next.seq;
        setState(next);
      }
    } catch (e) {
      if (stopped) return;
      if (e.status === 404) {
        version = null;
        seq = null;
        setState(null);
      } else if (++failures >= 2 && online) {
        online = false;
        setConnected(false);
      }
    } finally {
      busy = false;
    }
    if (again) {
      again = false;
      tick();
    } else schedule();
  }

  const now = () => tick();
  const onVisible = () => !document.hidden && tick();
  window.addEventListener(GAME_CHANGED, now);
  window.addEventListener('online', now);
  document.addEventListener('visibilitychange', onVisible);
  tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
    window.removeEventListener(GAME_CHANGED, now);
    window.removeEventListener('online', now);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

export const playerMap = (state) => Object.fromEntries((state?.players || []).map((p) => [p.id, p]));

export function fillTask(task, name) {
  return String(task || '').replaceAll('{name}', name);
}

/** Separates a task from its trailing note, e.g. "(exact words only)" or "(variations OK, …)". */
export function splitTask(task) {
  const text = String(task || '').trim();
  const m = /^(.*\S)\s*\(([^()]*)\)$/.exec(text);
  if (!m) return { main: text, rule: '', strict: false };
  return { main: m[1], rule: m[2], strict: /\bexact\b/i.test(m[2]) };
}

export function timeSince(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
