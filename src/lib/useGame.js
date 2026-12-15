import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

/**
 * Subscribes to a game room. Returns { state, loading, connected, epoch }.
 * epoch goes up on every (re)connection, so callers can reload anything they fetched.
 * state === null means the game does not exist.
 * onEvent receives realtime events: join | start | hit | ended | void | kick.
 */
export function useGame(code, onEvent) {
  const [state, setState] = useState(undefined);
  const [connected, setConnected] = useState(true);
  const [epoch, setEpoch] = useState(0);
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    if (!code) return undefined;
    const socket = io();
    socket.on('connect', () => {
      socket.emit('watch', code);
      setConnected(true);
      setEpoch((n) => n + 1);
    });
    socket.on('disconnect', () => setConnected(false));
    socket.on('state', (s) => setState(s));
    socket.on('event', (e) => handler.current?.(e));
    return () => socket.disconnect();
  }, [code]);

  return { state, loading: state === undefined, connected, epoch };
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
