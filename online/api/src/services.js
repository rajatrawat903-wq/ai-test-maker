import { db } from './db.js';
import { askAgentJson } from './agent.js';
import {
  SUBJECTS, QUESTION_TYPES, SOURCE_LABELS, DIFFICULTIES,
  buildGenerationPrompt, validateGenerated, MARKS_GUIDE,
  buildTranscribePrompt, validateTranscription,
  buildGradePrompt, validateEvaluation,
} from './prompts.js';

export { SUBJECTS, QUESTION_TYPES, DIFFICULTIES };
export const BOARDS = ['CBSE', 'UBSE'];
export const OBJECTIVE_TYPES = ['MCQ', 'Assertion-Reason'];
export const MISTAKE_TYPES = ['concept', 'calculation', 'incomplete', 'presentation', 'not attempted'];

export const normalizeText = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const firstUrl = (s) => (String(s || '').match(/https?:\/\/[^\s"'<>),]+/i) || [null])[0];
const letterOf = (v) => { const m = String(v ?? '').trim().toUpperCase().match(/^([A-D])\b/); return m ? m[1] : null; };

/** Check objective answers against the stored key (by code, same rules as local edition). */
export function checkObjective(q, given) {
  if (given == null || String(given).trim() === '') return { attempted: false, correct: false };
  const key = letterOf(q.answer);
  const got = letterOf(given);
  if (key && got) return { attempted: true, correct: key === got };
  const options = q.options_json ? JSON.parse(q.options_json) : [];
  if (key) {
    const keyText = String(options['ABCD'.indexOf(key)] || '').replace(/^[A-D][.)]\s*/, '').trim().toLowerCase();
    return { attempted: true, correct: String(given).trim().toLowerCase() === keyText };
  }
  return { attempted: true, correct: String(given).trim().toLowerCase() === String(q.answer || '').trim().toLowerCase() };
}

async function verifySourceUrls(questions, warnings) {
  const urls = new Map();
  for (const q of questions) {
    const u = firstUrl(q.source_detail);
    if (u && (q.sourceLabel === 'Previous year' || q.sourceLabel === 'Sample paper')) urls.set(u, true);
  }
  if (!urls.size) return;
  const results = new Map(await Promise.all([...urls.keys()].slice(0, 12).map(async (u) => {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 8000);
      const r = await fetch(u, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 AI-Test-Maker/1.0' } });
      clearTimeout(timer);
      return [u, r.status >= 200 && r.status < 400];
    } catch { return [u, false]; }
  })));
  for (const q of questions) {
    const u = firstUrl(q.source_detail);
    if (u && ['Previous year', 'Sample paper'].includes(q.sourceLabel) && results.get(u) === false) {
      warnings.push(`Downgraded a "${q.sourceLabel}" question to "AI predicted": cited URL did not verify (${u}).`);
      q.sourceLabel = 'AI predicted';
      q.sourceDetail = `${q.sourceDetail} [URL could not be verified]`;
    }
  }
}

async function verifySourcesFound(data, warnings) {
  const list = Array.isArray(data.sources_found) ? data.sources_found : [];
  const candidates = [];
  for (const s of list.slice(0, 40)) {
    const url = s.url ? String(s.url) : '';
    if (!url && !s.title) continue;
    if (!/^https?:\/\//i.test(url)) { warnings.push(`Dropped a cited source with no valid URL: "${s.title || url || '?'}"`); continue; }
    candidates.push(s);
  }
  const checked = await Promise.all(candidates.map(async (s) => {
    const url = String(s.url);
    let ok = false;
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 8000);
      const r = await fetch(url, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 AI-Test-Maker/1.0' } });
      clearTimeout(timer);
      ok = r.status >= 200 && r.status < 400;
    } catch { ok = false; }
    return { s, url, ok };
  }));
  const kept = [];
  for (const { s, url, ok } of checked) {
    if (ok) kept.push({
      title: String(s.title || url), url,
      year: s.year ? Number(s.year) : null, kind: String(s.kind || ''),
      setCode: (s.setCode || s.set_code || s.set) ? String(s.setCode || s.set_code || s.set) : null,
    });
    else warnings.push(`Dropped cited source that did not verify: ${url}`);
  }
  return kept;
}

function sanitizeQuestions(raw, spec, data) {
  const freqByTopic = new Map((data.topic_frequencies || []).map((f) => [String(f.topic).toLowerCase(), f]));
  return raw.map((q) => {
    const f = freqByTopic.get(String(q.topic || '').toLowerCase());
    return {
      subject: spec.subject,
      chapter: q.chapter || spec.chapters?.[0] || 'General',
      topic: q.topic || q.chapter || 'General',
      type: q.type,
      difficulty: DIFFICULTIES.includes(q.difficulty) ? q.difficulty : spec.difficulty,
      marks: Number(q.marks),
      text: String(q.text).trim(),
      options: Array.isArray(q.options) && q.options.length ? q.options.map(String) : null,
      answer: q.answer != null ? String(q.answer).trim() : null,
      markingScheme: (q.marking_scheme || []).map((s) => ({ step: String(s.step || ''), marks: Number(s.marks) || 0, description: String(s.description || '') })),
      sourceLabel: q.source_label,
      sourceDetail: q.source_detail ? String(q.source_detail) : null,
      topicFrequency: q.topic_frequency != null && Number.isFinite(Number(q.topic_frequency)) ? Number(q.topic_frequency) : (f ? Number(f.count) : null),
      verification: q.verification ? String(q.verification) : null,
    };
  });
}

/**
 * Core generation (online edition): no web-search tool is available to the
 * hosted model, so sources_found will usually be empty and questions are
 * honestly labelled "AI predicted" with PYQ-style frequency only when the
 * model cites verifiable official URLs. Material mode works fully (text in
 * prompt + image files when the model supports vision).
 */
export async function runGenerate(b, clientId = null) {
  const board = b.board || 'CBSE';
  const spec = {
    subject: b.subject, board,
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
  if (spec.blueprint && Object.keys(spec.blueprint).length) {
    spec.types = Object.keys(spec.blueprint);
    spec.count = Object.values(spec.blueprint).reduce((a, n) => a + Number(n), 0);
    spec.totalMarks = Object.entries(spec.blueprint).reduce((a, [t, n]) => a + Number(n) * ((MARKS_GUIDE[t]) || 1), 0);
  }
  const allowOutside = !!b.allowOutside;
  const bad = (error) => ({ code: 400, payload: { error } });
  if (!SUBJECTS.includes(spec.subject)) return bad(`subject must be one of ${SUBJECTS.join(', ')}`);
  if (!BOARDS.includes(board)) return bad(`board must be one of ${BOARDS.join(', ')}`);
  if (!DIFFICULTIES.includes(spec.difficulty)) return bad(`difficulty must be ${DIFFICULTIES.join('/')}`);
  if (!spec.count || spec.count < 1 || spec.count > 50) return bad('count must be 1–50');
  if (!spec.types.length || spec.types.some((t) => !QUESTION_TYPES.includes(t))) return bad(`types must be a non-empty subset of ${QUESTION_TYPES.join(', ')}`);
  if (!spec.timeLimitMin || spec.timeLimitMin < 1 || spec.timeLimitMin > 600) return bad('timeLimitMin must be 1–600');
  if (spec.totalMarks != null && (!spec.totalMarks || spec.totalMarks < 1 || spec.totalMarks > 200)) return bad('totalMarks must be 1–200');

  const materialIds = Array.isArray(b.materialIds) ? b.materialIds.map(Number).filter(Boolean) : [];
  let materialRows = [];
  if (materialIds.length) {
    materialRows = await db.prepare(`SELECT * FROM materials WHERE id IN (${materialIds.map(() => '?').join(',')})`).all(...materialIds);
    if (materialRows.length !== materialIds.length) return bad('One or more selected materials were not found');
  }

  const warnings = [];
  const textMaterials = materialRows.filter((m) => m.extracted_text);
  const imageFiles = materialRows
    .filter((m) => m.data_url)
    .map((m) => {
      const mm = String(m.data_url).match(/^data:([^;]+);base64,(.*)$/s);
      return mm ? { dataBase64: mm[2], mime: mm[1], name: m.title } : null;
    }).filter(Boolean);

  const prevRows = spec.revisionMode ? [] : await db.prepare('SELECT text FROM questions ORDER BY id DESC LIMIT 100').all();
  const ctx = {
    materials: textMaterials.map((m) => ({ title: m.title, text: m.extracted_text || '' })),
    files: imageFiles,
    previousStems: prevRows.map((r) => r.text),
    allowOutside, revisionMode: spec.revisionMode,
  };
  // Online tweak: the hosted model has no web search, so instruct it not to
  // invent PYQ citations — questions are labelled AI predicted unless the
  // student supplied material. (Prompt text ships in prompts.js; we append
  // this constraint to honour the honesty rules in serverless mode.)
  const prompt = buildGenerationPrompt(spec, ctx) +
    `\n\nONLINE-MODE ADDENDUM: You have NO web search in this environment. Do NOT invent URLs, years, set codes or sources_found entries. For no-material tests, set sources_found to [] and label every question "AI predicted" (source_detail null), topic_frequency null. For material tests, label "From your material" exactly as before.`;
  const data = await askAgentJson(prompt, (d) => validateGenerated(d, spec, ctx), { files: imageFiles, label: 'generateTest', clientId });

  let questions = sanitizeQuestions(data.questions || [], spec, data);
  // de-duplicate against earlier tests + within this test
  const seen = new Set(spec.revisionMode ? [] : prevRows.map((r) => normalizeText(r.text)));
  const kept = [];
  let dropped = 0;
  for (const q of questions) {
    const n = normalizeText(q.text);
    if (seen.has(n)) { dropped++; continue; }
    seen.add(n); kept.push(q);
  }
  questions = kept;
  if (dropped) warnings.push(`Dropped ${dropped} question(s) repeated from earlier tests.`);

  const insufficient = !!data.insufficient_material || (materialRows.length > 0 && !allowOutside && questions.length < spec.count);
  if (spec.totalMarks && !insufficient) {
    const actual = questions.reduce((a, q) => a + q.marks, 0);
    if (actual !== spec.totalMarks) warnings.push(`Total marks came to ${actual} instead of the requested ${spec.totalMarks} (after removing repeats). The saved test shows its true total — regenerate or adjust the blueprint to hit it exactly.`);
  }
  await verifySourceUrls(questions, warnings);
  const sourcesFound = await verifySourcesFound(data, warnings);
  if (!materialRows.length && !sourcesFound.length) {
    warnings.push('Online edition: the hosted model has no web search, so questions are labelled "AI predicted" — supply material (PDF/TXT/images) in New Test for source-grounded questions, or use the local edition for full PYQ research.');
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

  const totalMarks = questions.reduce((a, q) => a + q.marks, 0);
  const title = (data.title || '').trim() || `${spec.subject} Test — ${spec.difficulty} (${questions.length} questions)`;
  const info = await db.prepare(
    `INSERT INTO tests(title,subject,board,chapters,difficulty,question_types,time_limit_min,total_marks,revision_mode,config_json)
     VALUES(?,?,?,?,?,?,?,?,?,?)`)
    .run(title, spec.subject, board, JSON.stringify(spec.chapters || []), spec.difficulty,
      JSON.stringify(spec.types), spec.timeLimitMin, totalMarks, spec.revisionMode ? 1 : 0,
      JSON.stringify({ materialIds, allowOutside, generatedBy: 'github', sourcesFound, topicFrequencies: data.topic_frequencies || [] }));
  const testId = Number(info.lastInsertRowid);
  for (let i = 0; i < questions.length; i++) {
    const q = questions[i];
    await db.prepare(
      `INSERT INTO questions(test_id,position,subject,chapter,topic,type,difficulty,marks,text,options_json,answer,marking_scheme_json,source_label,source_detail,topic_frequency,verification)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(testId, i + 1, q.subject, q.chapter, q.topic, q.type, q.difficulty, q.marks, q.text,
        q.options ? JSON.stringify(q.options) : null, q.answer, JSON.stringify(q.markingScheme),
        q.sourceLabel, q.sourceDetail, q.topicFrequency, q.verification);
  }
  const row = await db.prepare('SELECT * FROM tests WHERE id=?').get(testId);
  return {
    code: 201,
    payload: {
      insufficient: false,
      test: {
        id: row.id, title: row.title, subject: row.subject, board: row.board,
        chapters: JSON.parse(row.chapters || '[]'), difficulty: row.difficulty,
        questionTypes: JSON.parse(row.question_types || '[]'), timeLimitMin: row.time_limit_min,
        totalMarks: row.total_marks, revisionMode: !!row.revision_mode, createdAt: row.created_at,
      },
      questions: questions.map(publicQ), warnings,
      droppedDuplicates: dropped, sourcesFound, topicFrequencies: data.topic_frequencies || [],
    },
  };
}

export async function transcribeAnswerPhotos({ subject, files, clientId = null }) {
  const data = await askAgentJson(buildTranscribePrompt({ subject }), validateTranscription, { files, label: 'transcribeAnswer', clientId });
  if (!data.unreadable && !String(data.transcription || '').trim()) data.unreadable = true;
  if (data.unreadable && !data.reason) data.reason = 'Photo could not be read confidently.';
  return data;
}

export async function gradeAnswerWithPhotos({ question, transcription, files, clientId = null }) {
  return askAgentJson(buildGradePrompt(question, transcription), (d) => validateEvaluation(d, question), { files, label: 'gradeAnswer', clientId });
}

export async function analyseNarrative(stats, clientId = null) {
  return askAgentJson(
    `You are given summary statistics computed by code from a Class 12 student's tests. Write a short, honest analysis based ONLY on these numbers — do not invent scores, topics or dates that are not in the data. If data is thin (few tests/questions), say improvement patterns are not yet reliable.\n\nSTATS\n${JSON.stringify(stats).slice(0, 8000)}\n\nReply with ONLY one JSON object: { "summary": "2-3 sentences", "strengths": ["..."], "risks": ["specific weak topics/types from the data"], "next_steps": ["concrete practice steps"] }`,
    (d) => {
      if (!d || typeof d !== 'object') return 'not an object';
      if (!d.summary || !String(d.summary).trim()) return 'summary missing';
      for (const k of ['strengths', 'risks', 'next_steps']) if (!Array.isArray(d[k])) return `${k} must be an array`;
      return null;
    }, { label: 'analysePerformance' });
}

export { SOURCE_LABELS };
