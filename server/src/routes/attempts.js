import { Router } from 'express';
import { db } from '../db.js';

const OBJECTIVE_TYPES = ['MCQ', 'Assertion-Reason'];
const isObjective = (q) => OBJECTIVE_TYPES.includes(q.type);

function parseTest(r) {
  return r && {
    id: r.id, title: r.title, subject: r.subject, board: r.board,
    chapters: JSON.parse(r.chapters || '[]'), difficulty: r.difficulty,
    timeLimitMin: r.time_limit_min, totalMarks: r.total_marks, createdAt: r.created_at,
  };
}
function publicQuestion(q) {
  return {
    id: q.id, position: q.position, subject: q.subject, chapter: q.chapter, topic: q.topic,
    type: q.type, difficulty: q.difficulty, marks: q.marks, text: q.text,
    options: q.options_json ? JSON.parse(q.options_json) : null,
    sourceLabel: q.source_label, sourceDetail: q.source_detail, topicFrequency: q.topic_frequency,
  };
}
function fullQuestion(q) {
  return {
    ...publicQuestion(q),
    answer: q.answer,
    markingScheme: q.marking_scheme_json ? JSON.parse(q.marking_scheme_json) : [],
  };
}

/** Extract A-D key letter from stored/given answers like "B", "B. text", "b) ...". */
export function letterOf(v) {
  const s = String(v ?? '').trim().toUpperCase();
  const m = s.match(/^([A-D])\b/);
  return m ? m[1] : null;
}

/** Code-check an objective answer against the stored key. */
export function checkObjective(q, given) {
  if (given == null || String(given).trim() === '') return { attempted: false, correct: false };
  const key = letterOf(q.answer);
  const got = letterOf(given);
  if (key && got) return { attempted: true, correct: key === got };
  // Fallback: given text exactly matches the keyed option text
  const options = q.options_json ? JSON.parse(q.options_json) : [];
  if (key) {
    const idx = 'ABCD'.indexOf(key);
    const keyText = String(options[idx] || '').replace(/^[A-D][.)]\s*/, '').trim().toLowerCase();
    return { attempted: true, correct: String(given).trim().toLowerCase() === keyText };
  }
  return { attempted: true, correct: String(given).trim().toLowerCase() === String(q.answer || '').trim().toLowerCase() };
}

function loadAttempt(id) {
  const attempt = db.prepare('SELECT * FROM attempts WHERE id=?').get(Number(id));
  if (!attempt) return null;
  const test = db.prepare('SELECT * FROM tests WHERE id=?').get(attempt.test_id);
  const questions = db.prepare('SELECT * FROM questions WHERE test_id=? ORDER BY position').all(attempt.test_id);
  const answers = db.prepare('SELECT * FROM answers WHERE attempt_id=?').all(attempt.id);
  const byQ = new Map(answers.map((a) => [a.question_id, a]));
  const evalByAnswer = new Map();
  const imagesByAnswer = new Map();
  for (const a of answers) {
    const ev = db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(a.id);
    if (ev) evalByAnswer.set(a.id, ev);
    imagesByAnswer.set(a.id, db.prepare('SELECT * FROM answer_images WHERE answer_id=? ORDER BY position,id').all(a.id));
  }
  return { attempt, test, questions, byQ, evalByAnswer, imagesByAnswer };
}

function resultPayload(ctx) {
  const { attempt, test, questions, byQ, evalByAnswer, imagesByAnswer } = ctx;
  let objectiveObtained = 0, objectiveMax = 0, pendingMarks = 0, answered = 0, writtenObtained = 0, gradedWrittenMax = 0;
  const qs = questions.map((q) => {
    const a = byQ.get(q.id);
    const given = a?.given_answer ?? null;
    if (given != null && String(given).trim() !== '') answered++;
    const base = fullQuestion(q);
    if (isObjective(q)) {
      objectiveMax += q.marks;
      const obtained = a?.marks_obtained != null ? a.marks_obtained : (a?.is_correct ? q.marks : 0);
      objectiveObtained += obtained;
      return {
        ...base, givenAnswer: given, isCorrect: !!a?.is_correct,
        marksObtained: obtained, maxMarks: q.marks, pendingWritten: false,
        mistakeType: a?.mistake_type || null, evaluation: null, transcription: null, images: [],
      };
    }
    const ev = a && evalByAnswer?.get(a.id);
    const imgs = (a && imagesByAnswer?.get(a.id)) || [];
    const transcription = imgs.find((i) => i.transcription)?.transcription || null;
    const evaluation = ev ? {
      marksGiven: ev.marks_given, marksMax: ev.marks_max,
      stepMarks: ev.step_marks_json ? JSON.parse(ev.step_marks_json) : [],
      correctPoints: ev.correct_points ? JSON.parse(ev.correct_points) : [],
      missingPoints: ev.missing_points ? JSON.parse(ev.missing_points) : [],
      modelAnswer: ev.model_answer, tip: ev.tip, mistakeType: ev.mistake_type,
      confidence: ev.confidence, needsReview: !!ev.needs_review,
      manualMarks: ev.manual_marks, manualNote: ev.manual_note,
      effectiveMarks: ev.manual_marks != null ? ev.manual_marks : ev.marks_given,
    } : null;
    if (!evaluation) pendingMarks += q.marks;
    else { gradedWrittenMax += q.marks; writtenObtained += evaluation.effectiveMarks; }
    return {
      ...base, givenAnswer: given, isCorrect: null,
      marksObtained: evaluation ? evaluation.effectiveMarks : a?.marks_obtained ?? null,
      maxMarks: q.marks, pendingWritten: !evaluation,
      mistakeType: evaluation?.mistakeType || a?.mistake_type || null,
      evaluation, transcription,
      images: imgs.map((im) => ({
        id: im.id, position: im.position,
        url: `/uploads/${String(im.file_path).replace(/^uploads[\\/]/, '').replace(/\\/g, '/')}`,
        unreadable: !!im.unreadable,
      })),
    };
  });
  return {
    attempt: {
      id: attempt.id, testId: attempt.test_id, status: attempt.status,
      startedAt: attempt.started_at, submittedAt: attempt.submitted_at,
      timeUsedSec: attempt.time_used_sec, score: attempt.score,
      maxScore: attempt.max_score, percentage: attempt.percentage,
    },
    test: parseTest(test),
    questions: qs,
    summary: {
      objectiveObtained, objectiveMax,
      writtenObtained, gradedWrittenMax,
      totalObtained: objectiveObtained + writtenObtained,
      gradedMax: objectiveMax + gradedWrittenMax,
      pendingMarks, pendingCount: qs.filter((q) => q.pendingWritten).length,
      totalMarks: test.total_marks, answeredCount: answered, totalQuestions: qs.length,
    },
  };
}

export function attemptsRouter() {
  const router = Router();

  // POST /api/tests/:id/attempts — start (or retake) an attempt
  router.post('/tests/:id/attempts', (req, res) => {
    const test = db.prepare('SELECT * FROM tests WHERE id=?').get(Number(req.params.id));
    if (!test) return res.status(404).json({ error: 'Test not found' });
    const info = db.prepare(
      `INSERT INTO attempts(test_id,status,started_at) VALUES(?,'in_progress',datetime('now'))`).run(test.id);
    const attempt = db.prepare('SELECT * FROM attempts WHERE id=?').get(Number(info.lastInsertRowid));
    res.status(201).json({ attempt: { id: attempt.id, testId: attempt.test_id, status: attempt.status, startedAt: attempt.started_at } });
  });

  // GET /api/attempts — history (subject filter optional)
  router.get('/attempts', (req, res) => {
    const rows = req.query.subject
      ? db.prepare(`SELECT a.*, t.title AS test_title, t.subject, t.total_marks, t.time_limit_min FROM attempts a JOIN tests t ON t.id=a.test_id WHERE t.subject=? ORDER BY a.id DESC`).all(req.query.subject)
      : db.prepare(`SELECT a.*, t.title AS test_title, t.subject, t.total_marks, t.time_limit_min FROM attempts a JOIN tests t ON t.id=a.test_id ORDER BY a.id DESC`).all();
    res.json({
      attempts: rows.map((r) => ({
        id: r.id, testId: r.test_id, testTitle: r.test_title, subject: r.subject,
        status: r.status, startedAt: r.started_at, submittedAt: r.submitted_at,
        timeUsedSec: r.time_used_sec, score: r.score, maxScore: r.max_score,
        percentage: r.percentage, totalMarks: r.total_marks, timeLimitMin: r.time_limit_min,
      })),
    });
  });

  // GET /api/attempts/:id — attempt in progress (student view, no answer keys)
  router.get('/attempts/:id', (req, res) => {
    const ctx = loadAttempt(req.params.id);
    if (!ctx) return res.status(404).json({ error: 'Attempt not found' });
    const { attempt, test, questions, byQ } = ctx;
    if (attempt.status !== 'in_progress') return res.json(resultPayload(ctx));
    res.json({
      attempt: { id: attempt.id, testId: attempt.test_id, status: attempt.status, startedAt: attempt.started_at },
      test: parseTest(test),
      questions: questions.map((q) => ({
        ...publicQuestion(q), givenAnswer: byQ.get(q.id)?.given_answer ?? null, objective: isObjective(q),
      })),
    });
  });

  // PUT /api/attempts/:id/answers/:questionId — auto-save one answer
  router.put('/attempts/:id/answers/:questionId', (req, res) => {
    const ctx = loadAttempt(req.params.id);
    if (!ctx) return res.status(404).json({ error: 'Attempt not found' });
    if (ctx.attempt.status !== 'in_progress') return res.status(409).json({ error: 'This attempt is already submitted — answers are locked.' });
    const q = ctx.questions.find((x) => x.id === Number(req.params.questionId));
    if (!q) return res.status(404).json({ error: 'Question not found in this test' });
    const given = req.body?.givenAnswer != null ? String(req.body.givenAnswer) : null;
    db.prepare(
      `INSERT INTO answers(attempt_id,question_id,given_answer) VALUES(?,?,?)
       ON CONFLICT(attempt_id,question_id) DO UPDATE SET given_answer=excluded.given_answer, updated_at=datetime('now')`)
      .run(ctx.attempt.id, q.id, given);
    res.json({ ok: true, savedAt: new Date().toISOString() });
  });

  // POST /api/attempts/:id/submit — check objective by code; written stays pending (Phase 4)
  router.post('/attempts/:id/submit', (req, res) => {
    const ctx = loadAttempt(req.params.id);
    if (!ctx) return res.status(404).json({ error: 'Attempt not found' });
    if (ctx.attempt.status === 'submitted') return res.json(resultPayload(ctx)); // idempotent
    const { test, questions, byQ } = ctx;
    let obtained = 0, max = 0;
    db.exec('BEGIN');
    try {
      for (const q of questions) {
        const a = byQ.get(q.id);
        if (!isObjective(q)) continue;
        max += q.marks;
        const { attempted, correct } = checkObjective(q, a?.given_answer);
        const marks = correct ? q.marks : 0;
        obtained += marks;
        const mistake = correct ? null : (attempted ? 'concept' : 'not attempted');
        db.prepare(
          `INSERT INTO answers(attempt_id,question_id,given_answer,is_correct,marks_obtained,mistake_type)
           VALUES(?,?,?,?,?,?) ON CONFLICT(attempt_id,question_id) DO UPDATE SET
             is_correct=excluded.is_correct, marks_obtained=excluded.marks_obtained, mistake_type=excluded.mistake_type, updated_at=datetime('now')`)
          .run(ctx.attempt.id, q.id, a?.given_answer ?? null, correct ? 1 : 0, marks, mistake);
      }
      let timeUsed = Number(req.body?.timeUsedSec);
      if (!Number.isFinite(timeUsed) || timeUsed < 0) {
        const row = db.prepare(`SELECT CAST((julianday('now')-julianday(started_at))*86400 AS INTEGER) AS s FROM attempts WHERE id=?`).get(ctx.attempt.id);
        timeUsed = row?.s || 0;
      }
      timeUsed = Math.min(Math.round(timeUsed), (test.time_limit_min || 0) * 60 + 300);
      const pct = max > 0 ? Math.round((obtained / max) * 1000) / 10 : 0;
      db.prepare(
        `UPDATE attempts SET status='submitted', submitted_at=datetime('now'), time_used_sec=?, score=?, max_score=?, percentage=? WHERE id=?`)
        .run(timeUsed, obtained, max, pct, ctx.attempt.id);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      return res.status(500).json({ error: e.message });
    }
    res.json(resultPayload(loadAttempt(req.params.id)));
  });

  // GET /api/attempts/:id/result — full report (answers revealed after submission at the latest)
  router.get('/attempts/:id/result', (req, res) => {
    const ctx = loadAttempt(req.params.id);
    if (!ctx) return res.status(404).json({ error: 'Attempt not found' });
    res.json(resultPayload(ctx));
  });

  return router;
}
