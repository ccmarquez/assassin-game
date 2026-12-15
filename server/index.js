import express from 'express';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { Server } from 'socket.io';
import * as store from './store.js';
import * as G from './game.js';
import { DEFAULT_TASKS } from './defaultTasks.js';
import { HARD_TASKS } from './hardTasks.js';
import * as tts from './tts.js';

const PORT = Number(process.env.PORT) || 3001;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin';
const DIST = path.resolve('dist');

const app = express();
app.use(express.json({ limit: '15mb' }));
const server = http.createServer(app);
const io = new Server(server);

app.use('/uploads', express.static(store.UPLOAD_DIR, { maxAge: '7d' }));

/** Wrap a sync handler: return value -> JSON, thrown {status} -> error JSON. */
const route = (fn) => (req, res) => {
  try {
    const out = fn(req, res);
    res.json(out ?? { ok: true });
  } catch (e) {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong.' });
  }
};

const findGame = (code) =>
  store.db.games[String(code || '').toUpperCase()] || G.fail(404, 'No game with that code. Check it and try again.');

const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;
/**
 * The phone's network address. A proxy on this machine (Vite in dev, a tunnel agent) appends the
 * address it saw to X-Forwarded-For, so the header is trusted only hop by hop from loopback: the
 * first non-local address from the right is the one a phone can't forge.
 */
function clientIp(req) {
  const direct = req.socket.remoteAddress || '';
  const forwarded = String(req.get('x-forwarded-for') || '').split(',').map((s) => s.trim()).filter(Boolean);
  // Walk back through trusted local hops (Vite's proxy, a local tunnel agent) to the first outside address.
  let ip = direct;
  for (let i = forwarded.length - 1; i >= 0 && LOOPBACK.test(ip); i--) ip = forwarded[i];
  return ip.replace(/^::ffff:/, '');
}

/** Finds the player by token and remembers the address they used (kept on the server only). */
function findPlayer(game, req) {
  const p = game.players.find((x) => x.token && x.token === req.get('x-player-token')) || G.fail(401, 'You are not in this game. Join it first.');
  const ip = clientIp(req);
  if (ip && p.lastIp !== ip) {
    p.lastIp = ip;
    store.save();
  }
  return p;
}

function broadcast(game, event) {
  store.save();
  if (event) io.to(game.code).emit('event', event);
  io.to(game.code).emit('state', G.publicState(game));
}

// ---------- Public game API ----------

app.get('/api/info', route(() => {
  const ips = Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address)
    // 169.254.x.x is link-local (e.g. a cable adapter): phones on Wi-Fi can't reach it.
    .sort((a, b) => a.startsWith('169.254.') - b.startsWith('169.254.'));
  return { lanIps: ips, tts: tts.provider };
}));

// Optional AI narrator voice. Only active when an API key is set; audio is cached on disk.
app.get('/api/tts', async (req, res) => {
  try {
    const text = String(req.query.text || '').slice(0, 600);
    if (!text.trim()) return res.status(400).json({ error: 'No text.' });
    const file = await tts.speak(text);
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.type('audio/mpeg').sendFile(file);
  } catch (e) {
    res.status(e.status || 502).json({ error: e.message });
  }
});

app.post('/api/games', route(() => {
  const game = G.createGame(store.db);
  store.save();
  return G.publicState(game);
}));

app.get('/api/games/:code', route((req) => G.publicState(findGame(req.params.code))));

app.post('/api/games/:code/join', route((req) => {
  const game = findGame(req.params.code);
  const player = G.addPlayer(game, req.body || {});
  player.lastIp = clientIp(req);
  broadcast(game, { type: 'join', playerId: player.id });
  return { playerId: player.id, token: player.token, code: game.code };
}));

app.post('/api/games/:code/start', route((req) => {
  const game = findGame(req.params.code);
  G.startGame(game, taskPool('normal'));
  broadcast(game, { type: 'start' });
}));

// Ending a game early needs the admin password (the host is asked for it).
app.post('/api/games/:code/end', route((req) => {
  if (req.get('x-admin-password') !== ADMIN_PASSWORD) G.fail(401, 'Wrong admin password.');
  const game = findGame(req.params.code);
  if (game.status !== 'active') G.fail(409, 'Only a game in progress can be ended.');
  G.endGame(game);
  broadcast(game, { type: 'ended' });
}));

app.get('/api/games/:code/me', route((req) => {
  const game = findGame(req.params.code);
  return G.playerView(game, findPlayer(game, req));
}));

app.post('/api/games/:code/hits', route((req) => {
  const game = findGame(req.params.code);
  const attacker = findPlayer(game, req);
  const { hit, newDeaths } = G.addHit(game, attacker, req.body || {});
  // Fallen players' playing-dead photos are revealed with the strike that felled them.
  const deaths = newDeaths.map((d) => ({ ...d, deadPhoto: game.players.find((p) => p.id === d.playerId)?.deadPhoto || null }));
  broadcast(game, { type: 'hit', hit, deaths, ended: game.status === 'ended' });
  return { hit };
}));

// Rejoin as an existing player on a phone that lost its saved login.
app.post('/api/games/:code/rejoin', route((req) => {
  const game = findGame(req.params.code);
  const { approved, player, request } = G.requestRejoin(game, String(req.body?.playerId || ''), clientIp(req));
  if (approved) {
    store.save();
    return { status: 'approved', playerId: player.id, token: player.token, name: player.name, code: game.code };
  }
  store.save();
  broadcast(game, { type: 'rejoin-request', playerId: player.id });
  return { status: 'pending', requestId: request.id, secret: request.secret, name: player.name };
}));

app.get('/api/games/:code/rejoin/:id', route((req) => G.rejoinStatus(findGame(req.params.code), req.params.id, String(req.query.secret || ''))));

app.post('/api/games/:code/rejoin/:id/decision', route((req) => {
  const game = findGame(req.params.code);
  const r = G.decideRejoin(game, req.params.id, req.body?.approve === true);
  store.save();
  broadcast(game, { type: 'rejoin-decided', playerId: r.playerId, approved: r.status === 'approved' });
}));

const levelOf = (t) => t.level || 'normal';
/** Task texts of one level ('normal' | 'hard'), falling back to the built-in list when that pool is empty. */
const taskPool = (level = 'normal') => {
  const texts = store.db.tasks.filter((t) => levelOf(t) === level).map((t) => t.text);
  return texts.length ? texts : level === 'hard' ? HARD_TASKS : DEFAULT_TASKS;
};

// A player swaps one of their tasks (twice per game at most).
app.post('/api/games/:code/missions/:targetId/swap', route((req) => {
  const game = findGame(req.params.code);
  const player = findPlayer(game, req);
  G.swapMission(game, player, req.params.targetId, taskPool('normal'));
  store.save();
  return G.playerView(game, player);
}));

// The struck player contests a strike; the host rules on the big screen.
app.post('/api/games/:code/hits/:hitId/contest', route((req) => {
  const game = findGame(req.params.code);
  const hit = G.contestHit(game, findPlayer(game, req), req.params.hitId);
  broadcast(game, { type: 'contest', hit });
}));

app.post('/api/games/:code/hits/:hitId/ruling', route((req) => {
  const game = findGame(req.params.code);
  const pools = { normal: taskPool('normal'), hard: taskPool('hard') };
  const { hit, revived, reopened, cost } = G.ruleContest(game, req.params.hitId, req.body?.undo === true, pools);
  broadcast(game, { type: hit.contest.status === 'undone' ? 'undo' : 'upheld', hit, revived, reopened, cost });
}));

// ---------- Admin API ----------

const admin = (req, res, next) =>
  req.get('x-admin-password') === ADMIN_PASSWORD ? next() : res.status(401).json({ error: 'Wrong admin password.' });

app.get('/api/admin/check', admin, route(() => ({ ok: true })));

const cleanLevel = (l) => (l === 'hard' ? 'hard' : 'normal');

app.get('/api/admin/tasks', admin, route(() => store.db.tasks.map((t) => ({ ...t, level: levelOf(t) }))));

// Add tasks to one level's pool; mode 'replace' replaces only that level's tasks.
app.post('/api/admin/tasks', admin, route((req) => {
  const { tasks, mode } = req.body || {};
  const level = cleanLevel(req.body?.level);
  if (!Array.isArray(tasks)) G.fail(400, 'Expected a list of tasks.');
  const clean = tasks
    .map((t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 300))
    .filter((t) => t.length > 1)
    .slice(0, 5000);
  if (!clean.length) G.fail(400, 'No tasks found.');
  const existing = mode === 'replace' ? store.db.tasks.filter((t) => levelOf(t) !== level) : store.db.tasks;
  const seen = new Set(existing.map((t) => t.text.toLowerCase()));
  const added = [];
  for (const text of clean) {
    if (seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    added.push({ id: store.newId(), text, level });
  }
  store.db.tasks = [...existing, ...added];
  store.save();
  return { added: added.length, skipped: clean.length - added.length, total: store.db.tasks.filter((t) => levelOf(t) === level).length };
}));

app.post('/api/admin/tasks/builtin', admin, route(() => {
  const added = store.addTasks(store.db, DEFAULT_TASKS, 'normal') + store.addTasks(store.db, HARD_TASKS, 'hard');
  store.save();
  return { added, total: store.db.tasks.length };
}));

app.patch('/api/admin/tasks/:id', admin, route((req) => {
  const task = store.db.tasks.find((t) => t.id === req.params.id) || G.fail(404, 'Task not found.');
  task.level = cleanLevel(req.body?.level);
  store.save();
  return task;
}));

app.delete('/api/admin/tasks/:id', admin, route((req) => {
  store.db.tasks = store.db.tasks.filter((t) => t.id !== req.params.id);
  store.save();
}));

// Clears one level's pool (?level=normal|hard), or every task with no level given.
app.delete('/api/admin/tasks', admin, route((req) => {
  const level = req.query.level;
  store.db.tasks = level ? store.db.tasks.filter((t) => levelOf(t) !== cleanLevel(level)) : [];
  store.save();
}));

app.get('/api/admin/games', admin, route(() =>
  Object.values(store.db.games)
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((g) => G.publicState(g)),
));

// Full after-action report: public state plus every mission dealt (completed or not).
app.get('/api/admin/games/:code/report', admin, route((req) => {
  const game = findGame(req.params.code);
  const missions = Object.entries(game.assignments || {}).flatMap(([attackerId, targets]) =>
    Object.entries(targets).map(([targetId, task]) => {
      const hit = game.hits.find((h) => h.attackerId === attackerId && h.targetId === targetId);
      return { attackerId, targetId, task, hard: Boolean(game.hard?.[attackerId]?.[targetId]), completedAt: hit?.at || null, hitId: hit?.id || null };
    }),
  );
  return { ...G.publicState(game), missions, generatedAt: Date.now() };
}));

app.post('/api/admin/games/:code/end', admin, route((req) => {
  const game = findGame(req.params.code);
  G.endGame(game);
  broadcast(game, { type: 'ended' });
}));

app.delete('/api/admin/games/:code', admin, route((req) => {
  const game = findGame(req.params.code);
  G.deleteGameFiles(game);
  delete store.db.games[game.code];
  store.save();
  io.to(game.code).emit('state', null);
}));

app.delete('/api/admin/games/:code/hits/:hitId', admin, route((req) => {
  const game = findGame(req.params.code);
  G.voidHit(game, req.params.hitId);
  broadcast(game, { type: 'void' });
}));

app.delete('/api/admin/games/:code/players/:playerId', admin, route((req) => {
  const game = findGame(req.params.code);
  G.removePlayer(game, req.params.playerId);
  broadcast(game, { type: 'kick', playerId: req.params.playerId });
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// ---------- Built client (production) ----------

if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/uploads') || req.path.startsWith('/socket.io')) return next();
    res.sendFile(path.join(DIST, 'index.html'));
  });
}

// ---------- Realtime ----------

io.on('connection', (socket) => {
  socket.on('watch', (code) => {
    const key = String(code || '').toUpperCase();
    for (const room of socket.rooms) if (room !== socket.id) socket.leave(room);
    socket.join(key);
    const game = store.db.games[key];
    socket.emit('state', game ? G.publicState(game) : null);
  });
});

server.listen(PORT, () => {
  console.log(`Assassin server on http://localhost:${PORT}  (admin password: ${ADMIN_PASSWORD === 'admin' ? 'admin — set ADMIN_PASSWORD to change' : 'from ADMIN_PASSWORD'})`);
  console.log(`Narrator voice: ${tts.provider ? `AI (${tts.provider})` : 'browser voice (set ELEVENLABS_API_KEY or OPENAI_API_KEY for a human-like AI narrator)'}`);
});
