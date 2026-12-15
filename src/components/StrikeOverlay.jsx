import { useEffect, useState } from 'react';
import { DEATH_TIMELINE, STRIKE_TIMELINE, deathSequence, strikeSequence, typeTick } from '../lib/audio.js';
import { fallenLine, strikeAlert, strikeRoast } from '../lib/quips.js';
import { speak } from '../lib/speech.js';
import { fillTask } from '../lib/useGame.js';

/** Advances a step counter at the given millisecond marks. */
function useSteps(marks) {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const timers = marks.map((ms, i) => setTimeout(() => setStep(i + 1), ms));
    return () => timers.forEach(clearTimeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return step;
}

/** Types text out one character at a time. */
function Typewriter({ text, speed = 38 }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(
      () =>
        setN((x) => {
          if (x >= text.length) return x;
          if (x % 2 === 0 && text[x] !== ' ') typeTick();
          return x + 1;
        }),
      speed,
    );
    return () => clearInterval(t);
  }, [text, speed]);
  return (
    <>
      {text.slice(0, n)}
      <span className="caret">▌</span>
    </>
  );
}

const Embers = ({ count = 30, className = 'sparks' }) => (
  <div className={className} aria-hidden="true">
    {Array.from({ length: count }, (_, i) => (
      <span
        key={i}
        style={{
          left: `${(i * 53) % 100}%`,
          animationDelay: `${(i * 0.37) % 5}s`,
          animationDuration: `${4 + ((i * 7) % 5)}s`,
        }}
      />
    ))}
  </div>
);

/**
 * Full-screen broadcast on the host screen.
 * item = { kind: 'hit', hit, attacker, target } | { kind: 'death', player, killer }
 */
export default function StrikeOverlay({ item, voice, onDone }) {
  return item.kind === 'hit' ? <Strike {...item} voice={voice} onDone={onDone} /> : <Death {...item} voice={voice} onDone={onDone} />;
}

function useSequence(play, lines, end, onDone, voice) {
  useEffect(() => {
    const stop = play();
    const cancels = [];
    const timers = voice
      ? lines.map(([ms, text, opts]) => setTimeout(() => cancels.push(speak(text, opts)), ms))
      : [];
    timers.push(setTimeout(onDone, end));
    return () => {
      timers.forEach(clearTimeout);
      cancels.forEach((c) => c());
      stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

function Strike({ hit, attacker, target, voice, onDone }) {
  // step 0: STRIKE DETECTED · 1: who struck whom · 2: the blow lands · 3: the task
  const T = STRIKE_TIMELINE;
  const step = useSteps([T.reveal, T.duel, T.mission]);
  useSequence(
    strikeSequence,
    [
      [Math.max(900, T.reveal - 1800), strikeAlert(), { pitch: 0.9, rate: 0.95 }],
      [T.duel + 300, strikeRoast(attacker.name, target.name), { pitch: 0.88, rate: 0.92 }],
    ],
    T.end,
    onDone,
    voice,
  );

  return (
    <div className={`overlay overlay-hit ${step % 2 ? 'quakeA' : 'quakeB'} step-${step}`} onClick={onDone}>
      <div className="grain" />
      {step === 0 ? (
        <div className="alert-phase">
          <div className="strobe" />
          <div className="hazard top" />
          <div className="hazard bottom" />
          <div className="radar">
            <span />
          </div>
          <div className="alert-stack">
            <div className="alert-kicker">Incoming transmission</div>
            <div className="alert-title glitch-text" data-text="⚠ STRIKE DETECTED ⚠">
              ⚠ STRIKE DETECTED ⚠
            </div>
            <div className="alert-sub">An assassin has claimed a victim</div>
          </div>
        </div>
      ) : (
        <>
          <div className="flash-once" />
          <div className="cold-fog" />
          <Embers className="sparks" />
          <div className="overlay-label">Strike confirmed</div>
          <div className={`duel big ${step >= 2 ? 'landed' : ''}`}>
            <figure className="killer">
              <img src={attacker.avatar} alt="" />
              <figcaption>{attacker.name}</figcaption>
            </figure>
            <div className="duel-arrow">
              <span>struck</span>
              <b>⟶</b>
            </div>
            <figure className="victim">
              <div className="victim-img">
                <img src={target.avatar} alt="" />
                {step >= 2 && (
                  <>
                    <span className="slash s1" />
                    <span className="slash s2" />
                    <span className="slash s3" />
                  </>
                )}
              </div>
              <figcaption>{target.name}</figcaption>
            </figure>
          </div>
          {step >= 3 && (
            <p className="overlay-task">
              <span className="kicker">{hit.hard ? '🔥 Hard mission' : 'Mission'}</span>
              <Typewriter text={fillTask(hit.task, target.name)} />
            </p>
          )}
        </>
      )}
    </div>
  );
}

const ECG_PATH =
  'M0 60 L120 60 L135 60 L145 20 L155 100 L165 60 L300 60 L315 60 L325 15 L335 105 L345 60 L480 60 L495 60 L505 30 L515 90 L525 60 L660 60 L672 60 L680 45 L688 75 L696 60 L1200 60';

function Death({ player, killer, voice, onDone }) {
  const T = DEATH_TIMELINE;
  const step = useSteps([T.blackout, T.rise, T.fallen, T.name]);
  useEffect(() => {
    if (player.deadPhoto) new Image().src = player.deadPhoto; // load it before the reveal
  }, [player.deadPhoto]);
  useSequence(
    deathSequence,
    [[T.rise + 900, fallenLine(player.name), { pitch: 0.85, rate: 0.9 }]],
    T.end,
    onDone,
    voice,
  );

  return (
    <div className={`overlay overlay-death ${step % 2 ? 'quakeA' : 'quakeB'} step-${step}`} onClick={onDone}>
      <div className="grain" />
      {step === 0 && (
        <div className="alert-phase casualty">
          <div className="beacon" />
          <div className="alert-stack">
            <div className="alert-kicker">Vital signs failing</div>
            <div className="alert-title glitch-text" data-text="⚠ CASUALTY ⚠">
              ⚠ CASUALTY ⚠
            </div>
          </div>
          <svg className="ecg" viewBox="0 0 1200 120" preserveAspectRatio="none" aria-hidden="true">
            <path d={ECG_PATH} />
          </svg>
        </div>
      )}
      {step >= 2 && (
        <>
          <div className="flash-once blue" />
          <div className="cold-fog" />
          <div className="glitch-bars" aria-hidden="true">
            {Array.from({ length: 8 }, (_, i) => (
              <span key={i} style={{ top: `${(i * 13) % 100}%`, animationDelay: `${(i * 0.23) % 1.6}s` }} />
            ))}
          </div>
          <Embers count={40} className="dust" />
          <div className={`fallen-portrait ${step >= 3 ? 'gone' : ''} ${step >= 3 && player.deadPhoto ? 'body' : ''}`}>
            {step >= 3 && player.deadPhoto ? (
              <img key="body" src={player.deadPhoto} alt={`${player.name}, playing dead`} />
            ) : (
              <img src={player.avatar} alt="" />
            )}
            {step >= 3 && !player.deadPhoto && (
              <>
                <span className="x x1" />
                <span className="x x2" />
              </>
            )}
          </div>
          {step >= 3 && <div className="fallen-word">FALLEN</div>}
          {step >= 4 && (
            <>
              <h2 className="fallen-name">{player.name}</h2>
              <p className="overlay-task">{killer ? `Final blow by ${killer.name}` : 'Struck by every remaining opponent'}</p>
            </>
          )}
        </>
      )}
    </div>
  );
}
