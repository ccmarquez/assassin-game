import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import QRCode from 'qrcode';
import FeedDuel from '../components/FeedDuel.jsx';
import StrikeOverlay from '../components/StrikeOverlay.jsx';
import SoundPanel from '../components/SoundPanel.jsx';
import StoryMode from '../components/StoryMode.jsx';
import { api } from '../lib/api.js';
import {
  VICTOR_TIMELINE,
  arenaLoop,
  deny,
  gavel,
  holdTick,
  huntBegins,
  lobbyLoop,
  playerJoined,
  victorSequence,
} from '../lib/audio.js';
import { contestLine, finalGraceLine, graceLine, huntOverLine, undoneLine, upheldLine, victorLine } from '../lib/quips.js';
import { fallRevealAt, lastHit, secsLeft, useServerNow, veil, victorRevealAt } from '../lib/grace.js';
import { speak } from '../lib/speech.js';
import { fillTask, playerMap, splitTask, timeSince, useGame } from '../lib/useGame.js';

export default function Host() {
  const { code } = useParams();
  const [queue, setQueue] = useState([]);
  const [voice, setVoice] = useState(() => localStorage.getItem('assassin:voice') !== 'off');
  const stateRef = useRef();

  const { state, loading } = useGame(code, (e) => {
    if (e.type === 'join' || e.type === 'rejoin-request') playerJoined();
    if (e.type === 'start') huntBegins();
    if (e.type === 'contest' || e.type === 'undo' || e.type === 'upheld') {
      const pm = playerMap(stateRef.current);
      const A = pm[e.hit.attackerId]?.name || 'the assassin';
      const T = pm[e.hit.targetId]?.name || 'the victim';
      gavel();
      if (voiceRef.current) {
        const line = e.type === 'contest' ? contestLine(T, A) : e.type === 'undo' ? undoneLine(A, T) : upheldLine(A, T);
        speak(line, { pitch: 0.9, rate: 0.95 });
      }
    }
    if (e.type === 'hit') {
      const pm = playerMap(stateRef.current);
      const attacker = pm[e.hit.attackerId];
      const target = pm[e.hit.targetId];
      if (!attacker || !target) return;
      const items = [{ kind: 'hit', hit: e.hit, attacker, target }];
      for (const d of e.deaths) {
        if (!pm[d.playerId]) continue;
        items.push({
          kind: 'death',
          player: { ...pm[d.playerId], deadPhoto: d.deadPhoto },
          killer: d.playerId === target.id ? attacker : null,
        });
      }
      setQueue((q) => [...q, ...items]);
    }
  });
  stateRef.current = state;
  const voiceRef = useRef(voice);
  voiceRef.current = voice;

  const shift = useCallback(() => setQueue((q) => q.slice(1)), []);

  // A fall (and the victor) is announced only after the 20-second contest window.
  const now = useServerNow(state);
  const { view, hidden, victorHidden } = veil(state, now);
  const head = queue[0];
  const headDeath = head?.kind === 'death' ? head.player.id : null;
  // Undone before it was announced: the player is alive again, so there's no fall to show.
  const headStale = !!headDeath && !!state && !state.players.some((p) => p.id === headDeath && !p.alive);
  const headHeld = !!headDeath && !headStale && hidden.has(headDeath);
  useEffect(() => {
    if (headStale) shift();
  }, [headStale, shift]);

  function toggleVoice() {
    localStorage.setItem('assassin:voice', voice ? 'off' : 'on');
    setVoice(!voice);
  }

  if (loading) return <main className="center-screen">Loading…</main>;
  if (!state) {
    return (
      <main className="center-screen">
        <h2>Game {code} not found</h2>
        <Link className="btn btn-red" to="/">
          Back home
        </Link>
      </main>
    );
  }

  // Nothing animating: dialogs may show (also while a fall waits out its contest window).
  const calm = !queue.length || headHeld;
  const showVictor = state.status === 'ended' && !queue.length && !victorHidden;
  const finalTarget = playerMap(state)[lastHit(state)?.targetId];

  return (
    <>
      {state.status === 'lobby' && <Lobby state={state} />}
      {(state.status === 'active' || (state.status === 'ended' && !showVictor)) && (
        <Arena state={view} voice={voice} toggleVoice={toggleVoice} ducked={queue.length > 0} />
      )}
      {showVictor && <Victor state={state} voice={voice} />}
      {headHeld && (
        <GraceCard key={headDeath} player={head.player} until={fallRevealAt(state, headDeath)} now={now} voice={voice} final={state.status === 'ended'} />
      )}
      {!queue.length && state.status === 'ended' && victorHidden && finalTarget && (
        <GraceCard key={`final-${finalTarget.id}`} player={finalTarget} until={victorRevealAt(state)} now={now} voice={voice} final />
      )}
      {calm && state.status !== 'lobby' && <ContestDialog state={state} />}
      {calm && !state.hits.some((h) => h.contest?.status === 'pending') && <RejoinDialog state={state} />}
      {head && !headHeld && !headStale && (
        <StrikeOverlay key={head.kind === 'hit' ? head.hit.id : `death-${head.player.id}`} item={head} voice={voice} onDone={shift} />
      )}
    </>
  );
}

/* ---------------- Shared ---------------- */

/** Runs a music loop while mounted; lowers it while `ducked`. */
function useMusic(start, ducked = false, volume = 1) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current = start();
    return () => ref.current.stop();
  }, [start]);
  useEffect(() => {
    ref.current?.setVolume(ducked ? 0.08 : volume);
  }, [ducked, volume]);
}

/* ---------------- Lobby ---------------- */

function useJoinUrl(code) {
  const [base, setBase] = useState(window.location.origin);
  useEffect(() => {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)) return;
    // The host screen is on localhost: show the LAN address so phones can reach it.
    api
      .info()
      .then(({ lanIps }) => {
        if (lanIps[0]) {
          const port = window.location.port ? `:${window.location.port}` : '';
          setBase(`${window.location.protocol}//${lanIps[0]}${port}`);
        }
      })
      .catch(() => {});
  }, []);
  return { base, url: `${base}/join?code=${code}` };
}

function Lobby({ state }) {
  const { base, url } = useJoinUrl(state.code);
  const [qr, setQr] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useMusic(lobbyLoop);

  useEffect(() => {
    QRCode.toDataURL(url, { margin: 1, width: 360 }).then(setQr).catch(() => {});
  }, [url]);

  async function start() {
    setBusy(true);
    setError('');
    try {
      await api.start(state.code);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const count = state.players.length;
  return (
    <main className="lobby">
      <div className="corner-tools">
        <SoundPanel />
      </div>
      <header className="lobby-head">
        <div className="lobby-code-block">
          <span className="kicker">Join code</span>
          <div className="lobby-code">{state.code}</div>
          <p className="lobby-url">
            Go to <b>{base.replace(/^https?:\/\//, '')}/join</b> and enter the code, or scan:
          </p>
        </div>
        {qr && <img className="qr" src={qr} alt={`QR code for ${url}`} />}
      </header>

      <section className="lobby-players">
        <h2>
          Assassins in the room <span className="count">{count}</span>
        </h2>
        {count === 0 ? (
          <p className="muted waiting">Waiting for the first assassin to join…</p>
        ) : (
          <div className="player-grid">
            {state.players.map((p) => (
              <figure key={p.id} className="player-tile pop-in">
                <img src={p.avatar} alt="" />
                <figcaption>{p.name}</figcaption>
              </figure>
            ))}
          </div>
        )}
      </section>

      <footer className="lobby-foot">
        {error && <p className="error">{error}</p>}
        <button className="btn btn-red btn-xl" onClick={start} disabled={busy || count < 2}>
          {count < 2 ? `Need ${2 - count} more to start` : busy ? 'Starting…' : `Start game · ${count} players`}
        </button>
      </footer>
    </main>
  );
}

/* ---------------- Contest window ---------------- */

/** Holds the news of a fall (or the victor) while the struck player can still contest. */
function GraceCard({ player, until, now, voice, final }) {
  const secs = secsLeft(until, now);
  useEffect(() => {
    if (!voice) return undefined;
    return speak(final ? finalGraceLine(player.name) : graceLine(player.name), { pitch: 0.9, rate: 0.95 });
  }, [player.name, voice, final]);
  useEffect(() => {
    if (secs !== null && secs > 0 && secs <= 5) holdTick(5 - secs);
  }, [secs]);
  return (
    <div className="grace-card">
      <div className="grace-inner">
        <span className="kicker">⚖ Last chance to object</span>
        <img src={player.avatar} alt="" />
        <h2>{secs === null ? 'The host is ruling…' : `${player.name} has ${secs}s to contest`}</h2>
        <p className="muted">
          {final ? 'That may be the final strike. ' : ''}If the task wasn't done exactly as written, {player.name} can contest it
          from their phone now.
        </p>
        {secs !== null && <div className={`grace-count ${secs <= 5 ? 'urgent' : ''}`}>{secs}</div>}
      </div>
    </div>
  );
}

/* ---------------- Arena (game in progress) ---------------- */

function useNow(interval = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), interval);
    return () => clearInterval(t);
  }, [interval]);
  return now;
}

function Arena({ state, voice, toggleVoice, ducked }) {
  const now = useNow();
  const skew = useMemo(() => (state.now ? state.now - Date.now() : 0), [state]);
  const pm = playerMap(state);
  const alive = state.players.filter((p) => p.alive).length;
  const feed = [...state.hits].reverse();
  const [ending, setEnding] = useState(false);
  useMusic(arenaLoop, ducked, 0.7);

  return (
    <main className="arena">
      <header className="arena-head">
        <div className="arena-brand">ASSASSIN</div>
        <div className="stat">
          <span>Code</span>
          <b>{state.code}</b>
        </div>
        <div className="stat">
          <span>Time</span>
          <b>{timeSince((state.endedAt || now) - state.startedAt)}</b>
        </div>
        <div className="stat">
          <span>Alive</span>
          <b>
            {alive}/{state.players.length}
          </b>
        </div>
        <div className="stat">
          <span>Strikes</span>
          <b>{state.hits.length}</b>
        </div>
        <div className="arena-actions">
          <SoundPanel />
          <button className="btn btn-ghost" onClick={toggleVoice} title="Narrator voice">
            {voice ? '🗣 Voice on' : '🔈 Voice off'}
          </button>
          {state.status === 'active' && (
            <button className="btn btn-red" onClick={() => setEnding(true)}>
              End game
            </button>
          )}
        </div>
      </header>

      <section className="sky">
        {state.players.map((p) => (
          <figure key={p.id} className={`sky-tile ${p.alive ? '' : 'dead'} ${p.deadPhoto ? 'body' : ''}`}>
            <div className="sky-img">
              <img src={p.deadPhoto || p.avatar} alt="" />
              {!p.alive && <span className="fallen-stamp">FALLEN</span>}
              {p.alive && p.frozenUntil > now + skew && (
                <span className="frozen-badge" title="Frozen after an undone strike">
                  ❄ {timeSince(p.frozenUntil - now - skew + 999)}
                </span>
              )}
            </div>
            <figcaption>{p.name}</figcaption>
            <div className="pips" title={`Struck by ${p.struckBy.length} of ${p.hunterCount} hunters`}>
              {Array.from({ length: p.hunterCount }, (_, i) => (
                <span key={i} className={i < p.struckBy.length ? 'hit' : ''} />
              ))}
            </div>
            <small>
              ⚔ {p.hitsDealt} · ✚ {p.hitsTaken}
            </small>
          </figure>
        ))}
      </section>

      {ending && <EndGameDialog state={state} onClose={() => setEnding(false)} />}
      <aside className="side">
        <section className="panel">
          <h3>Leaderboard</h3>
          <ol className="leader">
            {state.rankings.slice(0, 6).map((r) => (
              <li key={r.playerId} className={r.alive ? '' : 'dead'}>
                <span className="rank">{r.rank}</span>
                <img src={pm[r.playerId]?.avatar} alt="" />
                <span className="name">{pm[r.playerId]?.name}</span>
                <span className="score">{r.score}</span>
              </li>
            ))}
          </ol>
        </section>
        <section className="panel feed-panel">
          <h3>Strike feed</h3>
          {feed.length === 0 && <p className="muted">No strikes yet. The hunt is on…</p>}
          <ul className="feed">
            {feed.map((h) => (
              <li key={h.id}>
                <FeedDuel attacker={pm[h.attackerId]} target={pm[h.targetId]} />
                <div>
                  <b>{pm[h.attackerId]?.name}</b> struck <b>{pm[h.targetId]?.name}</b>
                  <p>{fillTask(h.task, pm[h.targetId]?.name || '')}</p>
                  {h.contest && (
                    <small className="contest-tag">⚖ {h.contest.status === 'pending' ? 'Contested: waiting for a ruling' : 'Contested: the strike stands'}</small>
                  )}
                  <small>{timeSince(h.at - state.startedAt)} in</small>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </aside>
    </main>
  );
}

/** Someone asks to take over a player from a phone the game doesn't recognise. */
function RejoinDialog({ state }) {
  const req = (state.rejoinRequests || [])[0];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setBusy(false);
    setError('');
  }, [req?.id]);
  if (!req) return null;
  const P = playerMap(state)[req.playerId];
  if (!P) return null;

  async function decide(approve) {
    setBusy(true);
    setError('');
    try {
      await api.decideRejoin(state.code, req.id, approve);
    } catch (err) {
      deny();
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="dialog-backdrop">
      <div className="dialog contest-dialog">
        <span className="kicker">📱 Rejoin request</span>
        <h2>{P.name} wants to rejoin on a new phone</h2>
        <div className="contest-duel">
          <figure>
            <img src={P.avatar} alt="" />
            <figcaption>{P.name}</figcaption>
          </figure>
        </div>
        <p className="muted">
          Approve only if it's really {P.name} holding that phone. Their old phone keeps working too.
        </p>
        {error && <p className="error">{error}</p>}
        <div className="row">
          <button className="btn btn-ghost" disabled={busy} onClick={() => decide(false)}>
            Deny
          </button>
          <button className="btn btn-red" disabled={busy} onClick={() => decide(true)}>
            Approve
          </button>
        </div>
      </div>
    </div>
  );
}

/** The host rules on a contested strike: undo it, or let it stand. */
function ContestDialog({ state }) {
  const hit = state.hits.find((h) => h.contest?.status === 'pending');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setBusy(false);
    setError('');
  }, [hit?.id]);
  if (!hit) return null;
  const pm = playerMap(state);
  const A = pm[hit.attackerId];
  const T = pm[hit.targetId];
  const { main, rule, strict } = splitTask(fillTask(hit.task, T?.name || ''));
  const fell = T && !T.alive;

  async function decide(undo) {
    setBusy(true);
    setError('');
    try {
      await api.ruling(state.code, hit.id, undo);
    } catch (err) {
      deny();
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="dialog-backdrop">
      <div className="dialog contest-dialog">
        <span className="kicker">⚖ Strike contested</span>
        <h2>{T?.name} says it doesn't count</h2>
        <div className="contest-duel">
          <figure>
            <img src={A?.avatar} alt="" />
            <figcaption>{A?.name}</figcaption>
          </figure>
          <span>struck</span>
          <figure className="victim">
            <img src={T?.avatar} alt="" />
            <figcaption>{T?.name}</figcaption>
          </figure>
        </div>
        <div className="mission">
          <span className="kicker">The task</span>
          <p>{main}</p>
          {rule && <span className={`task-rule ${strict ? 'strict' : ''}`}>{rule}</span>}
        </div>
        <p className="muted">
          Hear both sides, then decide. Undoing it {fell ? `brings ${T?.name} back to life, ` : ''}freezes {A?.name}'s phone for 5
          minutes, gives {A?.name} a HARD task for {T?.name}, and uses up one of {A?.name}'s task changes (or costs 50
          points if none are left).
        </p>
        {error && <p className="error">{error}</p>}
        <div className="row">
          <button className="btn btn-ghost" disabled={busy} onClick={() => decide(false)}>
            Strike stands
          </button>
          <button className="btn btn-red" disabled={busy} onClick={() => decide(true)}>
            Undo strike
          </button>
        </div>
      </div>
    </div>
  );
}

function EndGameDialog({ state, onClose }) {
  const [password, setPassword] = useState(() => sessionStorage.getItem('assassin:admin') || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const survivors = state.players.filter((p) => p.alive).length;

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.end(state.code, password);
      sessionStorage.setItem('assassin:admin', password);
    } catch (err) {
      deny();
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <form className="dialog" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <span className="kicker">Admin only</span>
        <h2>End the game now?</h2>
        <p className="muted">
          {survivors} assassins are still alive. The victor will be the survivor with the best score: strikes landed, how fast
          they struck, and fewest hits taken.
        </p>
        <input type="password" autoFocus placeholder="Admin password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <p className="error">{error}</p>}
        <div className="row">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Keep playing
          </button>
          <button className="btn btn-red" disabled={!password || busy}>
            {busy ? 'Ending…' : 'End game & crown victor'}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ---------------- Victor ---------------- */

function Victor({ state, voice }) {
  const navigate = useNavigate();
  const pm = playerMap(state);
  const winner = pm[state.winnerId];
  const top = state.rankings[0];
  const survivors = state.rankings.filter((r) => r.alive).length;
  // stage 0: darkness + drumroll · 1: the reveal · 2: standings
  const [stage, setStage] = useState(winner ? 0 : 2);
  const [story, setStory] = useState(false);
  const earlyEnd = state.endReason === 'host' || survivors > 1;
  const penalties = state.rankings.some((r) => r.penalty > 0);

  useEffect(() => {
    if (!winner) return undefined;
    const stop = victorSequence();
    const cancels = [];
    const timers = [
      setTimeout(() => setStage(1), VICTOR_TIMELINE.reveal),
      setTimeout(() => setStage(2), VICTOR_TIMELINE.board),
    ];
    if (voice) {
      timers.push(setTimeout(() => cancels.push(speak(huntOverLine(), { pitch: 0.88, rate: 0.92 })), 400));
      timers.push(
        setTimeout(() => cancels.push(speak(victorLine(winner.name), { pitch: 0.9, rate: 0.92 })), VICTOR_TIMELINE.reveal + 1200),
      );
    }
    return () => {
      timers.forEach(clearTimeout);
      cancels.forEach((c) => c());
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (stage === 0) {
    return (
      <main className="victor-intro" onClick={() => setStage(2)}>
        <div className="grain" />
        <div className="search-beam b1" />
        <div className="search-beam b2" />
        <p className="intro-line l1">The hunt is over</p>
        <p className="intro-line l2">{earlyEnd ? 'The survivors have been judged' : 'One assassin remains'}</p>
      </main>
    );
  }

  return (
    <main className={`victor ${stage === 1 ? 'revealing quakeA' : ''}`} onClick={() => stage === 1 && setStage(2)}>
      <div className="grain" />
      {stage === 1 && <div className="flash-once gold" />}
      <div className="victor-rays" aria-hidden="true" />
      <div className="fireworks" aria-hidden="true">
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i} style={{ left: `${10 + ((i * 29) % 80)}%`, top: `${8 + ((i * 17) % 40)}%`, animationDelay: `${1 + i * 1.1}s` }} />
        ))}
      </div>
      <div className="confetti" aria-hidden="true">
        {Array.from({ length: 50 }, (_, i) => (
          <span key={i} style={{ left: `${(i * 37) % 100}%`, animationDelay: `${(i % 10) * 0.35}s` }} />
        ))}
      </div>
      {winner ? (
        <section className="victor-hero">
          <span className="kicker">The victor</span>
          <div className="victor-crown">♛</div>
          <img className="victor-img" src={winner.avatar} alt="" />
          <h1 className="victor-name glitch-text gold" data-text={winner.name}>
            {winner.name}
          </h1>
          <p className="muted">
            {earlyEnd
              ? `Game ended by the host with ${survivors} alive. Victor decided by strikes, speed and fewest hits taken`
              : 'Last assassin standing'}
            {' · '}
            {top.hitsDealt} strikes · {top.hitsTaken} hits taken · {top.score} pts
          </p>
        </section>
      ) : (
        <h1 className="victor-name">No assassins joined</h1>
      )}

      {stage === 2 && (
        <>
          <section className="panel results">
            <h3>Final standings</h3>
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Assassin</th>
                  <th>Status</th>
                  <th>Strikes</th>
                  <th>Speed bonus</th>
                  <th>Hits taken</th>
                  {penalties && <th>Penalty</th>}
                  <th>Score</th>
                </tr>
              </thead>
              <tbody>
                {state.rankings.map((r) => (
                  <tr key={r.playerId} className={r.alive ? '' : 'dead'}>
                    <td>{r.rank}</td>
                    <td className="who">
                      <img src={pm[r.playerId]?.avatar} alt="" /> {pm[r.playerId]?.name}
                    </td>
                    <td>{r.alive ? 'Alive' : 'Fallen'}</td>
                    <td>{r.hitsDealt}</td>
                    <td>+{r.speedBonus}</td>
                    <td>{r.hitsTaken}</td>
                    {penalties && <td>{r.penalty ? `−${r.penalty}` : ''}</td>}
                    <td>
                      <b>{r.score}</b>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">
              Survivors rank first. Score = 100 per strike + up to 50 speed bonus per strike (earlier is more) − 50 per hit taken
              {penalties ? ' − 50 per undone strike when no task changes were left' : ''}.
            </p>
          </section>

          <div className="row wrap center">
            <button className="btn btn-red btn-xl" onClick={() => setStory(true)}>
              ▶ See what happened
            </button>
            <button className="btn btn-ghost btn-xl" onClick={() => navigate('/')}>
              New game
            </button>
          </div>
        </>
      )}
      {story && <StoryMode state={state} voice={voice} onClose={() => setStory(false)} />}
    </main>
  );
}
