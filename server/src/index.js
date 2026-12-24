import express from 'express';
import cors from 'cors';
import path from 'path';
import { mkdirSync } from 'fs';
import { cfg } from './config.js';
import { db, tableCounts, getSetting, setSetting } from './db.js';
import { getProvider } from './agent/index.js';
import { materialsRouter } from './routes/materials.js';
import { testsRouter } from './routes/tests.js';
import { attemptsRouter } from './routes/attempts.js';
import { answerUploadsRouter } from './routes/answerUploads.js';
import { analyserRouter } from './routes/analyser.js';
import { jobsRouter } from './routes/jobs.js';

const app = express();
app.use(cors({ origin: [/^http:\/\/localhost:\d+$/, /^http:\/\/127\.0\.0\.1:\d+$/] }));
app.use(express.json({ limit: '25mb' }));

mkdirSync(path.join(cfg.root, 'uploads', 'materials'), { recursive: true });
mkdirSync(path.join(cfg.root, 'uploads', 'answers'), { recursive: true });
app.use('/uploads', express.static(path.join(cfg.root, 'uploads')));

const SUBJECTS = ['Physics', 'Chemistry', 'Mathematics', 'English', 'Computer Science'];
const BOARDS = ['CBSE', 'UBSE'];

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, app: 'AI Test Maker and Analyser', phase: 6, time: new Date().toISOString() });
});

app.get('/api/status', async (_req, res) => {
  let agent = null;
  try { agent = await getProvider().checkConnection(); }
  catch (e) { agent = { provider: getSetting('agentProvider', cfg.agentProvider), reachable: false, error: e.message }; }
  res.json({
    db: { ok: true, tables: tableCounts() },
    subjects: SUBJECTS, boards: BOARDS,
    settings: {
      board: getSetting('board', 'CBSE'),
      agentProvider: getSetting('agentProvider', cfg.agentProvider),
      opencodeModel: getSetting('opencodeModel', ''),
    },
    agent,
  });
});

/** Phase 1 connection test: discovery + one strict-JSON ping through a real session. */
app.post('/api/agent/ping', async (_req, res) => {
  try {
    const provider = getProvider();
    const t0 = Date.now();
    const result = await provider.ping();
    res.json({ ok: true, ms: Date.now() - t0, ...result });
  } catch (e) {
    res.status(502).json({ ok: false, error: e.message });
  }
});

app.get('/api/settings', (_req, res) => {
  res.json({
    board: getSetting('board', 'CBSE'),
    agentProvider: getSetting('agentProvider', cfg.agentProvider),
    opencodeModel: getSetting('opencodeModel', ''),
    subjects: SUBJECTS, boards: BOARDS,
  });
});

app.put('/api/settings', (req, res) => {
  const { board, agentProvider, opencodeModel } = req.body || {};
  if (board !== undefined) {
    if (!BOARDS.includes(board)) return res.status(400).json({ error: `Board must be one of ${BOARDS.join(', ')}` });
    setSetting('board', board);
  }
  if (agentProvider !== undefined) {
    if (!['opencode', 'mock'].includes(String(agentProvider).toLowerCase()))
      return res.status(400).json({ error: 'agentProvider must be opencode or mock' });
    setSetting('agentProvider', String(agentProvider).toLowerCase());
  }
  if (opencodeModel !== undefined) setSetting('opencodeModel', String(opencodeModel).trim());
  res.json({
    board: getSetting('board', 'CBSE'),
    agentProvider: getSetting('agentProvider', cfg.agentProvider),
    opencodeModel: getSetting('opencodeModel', ''),
  });
});

app.use('/api/materials', materialsRouter());
app.use('/api/tests', testsRouter());
app.use('/api', attemptsRouter());
app.use('/api', answerUploadsRouter());
app.use('/api', analyserRouter());
app.use('/api/jobs', jobsRouter());

// Later-phase routes are added here per phase.
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not implemented yet — see roadmap in README' }));

app.use((err, _req, res, _next) => {
  if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err)) {
    return res.status(400).json({ error: 'Request body was not valid JSON.' });
  }
  if (err?.name === 'MulterError') {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'A file is larger than the 20–25 MB limit.' : `Upload error: ${err.message}`;
    return res.status(400).json({ error: msg });
  }
  console.error(err);
  res.status(500).json({ error: err.message || 'Server error' });
});

app.listen(cfg.port, '127.0.0.1', () => {
  console.log(`AI Test Maker server on http://127.0.0.1:${cfg.port}  (phase 2)`);
  console.log('DB:', path.join(cfg.root, 'server', 'data', 'testmaker.db'));
});
