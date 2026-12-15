import { newId } from './ids.js';
import { DEFAULT_TASKS } from './defaultTasks.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I confusion
const MAX_PLAYERS = 60;

// Scoring weights (see rank()).
const POINTS_PER_HIT = 100;
const MAX_SPEED_BONUS = 50;
const PENALTY_PER_HIT_TAKEN = 50;
/** Undone strike when the striker has no task changes left to give up. */
export const UNDO_POINT_PENALTY = 50;

export function fail(status, message) {
  const e = new Error(message);
  e.status = status;
  throw e;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** A new game with a random code; the store rejects a code that is already taken. */
export function createGame() {
  const code = Array.from({ length: 5 }, () => CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)]).join('');
  return {
    code,
    status: 'lobby',
    createdAt: Date.now(),
    startedAt: null,
    endedAt: null,
    players: [],
    assignments: {}, // attackerId -> { targetId -> task text }
    hits: [],
  };
}

/** Checks a join before its photos are uploaded. Returns the cleaned name. */
export function validateJoin(game, { name, avatar, deadPhoto }) {
  if (game.status !== 'lobby') fail(409, 'This game has already started. Ask the host for a new code.');
  const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 24);
  if (!clean) fail(400, 'Enter your name.');
  if (game.players.some((p) => p.name.toLowerCase() === clean.toLowerCase())) {
    fail(409, `"${clean}" is already taken in this game. Try a nickname.`);
  }
  if (game.players.length >= MAX_PLAYERS) fail(409, 'This game is full.');
  if (!avatar) fail(400, 'Snap a selfie first. It is your avatar.');
  if (!deadPhoto) fail(400, 'Take your playing-dead photo too.');
  return clean;
}

/** avatar and deadPhoto are URLs of photos already saved. */
export function addPlayer(game, input) {
  const player = {
    id: newId(),
    token: newId(16),
    name: validateJoin(game, input),
    avatar: input.avatar,
    deadPhoto: input.deadPhoto, // kept secret until this player falls
    joinedAt: Date.now(),
  };
  game.players.push(player);
  return player;
}

/** Returns the photo URLs to delete once the change is saved. */
export function removePlayer(game, playerId) {
  if (game.status !== 'lobby') fail(409, 'Players can only be removed before the game starts.');
  const p = game.players.find((x) => x.id === playerId) || fail(404, 'Player not found.');
  game.players = game.players.filter((x) => x !== p);
  return [p.avatar, p.deadPhoto];
}

const MAX_EVENTS = 30;
/** Numbers an announcement and keeps the last few, so screens that missed a push can catch up. */
export function recordEvent(game, event) {
  game.seq = (game.seq || 0) + 1;
  const stamped = { ...event, seq: game.seq, at: Date.now() };
  game.events = [...(game.events || []).slice(-(MAX_EVENTS - 1)), stamped];
  return stamped;
}

export const eventsSince = (game, seq) => (game.events || []).filter((e) => e.seq > seq);

/** normalTexts: the NORMAL task pool. HARD tasks are only handed out after an undone strike. */
export function startGame(game, normalTexts) {
  if (game.status !== 'lobby') fail(409, 'Game already started.');
  if (game.players.length < 2) fail(400, 'At least 2 players are needed to start.');
  game.assignments = dealMissions(game.players, normalTexts.length ? normalTexts : DEFAULT_TASKS);
  game.status = 'active';
  game.startedAt = Date.now();
}

/** Changes of task each player may make during a game. */
export const MAX_SWAPS = 2;

/** How long a striker is frozen when their strike is undone after a contest. */
export const FREEZE_MS = 5 * 60 * 1000;

const frozenUntil = (game, playerId, now = Date.now()) => {
  const t = game.frozen?.[playerId] || 0;
  return t > now ? t : null;
};
function failIfFrozen(game, playerId) {
  const t = frozenUntil(game, playerId);
  if (!t) return;
  const s = Math.ceil((t - Date.now()) / 1000);
  fail(403, `You are frozen for another ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}.`);
}
const isHard = (game, attackerId, targetId) => Boolean(game.hard?.[attackerId]?.[targetId]);

/**
 * Missions per player: half of their opponents (rounded down) plus one.
 * 11 players = 10 opponents -> 6. 12 players = 11 opponents -> 6. 14 players = 13 opponents -> 7.
 */
export const missionsPerPlayer = (players) => (players < 2 ? 0 : Math.floor((players - 1) / 2) + 1);

/** How many players a pool can cover with every mission in the game unique. */
export function maxPlayersWithoutRepeats(poolSize) {
  let n = 1;
  while ((n + 1) * missionsPerPlayer(n + 1) <= poolSize) n++;
  return n;
}

const dedupe = (texts) => {
  const seen = new Set();
  return texts.filter((t) => {
    const k = t.toLowerCase();
    return seen.has(k) ? false : seen.add(k);
  });
};

/**
 * Balanced dealing: players sit in a random circle and each one hunts the next k
 * players (k = missionsPerPlayer). So everyone has exactly k targets AND exactly k
 * hunters. Tasks come from one shared deck, so no task appears twice in the game.
 * Only if the game needs more missions than the pool holds are tasks reused, and even
 * then never twice for the same attacker and, where possible, never twice against
 * the same target.
 */
export function dealMissions(players, poolTexts) {
  const pool = dedupe(poolTexts);
  const usedBy = new Map(players.map((p) => [p.id, new Set()]));
  const usedOn = new Map(players.map((p) => [p.id, new Set()]));
  const assignments = Object.fromEntries(players.map((p) => [p.id, {}]));
  let deck = shuffle(pool);
  const k = missionsPerPlayer(players.length);
  const circle = shuffle(players);
  const pairs = [];
  circle.forEach((attacker, i) => {
    for (let d = 1; d <= k; d++) pairs.push([attacker, circle[(i + d) % circle.length]]);
  });

  for (const [attacker, target] of shuffle(pairs)) {
    const mine = usedBy.get(attacker.id);
    const theirs = usedOn.get(target.id);
    let i = deck.findIndex((x) => !mine.has(x) && !theirs.has(x));
    if (i < 0) {
      deck = deck.concat(shuffle(pool)); // pool exhausted: start reusing
      i = deck.findIndex((x) => !mine.has(x) && !theirs.has(x));
    }
    if (i < 0) i = deck.findIndex((x) => !mine.has(x));
    if (i < 0) i = 0; // pool smaller than the opponent count: repeats unavoidable
    const [task] = deck.splice(i, 1);
    assignments[attacker.id][target.id] = task;
    mine.add(task);
    theirs.add(task);
  }
  return assignments;
}

export function endGame(game) {
  if (game.status === 'ended') return;
  game.status = 'ended';
  game.endedAt = Date.now();
  game.endReason = 'host'; // ended early: victor decided by score
}

/** For each player, the set of players who hold a mission on them. */
function huntersOf(game) {
  const ids = game.players.map((p) => p.id);
  const hunters = new Map(ids.map((id) => [id, new Set()]));
  const assigned = Object.entries(game.assignments || {});
  if (!assigned.length) for (const id of ids) ids.forEach((o) => o !== id && hunters.get(id).add(o));
  for (const [a, targets] of assigned) for (const t of Object.keys(targets)) hunters.get(t)?.add(a);
  return hunters;
}

/**
 * Replays every hit in order to work out who is alive.
 * Rule: a player falls once every one of their hunters (players with a mission on
 * them) who is still alive has struck them, with at least one strike landed.
 * A fall can cascade: if X falls, anyone whose only missing hunter was X falls too.
 */
export function derive(game) {
  const ids = game.players.map((p) => p.id);
  const hunters = huntersOf(game);
  const attackers = new Map(ids.map((id) => [id, new Set()]));
  const alive = new Set(ids);
  const diedAt = new Map();
  const deaths = [];
  const hits = [...game.hits].sort((a, b) => a.at - b.at);

  for (const hit of hits) {
    if (!attackers.has(hit.targetId)) continue;
    attackers.get(hit.targetId).add(hit.attackerId);
    for (;;) {
      const candidates = [...alive].filter((id) => {
        if (alive.size < 2 || !attackers.get(id).size) return false;
        return [...hunters.get(id)].filter((h) => alive.has(h)).every((h) => attackers.get(id).has(h));
      });
      if (!candidates.length) break;
      let dying = candidates;
      if (dying.length === alive.size) {
        // Never wipe out everyone at once: whoever landed the final blow survives.
        const spared = dying.includes(hit.attackerId) ? hit.attackerId : dying[0];
        dying = dying.filter((id) => id !== spared);
        if (!dying.length) break;
      }
      for (const id of dying) {
        alive.delete(id);
        diedAt.set(id, hit.at);
        deaths.push({ playerId: id, at: hit.at, hitId: hit.id });
      }
    }
  }
  // Missions still possible: an alive hunter who hasn't struck an alive target yet.
  let pending = 0;
  for (const [a, targets] of Object.entries(game.assignments || {})) {
    if (!alive.has(a)) continue;
    for (const t of Object.keys(targets)) if (alive.has(t) && !attackers.get(t)?.has(a)) pending++;
  }
  return { alive, attackers, hunters, diedAt, deaths, hits, pending };
}

/**
 * Ranking: survivors first. Within each group, by score:
 *   +100 per opponent struck
 *   +0..50 speed bonus per strike (earlier in the game = more)
 *   -50 per strike taken
 *   -50 per undone strike when the striker had no task changes left
 * Ties: earlier last strike wins, then earlier join.
 */
export function rank(game, d, now = Date.now()) {
  const start = game.startedAt || now;
  const end = game.endedAt || now;
  const duration = Math.max(1, end - start);
  const rows = game.players.map((p) => {
    const dealt = d.hits.filter((h) => h.attackerId === p.id);
    const taken = d.hits.filter((h) => h.targetId === p.id).length;
    const speedBonus = dealt.reduce(
      (sum, h) => sum + MAX_SPEED_BONUS * Math.max(0, 1 - (h.at - start) / duration),
      0,
    );
    const penalty = game.penalties?.[p.id] || 0;
    const score = Math.round(dealt.length * POINTS_PER_HIT + speedBonus - taken * PENALTY_PER_HIT_TAKEN - penalty);
    return {
      playerId: p.id,
      alive: d.alive.has(p.id),
      diedAt: d.diedAt.get(p.id) || null,
      hitsDealt: dealt.length,
      hitsTaken: taken,
      speedBonus: Math.round(speedBonus),
      penalty,
      score,
      lastHitAt: dealt.length ? dealt[dealt.length - 1].at : Infinity,
      joinedAt: p.joinedAt,
    };
  });
  rows.sort(
    (a, b) =>
      b.alive - a.alive ||
      b.score - a.score ||
      a.lastHitAt - b.lastHitAt ||
      a.joinedAt - b.joinedAt,
  );
  return rows.map(({ lastHitAt, joinedAt, ...r }, i) => ({ ...r, rank: i + 1 }));
}

export function publicState(game, now = Date.now()) {
  const d = derive(game);
  const rankings = rank(game, d, now);
  const byId = Object.fromEntries(rankings.map((r) => [r.playerId, r]));
  return {
    code: game.code,
    status: game.status,
    createdAt: game.createdAt,
    startedAt: game.startedAt,
    endedAt: game.endedAt,
    endReason: game.endReason || null,
    now,
    seq: game.seq || 0,
    missionsEach: missionsPerPlayer(game.players.length),
    players: game.players.map((p) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      deadPhoto: d.alive.has(p.id) ? null : p.deadPhoto || null,
      joinedAt: p.joinedAt,
      alive: d.alive.has(p.id),
      diedAt: d.diedAt.get(p.id) || null,
      struckBy: [...d.attackers.get(p.id)],
      hunterCount: d.hunters.get(p.id).size,
      // Hunters still alive who haven't struck yet (a count only: who they are stays secret).
      pendingHunters: [...d.hunters.get(p.id)].filter((h) => d.alive.has(h) && !d.attackers.get(p.id).has(h)).length,
      frozenUntil: frozenUntil(game, p.id, now),
      hitsDealt: byId[p.id].hitsDealt,
      hitsTaken: byId[p.id].hitsTaken,
    })),
    hits: d.hits.map((h) => ({ ...h, contestable: canContest(game, h) })),
    undone: game.undone || [],
    rejoinRequests: openRejoins(game, now).map(({ id, playerId, at }) => ({ id, playerId, at })),
    deaths: d.deaths,
    rankings,
    winnerId: game.status === 'ended' && rankings.length ? rankings[0].playerId : null,
  };
}

export function playerView(game, player) {
  const mine = game.assignments[player.id] || {};
  return {
    player: { id: player.id, name: player.name, avatar: player.avatar },
    swapsLeft: MAX_SWAPS - (game.swaps?.[player.id] || 0),
    frozenUntil: frozenUntil(game, player.id),
    missions: Object.entries(mine).map(([targetId, task]) => ({
      targetId,
      task,
      hard: isHard(game, player.id, targetId),
      done: game.hits.some((h) => h.attackerId === player.id && h.targetId === targetId),
    })),
  };
}

export function addHit(game, attacker, { targetId }) {
  if (game.status !== 'active') fail(409, game.status === 'lobby' ? 'The game has not started yet.' : 'The game is over.');
  const before = derive(game);
  if (!before.alive.has(attacker.id)) fail(403, 'You have fallen and can no longer strike.');
  failIfFrozen(game, attacker.id);
  const target = game.players.find((p) => p.id === targetId) || fail(404, 'Target not found.');
  if (target.id === attacker.id) fail(400, 'You cannot target yourself.');
  if (!before.alive.has(target.id)) fail(409, `${target.name} has already fallen.`);
  if (game.hits.some((h) => h.attackerId === attacker.id && h.targetId === target.id)) {
    fail(409, `You already struck ${target.name}.`);
  }
  if (!game.assignments[attacker.id]?.[target.id]) fail(403, `${target.name} is not one of your targets.`);
  const hit = {
    id: newId(),
    attackerId: attacker.id,
    targetId: target.id,
    task: game.assignments[attacker.id]?.[target.id] || 'Secret mission',
    hard: isHard(game, attacker.id, target.id),
    at: Date.now(),
  };
  game.hits.push(hit);
  const after = derive(game);
  const newDeaths = after.deaths.filter((x) => !before.deaths.some((y) => y.playerId === x.playerId));
  if (after.alive.size <= 1 || after.pending === 0) {
    game.status = 'ended';
    game.endedAt = hit.at;
    // 'stalemate': several alive, but nobody has a target left to hunt.
    game.endReason = after.alive.size <= 1 ? 'last-standing' : 'stalemate';
  }
  return { hit, newDeaths };
}

/**
 * Swap one of your missions for a new task (MAX_SWAPS per player per game).
 * The new task is one not used anywhere in this game when possible.
 */
export function swapMission(game, player, targetId, poolTexts) {
  if (game.status !== 'active') fail(409, 'Tasks can only be changed while the game is on.');
  const d = derive(game);
  if (!d.alive.has(player.id)) fail(403, 'You have fallen and can no longer change tasks.');
  failIfFrozen(game, player.id);
  const mine = game.assignments[player.id] || {};
  const target = game.players.find((p) => p.id === targetId);
  if (!target || !(targetId in mine)) fail(404, 'That player is not one of your targets.');
  if (!d.alive.has(targetId)) fail(409, `${target.name} has already fallen.`);
  if (game.hits.some((h) => h.attackerId === player.id && h.targetId === targetId)) fail(409, `You already struck ${target.name}.`);
  if (isHard(game, player.id, targetId)) fail(409, "Hard tasks can't be changed.");
  game.swaps ||= {};
  const used = game.swaps[player.id] || 0;
  if (used >= MAX_SWAPS) fail(409, `You have already changed tasks ${MAX_SWAPS} times.`);

  const from = mine[targetId];
  mine[targetId] = freshTask(game, player.id, targetId, poolTexts) || fail(409, 'There are no other tasks to switch to.');
  game.swaps[player.id] = used + 1;
  (game.swapLog ||= []).push({ playerId: player.id, targetId, from, to: mine[targetId], at: Date.now() });
}

/** A replacement task for one mission: unused anywhere in this game when possible. */
function freshTask(game, attackerId, targetId, poolTexts) {
  const lc = (t) => t.toLowerCase();
  const mine = game.assignments[attackerId] || {};
  const inGame = new Set();
  for (const targets of Object.values(game.assignments)) for (const t of Object.values(targets)) inGame.add(lc(t));
  for (const h of [...game.hits, ...(game.undone || [])]) inGame.add(lc(h.task));
  const mineSet = new Set(Object.values(mine).map(lc));
  const onTarget = new Set(Object.values(game.assignments).map((m) => m[targetId]).filter(Boolean).map(lc));
  const pool = dedupe(poolTexts);
  let options = pool.filter((t) => !inGame.has(lc(t)));
  if (!options.length) options = pool.filter((t) => !mineSet.has(lc(t)) && !onTarget.has(lc(t)));
  if (!options.length) options = pool.filter((t) => lc(t) !== lc(mine[targetId] || ''));
  return options.length ? options[Math.floor(Math.random() * options.length)] : null;
}

/** Strikes can be contested while the game is on, and the final strike just after it ends the game. */
function canContest(game, hit) {
  if (hit.contest) return false;
  if (game.status === 'active') return true;
  if (game.status !== 'ended' || game.endReason === 'host') return false;
  return hit.at === Math.max(...game.hits.map((h) => h.at));
}

/** The struck player disputes a strike, e.g. the task wasn't done exactly. The host then rules. */
export function contestHit(game, player, hitId) {
  const hit = game.hits.find((h) => h.id === hitId) || fail(404, 'Strike not found.');
  if (hit.targetId !== player.id) fail(403, 'Only the player who was struck can contest it.');
  if (hit.contest) fail(409, hit.contest.status === 'pending' ? 'You already contested this strike.' : 'The host already ruled on this strike.');
  if (!canContest(game, hit)) fail(409, 'The game is over.');
  hit.contest = { status: 'pending', at: Date.now() };
  return hit;
}

/**
 * The host rules on a contested strike. Undo removes it (anyone it felled comes back), gives
 * the attacker a new HARD task for that target, freezes the attacker for FREEZE_MS, and
 * reopens a game the strike had ended. pools = { normal: [...texts], hard: [...texts] }.
 */
export function ruleContest(game, hitId, undo, pools) {
  const hit = game.hits.find((h) => h.id === hitId) || fail(404, 'Strike not found.');
  if (hit.contest?.status !== 'pending') fail(409, 'This strike is not waiting for a ruling.');
  const decidedAt = Date.now();
  if (!undo) {
    hit.contest = { ...hit.contest, status: 'upheld', decidedAt };
    return { hit, revived: [], reopened: false };
  }
  const before = derive(game);
  game.hits = game.hits.filter((h) => h !== hit);
  const undone = { ...hit, contest: { ...hit.contest, status: 'undone', decidedAt } };
  (game.undone ||= []).push(undone);
  const mine = game.assignments[hit.attackerId];
  if (mine && hit.targetId in mine) {
    const hard = freshTask(game, hit.attackerId, hit.targetId, pools.hard);
    mine[hit.targetId] = hard || freshTask(game, hit.attackerId, hit.targetId, pools.normal) || mine[hit.targetId];
    if (hard) ((game.hard ||= {})[hit.attackerId] ||= {})[hit.targetId] = true;
  }
  game.frozen ||= {};
  game.frozen[hit.attackerId] = Math.max(game.frozen[hit.attackerId] || 0, decidedAt) + FREEZE_MS;
  // The undo also costs a task change, or points when none are left.
  game.swaps ||= {};
  let cost = 'swap';
  if ((game.swaps[hit.attackerId] || 0) < MAX_SWAPS) game.swaps[hit.attackerId] = (game.swaps[hit.attackerId] || 0) + 1;
  else {
    cost = 'points';
    (game.penalties ||= {})[hit.attackerId] = (game.penalties[hit.attackerId] || 0) + UNDO_POINT_PENALTY;
  }
  undone.cost = cost;
  let reopened = false;
  if (game.status === 'ended' && game.endReason !== 'host') {
    const d = derive(game);
    if (d.alive.size > 1 && d.pending > 0) {
      game.status = 'active';
      game.endedAt = null;
      game.endReason = null;
      reopened = true;
    }
  }
  const after = derive(game);
  return { hit: undone, revived: [...after.alive].filter((id) => !before.alive.has(id)), reopened, cost };
}

/* ---------------- Rejoining on a phone that lost its saved login ---------------- */

const REJOIN_TTL = 10 * 60 * 1000;
const openRejoins = (game, now = Date.now()) =>
  (game.rejoins || []).filter((r) => r.status === 'pending' && now - r.at < REJOIN_TTL);

/**
 * A player asks to rejoin. From the network address they last used, they get their token
 * straight away; otherwise the host must approve on the big screen.
 */
export function requestRejoin(game, playerId, ip) {
  const player = game.players.find((p) => p.id === playerId) || fail(404, 'That player is not in this game.');
  if (ip && player.lastIp === ip) return { approved: true, player };
  game.rejoins = (game.rejoins || []).filter((r) => r.playerId !== playerId && Date.now() - r.at < REJOIN_TTL);
  const request = { id: newId(), secret: newId(12), playerId, ip, at: Date.now(), status: 'pending' };
  game.rejoins.push(request);
  return { approved: false, player, request };
}

export function decideRejoin(game, requestId, approve) {
  const request = openRejoins(game).find((r) => r.id === requestId) || fail(404, 'That rejoin request has expired.');
  request.status = approve ? 'approved' : 'denied';
  request.decidedAt = Date.now();
  const player = game.players.find((p) => p.id === request.playerId);
  if (approve && player && request.ip) player.lastIp = request.ip;
  return request;
}

/** The waiting phone polls this with its secret; the token is only ever sent to that phone. */
export function rejoinStatus(game, requestId, secret) {
  const request = (game.rejoins || []).find((r) => r.id === requestId && r.secret === secret) || fail(404, 'Rejoin request not found.');
  const expired = request.status === 'pending' && Date.now() - request.at >= REJOIN_TTL;
  const player = game.players.find((p) => p.id === request.playerId);
  return {
    status: expired ? 'expired' : request.status,
    ...(request.status === 'approved' && player ? { playerId: player.id, token: player.token, name: player.name, code: game.code } : {}),
  };
}

/** Returns the photo URLs to delete once the change is saved. */
export function voidHit(game, hitId) {
  const hit = game.hits.find((h) => h.id === hitId) || fail(404, 'Strike not found.');
  game.hits = game.hits.filter((h) => h !== hit);
  return [hit.photo];
}

export const gameFiles = (game) => [
  ...game.players.flatMap((p) => [p.avatar, p.deadPhoto]),
  ...[...game.hits, ...(game.undone || [])].map((h) => h.photo),
];
