// The HTTP API. Runs as a long-lived server locally (server/index.js) and as a Vercel function (api/index.js).
import express from 'express';
import os from 'node:os';
import * as store from './store.js';
import * as G from './game.js';
import { DEFAULT_TASKS } from './defaultTasks.js';
import { HARD_TASKS } from './hardTasks.js';
import * as tts from './tts.js';
import { liveMode, publish } from './realtime.js';
import { onVercel } from './config.js';

// A public deployment never falls back to the default password: admin stays locked until one is set.
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || (onVercel ? null : 'admin');
const NO_PASSWORD = 'Set ADMIN_PASSWORD in the Vercel project settings, then redeploy.';

const MAX_TRIES = 6;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const codeOf = (code) => String(code || '').toUpperCase();

/** Wrap a handler: return value -> JSON, thrown {status} -> error JSON. */
const route = (fn) => async (req, res) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out ?? { ok: true });
  } catch (e) {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong.' });
  }
};

async function loadRecord(code) {
  return (await store.loadGame(codeOf(code))) || G.fail(404, 'No game with that code. Check it and try again.');
}
const getGame = async (code) => (await loadRecord(code)).game;

/**
 * Load a game, change it with fn(game, emit), save it, then tell its screens. If another request saved
 * the game in between, the whole change is redone on the fresh copy, so fn must only touch the game.
 * emit(event) records an announcement (strike, join…) with the change.
 */
async function mutateGame(code, fn) {
  for (let attempt = 1; ; attempt++) {
    const { game, version } = await loadRecord(code);
    const events = [];
    const result = fn(game, (event) => events.push(G.recordEvent(game, event)));
    try {
      await store.saveGame(game, version);
    } catch (e) {
      if (!(e instanceof store.Conflict)) throw e;
      if (attempt >= MAX_TRIES) G.fail(503, 'The game is busy. Try again.');
      await sleep(15 + Math.random() * 60 * attempt);
      continue;
    }
    if (events.length) await publish(game.code, game, events);
    return { game, result };
  }
}

/** Same for the task pool: fn(doc) changes doc.tasks. */
async function mutateTasks(fn) {
  for (let attempt = 1; ; attempt++) {
    const { tasks, version } = await store.loadTasks();
    const doc = { tasks };
    const result = fn(doc);
    try {
      await store.saveTasks(doc.tasks, version);
      return result;
    } catch (e) {
      if (!(e instanceof store.Conflict)) throw e;
      if (attempt >= MAX_TRIES) G.fail(503, 'The task list is busy. Try again.');
      await sleep(15 + Math.random() * 60 * attempt);
    }
  }
}

const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;
/**
 * The phone's network address. On Vercel the platform sets it and a phone can't forge it. Locally,
 * a proxy on this machine (Vite in dev, a tunnel agent) appends the address it saw to X-Forwarded-For,
 * so the header is trusted only hop by hop from loopback.
 */
function clientIp(req) {
  if (onVercel) return String(req.get('x-real-ip') || req.get('x-forwarded-for') || '').split(',')[0].trim();
  const direct = req.socket.remoteAddress || '';
  const forwarded = String(req.get('x-forwarded-for') || '').split(',').map((s) => s.trim()).filter(Boolean);
  let ip = direct;
  for (let i = forwarded.length - 1; i >= 0 && LOOPBACK.test(ip); i--) ip = forwarded[i];
  return ip.replace(/^::ffff:/, '');
}

const playerOf = (game, req) =>
  game.players.find((x) => x.token && x.token === req.get('x-player-token')) || G.fail(401, 'You are not in this game. Join it first.');

/** The acting player, remembering the address they used (kept on the server only). */
function actingPlayer(game, req, ip) {
  const p = playerOf(game, req);
  if (ip) p.lastIp = ip;
  return p;
}

const levelOf = (t) => t.level || 'normal';
const cleanLevel = (l) => (l === 'hard' ? 'hard' : 'normal');
/** Task texts of one level, falling back to the built-in list when that pool is empty. */
const poolOf = (tasks, level) => {
  const texts = tasks.filter((t) => levelOf(t) === level).map((t) => t.text);
  return texts.length ? texts : level === 'hard' ? HARD_TASKS : DEFAULT_TASKS;
};
const taskPools = async () => {
  const { tasks } = await store.loadTasks();
  return { normal: poolOf(tasks, 'normal'), hard: poolOf(tasks, 'hard') };
};

function lanIps() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address)
    // 169.254.x.x is link-local (e.g. a cable adapter): phones on Wi-Fi can't reach it.
    .sort((a, b) => a.startsWith('169.254.') - b.startsWith('169.254.'));
}

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '8mb' }));
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  // ---------- Public game API ----------

  app.get('/api/info', route(() => ({ lanIps: onVercel ? [] : lanIps(), tts: tts.provider, live: liveMode() })));

  // Photos kept in Redis. Names are random and never reused, so browsers and Vercel's CDN may cache them forever.
  app.get('/api/photos/:name', async (req, res) => {
    try {
      const name = String(req.params.name);
      const buf = /^[\w.-]+\.(jpeg|png|webp)$/.test(name) ? await store.getImage(name) : null;
      if (!buf) return res.status(404).json({ error: 'Photo not found.' });
      res.set('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable');
      res.type(name.split('.').pop()).send(buf);
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: 'Something went wrong.' });
    }
  });

  // Optional AI narrator voice. Only active when an API key is set; audio is cached.
  app.get('/api/tts', async (req, res) => {
    try {
      const text = String(req.query.text || '').slice(0, 600);
      if (!text.trim()) return res.status(400).json({ error: 'No text.' });
      const audio = await tts.speak(text);
      res.set('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable');
      res.type('audio/mpeg').send(audio);
    } catch (e) {
      res.status(e.status || 502).json({ error: e.message });
    }
  });

  app.post('/api/games', route(async () => {
    for (let i = 0; i < 10; i++) {
      const game = G.createGame();
      try {
        await store.saveGame(game, null);
        return G.publicState(game);
      } catch (e) {
        if (!(e instanceof store.Conflict)) throw e;
      }
    }
    G.fail(503, 'Could not create a game. Try again.');
  }));

  // Polling screens send ?v=<version they have>&since=<last announcement seen>. If nothing changed the
  // answer is tiny; otherwise it's the state plus the announcements they missed.
  app.get('/api/games/:code', route(async (req) => {
    if (req.query.v !== undefined) {
      const v = await store.gameVersion(codeOf(req.params.code));
      if (v === null) G.fail(404, 'No game with that code. Check it and try again.');
      if (String(v) === String(req.query.v)) return { unchanged: true, now: Date.now() };
    }
    const { game, version } = await loadRecord(req.params.code);
    const state = { ...G.publicState(game), version };
    const since = Number(req.query.since);
    if (req.query.since !== undefined && Number.isFinite(since)) state.events = G.eventsSince(game, since);
    return state;
  }));

  app.post('/api/games/:code/join', route(async (req) => {
    const body = req.body || {};
    const code = codeOf(req.params.code);
    G.validateJoin(await getGame(code), body);
    const avatar = await store.saveImage(body.avatar, `avatar-${code}`);
    let deadPhoto;
    try {
      deadPhoto = await store.saveImage(body.deadPhoto, `dead-${code}`);
    } catch (e) {
      await store.deleteImages([avatar]);
      throw e;
    }
    const ip = clientIp(req);
    try {
      const { result: player } = await mutateGame(code, (game, emit) => {
        const p = G.addPlayer(game, { name: body.name, avatar, deadPhoto });
        p.lastIp = ip;
        emit({ type: 'join', playerId: p.id });
        return p;
      });
      return { playerId: player.id, token: player.token, code };
    } catch (e) {
      await store.deleteImages([avatar, deadPhoto]);
      throw e;
    }
  }));

  app.post('/api/games/:code/start', route(async (req) => {
    const { normal } = await taskPools();
    await mutateGame(req.params.code, (game, emit) => {
      G.startGame(game, normal);
      emit({ type: 'start' });
    });
  }));

  // Ending a game early needs the admin password (the host is asked for it).
  app.post('/api/games/:code/end', route(async (req) => {
    if (req.get('x-admin-password') !== ADMIN_PASSWORD) G.fail(401, ADMIN_PASSWORD ? 'Wrong admin password.' : NO_PASSWORD);
    await mutateGame(req.params.code, (game, emit) => {
      if (game.status !== 'active') G.fail(409, 'Only a game in progress can be ended.');
      G.endGame(game);
      emit({ type: 'ended' });
    });
  }));

  app.get('/api/games/:code/me', route(async (req) => {
    const game = await getGame(req.params.code);
    const player = playerOf(game, req);
    const ip = clientIp(req);
    if (ip && player.lastIp !== ip) {
      await mutateGame(game.code, (g) => actingPlayer(g, req, ip)).catch(() => {});
    }
    return G.playerView(game, player);
  }));

  app.post('/api/games/:code/hits', route(async (req) => {
    const ip = clientIp(req);
    const { result } = await mutateGame(req.params.code, (game, emit) => {
      const attacker = actingPlayer(game, req, ip);
      const { hit, newDeaths } = G.addHit(game, attacker, req.body || {});
      // Fallen players' playing-dead photos are revealed with the strike that felled them.
      const deaths = newDeaths.map((d) => ({ ...d, deadPhoto: game.players.find((p) => p.id === d.playerId)?.deadPhoto || null }));
      emit({ type: 'hit', hit, deaths, ended: game.status === 'ended' });
      return { hit };
    });
    return result;
  }));

  // Rejoin as an existing player on a phone that lost its saved login.
  app.post('/api/games/:code/rejoin', route(async (req) => {
    const ip = clientIp(req);
    const { result } = await mutateGame(req.params.code, (game, emit) => {
      const { approved, player, request } = G.requestRejoin(game, String(req.body?.playerId || ''), ip);
      if (approved) return { status: 'approved', playerId: player.id, token: player.token, name: player.name, code: game.code };
      emit({ type: 'rejoin-request', playerId: player.id });
      return { status: 'pending', requestId: request.id, secret: request.secret, name: player.name };
    });
    return result;
  }));

  app.get('/api/games/:code/rejoin/:id', route(async (req) =>
    G.rejoinStatus(await getGame(req.params.code), req.params.id, String(req.query.secret || '')),
  ));

  app.post('/api/games/:code/rejoin/:id/decision', route(async (req) => {
    await mutateGame(req.params.code, (game, emit) => {
      const r = G.decideRejoin(game, req.params.id, req.body?.approve === true);
      emit({ type: 'rejoin-decided', playerId: r.playerId, approved: r.status === 'approved' });
    });
  }));

  // A player swaps one of their tasks (twice per game at most).
  app.post('/api/games/:code/missions/:targetId/swap', route(async (req) => {
    const { normal } = await taskPools();
    const ip = clientIp(req);
    const { result } = await mutateGame(req.params.code, (game) => {
      const player = actingPlayer(game, req, ip);
      G.swapMission(game, player, req.params.targetId, normal);
      return G.playerView(game, player);
    });
    return result;
  }));

  // The struck player contests a strike; the host rules on the big screen.
  app.post('/api/games/:code/hits/:hitId/contest', route(async (req) => {
    const ip = clientIp(req);
    await mutateGame(req.params.code, (game, emit) => {
      const hit = G.contestHit(game, actingPlayer(game, req, ip), req.params.hitId);
      emit({ type: 'contest', hit });
    });
  }));

  app.post('/api/games/:code/hits/:hitId/ruling', route(async (req) => {
    const pools = await taskPools();
    await mutateGame(req.params.code, (game, emit) => {
      const { hit, revived, reopened, cost } = G.ruleContest(game, req.params.hitId, req.body?.undo === true, pools);
      emit({ type: hit.contest.status === 'undone' ? 'undo' : 'upheld', hit, revived, reopened, cost });
    });
  }));

  // ---------- Admin API ----------

  const admin = (req, res, next) =>
    req.get('x-admin-password') === ADMIN_PASSWORD
      ? next()
      : res.status(401).json({ error: ADMIN_PASSWORD ? 'Wrong admin password.' : NO_PASSWORD });

  app.get('/api/admin/check', admin, route(() => ({ ok: true })));

  app.get('/api/admin/tasks', admin, route(async () => (await store.loadTasks()).tasks.map((t) => ({ ...t, level: levelOf(t) }))));

  // Add tasks to one level's pool; mode 'replace' replaces only that level's tasks.
  app.post('/api/admin/tasks', admin, route(async (req) => {
    const { tasks, mode } = req.body || {};
    const level = cleanLevel(req.body?.level);
    if (!Array.isArray(tasks)) G.fail(400, 'Expected a list of tasks.');
    const clean = tasks
      .map((t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 300))
      .filter((t) => t.length > 1)
      .slice(0, 5000);
    if (!clean.length) G.fail(400, 'No tasks found.');
    return mutateTasks((doc) => {
      const existing = mode === 'replace' ? doc.tasks.filter((t) => levelOf(t) !== level) : doc.tasks;
      const seen = new Set(existing.map((t) => t.text.toLowerCase()));
      const added = [];
      for (const text of clean) {
        if (seen.has(text.toLowerCase())) continue;
        seen.add(text.toLowerCase());
        added.push({ id: store.newId(), text, level });
      }
      doc.tasks = [...existing, ...added];
      return { added: added.length, skipped: clean.length - added.length, total: doc.tasks.filter((t) => levelOf(t) === level).length };
    });
  }));

  app.post('/api/admin/tasks/builtin', admin, route(() =>
    mutateTasks((doc) => {
      const added = store.addTasks(doc, DEFAULT_TASKS, 'normal') + store.addTasks(doc, HARD_TASKS, 'hard');
      return { added, total: doc.tasks.length };
    }),
  ));

  app.patch('/api/admin/tasks/:id', admin, route((req) =>
    mutateTasks((doc) => {
      const task = doc.tasks.find((t) => t.id === req.params.id) || G.fail(404, 'Task not found.');
      task.level = cleanLevel(req.body?.level);
      return task;
    }),
  ));

  app.delete('/api/admin/tasks/:id', admin, route(async (req) => {
    await mutateTasks((doc) => {
      doc.tasks = doc.tasks.filter((t) => t.id !== req.params.id);
    });
  }));

  // Clears one level's pool (?level=normal|hard), or every task with no level given.
  app.delete('/api/admin/tasks', admin, route(async (req) => {
    const level = req.query.level;
    await mutateTasks((doc) => {
      doc.tasks = level ? doc.tasks.filter((t) => levelOf(t) !== cleanLevel(level)) : [];
    });
  }));

  app.get('/api/admin/games', admin, route(async () => (await store.listGames()).map((g) => G.publicState(g))));

  // Full after-action report: public state plus every mission dealt (completed or not).
  app.get('/api/admin/games/:code/report', admin, route(async (req) => {
    const game = await getGame(req.params.code);
    const missions = Object.entries(game.assignments || {}).flatMap(([attackerId, targets]) =>
      Object.entries(targets).map(([targetId, task]) => {
        const hit = game.hits.find((h) => h.attackerId === attackerId && h.targetId === targetId);
        return { attackerId, targetId, task, hard: Boolean(game.hard?.[attackerId]?.[targetId]), completedAt: hit?.at || null, hitId: hit?.id || null };
      }),
    );
    return { ...G.publicState(game), missions, generatedAt: Date.now() };
  }));

  app.post('/api/admin/games/:code/end', admin, route(async (req) => {
    await mutateGame(req.params.code, (game, emit) => {
      G.endGame(game);
      emit({ type: 'ended' });
    });
  }));

  app.delete('/api/admin/games/:code', admin, route(async (req) => {
    const game = await getGame(req.params.code);
    await store.removeGame(game.code);
    await store.deleteImages(G.gameFiles(game));
    await publish(game.code, null, []);
  }));

  app.delete('/api/admin/games/:code/hits/:hitId', admin, route(async (req) => {
    const { result: photos } = await mutateGame(req.params.code, (game, emit) => {
      const files = G.voidHit(game, req.params.hitId);
      emit({ type: 'void' });
      return files;
    });
    await store.deleteImages(photos);
  }));

  app.delete('/api/admin/games/:code/players/:playerId', admin, route(async (req) => {
    const { result: photos } = await mutateGame(req.params.code, (game, emit) => {
      const files = G.removePlayer(game, req.params.playerId);
      emit({ type: 'kick', playerId: req.params.playerId });
      return files;
    });
    await store.deleteImages(photos);
  }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

  // Bad JSON, oversized bodies and the like.
  app.use('/api', (err, req, res, _next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status === 413 ? 'Photo is too large.' : status < 500 ? 'Bad request.' : 'Something went wrong.' });
  });

  return app;
}
