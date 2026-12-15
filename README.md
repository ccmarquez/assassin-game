# Assassin: party game with a big screen, phones, and an admin page

One screen (TV or laptop) hosts the game. Players join on their phones.

## Run it

```bash
npm install
npm run dev          # game server on :3001 + web app on :5180
```

Open **http://localhost:5180** on the host screen. Phones on the same Wi-Fi join with the address
shown in the lobby (the lobby replaces `localhost` with your LAN IP and shows a QR code).

Production / one-port mode:

```bash
npm run build
ADMIN_PASSWORD=choose-one npm start   # everything on http://<your-ip>:3001
```

Settings can go in a `.env` file (copy `.env.example`); `npm run dev` and `npm start` read it.

| Setting          | Default | Notes                                      |
| ---------------- | ------- | ------------------------------------------ |
| `PORT`           | `3001`  | Game server port                           |
| `ADMIN_PASSWORD` | `admin` | **Change this** before a real event. On Vercel there is no default: admin stays locked until it's set |
| `DATA_DIR`       | `./data`| Games, tasks (`db.json`), photos and cached narrator audio live here (when Redis isn't set) |
| `KV_REST_API_URL` / `KV_REST_API_TOKEN` | none | Upstash Redis (Vercel's integration sets these; `UPSTASH_REDIS_REST_URL` / `_TOKEN` also work). When set, games, tasks, photos and narrator audio are kept in Redis instead of `DATA_DIR` |
| `ELEVENLABS_API_KEY` | none | Optional: human-like AI narrator via ElevenLabs (preferred if both keys are set) |
| `ELEVENLABS_VOICE_ID` | `JBFqnCBsd6RMkjVDRZzb` | Optional: ElevenLabs voice (default "George", a British storyteller) |
| `OPENAI_API_KEY` | none | Optional: AI narrator via OpenAI `gpt-4o-mini-tts` (voice "fable", told to sound like a creepy British storyteller) |

## Deploy to Vercel (with Upstash Redis)

Vercel runs the API as a serverless function (`api/index.js`, the same Express routes as `server/app.js`)
and serves the built web app. Its disk is read-only, so everything is kept in Upstash Redis:

- **Games and the task pool:** one JSON document each. Saves are compare-and-set, so simultaneous strikes or
  joins never overwrite each other; a request that loses the race is redone on the fresh copy.
- **Photos:** in Redis, served at `/api/photos/<random name>` with a one-year cache, so Vercel's CDN serves
  repeat views.
- **Narrator audio** (only with an AI voice key): cached in Redis for 90 days.
- **Live updates:** a serverless function can't hold a Socket.IO connection, so screens poll
  `/api/games/<code>` every 2 seconds (every 10 when the tab is hidden). The poll sends the version the
  screen already has; if nothing changed, the answer is tiny. A screen that acts itself checks again at once.
  Announcements (strikes, falls, joins…) carry a number, so a screen that missed some catches up; ones older
  than 2 minutes are skipped.
- Locally (`npm run dev` / `npm start`) the app still uses Socket.IO pushes, and Redis too if its settings are present.

Rough cost of polling: about one function call and one or two Redis commands per screen every 2 seconds.
For 20 phones plus the big screen over 4 hours that is about 150,000 requests (21 × 0.5 a second × 14,400 s). That should fit Vercel's and Upstash's
free tiers, but check your plans' current limits before a big event.

Notes:
- Rejoining by network address uses the address Vercel reports. Phones on the same Wi-Fi share one public
  address, so the "same address" shortcut is weaker online (see Disconnects and rejoining).
- The API is in one function, `api/index.js`; `vercel.json` routes `/api/*` to it and everything else to the app.

## Pages

| URL            | Who        | What                                                                        |
| -------------- | ---------- | --------------------------------------------------------------------------- |
| `/`            | Host       | Animated home. **Start game** creates a new code. **Resume** reopens a game by its code |
| `/tutorial/:code` | Host    | Skippable animated tutorial with voice-over, then the lobby                  |
| `/host/:code`  | Host       | Lobby (code, QR, players, music) → live arena → victor screen → **See what happened** |
| `/join`        | Players    | Enter code + name, take a selfie, then a photo of yourself playing dead (secret until you fall) |
| `/play/:code`  | Players    | Target list, secret missions, hold-to-strike, contesting, final placing |
| `/admin`       | Organizer  | Upload/edit the task pool, monitor games, void strikes, remove players, test the narrator |
| `/admin/report/:code` | Organizer | After-action report: standings, timeline with playing-dead photos of the fallen, player files, mission log. Print/PDF, Excel, or play it as a story |

## Rules as implemented

- **Missions:** each player gets missions on **half their opponents (rounded down) plus one**:
  10 opponents → 6, 11 → 6, 13 → 7. Dealing is balanced: everyone has exactly that many targets
  **and** exactly that many hunters. Players only see their own targets; who is hunting them stays secret.
- Tasks are dealt from one shared deck: **no task repeats anywhere in the game** (400 tasks covers up
  to 28 players). Bigger games reuse tasks, but a player never gets the same task twice and is never
  targeted with the same task twice. `{name}` in a task is replaced with the target's name.
- **Changing a task:** a player can swap any unfinished mission for a new random task at any point,
  **twice per game**. The new task is one not used anywhere else in the game.
- **What makes a good task:** the game runs in the background all night while people do other things,
  so every task is a short moment the target can be nudged into in passing:
  - **Quick:** seconds, done right where they are. No game rounds, chores, tours or trips to another room.
  - **Checkable:** specific words, a count, an object or a visible action, so a contest can be ruled from
    the task text.
  - **Never ordinary conversation:** no answering questions, opinions, stories, advice, ratings or
    guesses. Where the content is "their favorite X", the twist is the count, e.g.
    `say the title of their favorite show 3 times (within one minute)` or `name 3 actors (in one go)`.
- Tasks come in two levels. **Normal**: 400 easy-to-medium indoor tasks. Every game is dealt from these,
  and task changes use them too. They are:
  - 45 exact phrases and 45 flexible phrases;
  - 70 "say it 3 times within one minute" tasks and 70 "name 3" tasks;
  - 170 quick actions.

  **Hard**: 200 tasks that are noticeable or take effort, handed out only as a penalty (see contesting
  below). They are:
  - poses and moves;
  - short solo performances;
  - long exact phrases;
  - "say it 5 times within one minute";
  - "name 5 within ten seconds". Built-in Hard tasks are in `server/hardTasks.js`.
  Admin → Tasks has a Normal / Hard switch: upload, add, replace, clear and search work on the chosen level,
  and each task has a button to move it to the other level. Phrase tasks say how strict they are:
  - `(exact words only)`: the target must say exactly that, e.g. `say exactly "Oh my gosh!"`.
  - `(variations OK, e.g. …)`: close variations and Tagalog versions count, e.g. "I'm starving" or "Gutom na ako".
  - `(within one minute)`: their own answer, the stated number of times, inside one minute.
  - `(exact word, within one minute)`: that exact word, the stated number of times, inside one minute.
  - `(in one go)` / `(within ten seconds)`: all of the things named together, or inside ten seconds.
  Phones show the rule as a label under the mission. Uploaded tasks can use the same notes in brackets.
- New built-in packs are applied to an existing pool once. Packs 7 (Normal) and 8 (Hard) replaced the
  older built-in tasks (retired ones are removed; tasks an admin uploaded are kept; games already running keep
  the tasks they were dealt); admins can also press **Restore built-in tasks**.
- On joining, each player takes two photos: a selfie (their avatar) and, using the rear camera, a photo of
  themselves playing dead, taken by someone else. The selfie preview is mirrored like a phone camera, but
  the saved photo is not. The playing-dead photo stays hidden until that player falls;
  then it is shown on the big screen, in the story and in the report.
- To strike, a player completes the task, then presses and holds **Mission done** for 5 seconds (letting go
  early cancels). The big screen shows **STRIKE DETECTED**, then who struck whom, and the task.
- **Contesting a strike:** the struck player sees it under **Strikes on you** on their phone and can contest it
  (e.g. they didn't say the exact words). The big screen shows the task and asks the host to rule:
  **Undo strike** removes it (a player it felled comes back to life, and a game it ended starts again) or
  **Strike stands**. When a strike is undone, the striker is punished:
  - their phone shows only a **FROZEN** screen with a 5-minute countdown (the big screen shows ❄ and the time
    left on their tile). While frozen they can't strike or change tasks. If they are struck while frozen, the
    frozen screen lists that strike with a **Contest** button. If they fall while frozen, the fallen screen
    replaces the frozen one.
  - their mission on the player who contested becomes a **HARD** task (marked 🔥 on their phone and on the big
    screen when it's completed). Hard tasks can't be changed.
  - it uses up one of their 2 task changes; if they have none left, they lose 50 points instead. Each strike can
  be contested once, during the game, or right after the final strike that ended it.
- Each attacker can strike each of their targets **once**, and only their targets. Fallen players can't strike.
- **Death:** a player falls once **every one of their hunters still alive** has struck them. If someone
  falls, anyone whose only missing strike was from that player falls too (a cascade).
- **Breathing time:** when a strike fells someone (or ends the game), nothing announces it straight away.
  - After the big screen's STRIKE DETECTED sequence (16 s), there's a further **20-second contest window**.
  - The big screen shows "Last chance to object" with a countdown, and the struck player's phone shows a
    countdown with the contest button.
  - Other phones and the big screen's tiles and leaderboard don't show the fall until then.
  - If the player contests, the window waits for the host's ruling:
    - **Strike stands:** the fall (or the victor) is announced at once.
    - **Undo:** nothing is announced, and the hunt goes on.
  - A game ended by the host with **End game** is announced at once.
- The game ends automatically when one player is left, or when nobody alive has a target left to hunt. To stop early, the host presses **End game** on
  the big screen and enters the **admin password**. The victor is then picked by the ranking below
  (damage dealt, how fast, and how little they were hit).
- **Ranking:** survivors rank first. Then by score: `+100` per strike, `+0–50` speed bonus per strike
  (more for earlier strikes), `−50` per hit taken. Ties go to whoever landed their last strike earlier.

## Disconnects and rejoining

- If the connection drops, the phone shows **Reconnecting…** and keeps retrying on its own. Nothing is lost:
  the game lives on the server.
- If a phone loses its login (browser data cleared, private tab, different browser, new phone), the player
  opens `/join` (or scans the code), enters the game code and taps their own name under **Already in this
  game?**. This works in the lobby, during the game, and after it ends.
  - From the **same network address** the player last used, they're straight back in.
  - From any other address, the big screen shows **"X wants to rejoin on a new phone"**. The host taps
    **Approve** or **Deny**, and the phone waits until they do. Requests expire after 10 minutes.
- The rejoined phone uses the same login as before, so the old phone keeps working too.
- Address caveats:
  - Phones on the same Wi-Fi each have their own local address, so recognising one is reliable.
  - If the app is served over the internet (deployed or tunnelled), every phone on the same Wi-Fi shares one
    public address. Anyone there could then tap another player's name and get straight in.
  - Mobile data and Wi-Fi switching change the address, so that player needs the host's approval.

## Task file formats (admin)

- **Excel / CSV:** a column headed `Task` (other columns ignored), or one task per row.
- **Pipe-delimited (.txt/.psv):** `Task|Notes` with a header row, one task per line, or a single line
  `task one|task two|task three`.
- Downloadable templates for both formats are on the admin page. Duplicates are skipped. You can
  **add to** or **replace** the pool.

## See what happened (story mode)

Once a game has ended (a victor, or **End game**), the victor screen on the big screen and the admin
report show **▶ See what happened** (players' phones don't). It replays the game as a narrated, cinematic slideshow:
the cast, every strike from first to last (who struck whom, the task, and a comment), the playing-dead photo of each fallen player,
each fall, a halftime recap in longer games, how it ended, awards (Deadliest, Quickest draw, Most
wanted, Untouchable), the victor, and an outro. Controls: ⏮ ❚❚ ⏭, 🗣 narrator on/off, ✕
(keyboard: arrows, space, Esc).

## Look, sound and narrator

- **Setting:** inside a building, seen through a security camera. Cool cyan/violet/navy palette, no blood.
- **Music:** lobby groove, a ticking arena bed during the hunt, a cinematic score for the story, and
  lobby music with rain and building hum on the home screen. Sound effects for joins, missions, camera shutter, strikes, falls,
  the victor, buttons, and scene changes. The **🎚 Sound** button (home, lobby, arena, and
  phones) has separate **Music**, **Effects** and **Voice** (narrator) volume sliders plus a mute switch for music and
  effects; settings are remembered per device. The tutorial has the same button.
- **Alerts:** a strike opens with loud emergency-broadcast beeps and a police siren, a fall with beeps and an ambulance siren, and the victor gets party air horns,
  a fanfare, cheering and applause. Every phone also sounds a short siren, vibrates and says "Look at the
  big screen!" so players busy with missions stop and watch. Browsers block sound until the page is
  clicked once, so the host screen shows a pulsing "Click anywhere to turn on music and alarms" button until then.
- **Narrator:** a cheeky, darkly funny British game-show host who roasts the players, with randomized lines
  (in `src/lib/quips.js` and `src/lib/story.js`; speed is `SPEED` in `src/lib/speech.js`).
  - With no API key it uses the best British voice the browser has. For the most human sound, use
    Microsoft Edge (its "Natural" voices, e.g. Ryan or Thomas) or, on a Mac, download **Daniel (Premium)** or
    **Oliver (Premium)** in System Settings → Accessibility → Spoken Content → System voice → Manage Voices.
  - With `ELEVENLABS_API_KEY` or `OPENAI_API_KEY` set, lines are spoken by that AI voice instead, through
    a small reverb. Each line is generated once and cached in `DATA_DIR/tts`.
  - **Privacy:** with a key set, narration text (which includes player names and tasks) is sent to that
    provider. Leave the keys unset to keep everything local.
  - Admin → **Narrator** shows which voice is active and has a test button.

## Camera note

On plain `http://` over Wi-Fi, phone browsers block the in-page camera preview. The app then uses
the phone's own camera app (the file input with `capture`), which works fine. For the live in-page
preview, serve the app over HTTPS (deploy it, or use a tunnel such as `cloudflared`/`ngrok`).

Sounds are synthesized (Web Audio), so there are no media files to host. Click once on the host screen
(Start/Resume does this) so the browser allows audio.
