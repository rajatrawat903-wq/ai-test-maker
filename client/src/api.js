/** Turn proxy/Cloudflare HTML error pages into a friendly message — never render raw HTML. */
function friendlyError(text, status) {
  const t = String(text || '');
  if (/<\!doctype|<html[\s>]/i.test(t)) {
    const title = (t.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1];
    return `The connection was interrupted${title ? ` (${title.trim()})` : ''} — the server/proxy timed out or is restarting. Nothing is lost: saved tests are safe. Please try again; long generations now run as background jobs, so this should be rare.`;
  }
  const plain = t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return plain.slice(0, 220) || `Request failed (${status})`;
}

/** Stable per-browser id for BYOK (your encrypted key lives under this id only). */
export function clientId() {
  try {
    let id = localStorage.getItem('tm_client_id');
    if (!id || !/^[A-Za-z0-9_\-]{8,128}$/.test(id)) {
      id = 'c_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem('tm_client_id', id);
    }
    return id;
  } catch { return ''; }
}

async function req(path, opts = {}) {
  let res;
  try {
    res = await fetch(path, {
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': clientId() },
      ...opts,
      headers: { 'Content-Type': 'application/json', 'X-Client-Id': clientId(), ...(opts.headers || {}) },
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new Error('Cannot reach the server. If you are seeing this online, the API may still be deploying — wait a minute and reload.');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : {}; } catch { data = null; }
  if (!res.ok) throw new Error((data && data.error) || friendlyError(text, res.status));
  if (data == null) throw new Error(friendlyError(text, res.status));
  return data;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const api = {
  status: () => req('/api/status'),
  settings: () => req('/api/settings'),
  saveSettings: (body) => req('/api/settings', { method: 'PUT', body: JSON.stringify(body) }),
  ping: () => req('/api/agent/ping', { method: 'POST', body: '{}' }),
  // BYOK: your own model key (encrypted server-side, scoped to this browser)
  myKey: () => req('/api/agent/mykey'),
  saveMyKey: (body) => req('/api/agent/mykey', { method: 'PUT', body: JSON.stringify(body) }),
  deleteMyKey: () => req('/api/agent/mykey', { method: 'DELETE' }),
  testMyKey: () => req('/api/agent/mykey/test', { method: 'POST', body: '{}' }),
  materials: (subject) => req(`/api/materials${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`),
  deleteMaterial: (id) => req(`/api/materials/${id}`, { method: 'DELETE' }),
  uploadMaterials: async (subject, files) => {
    const fd = new FormData();
    fd.append('subject', subject);
    for (const f of files) fd.append('files', f);
    let res;
    try { res = await fetch('/api/materials', { method: 'POST', body: fd }); }
    catch { throw new Error('Cannot reach the server. Please retry in a moment.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
    return data;
  },
  tests: (subject) => req(`/api/tests${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`),
  test: (id) => req(`/api/tests/${id}`),
  deleteTest: (id) => req(`/api/tests/${id}`, { method: 'DELETE' }),
  /**
   * Start generation as a background job and poll until done.
   * Every HTTP request is short, so proxies/Cloudflare never time out
   * mid-generation. onJobId(jobId) lets the UI cancel server-side too.
   */
  generateTest: async (body, signal, onJobId) => {
    const start = await req('/api/tests/generate', { method: 'POST', body: JSON.stringify({ ...body, async: true }), signal });
    if (!start.jobId) return start; // sync payload (fallback)
    onJobId?.(start.jobId);
    const deadline = Date.now() + 16 * 60 * 1000;
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const job = await req(`/api/jobs/${start.jobId}`, { signal });
      if (job.status === 'done') return job.result;
      if (job.status === 'failed') throw new Error(job.error || 'Generation failed on the server. Please try again.');
      if (job.status === 'cancelled') throw new Error('Generation cancelled.');
      await sleep(2500);
    }
    throw new Error('Generation timed out after 16 minutes. Try a smaller test (fewer questions/chapters), or check Settings and try again.');
  },
  cancelJob: (jobId) => req(`/api/jobs/${jobId}/cancel`, { method: 'POST', body: '{}' }).catch(() => {}),
  startAttempt: (testId) => req(`/api/tests/${testId}/attempts`, { method: 'POST', body: '{}' }),
  attempt: (id) => req(`/api/attempts/${id}`),
  attempts: () => req('/api/attempts'),
  saveAnswer: (attemptId, questionId, givenAnswer) =>
    req(`/api/attempts/${attemptId}/answers/${questionId}`, { method: 'PUT', body: JSON.stringify({ givenAnswer }) }),
  submitAttempt: (id, timeUsedSec) => req(`/api/attempts/${id}/submit`, { method: 'POST', body: JSON.stringify({ timeUsedSec }) }),
  attemptResult: (id) => req(`/api/attempts/${id}/result`),
  uploadPayload: (id) => req(`/api/attempts/${id}/upload`),
  uploadAnswerImages: async (attemptId, qid, blobs) => {
    const fd = new FormData();
    blobs.forEach((b, i) => fd.append('files', b, `page-${i + 1}.jpg`));
    const res = await fetch(`/api/attempts/${attemptId}/questions/${qid}/images`, { method: 'POST', body: fd });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || `Upload failed (${res.status})`);
    return d;
  },
  deleteAnswerImage: (attemptId, imageId) => req(`/api/attempts/${attemptId}/images/${imageId}`, { method: 'DELETE' }),
  replaceAnswerImage: async (attemptId, imageId, blob, rotation) => {
    const fd = new FormData();
    fd.append('file', blob, 'edited.jpg');
    fd.append('rotation', String(rotation || 0));
    const res = await fetch(`/api/attempts/${attemptId}/images/${imageId}/replace`, { method: 'PUT', body: fd });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || `Replace failed (${res.status})`);
    return d;
  },
  orderAnswerImages: (attemptId, qid, order) =>
    req(`/api/attempts/${attemptId}/questions/${qid}/images/order`, { method: 'POST', body: JSON.stringify({ order }) }),
  transcribe: (attemptId, qid) => req(`/api/attempts/${attemptId}/questions/${qid}/transcribe`, { method: 'POST', body: '{}' }),
  saveTranscription: (attemptId, qid, transcription) =>
    req(`/api/attempts/${attemptId}/questions/${qid}/transcription`, { method: 'PUT', body: JSON.stringify({ transcription }) }),
  grade: (attemptId, qid) => req(`/api/attempts/${attemptId}/questions/${qid}/grade`, { method: 'POST', body: '{}' }),
  analyser: (f = {}) => {
    const q = new URLSearchParams();
    if (f.subject && f.subject !== 'All') q.set('subject', f.subject);
    if (f.difficulty && f.difficulty !== 'All') q.set('difficulty', f.difficulty);
    if (f.from) q.set('from', f.from);
    if (f.to) q.set('to', f.to);
    const qs = q.toString();
    return req(`/api/analyser${qs ? `?${qs}` : ''}`);
  },
  analyserNarrative: (f = {}) =>
    req('/api/analyser/narrative', { method: 'POST', body: JSON.stringify({ subject: f.subject === 'All' ? '' : f.subject, difficulty: f.difficulty === 'All' ? '' : f.difficulty, from: f.from || '', to: f.to || '' }) }),
  manualOverride: (attemptId, qid, marks, note) =>
    req(`/api/attempts/${attemptId}/questions/${qid}/evaluations/manual`, { method: 'POST', body: JSON.stringify({ marks, note }) }),
};
