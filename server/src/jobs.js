import { randomUUID } from 'crypto';
import { db } from './db.js';

/**
 * Background jobs for long-running work (test generation).
 * The request that starts a job returns immediately (202); the client polls
 * GET /api/jobs/:id. This keeps every HTTP request short, so reverse proxies
 * (Vite dev proxy, Cloudflare Tunnel/edge) never time out mid-generation.
 */
export function createJob(kind, summary = {}) {
  const id = randomUUID();
  db.prepare('INSERT INTO jobs(id,kind,status,summary_json) VALUES(?,?,?,?)')
    .run(id, kind, 'running', JSON.stringify(summary).slice(0, 1000));
  return { id, kind, status: 'running' };
}

export function getJob(id) {
  return db.prepare('SELECT * FROM jobs WHERE id=?').get(id) || null;
}

export function runJob(id, fn) {
  const isCancelled = () => {
    const j = getJob(id);
    return !!j && j.status === 'cancelled';
  };
  (async () => {
    try {
      const result = await fn(isCancelled);
      if (isCancelled()) return; // cancelled while running: discard result, keep status
      db.prepare("UPDATE jobs SET status='done', result_json=?, error=NULL, updated_at=datetime('now') WHERE id=?")
        .run(JSON.stringify(result), id);
    } catch (e) {
      if (isCancelled()) return;
      db.prepare("UPDATE jobs SET status='failed', error=?, updated_at=datetime('now') WHERE id=?")
        .run(String(e.message || 'Job failed').slice(0, 1000), id);
    }
  })();
  return { id, status: 'running' };
}

export function cancelJob(id) {
  const j = getJob(id);
  if (!j) return null;
  if (j.status === 'running') {
    db.prepare("UPDATE jobs SET status='cancelled', updated_at=datetime('now') WHERE id=?").run(id);
  }
  return getJob(id);
}
