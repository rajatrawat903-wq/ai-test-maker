import { Router } from 'express';
import { getJob, cancelJob } from '../jobs.js';

function publicJob(j) {
  if (!j) return null;
  let result = null;
  if (j.result_json) { try { result = JSON.parse(j.result_json); } catch { result = null; } }
  // result stored as { code, payload } — expose the payload the client expects
  return {
    id: j.id, kind: j.kind, status: j.status,
    result: result ? (result.payload ?? result) : null,
    code: result?.code ?? null,
    error: j.error, createdAt: j.created_at, updatedAt: j.updated_at,
  };
}

export function jobsRouter() {
  const router = Router();
  router.get('/:id', (req, res) => {
    const j = getJob(req.params.id);
    if (!j) return res.status(404).json({ error: 'Job not found (it may have been created before a server restart).' });
    res.json(publicJob(j));
  });
  router.post('/:id/cancel', (req, res) => {
    const j = cancelJob(req.params.id);
    if (!j) return res.status(404).json({ error: 'Job not found' });
    res.json(publicJob(j));
  });
  return router;
}
