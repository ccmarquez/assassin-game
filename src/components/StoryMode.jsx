import { useCallback, useEffect, useMemo, useState } from 'react';
import { buildStory } from '../lib/story.js';
import { storyLoop, storySfx, typeTick } from '../lib/audio.js';
import { preloadSpeech, speak, stopSpeech } from '../lib/speech.js';

const TRANSITIONS = ['t-zoom', 't-left', 't-glitch', 't-iris', 't-right', 't-rise'];

/** "See what happened": a narrated, animated slideshow of the whole game. */
export default function StoryMode({ state, voice: initialVoice = true, onClose }) {
  const slides = useMemo(() => buildStory(state), [state]);
  const [i, setI] = useState(0);
  const [line, setLine] = useState(0);
  const [paused, setPaused] = useState(false);
  const [voice, setVoice] = useState(initialVoice);
  const [finished, setFinished] = useState(false);
  const slide = slides[i];

  const go = useCallback(
    (n) => {
      stopSpeech();
      if (n < 0) return;
      if (n >= slides.length) {
        setFinished(true);
        return;
      }
      setFinished(false);
      setI(n);
      setLine(0);
    },
    [slides.length],
  );

  // Background score for the whole slideshow.
  useEffect(() => {
    const music = storyLoop();
    return () => {
      music.stop();
      stopSpeech();
    };
  }, []);

  // Sound + preload narration for the next slide whenever a slide appears.
  useEffect(() => {
    storySfx(slides[i].kind);
    preloadSpeech([...slides[i].lines, ...(slides[i + 1]?.lines || [])]);
  }, [i, slides]);

  // Narrate the current line, then move on.
  useEffect(() => {
    if (paused || finished) return undefined;
    const text = slide.lines[line];
    let cancel = () => {};
    const timers = [];
    const advance = () => {
      if (line < slide.lines.length - 1) setLine(line + 1);
      else timers.push(setTimeout(() => go(i + 1), 650));
    };
    typeTick();
    if (voice && text) {
      timers.push(setTimeout(() => (cancel = speak(text, { onEnd: () => timers.push(setTimeout(advance, 180)) })), 150));
    } else {
      timers.push(setTimeout(advance, 900 + (text?.length || 0) * 35));
    }
    return () => {
      timers.forEach(clearTimeout);
      cancel();
    };
  }, [i, line, paused, voice, finished, slide, go]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') go(i + 1);
      else if (e.key === 'ArrowLeft') go(i - 1);
      else if (e.key === ' ') {
        e.preventDefault();
        setPaused((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [i, go, onClose]);

  const transition = TRANSITIONS[i % TRANSITIONS.length];

  return (
    <div className="story">
      <div className="grain" />
      <div className="story-progress">
        <span style={{ width: `${((i + (finished ? 1 : (line + 1) / slide.lines.length)) / slides.length) * 100}%` }} />
      </div>
      <div className="letterbox top" />
      <div className="letterbox bottom" />
      <div className="story-label">{slide.label || 'See what happened'}</div>

      <section key={i} className={`story-slide kind-${slide.kind} ${transition}`}>
        <Visual slide={slide} />
        <div className="story-lines">
          {slide.lines.slice(0, line + 1).map((l, n) => (
            <p key={n} className={n === line ? 'current' : 'past'}>
              {l}
            </p>
          ))}
        </div>
      </section>

      {finished && (
        <div className="story-end">
          <div className="story-end-title glitch-text" data-text="THE END">
            THE END
          </div>
          <div className="row">
            <button className="btn btn-red" onClick={() => go(0)}>
              ↺ Watch again
            </button>
            <button className="btn btn-ghost" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      )}

      <nav className="story-controls">
        <button onClick={() => go(i - 1)} disabled={i === 0} title="Previous (←)">
          ⏮
        </button>
        <button onClick={() => setPaused((p) => !p)} title="Pause (space)">
          {paused ? '▶' : '❚❚'}
        </button>
        <button onClick={() => go(i + 1)} title="Next (→)">
          ⏭
        </button>
        <button
          onClick={() => {
            stopSpeech();
            setVoice((v) => !v);
          }}
          title="Narrator voice"
        >
          {voice ? '🗣' : '🔇'}
        </button>
        <button onClick={onClose} title="Close (Esc)">
          ✕
        </button>
      </nav>
    </div>
  );
}

function Visual({ slide }) {
  switch (slide.kind) {
    case 'intro':
      return (
        <div className="story-cast">
          {slide.players.map((p, n) => (
            <img key={p.id} src={p.avatar} alt={p.name} title={p.name} style={{ animationDelay: `${0.4 + n * 0.12}s` }} />
          ))}
        </div>
      );
    case 'strike':
      return (
        <div className="story-strike">
          <div className="story-duel big">
            <img src={slide.attacker?.avatar} alt="" />
            <span>⟶</span>
            <img className="victim" src={slide.target?.avatar} alt="" />
          </div>
        </div>
      );
    case 'death':
      return (
        <div className="story-death">
          {slide.player?.deadPhoto ? (
            <img className="body" src={slide.player.deadPhoto} alt={`${slide.player.name}, playing dead`} />
          ) : (
            <img src={slide.player?.avatar} alt="" />
          )}
          <div className="fallen-word small">FALLEN</div>
        </div>
      );
    case 'awards':
      return (
        <div className="story-awards">
          {slide.awards.map((a, n) => (
            <figure key={a.title} style={{ animationDelay: `${0.5 + n * 0.35}s` }}>
              <img src={a.player?.avatar} alt="" />
              <figcaption>
                <small>{a.title}</small>
                {a.player?.name}
              </figcaption>
            </figure>
          ))}
        </div>
      );
    case 'victor':
      return (
        <div className="story-victor">
          <div className="victor-crown">♛</div>
          <img src={slide.player?.avatar} alt="" />
          <h2 className="glitch-text gold" data-text={slide.player?.name}>
            {slide.player?.name}
          </h2>
        </div>
      );
    default:
      return <div className="story-sigil">◎</div>;
  }
}
