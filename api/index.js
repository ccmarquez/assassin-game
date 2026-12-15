// Vercel function: every /api/* request is routed here (see vercel.json).
import { useRedis } from '../server/config.js';

const notConfigured = (req, res) => {
  res.statusCode = 500;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ error: 'No database: connect Upstash Redis to this Vercel project (KV_REST_API_URL and KV_REST_API_TOKEN).' }));
};

// Vercel's file system is read-only, so without Redis there is nowhere to keep games.
export default useRedis ? (await import('../server/app.js')).createApp() : notConfigured;
