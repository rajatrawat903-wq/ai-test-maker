// Vercel serverless entry — repo root is the Vercel Root Directory.
// All /api/* requests rewrite here (see vercel.json). The Hono app lives in
// online/api/src/ and is bundled as a Vercel Function.
import { app } from '../online/api/src/app.js';
export default app;
