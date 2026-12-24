import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import { randomUUID } from 'crypto';
import { readFile, unlink } from 'fs/promises';
import { cfg } from '../config.js';
import { db } from '../db.js';
import { getProvider } from '../agent/index.js';
import { MISTAKE_TYPES } from '../agent/prompts.js';

const dir = path.join(cfg.root, 'uploads', 'answers');
const upload = multer({
  storage: multer.diskStorage({
    destination: dir,
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${randomUUID()}${path.extname(file.originalname).toLowerCase() || '.jpg'}`),
  }),
  limits: { fileSize: 20 * 1024 * 1024 },
});
const OBJECTIVE = ['MCQ', 'Assertion-Reason'];

function loadCtx(attemptId, questionId) {
  const attempt = db.prepare('SELECT * FROM attempts WHERE id=?').get(Number(attemptId));
  if (!attempt) return { error: [404, 'Attempt not found'] };
  const test = db.prepare('SELECT * FROM tests WHERE id=?').get(attempt.test_id);
  let question = null;
  if (questionId != null) {
    question = db.prepare('SELECT * FROM questions WHERE id=? AND test_id=?').get(Number(questionId), attempt.test_id);
    if (!question) return { error: [404, 'Question not found in this test'] };
    if (OBJECTIVE.includes(question.type)) return { error: [400, 'Objective questions are checked by code — photos are only for written answers.'] };
  }
  return { attempt, test, question };
}
function ensureAnswer(attemptId, questionId) {
  db.prepare('INSERT OR IGNORE INTO answers(attempt_id,question_id) VALUES(?,?)').run(attemptId, questionId);
  return db.prepare('SELECT * FROM answers WHERE attempt_id=? AND question_id=?').get(attemptId, questionId);
}
function imagesOf(answerId) {
  return db.prepare('SELECT * FROM answer_images WHERE answer_id=? ORDER BY position, id').all(answerId);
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
export function effectiveMarks(ev) { return ev.manual_marks != null ? ev.manual_marks : ev.marks_given; }

/** score/max now cover objective + written graded so far (see attempts route summary for pending). */
export function recomputeTotals(attemptId) {
  const attempt = db.prepare('SELECT * FROM attempts WHERE id=?').get(Number(attemptId));
  if (!attempt) return;
  const qs = db.prepare('SELECT * FROM questions WHERE test_id=?').all(attempt.test_id);
  let obtained = 0, max = 0;
  for (const q of qs) {
    const a = db.prepare('SELECT * FROM answers WHERE attempt_id=? AND question_id=?').get(attemptId, q.id);
    if (OBJECTIVE.includes(q.type)) {
      max += q.marks; obtained += a?.marks_obtained || 0;
    } else {
      const ev = a && db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(a.id);
      if (ev) { max += q.marks; obtained += effectiveMarks(ev); }
    }
  }
  const pct = max > 0 ? Math.round((obtained / max) * 1000) / 10 : 0;
  db.prepare('UPDATE attempts SET score=?, max_score=?, percentage=? WHERE id=?').run(obtained, max, pct, attemptId);
}

async function filesForAgent(answerId) {
  const imgs = imagesOf(answerId);
  const files = [];
  for (const im of imgs) {
    const abs = path.isAbsolute(im.file_path) ? im.file_path : path.join(cfg.root, im.file_path);
    const buf = await readFile(abs);
    const ext = path.extname(im.file_path).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    files.push({ dataBase64: buf.toString('base64'), mime, name: path.basename(im.file_path) });
  }
  return files;
}

async function assertVision(provider) {
  if (provider.name !== 'opencode') return null;
  const st = await provider.checkConnection().catch(() => null);
  if (st && !st.vision) return 'The selected OpenCode model cannot read images (no image input). Pick a vision-capable model in Settings, or the photo cannot be transcribed.';
  return null;
}

export function answerUploadsRouter() {
  const router = Router();

  // GET /api/attempts/:id/upload — written questions with photos/transcription/evaluation
  router.get('/attempts/:id/upload', (req, res) => {
    const { attempt, test, error } = loadCtx(req.params.id);
    if (error) return res.status(error[0]).json({ error: error[1] });
    const qs = db.prepare('SELECT * FROM questions WHERE test_id=? ORDER BY position').all(attempt.test_id)
      .filter((q) => !OBJECTIVE.includes(q.type));
    const questions = qs.map((q) => {
      const a = db.prepare('SELECT * FROM answers WHERE attempt_id=? AND question_id=?').get(attempt.id, q.id);
      const imgs = a ? imagesOf(a.id) : [];
      const ev = a && db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(a.id);
      return {
        id: q.id, position: q.position, subject: q.subject, chapter: q.chapter, topic: q.topic,
        type: q.type, difficulty: q.difficulty, marks: q.marks, text: q.text,
        options: q.options_json ? JSON.parse(q.options_json) : null,
        sourceLabel: q.source_label, sourceDetail: q.source_detail, topicFrequency: q.topic_frequency,
        roughNotes: a?.given_answer && !imgs.some((i) => i.transcription) ? a.given_answer : null,
        images: imgs.map((im) => ({
          id: im.id, position: im.position, rotation: im.rotation || 0,
          url: `/uploads/${im.file_path.replace(/^uploads[\\/]/, '').replace(/\\/g, '/')}`,
          transcription: im.transcription, confidence: im.transcription_confidence, unreadable: !!im.unreadable,
        })),
        transcription: imgs.find((i) => i.transcription)?.transcription || null,
        transcriptionConfidence: imgs.find((i) => i.transcription)?.transcription_confidence ?? null,
        evaluation: parseEval(ev),
        marksObtained: a?.marks_obtained ?? null,
      };
    });
    res.json({
      attempt: { id: attempt.id, testId: attempt.test_id, status: attempt.status, score: attempt.score, maxScore: attempt.max_score, percentage: attempt.percentage },
      test: { id: test.id, title: test.title, subject: test.subject, board: test.board, totalMarks: test.total_marks, timeLimitMin: test.time_limit_min },
      questions,
    });
  });

  // POST photos for one written question
  router.post('/attempts/:id/questions/:qid/images', upload.array('files', 10), async (req, res) => {
    const ctx = loadCtx(req.params.id, req.params.qid);
    if (ctx.error) return res.status(ctx.error[0]).json({ error: ctx.error[1] });
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ error: 'No photos uploaded' });
    const answer = ensureAnswer(ctx.attempt.id, ctx.question.id);
    const maxPos = db.prepare('SELECT COALESCE(MAX(position),-1) AS m FROM answer_images WHERE answer_id=?').get(answer.id).m;
    const ins = db.prepare('INSERT INTO answer_images(answer_id,file_path,position) VALUES(?,?,?)');
    files.forEach((f, i) => ins.run(answer.id, path.relative(cfg.root, f.path), maxPos + 1 + i));
    db.prepare(`UPDATE answer_images SET unreadable=0, transcription=NULL, transcription_confidence=NULL WHERE answer_id=? AND id IN (SELECT id FROM answer_images WHERE answer_id=? ORDER BY position DESC LIMIT ?)`)
      .run(answer.id, answer.id, files.length);
    res.status(201).json({ ok: true, count: files.length, images: imagesOf(answer.id).map((im) => ({ id: im.id, position: im.position })) });
  });

  // DELETE one photo
  router.delete('/attempts/:id/images/:imageId', async (req, res) => {
    const img = db.prepare('SELECT ai.* FROM answer_images ai JOIN answers a ON a.id=ai.answer_id WHERE ai.id=? AND a.attempt_id=?')
      .get(Number(req.params.imageId), Number(req.params.id));
    if (!img) return res.status(404).json({ error: 'Photo not found' });
    db.prepare('DELETE FROM answer_images WHERE id=?').run(img.id);
    if (img.file_path) await unlink(path.join(cfg.root, img.file_path)).catch(() => {});
    res.json({ ok: true });
  });

  // PUT replace one photo (after client-side rotate/crop)
  router.put('/attempts/:id/images/:imageId/replace', upload.single('file'), async (req, res) => {
    const img = db.prepare('SELECT ai.* FROM answer_images ai JOIN answers a ON a.id=ai.answer_id WHERE ai.id=? AND a.attempt_id=?')
      .get(Number(req.params.imageId), Number(req.params.id));
    if (!img || !req.file) return res.status(404).json({ error: 'Photo or file not found' });
    if (img.file_path) await unlink(path.join(cfg.root, img.file_path)).catch(() => {});
    db.prepare('UPDATE answer_images SET file_path=?, rotation=?, transcription=NULL, transcription_confidence=NULL, unreadable=0 WHERE id=?')
      .run(path.relative(cfg.root, req.file.path), Number(req.body.rotation || 0), img.id);
    res.json({ ok: true });
  });

  // POST reorder photos
  router.post('/attempts/:id/questions/:qid/images/order', (req, res) => {
    const ctx = loadCtx(req.params.id, req.params.qid);
    if (ctx.error) return res.status(ctx.error[0]).json({ error: ctx.error[1] });
    const answer = ensureAnswer(ctx.attempt.id, ctx.question.id);
    const order = Array.isArray(req.body?.order) ? req.body.order.map(Number) : [];
    const upd = db.prepare('UPDATE answer_images SET position=? WHERE id=? AND answer_id=?');
    order.forEach((imageId, i) => upd.run(i, imageId, answer.id));
    res.json({ ok: true });
  });

  // POST transcribe this question's photos (page order) — student confirms before grading
  router.post('/attempts/:id/questions/:qid/transcribe', async (req, res) => {
    try {
      const ctx = loadCtx(req.params.id, req.params.qid);
      if (ctx.error) return res.status(ctx.error[0]).json({ error: ctx.error[1] });
      const answer = ensureAnswer(ctx.attempt.id, ctx.question.id);
      const imgs = imagesOf(answer.id);
      if (!imgs.length) return res.status(400).json({ error: 'Upload at least one photo first.' });
      const provider = getProvider();
      const visionErr = await assertVision(provider);
      if (visionErr) return res.status(422).json({ error: visionErr });
      const files = await filesForAgent(answer.id);
      const data = await provider.transcribeAnswer({ subject: ctx.question.subject, files });
      if (data.unreadable) {
        db.prepare('UPDATE answer_images SET unreadable=1, transcription=?, transcription_confidence=? WHERE answer_id=?')
          .run(data.transcription || null, data.confidence, answer.id);
        return res.json({ unreadable: true, reason: data.reason || 'Photo is blurred, cut off or unreadable — please upload a clearer photo. No marks guessed.', transcription: data.transcription || '', confidence: data.confidence, needsNewPhoto: true });
      }
      db.prepare('UPDATE answer_images SET unreadable=0 WHERE answer_id=?').run(answer.id);
      db.prepare('UPDATE answer_images SET transcription=?, transcription_confidence=? WHERE id=?')
        .run(data.transcription, data.confidence, imgs[0].id);
      db.prepare('UPDATE answers SET given_answer=? WHERE id=?').run(data.transcription, answer.id);
      res.json({ unreadable: false, transcription: data.transcription, confidence: data.confidence });
    } catch (e) { res.status(502).json({ error: e.message }); }
  });

  // PUT confirmed/edited transcription (report a misread here)
  router.put('/attempts/:id/questions/:qid/transcription', (req, res) => {
    const ctx = loadCtx(req.params.id, req.params.qid);
    if (ctx.error) return res.status(ctx.error[0]).json({ error: ctx.error[1] });
    const text = String(req.body?.transcription || '').trim();
    if (!text) return res.status(400).json({ error: 'Transcription cannot be empty' });
    const answer = ensureAnswer(ctx.attempt.id, ctx.question.id);
    const imgs = imagesOf(answer.id);
    if (imgs.length) db.prepare('UPDATE answer_images SET transcription=?, unreadable=0 WHERE id=?').run(text, imgs[0].id);
    db.prepare('UPDATE answers SET given_answer=? WHERE id=?').run(text, answer.id);
    // a changed transcription invalidates any earlier grading
    db.prepare('DELETE FROM evaluations WHERE answer_id=?').run(answer.id);
    db.prepare('UPDATE answers SET marks_obtained=NULL, mistake_type=NULL WHERE id=?').run(answer.id);
    recomputeTotals(ctx.attempt.id);
    res.json({ ok: true });
  });

  // POST grade (requires confirmed transcription)
  router.post('/attempts/:id/questions/:qid/grade', async (req, res) => {
    try {
      const ctx = loadCtx(req.params.id, req.params.qid);
      if (ctx.error) return res.status(ctx.error[0]).json({ error: ctx.error[1] });
      const answer = ensureAnswer(ctx.attempt.id, ctx.question.id);
      const imgs = imagesOf(answer.id);
      if (!imgs.length) return res.status(400).json({ error: 'Upload photos of your answer first.' });
      if (imgs.some((i) => i.unreadable)) return res.status(422).json({ error: 'A photo was flagged unreadable — upload a clearer photo before grading. We will not guess.' });
      const transcription = imgs.find((i) => i.transcription)?.transcription || answer.given_answer;
      if (!transcription || !String(transcription).trim())
        return res.status(422).json({ error: 'Transcribe (and confirm) the handwriting first, then grade.' });
      const provider = getProvider();
      const visionErr = await assertVision(provider);
      if (visionErr) return res.status(422).json({ error: visionErr });
      const q = ctx.question;
      const questionForAgent = {
        subject: q.subject, chapter: q.chapter, topic: q.topic, type: q.type, marks: q.marks, text: q.text,
        answer: q.answer,
        markingScheme: q.marking_scheme_json ? JSON.parse(q.marking_scheme_json) : [],
      };
      const files = await filesForAgent(answer.id).catch(() => []);
      const data = await provider.gradeAnswer({ question: questionForAgent, transcription, files });
      const confidence = Number(data.confidence);
      const needsReview = confidence < 0.6 ? 1 : 0;
      const existing = db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(answer.id);
      const manualMarks = existing?.manual_marks ?? null; // manual override survives a re-check
      const effective = manualMarks != null ? manualMarks : Number(data.marks_given);
      db.prepare(
        `INSERT INTO evaluations(answer_id,marks_given,marks_max,step_marks_json,correct_points,missing_points,model_answer,tip,mistake_type,confidence,needs_review,raw_json)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(answer_id) DO UPDATE SET marks_given=excluded.marks_given, marks_max=excluded.marks_max,
           step_marks_json=excluded.step_marks_json, correct_points=excluded.correct_points, missing_points=excluded.missing_points,
           model_answer=excluded.model_answer, tip=excluded.tip, mistake_type=excluded.mistake_type,
           confidence=excluded.confidence, needs_review=excluded.needs_review, raw_json=excluded.raw_json, updated_at=datetime('now')`)
        .run(answer.id, Number(data.marks_given), q.marks, JSON.stringify(data.step_marks || []),
          JSON.stringify(data.correct_points || []), JSON.stringify(data.missing_points || []),
          data.model_answer, data.tip, data.mistake_type || null, confidence, needsReview, JSON.stringify(data));
      db.prepare('UPDATE answers SET marks_obtained=?, mistake_type=?, is_correct=? WHERE id=?')
        .run(effective, data.mistake_type || null, effective >= q.marks ? 1 : 0, answer.id);
      recomputeTotals(ctx.attempt.id);
      const ev = db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(answer.id);
      res.json({ evaluation: parseEval(ev) });
    } catch (e) { res.status(502).json({ error: e.message }); }
  });

  // POST manual override (both agent and manual scores are kept)
  router.post('/attempts/:id/questions/:qid/evaluations/manual', (req, res) => {
    const ctx = loadCtx(req.params.id, req.params.qid);
    if (ctx.error) return res.status(ctx.error[0]).json({ error: ctx.error[1] });
    const answer = ensureAnswer(ctx.attempt.id, ctx.question.id);
    const ev = db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(answer.id);
    if (!ev) return res.status(400).json({ error: 'Grade the answer first, then you can override.' });
    const marks = Number(req.body?.marks);
    if (!Number.isFinite(marks) || marks < 0 || marks > ctx.question.marks)
      return res.status(400).json({ error: `Manual marks must be 0..${ctx.question.marks}` });
    db.prepare('UPDATE evaluations SET manual_marks=?, manual_note=?, updated_at=datetime(\'now\') WHERE answer_id=?')
      .run(marks, req.body?.note ? String(req.body.note) : null, answer.id);
    db.prepare('UPDATE answers SET marks_obtained=? WHERE id=?').run(marks, answer.id);
    recomputeTotals(ctx.attempt.id);
    res.json({ evaluation: parseEval(db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(answer.id)) });
  });

  return router;
}
