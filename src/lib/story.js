// Turns a finished game into a narrated slideshow: intro, every strike in order with
// transitions and commentary, each fall, the ending, awards, the victor, and an outro.
import { fillTask, playerMap, splitTask } from './useGame.js';

function seedOf(s) {
  let h = 7;
  for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h);
}
const pick = (arr, seed) => arr[seed % arr.length];

const NUM = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const num = (n) => NUM[n] || String(n);
const plural = (n, word) => `${num(n)} ${word}${n === 1 ? '' : 's'}`;
const times = (n) => (n === 1 ? 'once' : n === 2 ? 'twice' : `${num(n)} times`);

/** "2 minutes", "45 seconds", "1 hour and 5 minutes" in spoken form. */
export function spokenDuration(ms) {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return s === 1 ? 'a single second' : `${s} seconds`;
  const m = Math.round(s / 60);
  if (m < 60) return m === 1 ? 'a minute' : `${m} minutes`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return `${h === 1 ? 'an hour' : `${h} hours`}${rest ? ` and ${rest === 1 ? 'a minute' : `${rest} minutes`}` : ''}`;
}

/** Rewrite "you/your" outside quotes to refer to the attacker, for third-person narration. */
function thirdPerson(text, attacker) {
  return text
    .split('"')
    .map((seg, i) =>
      i % 2
        ? seg
        : seg
            .replace(/\byou are\b/gi, `${attacker} is`)
            .replace(/\byou're\b/gi, `${attacker} is`)
            .replace(/\byou ask\b/gi, `${attacker} asks`)
            .replace(/\byou hold\b/gi, `${attacker} holds`)
            .replace(/\byou do\b/gi, `${attacker} does`)
            .replace(/\byou have\b/gi, `${attacker} has`)
            .replace(/\byour\b/gi, `${attacker}'s`)
            .replace(/\byou\b/gi, attacker),
    )
    .join('"');
}

/** "Ana made Ben hold a plate." */
export function narrateStrike(task, A, T, seed = 0) {
  const raw = splitTask(task).main.replace(/[.!]+$/, '');
  const m = /^make\s+\{name\}\s+(.+)$/i.exec(raw);
  if (m) {
    const rest = thirdPerson(m[1], A);
    return pick([`${A} made ${T} ${rest}.`, `${A} got ${T} to ${rest}.`], seed);
  }
  return `${A} struck ${T}. The mission: ${fillTask(raw, T)}.`;
}

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

export function buildStory(state) {
  const pm = playerMap(state);
  const name = (id) => pm[id]?.name || 'someone';
  const hits = [...state.hits].sort((a, b) => a.at - b.at);
  const start = state.startedAt || state.createdAt;
  const end = state.endedAt || (hits.length ? hits[hits.length - 1].at : start);
  const deathsByHit = {};
  for (const d of state.deaths) (deathsByHit[d.hitId] ||= []).push(d);
  const slides = [];
  const N = state.players.length;

  slides.push({
    kind: 'intro',
    players: state.players,
    lines: [
      `Previously, on Assassin... ${num(N)} so-called friends gathered under one roof.`,
      'Each of them secretly hunting half the room. Plus one, for spite.',
      `The backstabbing began at ${clock(start)}. Let's relive the shame, shall we?`,
    ],
  });

  if (!hits.length) {
    slides.push({ kind: 'text', lines: ['Not a single strike was landed. Not one!', 'Either you are all geniuses... or you all forgot to play.'] });
  }

  const dealt = {};
  const taken = {};
  const struckBy = {};
  let alive = N;
  let firstDeath = true;
  const half = hits.length >= 6 ? Math.floor(hits.length / 2) - 1 : -1;

  hits.forEach((h, i) => {
    const A = name(h.attackerId);
    const T = name(h.targetId);
    const seed = seedOf(h.id);
    const gap = h.at - (i ? hits[i - 1].at : start);
    dealt[h.attackerId] = (dealt[h.attackerId] || 0) + 1;
    taken[h.targetId] = (taken[h.targetId] || 0) + 1;
    const revenge = (struckBy[h.attackerId] || []).includes(h.targetId);
    (struckBy[h.targetId] ||= []).push(h.attackerId);
    const deaths = deathsByHit[h.id] || [];
    const isLast = i === hits.length - 1 && state.endReason === 'last-standing';

    let opener;
    if (i === 0) {
      opener = pick([`First blood! Just ${spokenDuration(gap)} in. Some of you were barely through the door.`, `${spokenDuration(gap)} in, someone made the first move. Rude, but effective.`], seed);
    } else if (isLast) {
      opener = 'And now... the grand finale!';
    } else if (gap <= 45000) {
      opener = pick(['Seconds later! Calm down, everybody.', 'Before anyone could even blink...', 'Oh, and again! Already!'], seed);
    } else if (gap <= 180000) {
      opener = pick(['Moments later...', 'Not long after, things got spicy.', 'Then... chaos.'], seed);
    } else if (gap >= 600000) {
      opener = pick([`Then... nothing. ${spokenDuration(gap)} of awkward small talk. Until...`, `For ${spokenDuration(gap)}, nobody did a thing. Riveting. Then...`], seed);
    } else {
      opener = pick([`${spokenDuration(gap)} later...`, 'Meanwhile, in the kitchen of lies...', `${spokenDuration(h.at - start)} in...`], seed);
    }

    let comment;
    const n = dealt[h.attackerId];
    if (revenge) comment = pick(['Revenge! Served cold, with a side of smug.', `Payback! ${T} had struck ${A} earlier. Petty. I love it.`], seed);
    else if (n >= 4) comment = `${A} is unstoppable. That's ${num(n)} strikes. Somebody hide the cutlery.`;
    else if (n === 3) comment = `That's three for ${A}. A hat trick! Of betrayal.`;
    else if (n === 2) comment = pick([`That's two for ${A}. Getting comfortable, are we?`, `${A} strikes again! Greedy.`], seed);
    else if (taken[h.targetId] >= 2 && !deaths.some((d) => d.playerId === h.targetId)) comment = `${T} has now been struck ${times(taken[h.targetId])}... and is somehow still standing. Like a cockroach. A lovely cockroach.`;
    else if (i > 0 && gap <= 45000) comment = 'Absolutely ruthless.';
    else
      comment = pick(
        [
          'Nobody saw it coming. Least of all poor ' + T + '.',
          'Smooth. Suspiciously smooth.',
          `${T} never stood a chance. Bless.`,
          'Cold. Calculated. A bit rude.',
          `${T} didn't even notice. Adorable.`,
          `${T} did it without a second thought. That's the problem, ${T}.`,
          'Honestly? Iconic.',
          `${A}, you sneaky little goblin.`,
        ],
        seed >> 3,
      );

    slides.push({
      kind: 'strike',
      label: `Strike ${i + 1} of ${hits.length}`,
      attacker: pm[h.attackerId],
      target: pm[h.targetId],
      lines: [opener, narrateStrike(h.task, A, T, seed), comment],
    });

    for (const d of deaths) {
      alive -= 1;
      const P = name(d.playerId);
      const cause = d.playerId === h.targetId ? `${A} landed the final blow. Brutal.` : `Every hunter still standing had already found ${P}. Oops.`;
      slides.push({
        kind: 'death',
        player: pm[d.playerId],
        lines: [
          firstDeath ? `And the first to fall... ${P}! Somebody had to be first. It was you.` : pick([`${P} has fallen! Gone, but not forgotten. Well... mostly forgotten.`, `Goodbye, ${P}! Spectating suits you.`, `${P} is out! Tragic. Anyway...`], seedOf(d.playerId)),
          cause,
          alive === 1 ? 'Only one remains.' : `${num(alive)} assassins left. Look around. Trust nobody.`,
        ],
      });
      firstDeath = false;
    }

    if (i === half) {
      const leader = Object.entries(dealt).sort((a, b) => b[1] - a[1])[0];
      const wanted = Object.entries(taken).sort((a, b) => b[1] - a[1])[0];
      slides.push({
        kind: 'text',
        lines: [
          'Quick half-time report!',
          `${name(leader[0])} led the hunt, with ${plural(leader[1], 'strike')}.`,
          wanted && wanted[0] !== leader[0] ? `And ${name(wanted[0])} was everybody's favourite target... struck ${times(wanted[1])}. Popular!` : 'And still... nobody felt safe. Good.',
        ],
      });
    }
  });

  if (hits.length) {
    const survivors = state.players.filter((p) => p.alive).length;
    slides.push({
      kind: 'text',
      lines:
        state.endReason === 'last-standing'
          ? ['And then... there was one.']
          : state.endReason === 'stalemate'
          ? [
              'And then... nobody had anyone left to hunt. Awkward.',
              `${plural(survivors, 'assassin')} ${survivors === 1 ? 'was' : 'were'} still standing.`,
              'So the crown would go to whoever struck the most, the fastest... and was struck the least.',
            ]
          : [
              'And then... the host called time. Spoilsport.',
              `${plural(survivors, 'assassin')} ${survivors === 1 ? 'was' : 'were'} still standing.`,
              'So the crown would go to whoever struck the most, the fastest... and was struck the least.',
            ],
    });
  }

  // Awards
  const R = state.rankings;
  const awards = [];
  const deadliest = [...R].sort((a, b) => b.hitsDealt - a.hitsDealt)[0];
  if (deadliest?.hitsDealt) awards.push({ title: 'Deadliest', playerId: deadliest.playerId, line: `Deadliest: ${name(deadliest.playerId)}, with ${plural(deadliest.hitsDealt, 'strike')}.` });
  if (hits[0]) awards.push({ title: 'Quickest draw', playerId: hits[0].attackerId, line: `Quickest draw: ${name(hits[0].attackerId)}, who struck first... just ${spokenDuration(hits[0].at - start)} in.` });
  const wanted = [...R].sort((a, b) => b.hitsTaken - a.hitsTaken)[0];
  if (wanted?.hitsTaken) awards.push({ title: 'Most wanted', playerId: wanted.playerId, line: `Most wanted: ${name(wanted.playerId)}, struck ${times(wanted.hitsTaken)}.` });
  const untouchable = R.filter((r) => r.alive).sort((a, b) => a.hitsTaken - b.hitsTaken)[0];
  if (untouchable && hits.length) awards.push({ title: 'Untouchable', playerId: untouchable.playerId, line: `Untouchable: ${name(untouchable.playerId)}, ${untouchable.hitsTaken ? `struck only ${times(untouchable.hitsTaken)}` : 'never struck at all'}.` });
  if (awards.length) {
    slides.push({ kind: 'awards', awards: awards.map((a) => ({ ...a, player: pm[a.playerId] })), lines: ['And now, the awards nobody asked for!', ...awards.map((a) => a.line)] });
  }

  const winner = pm[state.winnerId];
  if (winner) {
    const w = R[0];
    slides.push({
      kind: 'victor',
      player: winner,
      stats: w,
      lines: ['And your champion is...', `${winner.name}! Take a bow. A small one. Don't get cocky.`, `${plural(w.hitsDealt, 'strike')}. ${plural(w.hitsTaken, 'hit')} taken. ${w.score} points.`],
    });
  }

  slides.push({
    kind: 'outro',
    lines: [
      `${plural(hits.length, 'strike')}. ${num(state.deaths.length)} fallen. ${spokenDuration(end - start)} of paranoia.`,
      'Thank you for playing! Now go apologise to each other.',
      'Until next time... trust no one.',
    ],
  });
  // Capitalize the start of each sentence (but not after a dramatic "..." pause).
  for (const slide of slides) slide.lines = slide.lines.map(capitalize);
  return slides;
}

function capitalize(line) {
  return line.replace(/(^|[^.]\.\s+|[!?]\s+)([a-z])/g, (_, before, ch) => before + ch.toUpperCase());
}
