import { Router } from 'express';
import { db, getSetting } from '../db.js';
import { getProvider } from '../agent/index.js';
import { SUBJECTS, QUESTION_TYPES, DIFFICULTIES, MARKS_GUIDE } from '../agent/prompts.js';
import {
  verifySourceUrls, verifyCodeAnswers, verifySourcesFound, dedupeQuestions, sanitizeQuestions, saveTest, imageFileParts, previousStems,
} from '../generation.js';
import { createJob, runJob } from '../jobs.js';

const BOARDS = ['CBSE', 'UBSE'];
const GENERATION_TIMEOUT_MS = 15 * 60 * 1000; // PYQ research (2019–2026, all sets) can be slow

function parseRow(r) {
  if (!r) return null;
  return {
    id: r.id, title: r.title, subject: r.subject, board: r.board,
    chapters: JSON.parse(r.chapters || '[]'), difficulty: r.difficulty,
    questionTypes: JSON.parse(r.question_types || '[]'), timeLimitMin: r.time_limit_min,
    totalMarks: r.total_marks, revisionMode: !!r.revision_mode, createdAt: r.created_at,
  };
}
function parseQuestion(q, { full = false } = {}) {
  if (!q) return null;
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

/**
 * Core generation logic. Returns { code, payload } instead of writing to res,
 * so the same code can run synchronously (direct API calls) or as a background
 * job (browser via proxy/Cloudflare, where long requests would time out).
 */
async function runGenerate(b, { isCancelled } = {}) {
  const subject = b.subject;
  const board = b.board || getSetting('board', 'CBSE');
  const spec = {
    subject, board,
    chapters: Array.isArray(b.chapters) ? b.chapters.map(String).map((s) => s.trim()).filter(Boolean) : [],
    difficulty: b.difficulty || 'Medium',
    count: Number(b.count || 10),
    types: Array.isArray(b.types) ? b.types : [],
    timeLimitMin: Number(b.timeLimitMin || 60),
    revisionMode: !!b.revisionMode,
    focusTopics: Array.isArray(b.focusTopics) ? b.focusTopics.map(String).map((s) => s.trim()).filter(Boolean).slice(0, 20) : [],
    totalMarks: b.totalMarks ? Number(b.totalMarks) : null,
    blueprint: (b.blueprint && typeof b.blueprint === 'object' && !Array.isArray(b.blueprint))
      ? Object.fromEntries(Object.entries(b.blueprint)
          .filter(([t, n]) => QUESTION_TYPES.includes(t) && Number(n) > 0)
          .map(([t, n]) => [t, Math.min(40, Number(n))]))
      : null,
  };
  // Blueprint defines count/types: derive them from the blueprint itself.
  if (spec.blueprint && Object.keys(spec.blueprint).length) {
    spec.types = Object.keys(spec.blueprint);
    spec.count = Object.values(spec.blueprint).reduce((a, n) => a + Number(n), 0);
    spec.totalMarks = Object.entries(spec.blueprint).reduce((a, [t, n]) => a + Number(n) * (MARKS_GUIDE[t] || 1), 0);
  }
  const allowOutside = !!b.allowOutside;
  const bad = (error) => ({ code: 400, payload: { error } });
  if (!SUBJECTS.includes(subject)) return bad(`subject must be one of ${SUBJECTS.join(', ')}`);
  if (!BOARDS.includes(board)) return bad(`board must be one of ${BOARDS.join(', ')}`);
  if (!DIFFICULTIES.includes(spec.difficulty)) return bad(`difficulty must be ${DIFFICULTIES.join('/')}`);
  if (!spec.count || spec.count < 1 || spec.count > 50) return bad('count must be 1–50');
  if (!spec.types.length || spec.types.some((t) => !QUESTION_TYPES.includes(t)))
    return bad(`types must be a non-empty subset of ${QUESTION_TYPES.join(', ')}`);
  if (!spec.timeLimitMin || spec.timeLimitMin < 1 || spec.timeLimitMin > 600) return bad('timeLimitMin must be 1–600');
  if (spec.totalMarks != null && (!spec.totalMarks || spec.totalMarks < 1 || spec.totalMarks > 200)) return bad('totalMarks must be 1–200');

  const materialIds = Array.isArray(b.materialIds) ? b.materialIds.map(Number).filter(Boolean) : [];
  const materialRows = materialIds.length
    ? db.prepare(`SELECT * FROM materials WHERE id IN (${materialIds.map(() => '?').join(',')})`).all(...materialIds)
    : [];
  if (materialIds.length && materialRows.length !== materialIds.length)
    return bad('One or more selected materials were not found');

  const warnings = [];
  const files = await imageFileParts(materialRows);
  const ctx = {
    materials: materialRows.map((m) => ({ title: m.title, text: m.extracted_text || '' })),
    files,
    previousStems: spec.revisionMode ? [] : previousStems(),
    allowOutside, revisionMode: spec.revisionMode,
    timeoutMs: GENERATION_TIMEOUT_MS,
  };
  if (materialRows.some((m) => isImageOnly(m)) && !files.length) warnings.push('An image material could not be read from disk and was skipped.');

  const provider = getProvider();
  const data = await provider.generateTest(spec, ctx);
  if (isCancelled?.()) throw Object.assign(new Error('Generation cancelled'), { code: 'JOB_CANCELLED' });

  let questions = sanitizeQuestions(data.questions || [], spec, data);
  ({ kept: questions } = dedupeQuestions(questions, ctx.previousStems, spec.revisionMode, warnings));
  const insufficient = !!data.insufficient_material || (materialRows.length > 0 && !allowOutside && questions.length < spec.count);

  // Total-marks honesty after de-duplication (non-material mode): flag any drift instead of silently saving a wrong-total paper.
  if (spec.totalMarks && !insufficient) {
    const actual = questions.reduce((a, q) => a + q.marks, 0);
    if (actual !== spec.totalMarks) warnings.push(`Total marks came to ${actual} instead of the requested ${spec.totalMarks} (after removing repeats). The saved test shows its true total — regenerate or adjust the blueprint to hit it exactly.`);
  }

  await verifySourceUrls(questions, warnings);
  await verifyCodeAnswers(questions, warnings);
  const sourcesFound = await verifySourcesFound(data, warnings);

  if (!materialRows.length && !sourcesFound.length && provider.name !== 'mock')
    warnings.push('The agent returned no verifiable official sources, so questions are labelled "AI predicted" (never presented as previous-year/sample-paper questions).');

  // PYQ corpus coverage honesty (no-material mode): report how much of 2019–2026 all-sets was actually verified.
  if (!materialRows.length && sourcesFound.length && provider.name !== 'mock') {
    const pyqs = sourcesFound.filter((s) => /previous/i.test(s.kind || '') || (s.year && s.year >= 2019 && s.year <= 2025));
    const years = [...new Set(pyqs.map((s) => s.year).filter(Boolean))].sort();
    const missing = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026].filter((y) => !years.includes(y));
    if (pyqs.length < 12 || missing.length) {
      warnings.push(`PYQ corpus was partial: ${pyqs.length} previous-year paper(s) verified across ${years.length ? years.join(', ') : 'no years'}${missing.length ? ` (missing ${missing.join(', ')})` : ''} — frequency counts rest on this corpus only. Generate again for a broader 2019–2026 all-sets sweep.`);
    }
  }

  const publicQ = (q) => ({
    subject: q.subject, chapter: q.chapter, topic: q.topic, type: q.type, difficulty: q.difficulty,
    marks: q.marks, text: q.text, options: q.options,
    sourceLabel: q.sourceLabel, sourceDetail: q.sourceDetail, topicFrequency: q.topicFrequency,
  });

  if (insufficient && !allowOutside) {
    return {
      code: 200,
      payload: {
        insufficient: true, requested: spec.count, available: questions.length,
        materialNote: data.material_note || 'Your material does not cover enough for the requested count.',
        draftQuestions: questions.map(publicQ), warnings, sourcesFound,
        topicFrequencies: data.topic_frequencies || [],
      },
    };
  }
  if (!questions.length) return { code: 422, payload: { error: 'Generation produced no usable questions (all were repeats or invalid). Try revision mode or different topics.', warnings } };

  const saved = saveTest(spec, data, questions, {
    materialIds, allowOutside, generatedBy: provider.name,
    sourcesFound, topicFrequencies: data.topic_frequencies || [],
  });
  const row = db.prepare('SELECT * FROM tests WHERE id=?').get(saved.id);
  return {
    code: 201,
    payload: {
      insufficient: false, test: parseRow(row), questions: questions.map(publicQ),
      warnings, droppedDuplicates: warnings.filter((w) => w.startsWith('Dropped')).length,
      sourcesFound, topicFrequencies: data.topic_frequencies || [],
    },
  };
}

export function testsRouter() {
  const router = Router();

  router.get('/', (req, res) => {
    const subject = req.query.subject;
    const rows = subject
      ? db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM questions q WHERE q.test_id=t.id) AS qcount FROM tests t WHERE t.subject=? ORDER BY t.id DESC`).all(subject)
      : db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM questions q WHERE q.test_id=t.id) AS qcount FROM tests t ORDER BY t.id DESC`).all();
    res.json({ tests: rows.map((r) => ({ ...parseRow(r), questionCount: r.qcount })) });
  });

  router.get('/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM tests WHERE id=?').get(Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'Test not found' });
    const qs = db.prepare('SELECT * FROM questions WHERE test_id=? ORDER BY position').all(row.id);
    const full = req.query.full === '1'; // internal/later-phase use; student preview omits answers
    res.json({ test: parseRow(row), questions: qs.map((q) => parseQuestion(q, { full })) });
  });

  router.delete('/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM tests WHERE id=?').get(Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'Test not found' });
    db.prepare('DELETE FROM tests WHERE id=?').run(row.id);
    res.json({ ok: true });
  });

  /**
   * POST /api/tests/generate
   * Body: { subject, board?, chapters[], difficulty, count, types[], timeLimitMin,
   *         materialIds[], allowOutside?, revisionMode?, async? }
   * - Without async: runs inline and returns the result (201 saved / 200 insufficient / 400 validation).
   * - With {async:true}: starts a background job and returns 202 {jobId,status:'running'};
   *   poll GET /api/jobs/:id until status done/failed/cancelled. Use this from browsers
   *   behind a proxy/Cloudflare so the long PYQ research never hits a request timeout.
   * Material + insufficient => { insufficient:true, available, draftQuestions } and NOTHING is saved.
   */
  router.post('/generate', async (req, res) => {
    const b = req.body || {};
    if (b.async) {
      const job = createJob('generate_test', { subject: b.subject, count: b.count });
      runJob(job.id, (isCancelled) => runGenerate(b, { isCancelled }));
      return res.status(202).json({ jobId: job.id, status: 'running' });
    }
    try {
      const { code, payload } = await runGenerate(b);
      return res.status(code).json(payload);
    } catch (e) {
      return res.status(502).json({ error: e.message });
    }
  });

  return router;
}

function isImageOnly(m) {
  return !m.extracted_text && /\.(png|jpe?g|webp)$/i.test(m.file_path || '');
}
