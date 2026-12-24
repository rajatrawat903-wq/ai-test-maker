// Local dev entry for the online API (Vercel uses api/index.js instead).
import { serve } from '@hono/node-server';
import { app } from './app.js';
import { ensureSchema } from './db.js';

await ensureSchema();
const port = Number(process.env.PORT || 8788);
serve({ fetch: app.fetch, port }, () => {
  console.log(`AI Test Maker ONLINE api on http://127.0.0.1:${port} (BYOK ${process.env.BYOK_ENCRYPTION_KEY ? 'ON' : 'OFF'})`);
});
