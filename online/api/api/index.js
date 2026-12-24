// Vercel serverless entry: exports the Hono app for all /api/* routes
// (see vercel.json rewrites). Hono's fetch handler is Vercel-compatible.
import { app } from '../src/app.js';
export default app;
