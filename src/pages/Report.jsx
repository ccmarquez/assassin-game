import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import * as XLSX from 'xlsx';
import { adminApi } from '../lib/api.js';
import StoryMode from '../components/StoryMode.jsx';
import { fillTask, playerMap, timeSince } from '../lib/useGame.js';

const PW_KEY = 'assassin:admin';
const clock = (ms) => (ms ? new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : '—');
const dateTime = (ms) => (ms ? new Date(ms).toLocaleString() : '—');

export default function Report() {
  const { code } = useParams();
  const password = sessionStorage.getItem(PW_KEY) || '';
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!password) return;
    adminApi(password)
      .report(code)
      .then(setReport)
      .catch((e) => setError(e.message));
  }, [code, password]);

  if (!password) {
    return (
      <main className="center-screen">
        <h2>Log in to the admin page first</h2>
        <Link className="btn btn-red" to="/admin">
          Go to admin
        </Link>
      </main>
    );
  }
  if (error) {
    return (
      <main className="center-screen">
        <h2>Could not load the report</h2>
        <p className="error">{error}</p>
        <Link className="btn btn-ghost" to="/admin">
          Back to admin
        </Link>
      </main>
    );
  }
  if (!report) return <main className="center-screen">Compiling case file…</main>;
  return <CaseFile r={report} />;
}

function useReportData(r) {
  return useMemo(() => {
    const pm = playerMap(r);
    const name = (id) => pm[id]?.name || 'Unknown';
    const start = r.startedAt;
    const rel = (ms) => (start && ms >= start ? `T+${timeSince(ms - start)}` : clock(ms));
    const end = r.endedAt || Date.now();
    const duration = start ? timeSince(end - start) : '—';
    const winner = pm[r.winnerId];
    const rankOf = Object.fromEntries(r.rankings.map((x) => [x.playerId, x]));
    const completed = r.missions.filter((m) => m.completedAt).length;
    const hitsById = Object.fromEntries(r.hits.map((h) => [h.id, h]));

    const events = [
      { at: r.createdAt, kind: 'system', text: `Game ${r.code} created` },
      ...r.players.map((p) => ({ at: p.joinedAt, kind: 'join', text: `${p.name} joined the lobby`, avatar: p.avatar })),
      ...(start ? [{ at: start, kind: 'system', text: `The hunt began with ${r.players.length} assassins` }] : []),
      ...r.hits.map((h) => ({
        at: h.at,
        kind: 'strike',
        text: `${name(h.attackerId)} struck ${name(h.targetId)}`,
        detail: fillTask(h.task, name(h.targetId)) + (h.contest ? ` · Contested by ${name(h.targetId)}: the strike stood` : ''),
        photo: h.photo, // strikes from before proof photos were dropped
        avatar: pm[h.attackerId]?.avatar,
      })),
      ...(r.undone || []).map((h) => ({
        at: h.contest.decidedAt,
        kind: 'system',
        text: `${name(h.attackerId)}'s strike on ${name(h.targetId)} was undone after ${name(h.targetId)} contested it. ${name(h.attackerId)} was frozen for 5 minutes, given a HARD task, and ${h.cost === 'points' ? 'lost 50 points (no task changes left)' : 'lost a task change'}`,
        detail: fillTask(h.task, name(h.targetId)),
      })),
      ...r.deaths.map((d) => {
        const hit = hitsById[d.hitId];
        return {
          at: d.at + 1, // list deaths right after the strike that caused them
          kind: 'death',
          text: `${name(d.playerId)} has fallen`,
          detail: hit?.targetId === d.playerId ? `Final blow by ${name(hit.attackerId)}` : 'Struck by every remaining opponent',
          photo: pm[d.playerId]?.deadPhoto,
          avatar: pm[d.playerId]?.avatar,
        };
      }),
      ...(r.status === 'ended'
        ? [{ at: r.endedAt + 2, kind: 'system', text: winner ? `Game over. ${winner.name} is the victor` : 'Game over' }]
        : []),
    ].sort((a, b) => a.at - b.at);

    const missionStatus = (m) => {
      if (m.completedAt) return `Completed ${rel(m.completedAt)}`;
      if (!pm[m.attackerId]?.alive && !pm[m.targetId]?.alive) return 'Both fell';
      if (!pm[m.targetId]?.alive) return 'Target fell first';
      if (!pm[m.attackerId]?.alive) return 'Assassin fell first';
      return r.status === 'ended' ? 'Not completed' : 'Open';
    };

    return { pm, name, rel, duration, winner, rankOf, completed, events, missionStatus };
  }, [r]);
}

function downloadExcel(r, d) {
  const { name, rel, duration, winner, completed, events, missionStatus, rankOf } = d;
  const wb = XLSX.utils.book_new();
  const add = (title, rows, widths) => {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = widths.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, title);
  };
  add(
    'Summary',
    [
      ['Game code', r.code],
      ['Status', r.status],
      ['Created', dateTime(r.createdAt)],
      ['Started', dateTime(r.startedAt)],
      ['Ended', dateTime(r.endedAt)],
      ['Duration', duration],
      ['Assassins', r.players.length],
      ['Strikes', r.hits.length],
      ['Casualties', r.deaths.length],
      ['Missions completed', `${completed} of ${r.missions.length}`],
      ['Victor', winner?.name || '—'],
      ['Report generated', dateTime(r.generatedAt)],
    ],
    [22, 40],
  );
  add(
    'Standings',
    [
      ['Rank', 'Assassin', 'Status', 'Fell at', 'Strikes', 'Speed bonus', 'Hits taken', 'Score'],
      ...r.rankings.map((x) => [x.rank, name(x.playerId), x.alive ? 'Alive' : 'Fallen', x.diedAt ? rel(x.diedAt) : '', x.hitsDealt, x.speedBonus, x.hitsTaken, x.score]),
    ],
    [6, 22, 10, 12, 9, 12, 11, 8],
  );
  add(
    'Timeline',
    [['Time', 'Clock', 'Event', 'Details'], ...events.map((e) => [rel(e.at), clock(e.at), e.text, e.detail || ''])],
    [12, 14, 40, 60],
  );
  add(
    'Missions',
    [
      ['Assassin', 'Target', 'Mission', 'Status'],
      ...r.missions
        .slice()
        .sort((a, b) => name(a.attackerId).localeCompare(name(b.attackerId)))
        .map((m) => [name(m.attackerId), name(m.targetId), (m.hard ? '[HARD] ' : '') + fillTask(m.task, name(m.targetId)), missionStatus(m)]),
    ],
    [22, 22, 60, 24],
  );
  add(
    'Players',
    [
      ['Assassin', 'Joined', 'Rank', 'Status', 'Struck', 'Struck by'],
      ...r.players.map((p) => [
        p.name,
        clock(p.joinedAt),
        rankOf[p.id]?.rank,
        p.alive ? 'Alive' : 'Fallen',
        r.hits.filter((h) => h.attackerId === p.id).map((h) => name(h.targetId)).join(', '),
        p.struckBy.map(name).join(', '),
      ]),
    ],
    [22, 14, 6, 10, 40, 40],
  );
  XLSX.writeFile(wb, `assassin-report-${r.code}.xlsx`);
}

function CaseFile({ r }) {
  const d = useReportData(r);
  const [story, setStory] = useState(false);
  const { pm, name, rel, duration, winner, rankOf, completed, events, missionStatus } = d;

  return (
    <main className="report">
      <div className="report-actions no-print">
        <Link className="btn btn-ghost" to="/admin">
          ← Admin
        </Link>
        <button className="btn btn-ghost" onClick={() => downloadExcel(r, d)}>
          Download Excel
        </button>
        <button className="btn btn-ghost" onClick={() => window.print()}>
          Print / Save PDF
        </button>
        <button className="btn btn-red" onClick={() => setStory(true)}>
          ▶ See what happened
        </button>
      </div>
      {story && <StoryMode state={r} onClose={() => setStory(false)} />}

      <header className="report-head">
        <div>
          <div className="report-kicker">Classified · After-action report</div>
          <h1>Case file: game {r.code}</h1>
          <p>
            {dateTime(r.startedAt || r.createdAt)} · {r.status === 'ended' ? 'Closed' : r.status === 'active' ? 'Hunt in progress' : 'Lobby'}
          </p>
        </div>
        <span className="report-stamp">{r.status === 'ended' ? 'CASE CLOSED' : 'OPEN CASE'}</span>
      </header>

      <section className="report-stats">
        {[
          ['Duration', duration],
          ['Assassins', r.players.length],
          ['Strikes', r.hits.length],
          ['Casualties', r.deaths.length],
          ['Missions done', `${completed}/${r.missions.length}`],
          ['Survivors', r.players.filter((p) => p.alive).length],
        ].map(([k, v]) => (
          <div key={k}>
            <span>{k}</span>
            <b>{v}</b>
          </div>
        ))}
      </section>

      {winner && (
        <section className="report-verdict">
          <img src={winner.avatar} alt="" />
          <div>
            <div className="report-kicker">Verdict</div>
            <h2>{winner.name} is the victor</h2>
            <p>
              {rankOf[winner.id].alive ? 'Survived the hunt' : 'Ranked highest'} with {rankOf[winner.id].hitsDealt} strikes, {rankOf[winner.id].hitsTaken}{' '}
              hits taken, {rankOf[winner.id].score} points.
            </p>
          </div>
        </section>
      )}

      <section className="report-section">
        <h2>Final standings</h2>
        <table className="report-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Assassin</th>
              <th>Status</th>
              <th>Strikes</th>
              <th>Speed bonus</th>
              <th>Hits taken</th>
              <th>Score</th>
            </tr>
          </thead>
          <tbody>
            {r.rankings.map((x) => (
              <tr key={x.playerId}>
                <td>{x.rank}</td>
                <td className="who">
                  <img src={pm[x.playerId]?.avatar} alt="" />
                  {name(x.playerId)}
                </td>
                <td>{x.alive ? 'Alive' : `Fell ${rel(x.diedAt)}`}</td>
                <td>{x.hitsDealt}</td>
                <td>+{x.speedBonus}</td>
                <td>{x.hitsTaken}</td>
                <td>
                  <b>{x.score}</b>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="report-note">Survivors rank first. Score = 100 per strike + up to 50 speed bonus per strike − 50 per hit taken.</p>
      </section>

      <section className="report-section">
        <h2>Timeline</h2>
        <ol className="report-timeline">
          {events.map((e, i) => (
            <li key={i} className={`ev ev-${e.kind}`}>
              <time>{rel(e.at)}</time>
              <div className="ev-body">
                <b>{e.text}</b>
                {e.detail && <p>{e.detail}</p>}
              </div>
              {e.photo && <img className="ev-photo" src={e.photo} alt="" />}
              {!e.photo && e.avatar && <img className="ev-avatar" src={e.avatar} alt="" />}
            </li>
          ))}
        </ol>
      </section>

      <section className="report-section">
        <h2>Player files</h2>
        <div className="dossiers">
          {r.rankings.map((x) => {
            const p = pm[x.playerId];
            const dealt = r.hits.filter((h) => h.attackerId === p.id);
            const taken = r.hits.filter((h) => h.targetId === p.id);
            const open = r.missions.filter((m) => m.attackerId === p.id && !m.completedAt);
            return (
              <article key={p.id} className="dossier">
                <header>
                  <img src={p.avatar} alt="" className={p.alive ? '' : 'dead'} />
                  <div>
                    <h3>
                      #{x.rank} {p.name}
                    </h3>
                    <small>
                      {p.alive ? 'Alive' : `Fell ${rel(x.diedAt)}`} · joined {clock(p.joinedAt)} · {x.score} pts
                    </small>
                  </div>
                </header>
                <h4>Struck ({dealt.length})</h4>
                {dealt.length ? (
                  <ul>
                    {dealt.map((h) => (
                      <li key={h.id}>
                        <b>{name(h.targetId)}</b>: {fillTask(h.task, name(h.targetId))} <time>{rel(h.at)}</time>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="report-note">No strikes.</p>
                )}
                <h4>Struck by ({taken.length})</h4>
                {taken.length ? (
                  <ul>
                    {taken.map((h) => (
                      <li key={h.id}>
                        <b>{name(h.attackerId)}</b>: {fillTask(h.task, p.name)} <time>{rel(h.at)}</time>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="report-note">Untouched.</p>
                )}
                {open.length > 0 && (
                  <>
                    <h4>Unfinished missions ({open.length})</h4>
                    <ul className="muted-list">
                      {open.map((m) => (
                        <li key={m.targetId}>
                          <b>{name(m.targetId)}</b>: {m.hard && '🔥 HARD · '}{fillTask(m.task, name(m.targetId))} <em>({missionStatus(m)})</em>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </article>
            );
          })}
        </div>
      </section>

      {r.missions.length > 0 && (
        <section className="report-section">
          <h2>Mission log</h2>
          <table className="report-table">
            <thead>
              <tr>
                <th>Assassin</th>
                <th>Target</th>
                <th>Mission</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {r.missions
                .slice()
                .sort((a, b) => name(a.attackerId).localeCompare(name(b.attackerId)) || name(a.targetId).localeCompare(name(b.targetId)))
                .map((m) => (
                  <tr key={`${m.attackerId}-${m.targetId}`} className={m.completedAt ? 'done' : ''}>
                    <td>{name(m.attackerId)}</td>
                    <td>{name(m.targetId)}</td>
                    <td>{m.hard && '🔥 HARD · '}{fillTask(m.task, name(m.targetId))}</td>
                    <td>{missionStatus(m)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
      )}

      <footer className="report-foot">Report generated {dateTime(r.generatedAt)} · Assassin</footer>
    </main>
  );
}
