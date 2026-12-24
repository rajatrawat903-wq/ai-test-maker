import { Router } from 'express';
import { db } from '../db.js';
import { getProvider } from '../agent/index.js';
import { SUBJECTS, DIFFICULTIES } from '../agent/prompts.js';

const OBJECTIVE = ['MCQ', 'Assertion-Reason'];

function gradedRowsForAttempt(attempt) {
  const qs = db.prepare('SELECT * FROM questions WHERE test_id=? ORDER BY position').all(attempt.test_id);
  const rows = [];
  let obtained = 0, gradedMax = 0, pendingMarks = 0, pendingCount = 0;
  for (const q of qs) {
    const a = db.prepare('SELECT * FROM answers WHERE attempt_id=? AND question_id=?').get(attempt.id, q.id);
    let marks = null;
    if (OBJECTIVE.includes(q.type)) {
      marks = a?.marks_obtained ?? 0;
    } else {
      const ev = a && db.prepare('SELECT * FROM evaluations WHERE answer_id=?').get(a.id);
      if (!ev) { pendingMarks += q.marks; pendingCount++; continue; }
      marks = ev.manual_marks != null ? ev.manual_marks : ev.marks_given;
    }
    gradedMax += q.marks; obtained += marks;
    rows.push({
      questionId: q.id, subject: q.subject, chapter: q.chapter || 'General', topic: q.topic || q.chapter || 'General',
      type: q.type, max: q.marks, obtained: marks, lost: Math.max(0, q.marks - marks),
      mistakeType: a?.mistake_type || (marks < q.marks ? (OBJECTIVE.includes(q.type) ? 'concept' : 'incomplete') : null),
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

export function computeAnalyser(filters = {}) {
  const { subject = '', difficulty = '', from = '', to = '' } = filters;
  const where = ['a.status = ?', "a.submitted_at IS NOT NULL"];
  const params = ['submitted'];
  if (subject && SUBJECTS.includes(subject)) { where.push('t.subject = ?'); params.push(subject); }
  if (difficulty && DIFFICULTIES.includes(difficulty)) { where.push('t.difficulty = ?'); params.push(difficulty); }
  if (from) { where.push("date(a.submitted_at) >= date(?)"); params.push(from); }
  if (to) { where.push("date(a.submitted_at) <= date(?)"); params.push(to); }

  const attempts = db.prepare(
    `SELECT a.*, t.title AS test_title, t.subject, t.board, t.difficulty, t.chapters, t.total_marks, t.time_limit_min
     FROM attempts a JOIN tests t ON t.id = a.test_id
     WHERE ${where.join(' AND ')} ORDER BY a.submitted_at ASC, a.id ASC`).all(...params);

  const allRows = [];
  const history = [];
  const progress = [];
  let totalTimeSec = 0, totalTimeLimitSec = 0;
  for (const a of attempts) {
    const g = gradedRowsForAttempt(a);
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
      timeUsedSec: a.time_used_sec, timeLimitMin: a.time_limit_min,
      pendingMarks: g.pendingMarks,
    });
  }

  const obtained = allRows.reduce((s, r) => s + r.obtained, 0);
  const gradedMax = allRows.reduce((s, r) => s + r.max, 0);
  const bySubject = groupRows(allRows, (r) => r.subject, (r) => ({ subject: r.subject }));
  const byChapter = groupRows(allRows, (r) => `${r.subject}||${r.chapter}`, (r) => ({ subject: r.subject, chapter: r.chapter }));
  const byTopic = groupRows(allRows, (r) => `${r.subject}||${r.chapter}||${r.topic}`,
    (r) => ({ subject: r.subject, chapter: r.chapter, topic: r.topic }));
  const byType = groupRows(allRows, (r) => r.type, (r) => ({ type: r.type }));

  const mistakeMap = new Map();
  for (const r of allRows) {
    if (!r.mistakeType) continue;
    if (!mistakeMap.has(r.mistakeType)) mistakeMap.set(r.mistakeType, { type: r.mistakeType, count: 0, marksLost: 0 });
    const m = mistakeMap.get(r.mistakeType);
    m.count++; m.marksLost += r.lost;
  }
  const mistakes = [...mistakeMap.values()].sort((a, b) => b.marksLost - a.marksLost);

  // Weak topics: any graded topic where marks were lost, worst accuracy first.
  // Evidence strength varies (questionCount is returned so the UI can show it honestly).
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
      testsTaken: attempts.length,
      questionsGraded: allRows.length,
      marksObtained: obtained, gradedMax,
      overallPercentage: gradedMax ? Math.round((obtained / gradedMax) * 1000) / 10 : null,
      marksLost: gradedMax - obtained,
      avgTimeUsedSec: attempts.length ? Math.round(totalTimeSec / attempts.length) : null,
      avgTimePctOfLimit: totalTimeLimitSec ? Math.round((totalTimeSec / totalTimeLimitSec) * 1000) / 10 : null,
      uniqueTopics: byTopic.length,
      weakTopicCount: weakTopics.length,
    },
    history: history.slice().reverse(),
    progress,
    lostBy: { subject: bySubject, chapter: byChapter, topic: byTopic, type: byType },
    mistakes,
    weakTopics,
    weakBySubject: [...weakBySubjectMap.values()],
  };
}

export function analyserRouter() {
  const router = Router();

  router.get('/analyser', (req, res) => {
    const filters = {
      subject: String(req.query.subject || ''), difficulty: String(req.query.difficulty || ''),
      from: String(req.query.from || ''), to: String(req.query.to || ''),
    };
    res.json(computeAnalyser(filters));
  });

  router.post('/analyser/narrative', async (req, res) => {
    try {
      const filters = {
        subject: String(req.body?.subject || ''), difficulty: String(req.body?.difficulty || ''),
        from: String(req.body?.from || ''), to: String(req.body?.to || ''),
      };
      const stats = computeAnalyser(filters);
      if (!stats.summary.testsTaken) return res.status(400).json({ error: 'No submitted tests in this filter yet — attempt a test first.' });
      const provider = getProvider();
      const slim = {
        summary: stats.summary,
        lostBySubject: stats.lostBy.subject, lostByType: stats.lostBy.type,
        mistakes: stats.mistakes, weakTopics: stats.weakTopics.slice(0, 8),
        progress: stats.progress.slice(-10),
      };
      const analysis = await provider.analysePerformance(slim);
      res.json({ analysis, generatedBy: provider.name });
    } catch (e) { res.status(502).json({ error: e.message }); }
  });

  return router;
}
