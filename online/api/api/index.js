// Vercel serverless entry (repo-root api/ folder).
// Hono's fetch handler works as a Vercel Node function via the default export.
import { app } from '../src/app.js';
export default app;
