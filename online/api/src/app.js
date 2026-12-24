import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { db, getSetting, setSetting, tableCounts, ensureSchema } from './db.js';
import { agentStatus, agentPing, agentProviderName, resolveAgent } from './agent.js';
import { byokEnabled, PROVIDERS, saveClientKey, getClientKey, deleteClientKey, publicKeyMeta } from './byok.js';
import {
  SUBJECTS, BOARDS, OBJECTIVE_TYPES,
  runGenerate, transcribeAnswerPhotos, gradeAnswerWithPhotos, analyseNarrative, checkObjective,
} from './services.js';

export const app = new Hono();
app.use('*', cors({ origin: (origin) => origin || '*', allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'] }));

const err = (c, status, message) => c.json({ error: message }, status);
const isObjective = (q) => OBJECTIVE_TYPES.includes(q.type);

async function parseJsonBody(c) {
  try { return (await c.req.json()) || {}; } catch { return {}; }
}

/** Visitor identity for BYOK: X-Client-Id header (browser-generated, stored in localStorage). */
function clientIdOf(c) {
  const h = c.req.header('x-client-id') || '';
  return /^[A-Za-z0-9_\-]{8,128}$/.test(h) ? h : null;
}

/** Run generation inline but report progress-friendly errors; serverless-safe. */
async function generateHandler(c) {
  try {
    const body = await parseJsonBody(c);
    const { code, payload } = await runGenerate(body, clientIdOf(c));
    return c.json(payload, code);
  } catch (e) {
    return err(c, 502, e.message);
  }
}

// ---------- health / status / settings ----------
app.get('/api/health', (c) => c.json({ ok: true, app: 'AI Test Maker (Online)', phase: 'online', time: new Date().toISOString() }));

app.get('/api/status', async (c) => {
  await ensureSchema();
  let agent = null;
  try { agent = await agentStatus(); } catch (e) { agent = { provider: agentProviderName(), reachable: false, error: e.message }; }
  return c.json({
    db: { ok: true, tables: await tableCounts() },
    subjects: SUBJECTS, boards: BOARDS,
    settings: {
      board: (await getSetting('board', 'CBSE')) || 'CBSE',
      agentProvider: agentProviderName(),
      opencodeModel: '',
    },
    agent,
  });
});

app.post('/api/agent/ping', async (c) => {
  try {
    const t0 = Date.now();
    const r = await agentPing(clientIdOf(c));
    return c.json({ ok: true, ms: Date.now() - t0, ...r });
  } catch (e) { return err(c, 502, e.message); }
});

// ---------- BYOK: visitor's own model key (encrypted, per-browser) ----------
app.get('/api/agent/mykey', async (c) => {
  const clientId = clientIdOf(c);
  const row = clientId ? await getClientKey(clientId).catch(() => null) : null;
  return c.json({
    enabled: byokEnabled(),
    providers: Object.fromEntries(Object.entries(PROVIDERS).map(([k, v]) => [k, { label: v.label, models: v.models, keyHint: v.keyHint, signup: v.signup, baseUrl: v.baseUrl }])),
    mine: publicKeyMeta(row),
  });
});

app.put('/api/agent/mykey', async (c) => {
  try {
    const clientId = clientIdOf(c);
    if (!clientId) return err(c, 400, 'Missing client id. Reload the page and try again.');
    if (!byokEnabled()) return err(c, 503, 'BYOK is disabled on this deployment (owner must set BYOK_ENCRYPTION_KEY).');
    const b = await parseJsonBody(c);
    const meta = await saveClientKey(clientId, {
      provider: String(b.provider || 'openrouter'),
      model: b.model ? String(b.model) : null,
      baseUrl: b.baseUrl ? String(b.baseUrl) : null,
      apiKey: String(b.apiKey || ''),
    });
    return c.json({ ok: true, mine: meta });
  } catch (e) { return err(c, 400, e.message); }
});

app.delete('/api/agent/mykey', async (c) => {
  const deleted = await deleteClientKey(clientIdOf(c)).catch(() => false);
  return c.json({ ok: true, deleted });
});

app.post('/api/agent/mykey/test', async (c) => {
  try {
    const clientId = clientIdOf(c);
    if (!clientId) return err(c, 400, 'Missing client id.');
    const row = await getClientKey(clientId);
    if (!row?.apiKey) return err(c, 400, 'Save your key first, then test it.');
    const { askAgentJson } = await import('./agent.js');
    const t0 = Date.now();
    const data = await askAgentJson(
      'Reply with ONLY this JSON object and nothing else: {"ok":true,"message":"pong"}',
      (d) => (d && d.ok === true ? null : 'expected {"ok":true}'),
      { label: 'key test', clientId });
    return c.json({ ok: true, ms: Date.now() - t0, message: data.message || 'pong', provider: row.provider, model: row.model });
  } catch (e) { return err(c, 502, e.message); }
});

app.get('/api/settings', async (c) => c.json({
  board: (await getSetting('board', 'CBSE')) || 'CBSE',
  agentProvider: (await getSetting('agentProvider', 'github')) || 'github',
  opencodeModel: '',
  subjects: SUBJECTS, boards: BOARDS,
}));

app.put('/api/settings', async (c) => {
  const b = await parseJsonBody(c);
  if (b.board !== undefined) {
    if (!BOARDS.includes(b.board)) return err(c, 400, `Board must be one of ${BOARDS.join(', ')}`);
    await setSetting('board', b.board);
  }
  if (b.agentProvider !== undefined) await setSetting('agentProvider', String(b.agentProvider));
  return c.json({
    board: (await getSetting('board', 'CBSE')) || 'CBSE',
    agentProvider: (await getSetting('agentProvider', 'github')) || 'github',
    opencodeModel: '',
  });
});

// ---------- materials (text extracted inline; images stored as data URLs) ----------
app.get('/api/materials', async (c) => {
  const subject = c.req.query('subject');
  const rows = subject
    ? await db.prepare('SELECT * FROM materials WHERE subject=? ORDER BY id DESC').all(subject)
    : await db.prepare('SELECT * FROM materials ORDER BY id DESC').all();
  return c.json({
    materials: rows.map((r) => ({
      id: r.id, subject: r.subject, title: r.title, kind: r.kind, mime: r.mime,
      sizeBytes: r.size_bytes, pageCount: r.page_count,
      hasText: !!(r.extracted_text && r.extracted_text.length > 20),
      charCount: r.extracted_text ? r.extracted_text.length : 0,
      preview: r.extracted_text ? r.extracted_text.slice(0, 400) : '',
      createdAt: r.created_at,
    })),
  });
});

app.post('/api/materials', async (c) => {
  const body = await c.req.parseBody({ all: true }).catch(() => ({}));
  const subject = body.subject ? String(body.subject) : null;
  if (subject && !SUBJECTS.includes(subject)) return err(c, 400, `subject must be one of ${SUBJECTS.join(', ')}`);
  const rawFiles = body.files ?? body.file ?? body['files[]'];
  const files = (Array.isArray(rawFiles) ? rawFiles : rawFiles ? [rawFiles] : [])
    .filter((f) => f && typeof f === 'object' && typeof f.arrayBuffer === 'function');
  if (!files.length) return err(c, 400, 'No files uploaded (use form field "files").');
  const saved = [];
  for (const f of files) {
    const name = f.name || 'material';
    const ext = ('.' + name.split('.').pop()).toLowerCase();
    const buf = Buffer.from(await f.arrayBuffer());
    let text = '', dataUrl = null, pageCount = null;
    if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
      dataUrl = `data:${f.type || 'image/jpeg'};base64,${buf.toString('base64')}`;
    } else if (ext === '.txt') {
      text = buf.toString('utf8');
    } else if (ext === '.pdf') {
      // No server-side PDF parsing in the online edition (keeps bundle small);
      // text PDFs can be pasted as .txt, scanned pages as images.
      text = '';
    } else if (ext === '.docx') {
      return err(c, 400, 'DOCX upload is supported in the local edition; in the online edition convert to TXT or upload page images.');
    } else {
      return err(c, 400, `Unsupported file type ${ext} (${name}). Use TXT or images online.`);
    }
    const info = await db.prepare(
      `INSERT INTO materials(subject,title,kind,file_path,mime,size_bytes,extracted_text,page_count,data_url) VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(subject, name, 'file', null, f.type || null, buf.length, text ? text.slice(0, 300000) : null, pageCount, dataUrl);
    const row = await db.prepare('SELECT * FROM materials WHERE id=?').get(Number(info.lastInsertRowid));
    saved.push({
      id: row.id, subject: row.subject, title: row.title, kind: row.kind, mime: row.mime,
      sizeBytes: row.size_bytes, pageCount: row.page_count,
      hasText: !!(row.extracted_text && row.extracted_text.length > 20),
      charCount: row.extracted_text ? row.extracted_text.length : 0, createdAt: row.created_at,
    });
  }
  return c.json({ materials: saved }, 201);
});

app.delete('/api/materials/:id', async (c) => {
  const row = await db.prepare('SELECT * FROM materials WHERE id=?').get(Number(c.req.param('id')));
  if (!row) return err(c, 404, 'Material not found');
  await db.prepare('DELETE FROM materials WHERE id=?').run(row.id);
  return c.json({ ok: true });
});

// ---------- tests ----------
function parseTestRow(r) {
  return r && {
    id: r.id, title: r.title, subject: r.subject, board: r.board,
    chapters: JSON.parse(r.chapters || '[]'), difficulty: r.difficulty,
    questionTypes: JSON.parse(r.question_types || '[]'), timeLimitMin: r.time_limit_min,
    totalMarks: r.total_marks, revisionMode: !!r.revision_mode, createdAt: r.created_at,
  };
}
function parseQuestionRow(q, full = false) {
  const out = {
    id: q.id, position: q.position, subject: q.subject, chapter: q.chapter, topic: q.topic,
    type: q.type, difficulty: q.difficulty, marks: q.marks, text: q.text,
    options: q.options_json ? JSON.parse(q.options_json) : null,
    sourceLabel: q.source_label, sourceDetail: q.source_detail, topicFrequency: q.topic_frequency,
  };
  if (full) {
    out.answer = q.answer;
    out.markingScheme = q.marking_scheme_json ? JSON.parse(q.marking_scheme_json) : [];
    out.verification = q.verification;
  }
  return out;
}

app.get('/api/tests', async (c) => {
  const subject = c.req.query('subject');
  const rows = subject
    ? await db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM questions q WHERE q.test_id=t.id) AS qcount FROM tests t WHERE t.subject=? ORDER BY t.id DESC`).all(subject)
    : await db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM questions q WHERE q.test_id=t.id) AS qcount FROM tests t ORDER BY t.id DESC`).all();
  return c.json({ tests: rows.map((r) => ({ ...parseTestRow(r), questionCount: Number(r.qcount || 0) })) });
});

app.get('/api/tests/:id', async (c) => {
  const row = await db.prepare('SELECT * FROM tests WHERE id=?').get(Number(c.req.param('id')));
  if (!row) return err(c, 404, 'Test not found');
  const qs = await db.prepare('SELECT * FROM questions WHERE test_id=? ORDER BY position').all(row.id);
  const full = c.req.query('full') === '1';
  return c.json({ test: parseTestRow(row), questions: qs.map((q) => parseQuestionRow(q, full)) });
});

app.delete('/api/tests/:id', async (c) => {
  const row = await db.prepare('SELECT * FROM tests WHERE id=?').get(Number(c.req.param('id')));
  if (!row) return err(c, 404, 'Test not found');
  await db.prepare('DELETE FROM tests WHERE id=?').run(row.id);
  return c.json({ ok: true });
});

app.post('/api/tests/generate', generateHandler);
app.post('/api/generate', generateHandler);

// ---------- attempts ----------
async function loadCtx(attemptId) {
  const attempt = await db.prepare('SELECT * FROM attempts WHERE id=?').get(Number(attemptId));
  if (!attempt) return null;
  const test = await db.prepare('SELECT * FROM tests WHERE id=?').get(attempt.test_id);
  const questions = await db.prepare('SELECT * FROM questions WHERE test_id=? ORDER BY position').all(attempt.test_id);
  const answers = await db.prepare('SELECT * FROM answers WHERE attempt_id=?').all(attempt.id);
  const byQ = new Map(answers.map((a) => [a.question_id, a]));
  const evalByAnswer = new Map();
  const imagesByAnswer = new Map();
  for (const a of answers) {
    const ev = await db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(a.id);
    if (ev) evalByAnswer.set(a.id, ev);
    imagesByAnswer.set(a.id, await db.prepare('SELECT * FROM answer_images WHERE answer_id=? ORDER BY position,id').all(a.id));
  }
  return { attempt, test, questions, byQ, evalByAnswer, imagesByAnswer };
}

function parseEval(ev) {
  if (!ev) return null;
  return {
    marksGiven: ev.marks_given, marksMax: ev.marks_max,
    stepMarks: ev.step_marks_json ? JSON.parse(ev.step_marks_json) : [],
    correctPoints: ev.correct_points ? JSON.parse(ev.correct_points) : [],
    missingPoints: ev.missing_points ? JSON.parse(ev.missing_points) : [],
    modelAnswer: ev.model_answer, tip: ev.tip, mistakeType: ev.mistake_type,
    confidence: ev.confidence, needsReview: !!ev.needs_review,
    manualMarks: ev.manual_marks, manualNote: ev.manual_note,
    effectiveMarks: ev.manual_marks != null ? ev.manual_marks : ev.marks_given,
  };
}

function resultPayload(ctx) {
  const { attempt, test, questions, byQ, evalByAnswer, imagesByAnswer } = ctx;
  let objectiveObtained = 0, objectiveMax = 0, pendingMarks = 0, answered = 0, writtenObtained = 0, gradedWrittenMax = 0;
  const qs = questions.map((q) => {
    const a = byQ.get(q.id);
    const given = a?.given_answer ?? null;
    if (given != null && String(given).trim() !== '') answered++;
    const base = parseQuestionRow(q, true);
    if (isObjective(q)) {
      objectiveMax += q.marks;
      const obtained = a?.marks_obtained != null ? a.marks_obtained : (a?.is_correct ? q.marks : 0);
      objectiveObtained += obtained;
      return { ...base, givenAnswer: given, isCorrect: !!a?.is_correct, marksObtained: obtained, maxMarks: q.marks, pendingWritten: false, mistakeType: a?.mistake_type || null, evaluation: null, transcription: null, images: [] };
    }
    const ev = a && evalByAnswer.get(a.id);
    const imgs = (a && imagesByAnswer.get(a.id)) || [];
    const evaluation = parseEval(ev);
    if (!evaluation) pendingMarks += q.marks;
    else { gradedWrittenMax += q.marks; writtenObtained += evaluation.effectiveMarks; }
    return {
      ...base, givenAnswer: given, isCorrect: null,
      marksObtained: evaluation ? evaluation.effectiveMarks : a?.marks_obtained ?? null,
      maxMarks: q.marks, pendingWritten: !evaluation,
      mistakeType: evaluation?.mistakeType || a?.mistake_type || null,
      evaluation,
      transcription: imgs.find((i) => i.transcription)?.transcription || null,
      images: imgs.map((im) => ({ id: im.id, position: im.position, url: im.data_url, unreadable: !!im.unreadable })),
    };
  });
  return {
    attempt: { id: attempt.id, testId: attempt.test_id, status: attempt.status, startedAt: attempt.started_at, submittedAt: attempt.submitted_at, timeUsedSec: attempt.time_used_sec, score: attempt.score, maxScore: attempt.max_score, percentage: attempt.percentage },
    test: parseTestRow(test),
    questions: qs,
    summary: {
      objectiveObtained, objectiveMax, writtenObtained, gradedWrittenMax,
      totalObtained: objectiveObtained + writtenObtained, gradedMax: objectiveMax + gradedWrittenMax,
      pendingMarks, pendingCount: qs.filter((q) => q.pendingWritten).length,
      totalMarks: test.total_marks, answeredCount: answered, totalQuestions: qs.length,
    },
  };
}

app.post('/api/tests/:id/attempts', async (c) => {
  const test = await db.prepare('SELECT * FROM tests WHERE id=?').get(Number(c.req.param('id')));
  if (!test) return err(c, 404, 'Test not found');
  const info = await db.prepare(`INSERT INTO attempts(test_id,status,started_at) VALUES(?,'in_progress',datetime('now'))`).run(test.id);
  const attempt = await db.prepare('SELECT * FROM attempts WHERE id=?').get(Number(info.lastInsertRowid));
  return c.json({ attempt: { id: attempt.id, testId: attempt.test_id, status: attempt.status, startedAt: attempt.started_at } }, 201);
});

app.get('/api/attempts', async (c) => {
  const subject = c.req.query('subject');
  const rows = subject
    ? await db.prepare(`SELECT a.*, t.title AS test_title, t.subject, t.total_marks, t.time_limit_min FROM attempts a JOIN tests t ON t.id=a.test_id WHERE t.subject=? ORDER BY a.id DESC`).all(subject)
    : await db.prepare(`SELECT a.*, t.title AS test_title, t.subject, t.total_marks, t.time_limit_min FROM attempts a JOIN tests t ON t.id=a.test_id ORDER BY a.id DESC`).all();
  return c.json({
    attempts: rows.map((r) => ({
      id: r.id, testId: r.test_id, testTitle: r.test_title, subject: r.subject, status: r.status,
      startedAt: r.started_at, submittedAt: r.submitted_at, timeUsedSec: r.time_used_sec,
      score: r.score, maxScore: r.max_score, percentage: r.percentage,
      totalMarks: r.total_marks, timeLimitMin: r.time_limit_min,
    })),
  });
});

app.get('/api/attempts/:id', async (c) => {
  const ctx = await loadCtx(c.req.param('id'));
  if (!ctx) return err(c, 404, 'Attempt not found');
  if (ctx.attempt.status !== 'in_progress') return c.json(resultPayload(ctx));
  const { attempt, test, questions, byQ } = ctx;
  return c.json({
    attempt: { id: attempt.id, testId: attempt.test_id, status: attempt.status, startedAt: attempt.started_at },
    test: parseTestRow(test),
    questions: questions.map((q) => ({ ...parseQuestionRow(q, false), givenAnswer: byQ.get(q.id)?.given_answer ?? null, objective: isObjective(q) })),
  });
});

app.put('/api/attempts/:id/answers/:qid', async (c) => {
  const ctx = await loadCtx(c.req.param('id'));
  if (!ctx) return err(c, 404, 'Attempt not found');
  if (ctx.attempt.status !== 'in_progress') return err(c, 409, 'This attempt is already submitted — answers are locked.');
  const q = ctx.questions.find((x) => x.id === Number(c.req.param('qid')));
  if (!q) return err(c, 404, 'Question not found in this test');
  const b = await parseJsonBody(c);
  const given = b.givenAnswer != null ? String(b.givenAnswer) : null;
  await db.prepare(
    `INSERT INTO answers(attempt_id,question_id,given_answer) VALUES(?,?,?)
     ON CONFLICT(attempt_id,question_id) DO UPDATE SET given_answer=excluded.given_answer, updated_at=datetime('now')`)
    .run(ctx.attempt.id, q.id, given);
  return c.json({ ok: true, savedAt: new Date().toISOString() });
});

app.post('/api/attempts/:id/submit', async (c) => {
  const ctx = await loadCtx(c.req.param('id'));
  if (!ctx) return err(c, 404, 'Attempt not found');
  if (ctx.attempt.status === 'submitted') return c.json(resultPayload(ctx));
  const b = await parseJsonBody(c);
  let obtained = 0, max = 0;
  for (const q of ctx.questions) {
    if (!isObjective(q)) continue;
    max += q.marks;
    const a = ctx.byQ.get(q.id);
    const r = checkObjective(q, a?.given_answer);
    const marks = r.correct ? q.marks : 0;
    obtained += marks;
    await db.prepare(
      `INSERT INTO answers(attempt_id,question_id,given_answer,is_correct,marks_obtained,mistake_type)
       VALUES(?,?,?,?,?,?) ON CONFLICT(attempt_id,question_id) DO UPDATE SET
         is_correct=excluded.is_correct, marks_obtained=excluded.marks_obtained, mistake_type=excluded.mistake_type, updated_at=datetime('now')`)
      .run(ctx.attempt.id, q.id, a?.given_answer ?? null, r.correct ? 1 : 0, marks, r.correct ? null : (r.attempted ? 'concept' : 'not attempted'));
  }
  let timeUsed = Number(b.timeUsedSec);
  if (!Number.isFinite(timeUsed) || timeUsed < 0) {
    const row = await db.prepare(`SELECT CAST((julianday('now')-julianday(started_at))*86400 AS INTEGER) AS s FROM attempts WHERE id=?`).get(ctx.attempt.id);
    timeUsed = row?.s || 0;
  }
  timeUsed = Math.min(Math.round(timeUsed), (ctx.test.time_limit_min || 0) * 60 + 300);
  const pct = max > 0 ? Math.round((obtained / max) * 1000) / 10 : 0;
  await db.prepare(`UPDATE attempts SET status='submitted', submitted_at=datetime('now'), time_used_sec=?, score=?, max_score=?, percentage=? WHERE id=?`)
    .run(timeUsed, obtained, max, pct, ctx.attempt.id);
  return c.json(resultPayload(await loadCtx(c.req.param('id'))));
});

app.get('/api/attempts/:id/result', async (c) => {
  const ctx = await loadCtx(c.req.param('id'));
  if (!ctx) return err(c, 404, 'Attempt not found');
  return c.json(resultPayload(ctx));
});

// ---------- answer photos (data URLs, no disk) ----------
async function loadUploadCtx(attemptId, questionId) {
  const attempt = await db.prepare('SELECT * FROM attempts WHERE id=?').get(Number(attemptId));
  if (!attempt) return { error: [404, 'Attempt not found'] };
  const test = await db.prepare('SELECT * FROM tests WHERE id=?').get(attempt.test_id);
  let question = null;
  if (questionId != null) {
    question = await db.prepare('SELECT * FROM questions WHERE id=? AND test_id=?').get(Number(questionId), attempt.test_id);
    if (!question) return { error: [404, 'Question not found in this test'] };
    if (OBJECTIVE_TYPES.includes(question.type)) return { error: [400, 'Objective questions are checked by code — photos are only for written answers.'] };
  }
  return { attempt, test, question };
}
async function ensureAnswer(attemptId, questionId) {
  await db.prepare('INSERT OR IGNORE INTO answers(attempt_id,question_id) VALUES(?,?)').run(attemptId, questionId);
  return db.prepare('SELECT * FROM answers WHERE attempt_id=? AND question_id=?').get(attemptId, questionId);
}
async function imagesOf(answerId) {
  return db.prepare('SELECT * FROM answer_images WHERE answer_id=? ORDER BY position, id').all(answerId);
}
async function filesForAgent(answerId) {
  const imgs = await imagesOf(answerId);
  return imgs.map((im) => {
    const m = String(im.data_url || '').match(/^data:([^;]+);base64,(.*)$/s);
    return m ? { dataBase64: m[2], mime: m[1], name: `page-${im.position + 1}` } : null;
  }).filter(Boolean);
}
async function recomputeTotals(attemptId) {
  const attempt = await db.prepare('SELECT * FROM attempts WHERE id=?').get(Number(attemptId));
  if (!attempt) return;
  const qs = await db.prepare('SELECT * FROM questions WHERE test_id=?').all(attempt.test_id);
  let obtained = 0, max = 0;
  for (const q of qs) {
    const a = await db.prepare('SELECT * FROM answers WHERE attempt_id=? AND question_id=?').get(attemptId, q.id);
    if (OBJECTIVE_TYPES.includes(q.type)) {
      max += q.marks; obtained += a?.marks_obtained || 0;
    } else {
      const ev = a && await db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(a.id);
      if (ev) { max += q.marks; obtained += ev.manual_marks != null ? ev.manual_marks : ev.marks_given; }
    }
  }
  const pct = max > 0 ? Math.round((obtained / max) * 1000) / 10 : 0;
  await db.prepare('UPDATE attempts SET score=?, max_score=?, percentage=? WHERE id=?').run(obtained, max, pct, attemptId);
}

app.get('/api/attempts/:id/upload', async (c) => {
  const { attempt, test, error } = await loadUploadCtx(c.req.param('id'));
  if (error) return err(c, error[0], error[1]);
  const qs = (await db.prepare('SELECT * FROM questions WHERE test_id=? ORDER BY position').all(attempt.test_id))
    .filter((q) => !OBJECTIVE_TYPES.includes(q.type));
  const questions = [];
  for (const q of qs) {
    const a = await db.prepare('SELECT * FROM answers WHERE attempt_id=? AND question_id=?').get(attempt.id, q.id);
    const imgs = a ? await imagesOf(a.id) : [];
    const ev = a && await db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(a.id);
    questions.push({
      ...parseQuestionRow(q, false),
      roughNotes: a?.given_answer && !imgs.some((i) => i.transcription) ? a.given_answer : null,
      images: imgs.map((im) => ({
        id: im.id, position: im.position, rotation: im.rotation || 0,
        url: im.data_url, transcription: im.transcription,
        confidence: im.transcription_confidence, unreadable: !!im.unreadable,
      })),
      transcription: imgs.find((i) => i.transcription)?.transcription || null,
      transcriptionConfidence: imgs.find((i) => i.transcription)?.transcription_confidence ?? null,
      evaluation: parseEval(ev),
      marksObtained: a?.marks_obtained ?? null,
    });
  }
  return c.json({
    attempt: { id: attempt.id, testId: attempt.test_id, status: attempt.status, score: attempt.score, maxScore: attempt.max_score, percentage: attempt.percentage },
    test: { id: test.id, title: test.title, subject: test.subject, board: test.board, totalMarks: test.total_marks, timeLimitMin: test.time_limit_min },
    questions,
  });
});

app.post('/api/attempts/:id/questions/:qid/images', async (c) => {
  const ctx = await loadUploadCtx(c.req.param('id'), c.req.param('qid'));
  if (ctx.error) return err(c, ctx.error[0], ctx.error[1]);
  const body = await c.req.parseBody({ all: true }).catch(() => ({}));
  const rawFiles = body.files ?? body.file;
  const files = (Array.isArray(rawFiles) ? rawFiles : rawFiles ? [rawFiles] : [])
    .filter((f) => f && typeof f === 'object' && typeof f.arrayBuffer === 'function');
  if (!files.length) return err(c, 400, 'No photos uploaded (form field "files").');
  const answer = await ensureAnswer(ctx.attempt.id, ctx.question.id);
  const maxRow = await db.prepare('SELECT COALESCE(MAX(position),-1) AS m FROM answer_images WHERE answer_id=?').get(answer.id);
  let pos = Number(maxRow?.m ?? -1) + 1;
  for (const f of files) {
    const buf = Buffer.from(await f.arrayBuffer());
    const dataUrl = `data:${f.type || 'image/jpeg'};base64,${buf.toString('base64')}`;
    await db.prepare('INSERT INTO answer_images(answer_id,data_url,position) VALUES(?,?,?)').run(answer.id, dataUrl, pos++);
  }
  const imgs = await imagesOf(answer.id);
  return c.json({ ok: true, count: files.length, images: imgs.map((im) => ({ id: im.id, position: im.position })) }, 201);
});

app.delete('/api/attempts/:id/images/:imageId', async (c) => {
  const row = await db.prepare('SELECT ai.* FROM answer_images ai JOIN answers a ON a.id=ai.answer_id WHERE ai.id=? AND a.attempt_id=?')
    .get(Number(c.req.param('imageId')), Number(c.req.param('id')));
  if (!row) return err(c, 404, 'Photo not found');
  await db.prepare('DELETE FROM answer_images WHERE id=?').run(row.id);
  return c.json({ ok: true });
});

app.put('/api/attempts/:id/images/:imageId/replace', async (c) => {
  const row = await db.prepare('SELECT ai.* FROM answer_images ai JOIN answers a ON a.id=ai.answer_id WHERE ai.id=? AND a.attempt_id=?')
    .get(Number(c.req.param('imageId')), Number(c.req.param('id')));
  const body = await c.req.parseBody().catch(() => ({}));
  const file = body.file;
  if (!row || !file || typeof file.arrayBuffer !== 'function') return err(c, 404, 'Photo or file not found');
  const buf = Buffer.from(await file.arrayBuffer());
  const dataUrl = `data:${file.type || 'image/jpeg'};base64,${buf.toString('base64')}`;
  await db.prepare('UPDATE answer_images SET data_url=?, rotation=?, transcription=NULL, transcription_confidence=NULL, unreadable=0 WHERE id=?')
    .run(dataUrl, Number(body.rotation || 0), row.id);
  return c.json({ ok: true });
});

app.post('/api/attempts/:id/questions/:qid/images/order', async (c) => {
  const ctx = await loadUploadCtx(c.req.param('id'), c.req.param('qid'));
  if (ctx.error) return err(c, ctx.error[0], ctx.error[1]);
  const answer = await ensureAnswer(ctx.attempt.id, ctx.question.id);
  const b = await parseJsonBody(c);
  const order = Array.isArray(b.order) ? b.order.map(Number) : [];
  for (let i = 0; i < order.length; i++) {
    await db.prepare('UPDATE answer_images SET position=? WHERE id=? AND answer_id=?').run(i, order[i], answer.id);
  }
  return c.json({ ok: true });
});

app.post('/api/attempts/:id/questions/:qid/transcribe', async (c) => {
  try {
    const ctx = await loadUploadCtx(c.req.param('id'), c.req.param('qid'));
    if (ctx.error) return err(c, ctx.error[0], ctx.error[1]);
    const answer = await ensureAnswer(ctx.attempt.id, ctx.question.id);
    const imgs = await imagesOf(answer.id);
    if (!imgs.length) return err(c, 400, 'Upload at least one photo first.');
    const files = await filesForAgent(answer.id);
    const data = await transcribeAnswerPhotos({ subject: ctx.question.subject, files, clientId: clientIdOf(c) });
    if (data.unreadable) {
      await db.prepare('UPDATE answer_images SET unreadable=1, transcription=?, transcription_confidence=? WHERE answer_id=?')
        .run(data.transcription || null, data.confidence, answer.id);
      return c.json({ unreadable: true, reason: data.reason || 'Photo is blurred, cut off or unreadable — please upload a clearer photo. No marks guessed.', transcription: data.transcription || '', confidence: data.confidence, needsNewPhoto: true });
    }
    await db.prepare('UPDATE answer_images SET unreadable=0 WHERE answer_id=?').run(answer.id);
    await db.prepare('UPDATE answer_images SET transcription=?, transcription_confidence=? WHERE id=?').run(data.transcription, data.confidence, imgs[0].id);
    await db.prepare('UPDATE answers SET given_answer=? WHERE id=?').run(data.transcription, answer.id);
    return c.json({ unreadable: false, transcription: data.transcription, confidence: data.confidence });
  } catch (e) { return err(c, 502, e.message); }
});

app.put('/api/attempts/:id/questions/:qid/transcription', async (c) => {
  const ctx = await loadUploadCtx(c.req.param('id'), c.req.param('qid'));
  if (ctx.error) return err(c, ctx.error[0], ctx.error[1]);
  const b = await parseJsonBody(c);
  const text = String(b.transcription || '').trim();
  if (!text) return err(c, 400, 'Transcription cannot be empty');
  const answer = await ensureAnswer(ctx.attempt.id, ctx.question.id);
  const imgs = await imagesOf(answer.id);
  if (imgs.length) await db.prepare('UPDATE answer_images SET transcription=?, unreadable=0 WHERE id=?').run(text, imgs[0].id);
  await db.prepare('UPDATE answers SET given_answer=? WHERE id=?').run(text, answer.id);
  await db.prepare('DELETE FROM evaluations WHERE answer_id=?').run(answer.id);
  await db.prepare('UPDATE answers SET marks_obtained=NULL, mistake_type=NULL WHERE id=?').run(answer.id);
  await recomputeTotals(ctx.attempt.id);
  return c.json({ ok: true });
});

app.post('/api/attempts/:id/questions/:qid/grade', async (c) => {
  try {
    const ctx = await loadUploadCtx(c.req.param('id'), c.req.param('qid'));
    if (ctx.error) return err(c, ctx.error[0], ctx.error[1]);
    const answer = await ensureAnswer(ctx.attempt.id, ctx.question.id);
    const imgs = await imagesOf(answer.id);
    if (!imgs.length) return err(c, 400, 'Upload photos of your answer first.');
    if (imgs.some((i) => i.unreadable)) return err(c, 422, 'A photo was flagged unreadable — upload a clearer photo before grading. We will not guess.');
    const transcription = imgs.find((i) => i.transcription)?.transcription || answer.given_answer;
    if (!transcription || !String(transcription).trim()) return err(c, 422, 'Transcribe (and confirm) the handwriting first, then grade.');
    const q = ctx.question;
    const questionForAgent = {
      subject: q.subject, chapter: q.chapter, topic: q.topic, type: q.type, marks: q.marks, text: q.text,
      answer: q.answer, markingScheme: q.marking_scheme_json ? JSON.parse(q.marking_scheme_json) : [],
    };
    const files = await filesForAgent(answer.id).catch(() => []);
    const data = await gradeAnswerWithPhotos({ question: questionForAgent, transcription, files, clientId: clientIdOf(c) });
    const confidence = Number(data.confidence);
    const needsReview = confidence < 0.6 ? 1 : 0;
    const existing = await db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(answer.id);
    const manualMarks = existing?.manual_marks ?? null;
    const effective = manualMarks != null ? manualMarks : Number(data.marks_given);
    await db.prepare(
      `INSERT INTO evaluations(answer_id,marks_given,marks_max,step_marks_json,correct_points,missing_points,model_answer,tip,mistake_type,confidence,needs_review,raw_json)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(answer_id) DO UPDATE SET marks_given=excluded.marks_given, marks_max=excluded.marks_max,
         step_marks_json=excluded.step_marks_json, correct_points=excluded.correct_points, missing_points=excluded.missing_points,
         model_answer=excluded.model_answer, tip=excluded.tip, mistake_type=excluded.mistake_type,
         confidence=excluded.confidence, needs_review=excluded.needs_review, raw_json=excluded.raw_json, updated_at=datetime('now')`)
      .run(answer.id, Number(data.marks_given), q.marks, JSON.stringify(data.step_marks || []),
        JSON.stringify(data.correct_points || []), JSON.stringify(data.missing_points || []),
        data.model_answer, data.tip, data.mistake_type || null, confidence, needsReview, JSON.stringify(data));
    await db.prepare('UPDATE answers SET marks_obtained=?, mistake_type=?, is_correct=? WHERE id=?')
      .run(effective, data.mistake_type || null, effective >= q.marks ? 1 : 0, answer.id);
    await recomputeTotals(ctx.attempt.id);
    const ev = await db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(answer.id);
    return c.json({ evaluation: parseEval(ev) });
  } catch (e) { return err(c, 502, e.message); }
});

app.post('/api/attempts/:id/questions/:qid/evaluations/manual', async (c) => {
  const ctx = await loadUploadCtx(c.req.param('id'), c.req.param('qid'));
  if (ctx.error) return err(c, ctx.error[0], ctx.error[1]);
  const answer = await ensureAnswer(ctx.attempt.id, ctx.question.id);
  const ev = await db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(answer.id);
  if (!ev) return err(c, 400, 'Grade the answer first, then you can override.');
  const b = await parseJsonBody(c);
  const marks = Number(b.marks);
  if (!Number.isFinite(marks) || marks < 0 || marks > ctx.question.marks) return err(c, 400, `Manual marks must be 0..${ctx.question.marks}`);
  await db.prepare("UPDATE evaluations SET manual_marks=?, manual_note=?, updated_at=datetime('now') WHERE answer_id=?")
    .run(marks, b.note ? String(b.note) : null, answer.id);
  await db.prepare('UPDATE answers SET marks_obtained=? WHERE id=?').run(marks, answer.id);
  await recomputeTotals(ctx.attempt.id);
  return c.json({ evaluation: parseEval(await db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(answer.id)) });
});

// ---------- analyser ----------
function gradedRowsFor(attempt, questions, answersByQ, evalByAnswer) {
  const rows = [];
  let obtained = 0, gradedMax = 0, pendingMarks = 0, pendingCount = 0;
  for (const q of questions) {
    const a = answersByQ.get(q.id);
    let marks = null;
    if (OBJECTIVE_TYPES.includes(q.type)) {
      marks = a?.marks_obtained ?? 0;
    } else {
      const ev = a && evalByAnswer.get(a.id);
      if (!ev) { pendingMarks += q.marks; pendingCount++; continue; }
      marks = ev.manual_marks != null ? ev.manual_marks : ev.marks_given;
    }
    gradedMax += q.marks; obtained += marks;
    rows.push({
      questionId: q.id, subject: q.subject, chapter: q.chapter || 'General', topic: q.topic || q.chapter || 'General',
      type: q.type, max: q.marks, obtained: marks, lost: Math.max(0, q.marks - marks),
      mistakeType: a?.mistake_type || (marks < q.marks ? (OBJECTIVE_TYPES.includes(q.type) ? 'concept' : 'incomplete') : null),
    });
  }
  return { rows, obtained, gradedMax, pendingMarks, pendingCount };
}
function groupRows(rows, keyFn, extraFn) {
  const map = new Map();
  for (const r of rows) {
    const key = keyFn(r);
    if (!map.has(key)) map.set(key, { ...extraFn(r), obtained: 0, max: 0, lost: 0, questionCount: 0 });
    const g = map.get(key);
    g.obtained += r.obtained; g.max += r.max; g.lost += r.lost; g.questionCount++;
  }
  return [...map.values()]
    .map((g) => ({ ...g, accuracy: g.max ? Math.round((g.obtained / g.max) * 1000) / 10 : null }))
    .sort((a, b) => b.lost - a.lost || b.max - a.max);
}
export async function computeAnalyser(filters = {}) {
  const { subject = '', difficulty = '', from = '', to = '' } = filters;
  const where = ["a.status = 'submitted'", "a.submitted_at IS NOT NULL"];
  const params = [];
  if (subject && SUBJECTS.includes(subject)) { where.push('t.subject = ?'); params.push(subject); }
  if (difficulty && ['Low', 'Medium', 'Hard'].includes(difficulty)) { where.push('t.difficulty = ?'); params.push(difficulty); }
  if (from) { where.push("date(a.submitted_at) >= date(?)"); params.push(from); }
  if (to) { where.push("date(a.submitted_at) <= date(?)"); params.push(to); }
  const attempts = await db.prepare(
    `SELECT a.*, t.title AS test_title, t.subject, t.board, t.difficulty, t.chapters, t.total_marks, t.time_limit_min
     FROM attempts a JOIN tests t ON t.id = a.test_id
     WHERE ${where.join(' AND ')} ORDER BY a.submitted_at ASC, a.id ASC`).all(...params);

  const allRows = [];
  const history = [];
  const progress = [];
  let totalTimeSec = 0, totalTimeLimitSec = 0;
  for (const a of attempts) {
    const questions = await db.prepare('SELECT * FROM questions WHERE test_id=? ORDER BY position').all(a.test_id);
    const answers = await db.prepare('SELECT * FROM answers WHERE attempt_id=?').all(a.id);
    const byQ = new Map(answers.map((x) => [x.question_id, x]));
    const evalByAnswer = new Map();
    for (const ans of answers) {
      const ev = await db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(ans.id);
      if (ev) evalByAnswer.set(ans.id, ev);
    }
    const g = gradedRowsFor(a, questions, byQ, evalByAnswer);
    allRows.push(...g.rows);
    totalTimeSec += a.time_used_sec || 0;
    totalTimeLimitSec += (a.time_limit_min || 0) * 60;
    const pct = g.gradedMax ? Math.round((g.obtained / g.gradedMax) * 1000) / 10 : null;
    history.push({
      attemptId: a.id, testId: a.test_id, testTitle: a.test_title, subject: a.subject, board: a.board,
      difficulty: a.difficulty, chapters: JSON.parse(a.chapters || '[]'),
      submittedAt: a.submitted_at, timeUsedSec: a.time_used_sec, timeLimitMin: a.time_limit_min,
      obtained: g.obtained, gradedMax: g.gradedMax, totalMarks: a.total_marks,
      percentage: pct, pendingMarks: g.pendingMarks, pendingCount: g.pendingCount,
    });
    progress.push({
      attemptId: a.id, date: a.submitted_at, subject: a.subject, difficulty: a.difficulty,
      percentage: pct, obtained: g.obtained, gradedMax: g.gradedMax,
      timeUsedSec: a.time_used_sec, timeLimitMin: a.time_limit_min, pendingMarks: g.pendingMarks,
    });
  }

  const obtained = allRows.reduce((s, r) => s + r.obtained, 0);
  const gradedMax = allRows.reduce((s, r) => s + r.max, 0);
  const bySubject = groupRows(allRows, (r) => r.subject, (r) => ({ subject: r.subject }));
  const byChapter = groupRows(allRows, (r) => `${r.subject}||${r.chapter}`, (r) => ({ subject: r.subject, chapter: r.chapter }));
  const byTopic = groupRows(allRows, (r) => `${r.subject}||${r.chapter}||${r.topic}`, (r) => ({ subject: r.subject, chapter: r.chapter, topic: r.topic }));
  const byType = groupRows(allRows, (r) => r.type, (r) => ({ type: r.type }));

  const mistakeMap = new Map();
  for (const r of allRows) {
    if (!r.mistakeType) continue;
    if (!mistakeMap.has(r.mistakeType)) mistakeMap.set(r.mistakeType, { type: r.mistakeType, count: 0, marksLost: 0 });
    const m = mistakeMap.get(r.mistakeType);
    m.count++; m.marksLost += r.lost;
  }
  const mistakes = [...mistakeMap.values()].sort((a, b) => b.marksLost - a.marksLost);
  const weakTopics = byTopic
    .filter((g) => g.max >= 1 && g.accuracy != null && g.accuracy < 100)
    .sort((a, b) => (a.accuracy - b.accuracy) || (b.lost - a.lost))
    .slice(0, 20);
  const weakBySubjectMap = new Map();
  for (const w of weakTopics) {
    if (!weakBySubjectMap.has(w.subject)) weakBySubjectMap.set(w.subject, { subject: w.subject, topics: [], chapters: [] });
    const g = weakBySubjectMap.get(w.subject);
    g.topics.push({ chapter: w.chapter, topic: w.topic, accuracy: w.accuracy, lost: w.lost, max: w.max, obtained: w.obtained });
    if (!g.chapters.includes(w.chapter)) g.chapters.push(w.chapter);
  }

  return {
    filters: { subject: subject || 'All', difficulty: difficulty || 'All', from: from || null, to: to || null },
    summary: {
      testsTaken: attempts.length, questionsGraded: allRows.length,
      marksObtained: obtained, gradedMax,
      overallPercentage: gradedMax ? Math.round((obtained / gradedMax) * 1000) / 10 : null,
      marksLost: gradedMax - obtained,
      avgTimeUsedSec: attempts.length ? Math.round(totalTimeSec / attempts.length) : null,
      avgTimePctOfLimit: totalTimeLimitSec ? Math.round((totalTimeSec / totalTimeLimitSec) * 1000) / 10 : null,
      uniqueTopics: byTopic.length, weakTopicCount: weakTopics.length,
    },
    history: history.slice().reverse(),
    progress,
    lostBy: { subject: bySubject, chapter: byChapter, topic: byTopic, type: byType },
    mistakes, weakTopics, weakBySubject: [...weakBySubjectMap.values()],
  };
}

app.get('/api/analyser', async (c) => {
  const filters = {
    subject: String(c.req.query('subject') || ''), difficulty: String(c.req.query('difficulty') || ''),
    from: String(c.req.query('from') || ''), to: String(c.req.query('to') || ''),
  };
  return c.json(await computeAnalyser(filters));
});

app.post('/api/analyser/narrative', async (c) => {
  try {
    const b = await parseJsonBody(c);
    const stats = await computeAnalyser({
      subject: String(b.subject || ''), difficulty: String(b.difficulty || ''),
      from: String(b.from || ''), to: String(b.to || ''),
    });
    if (!stats.summary.testsTaken) return err(c, 400, 'No submitted tests in this filter yet — attempt a test first.');
    const slim = {
      summary: stats.summary, lostBySubject: stats.lostBy.subject, lostByType: stats.lostBy.type,
      mistakes: stats.mistakes, weakTopics: stats.weakTopics.slice(0, 8), progress: stats.progress.slice(-10),
    };
    const analysis = await analyseNarrative(slim, clientIdOf(c));
    return c.json({ analysis, generatedBy: agentProviderName() });
  } catch (e) { return err(c, 502, e.message); }
});

// ---------- jobs (kept for API compatibility; online runs inline) ----------
app.get('/api/jobs/:id', async (c) => {
  const j = await db.prepare('SELECT * FROM jobs WHERE id=?').get(c.req.param('id'));
  if (!j) return err(c, 404, 'Job not found (online edition runs generation inline — resubmit to retry).');
  let result = null;
  if (j.result_json) { try { result = JSON.parse(j.result_json); } catch { /* ignore */ } }
  return c.json({ id: j.id, kind: j.kind, status: j.status, result: result ? (result.payload ?? result) : null, code: result?.code ?? null, error: j.error, createdAt: j.created_at, updatedAt: j.updated_at });
});
app.post('/api/jobs/:id/cancel', async (c) => {
  const j = await db.prepare('SELECT * FROM jobs WHERE id=?').get(c.req.param('id'));
  if (!j) return err(c, 404, 'Job not found');
  if (j.status === 'running') await db.prepare("UPDATE jobs SET status='cancelled', updated_at=datetime('now') WHERE id=?").run(j.id);
  const updated = await db.prepare('SELECT * FROM jobs WHERE id=?').get(j.id);
  return c.json({ id: updated.id, kind: updated.kind, status: updated.status, result: null, error: updated.error });
});

app.notFound((c) => err(c, 404, 'Not found'));
app.onError((e, c) => {
  console.error(e);
  return err(c, 500, e.message || 'Server error');
});
