import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import HomeAnimation from '../components/HomeAnimation.jsx';
import SoundPanel from '../components/SoundPanel.jsx';
import SoundUnlock from '../components/SoundUnlock.jsx';
import { api } from '../lib/api.js';
import { audioCtx, homeAmbience, lobbyLoop, thunder } from '../lib/audio.js';

export default function Home() {
  const navigate = useNavigate();
  const [resumeOpen, setResumeOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Lobby music plus rain and building hum. Browsers hold the sound until the first click or key.
  useEffect(() => {
    const music = lobbyLoop();
    const amb = homeAmbience();
    amb.setVolume(0.45);
    return () => {
      music.stop();
      amb.stop();
    };
  }, []);

  async function start() {
    audioCtx();
    setBusy(true);
    setError('');
    try {
      const game = await api.createGame(); // fresh join code every time
      navigate(`/tutorial/${game.code}`);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  async function resume(e) {
    e.preventDefault();
    audioCtx();
    const c = code.trim().toUpperCase();
    if (!c) return;
    setBusy(true);
    setError('');
    try {
      await api.getGame(c);
      navigate(`/host/${c}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <main className="home">
      <HomeAnimation onLightning={() => thunder(0.35)} />
      <SoundUnlock label="🔊 Click anywhere to turn on the music" />
      <div className="home-sound">
        <SoundPanel unlock={false} voice={false} />
      </div>
      <div className="home-content">
        <p className="kicker">Surveillance feed · secret missions</p>
        <h1 className="title glitch" data-text="ASSASSIN">
          ASSASSIN
        </h1>
        <p className="tagline">Trust no one. Everyone here wants you dead.</p>

        {!resumeOpen ? (
          <div className="home-buttons">
            <button className="btn btn-red btn-xl" onClick={start} disabled={busy}>
              {busy ? 'Preparing…' : 'Start game'}
            </button>
            <button className="btn btn-ghost btn-xl" onClick={() => setResumeOpen(true)} disabled={busy}>
              Resume
            </button>
          </div>
        ) : (
          <form className="resume-form" onSubmit={resume}>
            <input
              autoFocus
              className="code-input"
              placeholder="GAME CODE"
              value={code}
              maxLength={8}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
            />
            <div className="home-buttons">
              <button className="btn btn-red btn-xl" disabled={busy || !code}>
                {busy ? 'Finding…' : 'Resume game'}
              </button>
              <button type="button" className="btn btn-ghost btn-xl" onClick={() => setResumeOpen(false)}>
                Back
              </button>
            </div>
          </form>
        )}
        {error && <p className="error">{error}</p>}
      </div>
      <nav className="home-footer">
        <Link to="/join">Join as player</Link>
        <span>·</span>
        <Link to="/admin">Admin</Link>
      </nav>
    </main>
  );
}
