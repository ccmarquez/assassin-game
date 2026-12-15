import { useEffect, useRef, useState } from 'react';
import { getVolume, isMuted, playerJoined, setMuted, setVolume } from '../lib/audio.js';
import { speak } from '../lib/speech.js';
import SoundUnlock from './SoundUnlock.jsx';

const VOICE_SAMPLE = 'Testing, testing. Can you hear me, darling?';

/** "🎚 Sound" button with Music, Effects and Voice volume sliders and a mute switch. */
export default function SoundPanel({ music = true, voice = true, unlock = true }) {
  const [open, setOpen] = useState(false);
  const [muted, setM] = useState(isMuted());
  const [vol, setVol] = useState({ music: getVolume('music'), effects: getVolume('effects'), voice: getVolume('voice') });
  const sample = useRef(() => {});
  useEffect(() => () => sample.current(), []);

  const change = (kind) => (e) => {
    const v = Number(e.target.value);
    setVolume(kind, v);
    setVol((x) => ({ ...x, [kind]: v }));
  };

  const preview = {
    effects: () => playerJoined(),
    voice: () => {
      sample.current();
      sample.current = speak(VOICE_SAMPLE);
    },
  };

  const slider = (kind, label) => (
    <label className="sound-row">
      <span>{label}</span>
      <input
        type="range"
        min="0"
        max="1"
        step="0.05"
        value={vol[kind]}
        onChange={change(kind)}
        onPointerUp={preview[kind]}
        aria-label={`${label} volume`}
      />
      <b>{Math.round(vol[kind] * 100)}%</b>
    </label>
  );

  return (
    <div className="sound-panel">
      {unlock && <SoundUnlock />}
      <button className="btn btn-ghost" onClick={() => setOpen(!open)} title="Volume of music, sound effects and narrator">
        {muted ? '🔇 Sound off' : '🎚 Sound'}
      </button>
      {open && (
        <>
          <div className="sound-scrim" onClick={() => setOpen(false)} />
          <div className="sound-pop">
            {music && slider('music', '🎵 Music')}
            {slider('effects', '🚨 Effects')}
            {voice && slider('voice', '🗣 Voice')}
            <button
              className="btn btn-ghost"
              onClick={() => {
                setMuted(!muted);
                setM(!muted);
              }}
            >
              {muted ? '🔊 Unmute' : '🔇 Mute'} {music ? 'music & effects' : 'effects'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
