import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import CameraCapture from '../components/CameraCapture.jsx';
import { api, session } from '../lib/api.js';
import { deny, joinConfirmed } from '../lib/audio.js';

export default function Join() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [code, setCode] = useState((params.get('code') || '').toUpperCase());
  const [name, setName] = useState('');
  const [selfie, setSelfie] = useState('');
  const [deadPhoto, setDeadPhoto] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showRejoin, setShowRejoin] = useState(params.get('rejoin') === '1');
  const existing = code.length >= 4 ? session.get(code) : null;

  // Look the game up as the code is typed: feedback before the photos, and the rejoin list.
  const [game, setGame] = useState(null); // null: unknown · 'missing' · the game state
  useEffect(() => {
    setGame(null);
    if (code.length < 5) return undefined;
    let live = true;
    api
      .getGame(code)
      .then((g) => live && setGame(g))
      .catch(() => live && setGame('missing'));
    return () => {
      live = false;
    };
  }, [code]);
  const gameStatus = game === 'missing' ? 'missing' : game?.status;
  const started = gameStatus === 'active' || gameStatus === 'ended';

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (!selfie) return setError('Snap a selfie first. It is your avatar.');
    if (!deadPhoto) return setError('Take your playing-dead photo too.');
    setBusy(true);
    try {
      const res = await api.join(code, { name, avatar: selfie, deadPhoto });
      session.set(res.code, { playerId: res.playerId, token: res.token, name: name.trim() });
      joinConfirmed();
      navigate(`/play/${res.code}`);
    } catch (err) {
      deny();
      setError(err.message);
      setBusy(false);
    }
  }

  const enterAs = (res) => {
    session.set(res.code, { playerId: res.playerId, token: res.token, name: res.name });
    joinConfirmed();
    navigate(`/play/${res.code}`);
  };

  return (
    <main className="mobile join">
      <Link to="/" className="mini-brand">
        ASSASSIN
      </Link>
      <h1 className="mobile-title">{started ? 'Back to the hunt' : 'Join the hunt'}</h1>

      {existing && (
        <div className="panel continue">
          <p>
            You already joined <b>{code}</b> as <b>{existing.name}</b> on this phone.
          </p>
          <button className="btn btn-red" onClick={() => navigate(`/play/${code}`)}>
            Continue as {existing.name}
          </button>
        </div>
      )}

      <label className="join-code">
        Game code
        <input
          className="code-input"
          value={code}
          placeholder="ABCDE"
          maxLength={8}
          autoCapitalize="characters"
          autoComplete="off"
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
        />
      </label>
      {gameStatus === 'missing' && <p className="error">No game with that code.</p>}

      {game && game !== 'missing' && game.players.length > 0 && (started || showRejoin) && (
        <RejoinPicker game={game} onIn={enterAs} />
      )}

      {gameStatus === 'lobby' && !showRejoin && game.players.length > 0 && (
        <button className="btn btn-ghost" onClick={() => setShowRejoin(true)}>
          Already joined on another phone? Rejoin
        </button>
      )}

      {!started && (
        <form onSubmit={submit} className="join-form">
          <label>
            Your name
            <input value={name} maxLength={24} placeholder="Agent name" onChange={(e) => setName(e.target.value)} />
          </label>

          <div className="label">1 · Selfie (your avatar)</div>
          <CameraCapture facing="user" square value={selfie} onChange={setSelfie} hint="Show us your face, assassin" />

          <div className="label">2 · You, playing dead</div>
          <p className="muted small join-note">
            Hand your phone to someone and play dead while they take the photo. It stays secret, and goes up on the big screen only
            when you fall.
          </p>
          <CameraCapture facing="environment" value={deadPhoto} onChange={setDeadPhoto} hint="You, dramatically dead" />

          {error && <p className="error">{error}</p>}
          <button
            className="btn btn-red btn-xl"
            disabled={busy || !code || !name.trim() || !selfie || !deadPhoto || gameStatus === 'missing'}
          >
            {busy ? 'Joining…' : 'Join game'}
          </button>
        </form>
      )}
    </main>
  );
}

/**
 * Rejoin as a player already in the game. From the same phone network address the player last
 * used, it's instant; otherwise the host approves on the big screen while this phone waits.
 */
function RejoinPicker({ game, onIn }) {
  const [pick, setPick] = useState(null);
  const [wait, setWait] = useState(null); // { requestId, secret, name }
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const onInRef = useRef(onIn);
  onInRef.current = onIn;

  useEffect(() => {
    if (!wait) return undefined;
    let live = true;
    let timer;
    const poll = async () => {
      try {
        const r = await api.rejoinStatus(game.code, wait.requestId, wait.secret);
        if (!live) return;
        if (r.status === 'approved') return onInRef.current(r);
        if (r.status === 'denied' || r.status === 'expired') {
          deny();
          setError(r.status === 'denied' ? 'The host did not approve that. Ask them, then try again.' : 'The request expired. Try again.');
          setWait(null);
          return;
        }
      } catch {
        /* network blip: keep polling */
      }
      if (live) timer = setTimeout(poll, 2000);
    };
    poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [wait, game.code]);

  async function rejoin() {
    setBusy(true);
    setError('');
    try {
      const r = await api.rejoin(game.code, pick.id);
      if (r.status === 'approved') return onIn(r);
      setWait(r);
    } catch (e) {
      deny();
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (wait) {
    return (
      <section className="panel rejoin">
        <h2>Waiting for the host…</h2>
        <p>
          The big screen is asking the host to let <b>{wait.name}</b> back in. Keep this screen open.
        </p>
        <div className="spinner" aria-hidden="true" />
        <button className="btn btn-ghost" onClick={() => setWait(null)}>
          Cancel
        </button>
      </section>
    );
  }

  return (
    <section className="panel rejoin">
      <h2>Already in this game?</h2>
      <p className="muted small">Tap your name to get back in, whatever happened to your phone or browser.</p>
      <div className="rejoin-grid">
        {game.players.map((p) => (
          <button key={p.id} className={`rejoin-player ${pick?.id === p.id ? 'picked' : ''}`} onClick={() => setPick(p)}>
            <img src={p.avatar} alt="" />
            <span>{p.name}</span>
          </button>
        ))}
      </div>
      {pick && (
        <button className="btn btn-red btn-xl" onClick={rejoin} disabled={busy}>
          {busy ? 'Checking…' : `Rejoin as ${pick.name}`}
        </button>
      )}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
