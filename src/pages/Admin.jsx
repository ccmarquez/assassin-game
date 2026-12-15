import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import FeedDuel from '../components/FeedDuel.jsx';
import { adminApi } from '../lib/api.js';
import { downloadPipeSample, downloadTemplate, parseTaskFile } from '../lib/taskParser.js';
import { fillTask, playerMap } from '../lib/useGame.js';
import { narratorInfo, speak, stopSpeech } from '../lib/speech.js';

const PW_KEY = 'assassin:admin';


// Each player gets missions on half their opponents plus one (see server/game.js).
const missionsEach = (n) => Math.floor((n - 1) / 2) + 1;
function maxPlayers(pool) {
  let n = 1;
  while ((n + 1) * missionsEach(n + 1) <= pool) n++;
  return n;
}

export default function Admin() {
  const [password, setPassword] = useState(() => sessionStorage.getItem(PW_KEY) || '');
  const [authed, setAuthed] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState('');
  const [tab, setTab] = useState('tasks');
  const client = useMemo(() => adminApi(password), [password]);

  useEffect(() => {
    if (!password) return;
    client
      .check()
      .then(() => {
        setAuthed(true);
        sessionStorage.setItem(PW_KEY, password);
      })
      .catch((e) => {
        setAuthed(false);
        setError(e.message);
        sessionStorage.removeItem(PW_KEY);
      });
  }, [client, password]);

  if (!authed) {
    return (
      <main className="admin center-screen">
        <h1 className="mini-title">Admin</h1>
        <form
          className="admin-login"
          onSubmit={(e) => {
            e.preventDefault();
            setError('');
            setPassword(input);
          }}
        >
          <input type="password" placeholder="Admin password" value={input} autoFocus onChange={(e) => setInput(e.target.value)} />
          <button className="btn btn-red">Enter</button>
        </form>
        {error && <p className="error">{error}</p>}
        <Link to="/" className="muted">
          ← Home
        </Link>
      </main>
    );
  }

  return (
    <main className="admin">
      <header className="admin-head">
        <Link to="/" className="mini-brand">
          ASSASSIN
        </Link>
        <nav className="tabs">
          <button className={tab === 'tasks' ? 'on' : ''} onClick={() => setTab('tasks')}>
            Tasks
          </button>
          <button className={tab === 'games' ? 'on' : ''} onClick={() => setTab('games')}>
            Games
          </button>
          <button className={tab === 'narrator' ? 'on' : ''} onClick={() => setTab('narrator')}>
            Narrator
          </button>
        </nav>
        <button
          className="btn btn-ghost"
          onClick={() => {
            sessionStorage.removeItem(PW_KEY);
            setPassword('');
            setAuthed(false);
          }}
        >
          Log out
        </button>
      </header>
      {tab === 'tasks' && <Tasks client={client} />}
      {tab === 'games' && <Games client={client} />}
      {tab === 'narrator' && <Narrator />}
    </main>
  );
}

/* ---------------- Tasks ---------------- */

const LEVELS = {
  normal: { label: 'Normal', note: 'Dealt at the start of every game and used for task changes.' },
  hard: { label: 'Hard', note: 'Only handed out when a contested strike is undone: the striker gets one of these.' },
};

function Tasks({ client }) {
  const [tasks, setTasks] = useState([]);
  const [level, setLevel] = useState('normal');
  const [preview, setPreview] = useState(null); // { fileName, tasks }
  const [single, setSingle] = useState('');
  const [filter, setFilter] = useState('');
  const [msg, setMsg] = useState(null);
  const L = LEVELS[level];
  const other = level === 'normal' ? 'hard' : 'normal';

  const load = useCallback(() => client.tasks().then(setTasks).catch((e) => setMsg({ error: e.message })), [client]);
  useEffect(() => {
    load();
  }, [load]);

  const ofLevel = tasks.filter((t) => t.level === level);
  const count = (l) => tasks.filter((t) => t.level === l).length;

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setMsg(null);
    try {
      const parsed = await parseTaskFile(file);
      if (!parsed.length) throw new Error('No tasks found in that file.');
      setPreview({ fileName: file.name, tasks: parsed });
    } catch (err) {
      setMsg({ error: `Could not read ${file.name}: ${err.message}` });
    }
  }

  async function importTasks(mode) {
    if (mode === 'replace' && !window.confirm(`Replace all ${ofLevel.length} ${L.label} tasks with ${preview.tasks.length} from ${preview.fileName}?`)) return;
    try {
      const r = await client.addTasks(preview.tasks, mode, level);
      setMsg({ ok: `Imported ${r.added} ${L.label} task(s)${r.skipped ? `, skipped ${r.skipped} duplicate(s)` : ''}. ${L.label} pool now has ${r.total}.` });
      setPreview(null);
      load();
    } catch (err) {
      setMsg({ error: err.message });
    }
  }

  async function addOne(e) {
    e.preventDefault();
    if (!single.trim()) return;
    try {
      await client.addTasks([single], 'append', level);
      setSingle('');
      load();
    } catch (err) {
      setMsg({ error: err.message });
    }
  }

  async function remove(id) {
    await client.deleteTask(id).catch((err) => setMsg({ error: err.message }));
    load();
  }

  async function move(id) {
    await client.setLevel(id, other).catch((err) => setMsg({ error: err.message }));
    load();
  }

  async function restoreBuiltin() {
    try {
      const r = await client.restoreBuiltin();
      setMsg({ ok: r.added ? `Added ${r.added} built-in task(s). Pool now has ${r.total}.` : 'All built-in tasks are already in the pool.' });
      load();
    } catch (err) {
      setMsg({ error: err.message });
    }
  }

  async function clearLevel() {
    if (!window.confirm(`Delete every ${L.label} task? Games will fall back to the built-in ${L.label} tasks until you upload more.`)) return;
    await client.clearTasks(level).catch((err) => setMsg({ error: err.message }));
    load();
  }

  const shown = ofLevel.filter((t) => t.text.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="admin-body">
      <div className="level-tabs" role="tablist">
        {Object.entries(LEVELS).map(([key, l]) => (
          <button
            key={key}
            role="tab"
            aria-selected={level === key}
            className={`btn ${level === key ? 'btn-red' : 'btn-ghost'}`}
            onClick={() => {
              setLevel(key);
              setPreview(null);
              setMsg(null);
            }}
          >
            {key === 'hard' ? '🔥 ' : ''}
            {l.label} tasks ({count(key)})
          </button>
        ))}
      </div>
      <p className="muted">{L.note}</p>

      <section className="panel">
        <h2>Upload {L.label} tasks</h2>
        <p className="muted">
          Excel (.xlsx, .xls), CSV, or a pipe-delimited text file. Put tasks in a column headed <code>Task</code>, or one task per line. A single
          line like <code>task one|task two|task three</code> also works. Use <code>{'{name}'}</code> to insert the target's name, e.g.{' '}
          <code>Make {'{name}'} hold a plate</code>. For phrases, end with <code>(exact words only)</code> or{' '}
          <code>(variations OK, e.g. …)</code>.
        </p>
        <div className="row wrap">
          <label className="btn btn-red file-btn">
            Choose file…
            <input type="file" accept=".xlsx,.xls,.xlsm,.ods,.csv,.txt,.psv,.tsv" hidden onChange={onFile} />
          </label>
          <button className="btn btn-ghost" onClick={downloadTemplate}>
            Excel template
          </button>
          <button className="btn btn-ghost" onClick={downloadPipeSample}>
            Pipe-delimited sample
          </button>
        </div>

        {preview && (
          <div className="preview">
            <h3>
              {preview.tasks.length} task(s) found in {preview.fileName}
            </h3>
            <ol className="preview-list">
              {preview.tasks.slice(0, 50).map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ol>
            {preview.tasks.length > 50 && <p className="muted">…and {preview.tasks.length - 50} more</p>}
            <div className="row wrap">
              <button className="btn btn-red" onClick={() => importTasks('append')}>
                Add to {L.label} pool
              </button>
              <button className="btn btn-ghost" onClick={() => importTasks('replace')}>
                Replace {L.label} pool
              </button>
              <button className="btn btn-ghost" onClick={() => setPreview(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
        {msg?.ok && <p className="ok">{msg.ok}</p>}
        {msg?.error && <p className="error">{msg.error}</p>}
      </section>

      <section className="panel">
        <div className="row spread wrap">
          <h2>
            {L.label} pool ({ofLevel.length})
          </h2>
          <div className="row wrap">
            <input placeholder="Search tasks" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <button className="btn btn-ghost" onClick={restoreBuiltin} title="Re-add any missing built-in Normal and Hard tasks (duplicates are skipped)">
              Restore built-in tasks
            </button>
            <button className="btn btn-ghost danger" onClick={clearLevel} disabled={!ofLevel.length}>
              Clear {L.label}
            </button>
          </div>
        </div>
        <form className="row" onSubmit={addOne}>
          <input
            className="grow"
            placeholder={`Add a ${L.label} task, e.g. Make {name} say "pineapple"`}
            value={single}
            onChange={(e) => setSingle(e.target.value)}
          />
          <button className="btn btn-red" disabled={!single.trim()}>
            Add
          </button>
        </form>
        {!ofLevel.length && <p className="muted">This pool is empty. Games will use the built-in {L.label} tasks.</p>}
        {level === 'normal' && ofLevel.length > 0 && (
          <p className="muted small">
            Every mission in a game is unique. With {ofLevel.length} Normal tasks that holds for up to{' '}
            <b>{maxPlayers(ofLevel.length)} players</b>. Bigger games reuse some tasks, but never twice for the same player.
          </p>
        )}
        <ul className="task-list">
          {shown.map((t) => (
            <li key={t.id}>
              <span>{t.text}</span>
              <button className="btn btn-ghost btn-sm" onClick={() => move(t.id)} title={`Move to ${LEVELS[other].label}`}>
                → {LEVELS[other].label}
              </button>
              <button className="icon-btn" onClick={() => remove(t.id)} title="Delete task">
                ✕
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/* ---------------- Games ---------------- */

function Games({ client }) {
  const [games, setGames] = useState([]);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => client.games().then(setGames).catch((e) => setError(e.message)), [client]);
  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  const act = (fn, confirmText) => async () => {
    if (confirmText && !window.confirm(confirmText)) return;
    try {
      await fn();
      load();
    } catch (e) {
      setError(e.message);
    }
  };

  return (
    <div className="admin-body">
      {error && <p className="error">{error}</p>}
      {!games.length && <p className="muted">No games yet.</p>}
      {games.map((g) => {
        const pm = playerMap(g);
        const isOpen = open === g.code;
        return (
          <section key={g.code} className="panel game-row">
            <div className="row spread wrap">
              <button className="game-summary" onClick={() => setOpen(isOpen ? null : g.code)}>
                <b className="code">{g.code}</b>
                <span className={`status ${g.status}`}>{g.status}</span>
                <span className="muted">
                  {g.players.length} players · {g.hits.length} strikes · {new Date(g.createdAt).toLocaleString()}
                </span>
              </button>
              <div className="row wrap">
                <Link className="btn btn-ghost" to={`/host/${g.code}`} target="_blank">
                  Host screen
                </Link>
                <Link className="btn btn-red" to={`/admin/report/${g.code}`} target="_blank">
                  Report
                </Link>
                {g.status !== 'ended' && (
                  <button className="btn btn-ghost" onClick={act(() => client.endGame(g.code), `End game ${g.code} now?`)}>
                    End
                  </button>
                )}
                <button className="btn btn-ghost danger" onClick={act(() => client.deleteGame(g.code), `Delete game ${g.code} and all its photos?`)}>
                  Delete
                </button>
              </div>
            </div>

            {isOpen && (
              <div className="game-detail">
                <h3>Players</h3>
                <div className="admin-players">
                  {g.players.map((p) => (
                    <div key={p.id} className={`admin-player ${p.alive ? '' : 'dead'}`}>
                      <img src={p.avatar} alt="" />
                      <span>{p.name}</span>
                      <small>
                        ⚔ {p.hitsDealt} · ✚ {p.hitsTaken}
                      </small>
                      {g.status === 'lobby' && (
                        <button className="icon-btn" title="Remove player" onClick={act(() => client.kick(g.code, p.id), `Remove ${p.name}?`)}>
                          ✕
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <h3>Strikes</h3>
                {!g.hits.length && <p className="muted">None yet.</p>}
                <ul className="feed">
                  {g.hits.map((h) => (
                    <li key={h.id}>
                      {h.photo ? (
                        <a href={h.photo} target="_blank" rel="noreferrer">
                          <img className="feed-proof" src={h.photo} alt="" />
                        </a>
                      ) : (
                        <FeedDuel attacker={pm[h.attackerId]} target={pm[h.targetId]} />
                      )}
                      <div className="grow">
                        <b>{pm[h.attackerId]?.name}</b> struck <b>{pm[h.targetId]?.name}</b>
                        <p>{fillTask(h.task, pm[h.targetId]?.name || '')}</p>
                        <small>{new Date(h.at).toLocaleTimeString()}</small>
                      </div>
                      <button
                        className="btn btn-ghost danger"
                        onClick={act(() => client.voidHit(g.code, h.id), 'Void this strike? Deaths are recalculated.')}
                      >
                        Void
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

/* ---------------- Narrator ---------------- */

const SAMPLE =
  "Ooh! We have a strike! Ana just got Ben. Ben, darling, you had one job. Ben has fallen! Pour one out. Actually, don't. We need those drinks.";

function Narrator() {
  const [info, setInfo] = useState(null);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    // Voices load asynchronously in some browsers; check again shortly.
    narratorInfo().then(setInfo);
    const t = setTimeout(() => narratorInfo().then(setInfo), 800);
    return () => {
      clearTimeout(t);
      stopSpeech();
    };
  }, []);

  function test() {
    if (playing) {
      stopSpeech();
      setPlaying(false);
      return;
    }
    setPlaying(true);
    speak(SAMPLE, { onEnd: () => setPlaying(false) });
  }

  return (
    <div className="admin-body">
      <section className="panel">
        <h2>Narrator voice</h2>
        <p>
          Now using: <b>{info?.label || 'checking…'}</b>
        </p>
        <button className="btn btn-red" onClick={test}>
          {playing ? '■ Stop' : '▶ Test the narrator'}
        </button>
        {info?.kind === 'browser' && (
          <div className="tips">
            <h3>Make it sound more human</h3>
            <ul>
              <li>
                <b>Best: a real AI voice.</b> Start the server with <code>ELEVENLABS_API_KEY=…</code> (a British storyteller voice) or{' '}
                <code>OPENAI_API_KEY=…</code>. Each line is generated once and cached. Lines include player names and tasks, and they
                are sent to that service.
              </li>
              <li>
                <b>Free:</b> open the host screen in <b>Microsoft Edge</b>, which has very natural British voices (it picks “Ryan”/“Thomas”
                automatically), or on a Mac download <b>Daniel (Premium)</b> in System Settings → Accessibility → Spoken Content → System
                voice → Manage Voices.
              </li>
              {!info.british && <li>No British voice was found in this browser, so a default English voice is used.</li>}
              {info.british && !info.neural && <li>This is a basic (robotic) voice. One of the options above will sound much better.</li>}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}
