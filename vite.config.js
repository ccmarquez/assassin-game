import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const target = `http://localhost:${process.env.PORT || 3001}`;

export default defineConfig({
  plugins: [react()],
  server: {
    host: true, // expose on LAN so phones can join
    port: 5180, // 5173 is used by another local project
    proxy: {
      '/api': { target, xfwd: true }, // pass the phone's address on (used to recognise rejoining phones)
      '/uploads': target,
      '/socket.io': { target, ws: true },
    },
  },
});
