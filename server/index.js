// Long-lived server for running at home or on a LAN: the API, the built web app, and Socket.IO.
// On Vercel, api/index.js serves the same API instead.
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Server } from 'socket.io';
import { createApp, ADMIN_PASSWORD } from './app.js';
import * as store from './store.js';
import * as G from './game.js';
import * as tts from './tts.js';
import { setLocalEmitter } from './realtime.js';

const PORT = Number(process.env.PORT) || 3001;
// Set before the first request: /api/info then tells screens to use pushes rather than polling.
let io;
setLocalEmitter((code, game, events) => {
  for (const e of events) io.to(code).emit('event', e);
  io.to(code).emit('state', game ? G.publicState(game) : null);
});
const DIST = path.resolve('dist');

const app = createApp();
if (store.UPLOAD_DIR) app.use('/uploads', express.static(store.UPLOAD_DIR, { maxAge: '7d' }));

if (fs.existsSync(DIST)) {
  app.use(express.static(DIST));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/uploads') || req.path.startsWith('/socket.io')) return next();
    res.sendFile(path.join(DIST, 'index.html'));
  });
}

const server = http.createServer(app);
io = new Server(server);

io.on('connection', (socket) => {
  socket.on('watch', async (code) => {
    const key = String(code || '').toUpperCase();
    for (const room of socket.rooms) if (room !== socket.id) socket.leave(room);
    socket.join(key);
    const rec = await store.loadGame(key).catch(() => null);
    socket.emit('state', rec ? G.publicState(rec.game) : null);
  });
});

server.listen(PORT, () => {
  console.log(`Assassin server on http://localhost:${PORT}  (admin password: ${ADMIN_PASSWORD === 'admin' ? 'admin — set ADMIN_PASSWORD to change' : 'from ADMIN_PASSWORD'})`);
  console.log(`Storage: ${store.backend === 'redis' ? 'Upstash Redis' : 'local data folder'}`);
  console.log(`Narrator voice: ${tts.provider ? `AI (${tts.provider})` : 'browser voice (set ELEVENLABS_API_KEY or OPENAI_API_KEY for a human-like AI narrator)'}`);
});
