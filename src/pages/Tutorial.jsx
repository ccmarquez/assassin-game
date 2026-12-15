import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { speak, stopSpeech } from '../lib/speech.js';
import { sceneChange } from '../lib/audio.js';
import SoundPanel from '../components/SoundPanel.jsx';

const Reticle = () => (
  <div className="art art-reticle">
    <div className="silhouette" />
    <div className="scope" />
  </div>
);

const JoinArt = () => (
  <div className="art art-phone">
    <div className="phone">
      <div className="phone-notch" />
      <div className="phone-qr" />
      <div className="phone-label">/join</div>
    </div>
    <div className="flash" />
    <div className="selfie-face">☺</div>
  </div>
);

const TargetArt = () => (
  <div className="art art-phone">
    <div className="phone">
      <div className="phone-notch" />
      {['Maria', 'Jordan', 'Sam', 'Alex'].map((n, i) => (
        <div key={n} className={`phone-row ${i === 1 ? 'picked' : ''}`}>
          <span className="dot" /> {n}
        </div>
      ))}
      <div className="mission-card">
        <small>Your mission</small>
        Make Jordan say “I love you”
      </div>
    </div>
  </div>
);

const JoinDeadArt = () => (
  <div className="art art-proof">
    <div className="viewfinder">
      <div className="lying-figure" />
      <span className="rec">● REC</span>
    </div>
    <div className="flash" />
  </div>
);

const HoldArt = () => (
  <div className="art art-phone">
    <div className="phone">
      <div className="phone-notch" />
      <div className="mission-card static">
        <small>Your mission</small>
        Make Jordan say “I love you”
      </div>
      <div className="phone-hold">
        <span />
        <b>Hold 5 s</b>
      </div>
    </div>
    <div className="hold-finger">☝</div>
  </div>
);

const SkyArt = () => (
  <div className="art art-sky">
    <div className="sky-portrait">
      <span>☺</span>
    </div>
    <div className="sky-rays" />
  </div>
);

const FallenArt = () => (
  <div className="art art-fallen">
    {[0, 1, 2, 3, 4].map((i) => (
      <div key={i} className={`mini-portrait ${i === 2 ? 'gone' : ''}`}>
        ☺
      </div>
    ))}
  </div>
);

const VictorArt = () => (
  <div className="art art-victor">
    <div className="crown">♛</div>
    <div className="victor-portrait">☺</div>
    <div className="podium" />
  </div>
);

const SCENES = [
  {
    title: 'Welcome, Assassin',
    text: 'About half the room is your target. Just as many are hunting you. You won\'t know who.',
    vo: 'Good evening, you beautiful backstabbers! Welcome to Assassin, the party game that ends friendships. Tonight, half this room is your target... and someone in here is already plotting against you. No pressure!',
    Art: Reticle,
  },
  {
    title: 'Join the hunt',
    text: 'Scan the code on the big screen or open /join and enter the game code. Then snap a selfie. That is your avatar.',
    vo: 'Step one. Scan the code on the big screen, or go to slash join on your phone. Type the code, and take a selfie. Make it a good one.',
    Art: JoinArt,
  },
  {
    title: 'Rehearse your death',
    text: 'Hand your phone to a friend and play dead for a second photo. It stays secret until you fall.',
    vo: 'Step two. Hand your phone to a friend, and play dead while they take your photo. Really commit. Tongue out, limbs everywhere. Nobody sees it... until you die. Then everybody sees it.',
    Art: JoinDeadArt,
  },
  {
    title: 'Choose your target',
    text: 'Your phone lists your targets. Tap a name to reveal your secret mission. Hate it? You can change a task twice per game.',
    vo: 'When the hunt begins, your phone shows your targets. Tap a name to see your secret mission. Make them say I love you. Make them name three actors in one go. Make them say their favourite show three times in a minute. Quick, sneaky, and never obvious. Hate your mission? Swap it. But only twice. I am generous, not stupid.',
    Art: TargetArt,
  },
  {
    title: 'Strike',
    text: 'Trick them into doing it. Then hold Mission done for 5 seconds to strike.',
    vo: 'Now trick them into doing it, without being obvious. Subtlety, people! The moment they fall for it, press and hold Mission done for five seconds. No photos. No paperwork. Just betrayal.',
    Art: HoldArt,
  },
  {
    title: 'The sky remembers',
    text: 'Every strike is broadcast on the big screen: who struck whom, and how.',
    vo: 'Every strike goes up on the big screen, with sirens, so everyone can enjoy your humiliation. Who struck whom... and exactly how.',
    Art: SkyArt,
  },
  {
    title: 'Fallen',
    text: 'Once every hunter still standing has struck you, you are dead, and your playing-dead photo goes up on the big screen.',
    vo: 'Once every hunter still standing has struck you... you are dead. And remember that photo of you playing dead? Big screen. Everyone sees it. Terribly sorry. Well, a little sorry.',
    Art: FallenArt,
  },
  {
    title: 'The victor',
    text: 'Last one alive wins. If several survive: most strikes, fastest strikes, fewest hits taken.',
    vo: 'Last assassin standing wins. If more than one survives, the crown goes to whoever struck the most, the fastest, and got struck the least. Good luck! And remember... trust no one. Especially me.',
    Art: VictorArt,
  },
];

const MIN_SCENE_MS = 3500;

export default function Tutorial() {
  const { code } = useParams();
  const navigate = useNavigate();
  const [i, setI] = useState(0);
  const finish = useCallback(() => {
    stopSpeech();
    navigate(`/host/${code}`, { replace: true });
  }, [code, navigate]);

  const next = useCallback(() => {
    stopSpeech();
    if (i >= SCENES.length - 1) finish();
    else setI(i + 1);
  }, [i, finish]);

  // Narrate each scene, then auto-advance once narration ends.
  useEffect(() => {
    const scene = SCENES[i];
    let active = true;
    let spoken = false;
    let minElapsed = false;
    let cancel = () => {};
    const maybeAdvance = () => active && spoken && minElapsed && next();
    const timers = [
      setTimeout(() => {
        minElapsed = true;
        maybeAdvance();
      }, MIN_SCENE_MS),
      setTimeout(() => {
        cancel = speak(scene.vo, {
          onEnd: () => {
            spoken = true;
            timers.push(setTimeout(maybeAdvance, 250));
          },
        });
      }, 350),
    ];
    sceneChange();
    return () => {
      active = false;
      timers.forEach(clearTimeout);
      cancel();
    };
  }, [i, next]);

  useEffect(() => () => stopSpeech(), []);

  const { title, text, Art } = SCENES[i];
  return (
    <main className="tutorial">
      <div className="tutorial-top">
        <span className="kicker">How to play · {i + 1} / {SCENES.length}</span>
        <div className="row">
          <SoundPanel music={false} unlock={false} />
          <button className="btn btn-ghost" onClick={finish}>
            Skip tutorial ⏭
          </button>
        </div>
      </div>
      <section className="scene" key={i}>
        <Art />
        <h2 className="scene-title">{title}</h2>
        <p className="scene-text">{text}</p>
      </section>
      <div className="tutorial-bottom">
        <div className="dots">
          {SCENES.map((_, n) => (
            <span key={n} className={n === i ? 'on' : n < i ? 'done' : ''} />
          ))}
        </div>
        <button className="btn btn-red" onClick={next}>
          {i === SCENES.length - 1 ? 'To the lobby' : 'Next'}
        </button>
      </div>
    </main>
  );
}
