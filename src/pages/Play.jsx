import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import FeedDuel from '../components/FeedDuel.jsx';
import { api, session } from '../lib/api.js';
import {
  deny,
  fallenAlarm,
  freezeSound,
  holdTick,
  missionReveal,
  phoneHuntBegins,
  screenAlert,
  strikeSent,
  struckAlarm,
  victorJingle,
} from '../lib/audio.js';
import SoundPanel from '../components/SoundPanel.jsx';
import { fillTask, playerMap, splitTask, timeSince, useGame } from '../lib/useGame.js';
import { fallRevealAt, lastHit, secsLeft, useServerNow, veil, victorRevealAt } from '../lib/grace.js';

export default function Play() {
  const { code: rawCode } = useParams();
  const code = rawCode.toUpperCase();
  const sess = session.get(code);
  const [me, setMe] = useState(null);
  const [meError, setMeError] = useState('');
  const [targetId, setTargetId] = useState(null);
  const [toast, setToast] = useState(null);
  const [alarm, setAlarm] = useState(null); // { kind: 'struck' | 'fallen', by }

  function showToast(text, tone = 'info') {
    setToast({ text, tone, id: Date.now() });
  }

  const stateRef = useRef(null);
  const [retry, setRetry] = useState(0);
  const { state, loading, connected, epoch } = useGame(sess ? code : null, (e) => {
    if (!sess) return;
    if (e.type === 'start') {
      navigator.vibrate?.(200);
      phoneHuntBegins();
      showToast('The hunt has begun. Choose your target.', 'good');
    }
    // The victor is announced on this phone by the effect below, once the contest window is over.
    if (e.type === 'ended') return;
    if (e.type === 'contest' || e.type === 'undo' || e.type === 'upheld') {
      const pm = playerMap(stateRef.current);
      const A = pm[e.hit.attackerId]?.name;
      const T = pm[e.hit.targetId]?.name;
      const mineA = e.hit.attackerId === sess.playerId;
      const mineT = e.hit.targetId === sess.playerId;
      if (e.type === 'contest' && mineA) showToast(`⚖ ${T} is contesting your strike. The host will decide.`, 'bad');
      if (e.type === 'undo' && mineA) {
        navigator.vibrate?.([400, 100, 400]);
        freezeSound();
        showToast(e.cost === 'points' ? 'Strike undone. No task changes left: −50 points.' : 'Strike undone. It cost you one task change.', 'bad');
      }
      if (e.type === 'undo' && mineT) showToast(`✓ Contest won. ${A}'s strike was undone.`, 'good');
      if (e.type === 'upheld' && mineT) showToast(`The host says ${A}'s strike stands.`, 'bad');
      if (e.type === 'upheld' && mineA) showToast(`Your strike on ${T} stands.`, 'good');
      if (e.type === 'undo' && e.reopened) showToast('A strike was undone. The hunt is back on!', 'good');
      return;
    }
    if (e.type !== 'hit') return;
    // Falls are only announced after the contest window (see the effects below), so a strike that
    // fells someone looks like any other strike for now.
    if (e.hit.targetId === sess.playerId) {
      navigator.vibrate?.([300, 120, 300, 120, 300]);
      const fatal = e.deaths.some((d) => d.playerId === sess.playerId);
      setAlarm({ kind: 'struck', id: e.hit.id, by: e.hit.attackerId, fatal });
    } else {
      // Someone else was struck: get everyone to look up from their missions.
      navigator.vibrate?.([250, 100, 250]);
      screenAlert('hit');
      if (e.hit.attackerId !== sess.playerId) showToast('🚨 A strike just landed. Look at the big screen!', 'bad');
    }
  });

  stateRef.current = state;

  // Hold back falls and the victor until the contest window is over, as the big screen does.
  const now = useServerNow(state);
  const { view, hidden, victorHidden } = veil(state, now);
  const revealedFalls = state ? state.deaths.filter((d) => !hidden.has(d.playerId)).map((d) => d.playerId).join(',') : null;
  const seenFalls = useRef(null);
  useEffect(() => {
    if (revealedFalls === null || !sess) return;
    const ids = revealedFalls ? revealedFalls.split(',') : [];
    const prev = seenFalls.current;
    seenFalls.current = new Set(ids);
    if (!prev) return; // first load: nothing new to announce
    const fresh = ids.filter((id) => !prev.has(id));
    if (!fresh.length) return;
    if (fresh.includes(sess.playerId)) {
      navigator.vibrate?.([800, 200, 800, 200, 1500]);
      setAlarm({ kind: 'fallen', id: `fall-${Date.now()}` });
    } else {
      navigator.vibrate?.([500, 150, 500]);
      screenAlert('death');
      showToast('🚑 Someone has fallen. Look at the big screen!', 'bad');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealedFalls]);
  const victorKey = state ? (state.status === 'ended' && !victorHidden ? state.endedAt || 1 : 0) : null;
  const seenVictor = useRef(null);
  useEffect(() => {
    if (victorKey === null) return undefined;
    const prev = seenVictor.current;
    seenVictor.current = victorKey;
    if (prev === null || !victorKey || prev === victorKey) return undefined;
    const t = setTimeout(() => {
      navigator.vibrate?.([200, 100, 200, 100, 600]);
      victorJingle();
      showToast('🏆 The hunt is over. Look at the big screen!', 'good');
    }, stateRef.current?.endReason === 'host' ? 0 : 2500);
    return () => clearTimeout(t);
  }, [victorKey]);
  // Server clock minus this phone's clock, measured when each state arrives (for countdowns).
  const skew = useMemo(() => (state?.now ? state.now - Date.now() : 0), [state]);
  const hitCount = state?.hits.length;
  const status = state?.status;
  const playerCount = state?.players.length;
  useEffect(() => {
    if (!sess || !status) return undefined;
    let live = true;
    let timer;
    api
      .me(code, sess.token)
      .then((m) => {
        if (!live) return;
        setMe(m);
        setMeError('');
      })
      .catch((e) => {
        if (!live) return;
        // Only the server saying "not in this game" ends the session; anything else is retried.
        if (e.status === 401) setMeError(e.message);
        else timer = setTimeout(() => setRetry((n) => n + 1), 3000);
      });
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, status, hitCount, playerCount, epoch, retry]);

  useEffect(() => {
    if (!alarm) return undefined;
    const stop = alarm.kind === 'fallen' ? fallenAlarm() : struckAlarm();
    const t = setTimeout(() => setAlarm(null), alarm.kind === 'fallen' ? 6000 : 4000);
    return () => {
      clearTimeout(t);
      stop();
    };
  }, [alarm]);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  if (!sess) return <Navigate to={`/join?code=${code}`} replace />;
  if (loading) return <main className="mobile center-screen">Loading…</main>;
  if (!state) {
    return (
      <main className="mobile center-screen">
        <h2>This game no longer exists</h2>
        <Link className="btn btn-red" to="/join" onClick={() => session.clear(code)}>
          Join another game
        </Link>
      </main>
    );
  }
  if (meError) {
    return (
      <main className="mobile center-screen">
        <h2>This phone is not signed in to game {code}</h2>
        <p className="muted">{meError}</p>
        <Link className="btn btn-red" to={`/join?code=${code}&rejoin=1`} onClick={() => session.clear(code)}>
          Rejoin the game
        </Link>
      </main>
    );
  }

  const pm = playerMap(view);
  const self = pm[sess.playerId];
  if (!self) return <main className="mobile center-screen">Loading…</main>;
  const finalTarget = pm[lastHit(state)?.targetId];

  const missions = Object.fromEntries((me?.missions || []).map((m) => [m.targetId, m]));
  // Only the players you hold a mission on: half your opponents plus one.
  const others = state.players.filter((p) => p.id !== self.id && missions[p.id]);
  const missingStrikes = self.pendingHunters ?? 0;
  const myRank = state.rankings.find((r) => r.playerId === self.id);

  return (
    <main className="mobile play">
      {!connected && <div className="conn-banner">Reconnecting… keep this screen open</div>}
      <header className="me-bar">
        <img src={self.avatar} alt="" className={self.alive ? '' : 'dead'} />
        <div>
          <b>{self.name}</b>
          <small>
            Game {code} ·{' '}
            {status === 'lobby'
              ? 'Lobby'
              : self.onHold
                ? 'On hold'
                : status === 'active'
                  ? self.alive
                    ? 'Alive'
                    : 'Fallen'
                  : victorHidden
                    ? 'Final strike…'
                    : 'Game over'}
          </small>
        </div>
        {status !== 'lobby' && (
          <div className="me-stats">
            <span title="Your strikes">⚔ {self.hitsDealt}</span>
            <span title="Hits taken">✚ {self.hitsTaken}</span>
          </div>
        )}
        <SoundPanel music={false} unlock={false} />
      </header>

      {status === 'lobby' && (
        <section className="waiting-room">
          <img className="big-avatar" src={self.avatar} alt="" />
          <h2>You're in, {self.name}</h2>
          <p className="muted">Waiting for the host to start the game… Keep this screen open.</p>
          <div className="mini-grid">
            {state.players.map((p) => (
              <img key={p.id} src={p.avatar} alt={p.name} title={p.name} />
            ))}
          </div>
          <p className="muted small">{state.players.length} assassins in the lobby</p>
        </section>
      )}

      {status === 'active' && !self.alive && (
        <section className="fallen-screen">
          {self.deadPhoto ? <img className="body-shot" src={self.deadPhoto} alt="You, playing dead" /> : <div className="fallen-x">✕</div>}
          <h2>You have fallen</h2>
          <p className="muted">
            Struck by: {self.struckBy.map((id) => pm[id]?.name).filter(Boolean).join(', ')}
          </p>
          <p>
            You landed <b>{self.hitsDealt}</b> strike{self.hitsDealt === 1 ? '' : 's'}. Watch the big screen for the rest of the
            hunt.
          </p>
        </section>
      )}

      {status !== 'lobby' && self.onHold && (
        <HoldScreen state={state} self={self} pm={pm} until={fallRevealAt(state, self.id)} now={now} />
      )}

      {status === 'ended' && victorHidden && !self.onHold && (
        <section className="ended-screen hold-screen">
          <span className="kicker">⚖ Final strike</span>
          <h2>Any objections?</h2>
          <p className="muted">
            {finalTarget ? `${finalTarget.name} can still contest the last strike. ` : ''}The victor is announced when the window
            closes.
          </p>
          {secsLeft(victorRevealAt(state), now) !== null ? (
            <div className="grace-count">{secsLeft(victorRevealAt(state), now)}</div>
          ) : (
            <p>The host is ruling…</p>
          )}
        </section>
      )}

      {status === 'active' && self.alive && !self.onHold && (
        <section>
          <div className="danger-meter">
            {missingStrikes === 0
              ? 'No hunters left to strike you.'
              : `${missingStrikes} more hunter${missingStrikes === 1 ? '' : 's'} must strike you before you fall. Who? That's the fun part.`}
          </div>
          <h2 className="section-title">Your targets ({others.length})</h2>
          <p className="muted small">
            You have missions on {others.length} of your {state.players.length - 1} opponents. Tap a name to reveal the
            mission. Keep your screen hidden!
            {me && ` Task changes left: ${me.swapsLeft}.`}
          </p>
          <ul className="targets">
            {others.map((p) => {
              const done = missions[p.id]?.done;
              const disabled = !p.alive || p.onHold || done;
              return (
                <li key={p.id}>
                  <button
                    className={`target ${!p.alive ? 'dead' : ''} ${p.onHold && !done ? 'held' : ''} ${done ? 'done' : ''}`}
                    disabled={disabled}
                    onClick={() => {
                      missionReveal();
                      setTargetId(p.id);
                    }}
                  >
                    <img src={p.avatar} alt="" />
                    <span className="target-name">{p.name}</span>
                    <span className={`chip ${missions[p.id]?.hard && !done ? 'hard' : ''}`}>
                      {!p.alive ? 'Fallen' : done ? 'Struck ✓' : p.onHold ? '⚖ On hold' : missions[p.id]?.hard ? 'HARD ›' : 'Mission ›'}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {status === 'ended' && !victorHidden && (
        <section className="ended-screen">
          <span className="kicker">Game over</span>
          {state.winnerId && (
            <>
              <img className="big-avatar winner" src={pm[state.winnerId]?.avatar} alt="" />
              <h2>{state.winnerId === self.id ? 'You are the victor! ♛' : `${pm[state.winnerId]?.name} is the victor`}</h2>
            </>
          )}
          {myRank && (
            <p>
              You placed <b>#{myRank.rank}</b> of {state.players.length} · {myRank.hitsDealt} strikes · {myRank.hitsTaken} hits taken
              · {myRank.score} pts
            </p>
          )}
        </section>
      )}

      {status !== 'lobby' && <StrikesOnYou state={state} self={self} code={code} token={sess.token} />}

      {status !== 'lobby' && state.hits.length > 0 && (
        <section>
          <h2 className="section-title">Recent strikes</h2>
          <ul className="feed compact">
            {[...state.hits]
              .reverse()
              .slice(0, 8)
              .map((h) => (
                <li key={h.id}>
                  <FeedDuel attacker={pm[h.attackerId]} target={pm[h.targetId]} />
                  <div>
                    <b>{pm[h.attackerId]?.name}</b> struck <b>{pm[h.targetId]?.name}</b>
                    <small>{timeSince(h.at - state.startedAt)} in</small>
                  </div>
                </li>
              ))}
          </ul>
        </section>
      )}

      {targetId && pm[targetId] && (
        <MissionSheet
          code={code}
          token={sess.token}
          target={pm[targetId]}
          mission={missions[targetId]}
          swapsLeft={me?.swapsLeft ?? 0}
          onSwapped={(view) => setMe(view)}
          onClose={() => setTargetId(null)}
          onStruck={() => {
            setTargetId(null);
            showToast(`Strike on ${pm[targetId].name} broadcast to the big screen!`, 'good');
          }}
        />
      )}

      {alarm && (
        <div className={`phone-alarm ${alarm.kind}`} onClick={() => setAlarm(null)}>
          <div className="grain" />
          {alarm.kind === 'fallen' ? (
            <>
              <div className="fallen-x">✕</div>
              <div className="phone-alarm-title">You have fallen</div>
              <p>Every hunter still standing got you. Brutal.</p>
            </>
          ) : (
            <>
              <div className="phone-alarm-icon">⚠</div>
              <div className="phone-alarm-title">You've been struck</div>
              <p>by {pm[alarm.by]?.name || 'an assassin'}. Check the big screen.</p>
              <p className="small">
                {alarm.fatal
                  ? "That's your last strike. Not done exactly as written? Contest it now, before the big screen calls it."
                  : 'Not done exactly as written? Contest it under “Strikes on you”.'}
              </p>
            </>
          )}
        </div>
      )}

      {/* Falling overrides the freeze: a fallen player sees the fallen screen instead. */}
      {status === 'active' && self.alive && !self.onHold && self.frozenUntil && (
        <FrozenOverlay
          key={self.frozenUntil}
          until={self.frozenUntil}
          skew={skew}
          cost={(state.undone || []).filter((h) => h.attackerId === self.id).at(-1)?.cost}
          strikes={<StrikesOnYou state={state} self={self} code={code} token={sess.token} openOnly />}
          onThaw={() => {
            missionReveal();
            showToast('You are unfrozen. Your HARD task is waiting.', 'good');
          }}
        />
      )}

      {toast && (
        <div key={toast.id} className={`toast ${toast.tone}`} onClick={() => setToast(null)}>
          {toast.text}
        </div>
      )}
    </main>
  );
}

/** A task with its phrase rule shown as a label: exact words, or variations allowed. */
function TaskText({ task }) {
  const { main, rule, strict } = splitTask(task);
  return (
    <>
      <p>{main}</p>
      {rule && <span className={`task-rule ${strict ? 'strict' : ''}`}>{strict ? `🎯 ${rule}` : `≈ ${rule}`}</span>}
    </>
  );
}

/**
 * Strikes landed on this player, each with a Contest button while it can still be disputed.
 * openOnly: just the ones that can still be contested or await a ruling (for the frozen screen).
 */
/** The struck player's own screen during the contest window, before their fall is announced. */
function HoldScreen({ state, self, pm, until, now }) {
  const decisive = state.hits.find((h) => h.id === state.deaths.find((d) => d.playerId === self.id)?.hitId);
  const secs = secsLeft(until, now);
  return (
    <section className="fallen-screen hold-screen">
      <span className="kicker">⚖ Last chance to object</span>
      <h2>That strike would take you out</h2>
      <p className="muted">
        {pm[decisive?.attackerId]?.name || 'An assassin'} struck you, and it's the last strike you can take. If the task wasn't
        done exactly as written, contest it below.
      </p>
      {secs === null ? <p>The host is ruling on your contest…</p> : <div className="grace-count">{secs}</div>}
    </section>
  );
}

function StrikesOnYou({ state, self, code, token, openOnly = false }) {
  const pm = playerMap(state);
  const mine = state.hits
    .filter((h) => h.targetId === self.id && (!openOnly || h.contestable || h.contest?.status === 'pending'))
    .reverse();
  if (!mine.length) return null;
  return (
    <section>
      <h2 className="section-title">{openOnly ? "⚠ You've been struck" : 'Strikes on you'}</h2>
      <ul className="strikes-on-you">
        {mine.map((h) => (
          <ContestRow key={h.id} hit={h} attacker={pm[h.attackerId]} selfName={self.name} code={code} token={token} />
        ))}
      </ul>
    </section>
  );
}

function ContestRow({ hit, attacker, selfName, code, token }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function contest() {
    setBusy(true);
    setError('');
    try {
      await api.contest(code, token, hit.id);
      setConfirm(false);
    } catch (e) {
      deny();
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="contest-row">
      <div className="contest-who">
        <img src={attacker?.avatar} alt="" />
        <b>{attacker?.name}</b> struck you
      </div>
      <div className="mission small-mission">
        <TaskText task={fillTask(hit.task, selfName)} />
      </div>
      {hit.contest?.status === 'pending' && <span className="chip">⚖ Contested: the host will decide on the big screen</span>}
      {hit.contest?.status === 'upheld' && <span className="chip">⚖ Contested: the strike stands</span>}
      {!hit.contest && hit.contestable && !confirm && (
        <button className="btn btn-ghost" onClick={() => setConfirm(true)}>
          ⚖ Contest this strike
        </button>
      )}
      {confirm && (
        <div className="swap-confirm">
          <p>Say you didn't do it exactly as written? The host hears both sides and decides on the big screen.</p>
          <div className="row">
            <button className="btn btn-ghost" onClick={() => setConfirm(false)} disabled={busy}>
              Cancel
            </button>
            <button className="btn btn-red" onClick={contest} disabled={busy}>
              {busy ? 'Sending…' : 'Contest strike'}
            </button>
          </div>
        </div>
      )}
      {error && <p className="error">{error}</p>}
    </li>
  );
}

/** Full-screen punishment after an undone strike: nothing but FROZEN and a countdown. */
function FrozenOverlay({ until, skew, cost, strikes, onThaw }) {
  const [now, setNow] = useState(() => Date.now() + skew);
  const thawed = useRef(false);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + skew), 250);
    return () => clearInterval(t);
  }, [skew]);
  const left = Math.max(0, until - now);
  useEffect(() => {
    if (left > 0 || thawed.current) return;
    thawed.current = true;
    onThaw();
  }, [left, onThaw]);
  if (left <= 0) return null;
  const s = Math.ceil(left / 1000);
  return (
    <div className="frozen-overlay" role="alertdialog" aria-label="Frozen">
      <div className="frost" aria-hidden="true" />
      <div className="frozen-icon">❄</div>
      <div className="frozen-title">FROZEN</div>
      <div className="frozen-clock">
        {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
      </div>
      <p>Your strike was undone after a contest. When the timer ends, you get a HARD task for that player.</p>
      {cost && <p>{cost === 'points' ? 'You had no task changes left, so you lost 50 points.' : 'It also used up one of your task changes.'}</p>}
      <div className="frozen-strikes">{strikes}</div>
    </div>
  );
}

const HOLD_MS = 5000;

/** Press and hold for `ms` to confirm. Letting go early cancels. */
function HoldButton({ ms = HOLD_MS, disabled, onComplete, children }) {
  const [progress, setProgress] = useState(0);
  const raf = useRef(0);
  const holding = useRef(false);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  function begin() {
    if (disabled || holding.current) return;
    holding.current = true;
    const start = performance.now();
    let second = 0;
    holdTick(0);
    navigator.vibrate?.(30);
    const tick = (now) => {
      if (!holding.current) return;
      const p = Math.min(1, (now - start) / ms);
      setProgress(p);
      if (p >= 1) {
        holding.current = false;
        navigator.vibrate?.(250);
        Promise.resolve(onComplete()).finally(() => setProgress(0));
        return;
      }
      const s = Math.floor((p * ms) / 1000);
      if (s > second) {
        second = s;
        holdTick(s);
        navigator.vibrate?.(30);
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }

  function release() {
    if (!holding.current) return;
    holding.current = false;
    cancelAnimationFrame(raf.current);
    setProgress(0);
  }

  const left = Math.ceil(((1 - progress) * ms) / 1000);
  const isKey = (e) => e.key === ' ' || e.key === 'Enter';
  return (
    <button
      type="button"
      className={`btn btn-red btn-xl hold-btn ${progress > 0 ? 'holding' : ''}`}
      disabled={disabled}
      style={{ '--p': progress }}
      onPointerDown={begin}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
      onKeyDown={(e) => isKey(e) && !e.repeat && (e.preventDefault(), begin())}
      onKeyUp={(e) => isKey(e) && release()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="hold-fill" aria-hidden="true" />
      <span className="hold-label">{progress > 0 && progress < 1 ? `Keep holding… ${left}` : children}</span>
    </button>
  );
}

function MissionSheet({ code, token, target, mission, swapsLeft, onSwapped, onClose, onStruck }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmSwap, setConfirmSwap] = useState(false);

  async function swap() {
    setBusy(true);
    setError('');
    try {
      const view = await api.swap(code, token, target.id);
      missionReveal();
      onSwapped(view);
      setConfirmSwap(false);
    } catch (e) {
      deny();
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    setBusy(true);
    setError('');
    try {
      await api.hit(code, token, { targetId: target.id });
      strikeSent();
      onStruck();
    } catch (e) {
      deny();
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <button className="sheet-close" onClick={onClose} aria-label="Close">
          ✕
        </button>
        <div className="sheet-target">
          <img src={target.avatar} alt="" />
          <div>
            <span className="kicker">Target</span>
            <h2>{target.name}</h2>
          </div>
        </div>

        <div className={`mission ${mission?.hard ? 'hard' : ''}`}>
          <span className="kicker">{mission?.hard ? '🔥 HARD mission' : 'Your secret mission'}</span>
          {mission ? <TaskText task={fillTask(mission.task, target.name)} /> : <p>Loading…</p>}
        </div>
        <ol className="steps">
          <li>Get {target.name} to do it without them realizing.</li>
          <li>Done? Hold the button below for 5 seconds.</li>
          <li>The big screen announces your strike.</li>
        </ol>
        <HoldButton disabled={!mission || busy} onComplete={submit}>
          {busy ? 'Striking…' : 'Hold 5 s · Mission done'}
        </HoldButton>
        {error && <p className="error">{error}</p>}
        {mission?.hard ? (
          <p className="muted small">Hard tasks can't be changed. You earned this one.</p>
        ) : !confirmSwap ? (
          <button className="btn btn-ghost" disabled={!mission || swapsLeft < 1 || busy} onClick={() => setConfirmSwap(true)}>
            🔄 Change this task ({swapsLeft} of 2 left)
          </button>
        ) : (
          <div className="swap-confirm">
            <p>
              Swap for a new random task? You can only do this <b>{swapsLeft === 1 ? 'once more' : 'twice'}</b> per game.
            </p>
            <div className="row">
              <button className="btn btn-ghost" onClick={() => setConfirmSwap(false)} disabled={busy}>
                Keep it
              </button>
              <button className="btn btn-red" onClick={swap} disabled={busy}>
                {busy ? 'Swapping…' : 'Change task'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
