// Locally, Socket.IO (registered by server/index.js) pushes events and state to every screen.
// On Vercel there's no long-lived server, so screens poll /api/games/:code instead.
let localEmit = null;
export const setLocalEmitter = (fn) => {
  localEmit = fn;
};

/** game null means the game was deleted. */
export async function publish(code, game, events = []) {
  localEmit?.(code, game, events);
}

/** Whether screens get pushes ('socket') or should poll ('poll'). */
export const liveMode = () => (localEmit ? 'socket' : 'poll');
