import { useEffect, useState } from 'react';
import { audioCtx, audioRunning } from '../lib/audio.js';

/** Browsers block sound until the page is clicked once: say so, big and clear. */
export default function SoundUnlock({ label = '🔊 Click anywhere to turn on music and alarms' }) {
  const [ready, setReady] = useState(audioRunning());
  useEffect(() => {
    if (ready) return undefined;
    const t = setInterval(() => audioRunning() && setReady(true), 400);
    return () => clearInterval(t);
  }, [ready]);
  if (ready) return null;
  return (
    <button className="sound-unlock" onClick={() => audioCtx()}>
      {label}
    </button>
  );
}
