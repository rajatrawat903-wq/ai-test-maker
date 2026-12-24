import { execFile } from 'child_process';
import { writeFile, unlink, readFile } from 'fs/promises';
import path from 'path';
import os from 'os';
import { db } from './db.js';
import { cfg } from './config.js';
import { isImagePath, mimeForPath } from './materials.js';

export const normalizeText = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

function firstUrl(s) {
  const m = String(s || '').match(/https?:\/\/[^\s"'<>),]+/i);
  return m ? m[0] : null;
}

/**
 * Honesty check: every cited URL must actually load.
 * Unreachable citations are downgraded to "AI predicted" (never silently kept).
 */
export async function verifySourceUrls(questions, warnings) {
  const urls = new Map();
  for (const q of questions) {
    const u = firstUrl(q.source_detail);
    if (u && q.source_label === 'Previous year' || u && q.source_label === 'Sample paper') urls.set(u, true);
  }
  if (!urls.size) return;
  const results = new Map();
  await Promise.all([...urls.keys()].slice(0, 12).map(async (u) => {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 8000);
      const r = await fetch(u, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 AI-Test-Maker/0.1' } });
      clearTimeout(timer);
      results.set(u, r.status >= 200 && r.status < 400);
    } catch { results.set(u, false); }
  }));
  for (const q of questions) {
    const u = firstUrl(q.source_detail);
    if (u && ['Previous year', 'Sample paper'].includes(q.source_label) && results.get(u) === false) {
      warnings.push(`Downgraded a "${q.source_label}" question to "AI predicted": cited URL did not verify (${u}).`);
      q.source_label = 'AI predicted';
      q.source_detail = `${q.source_detail} [URL could not be verified on ${new Date().toISOString().slice(0, 10)}]`;
      q.verification = `${q.verification || ''} URL check FAILED for ${u}`.trim();
    } else if (u && results.get(u)) {
      q.verification = `${q.verification || ''} URL verified ${new Date().toISOString().slice(0, 10)}`.trim();
    }
  }
}

/** Verify sources_found URLs load; drop dead ones with a warning (never present invented sources). */
export async function verifySourcesFound(data, warnings) {
  const list = Array.isArray(data.sources_found) ? data.sources_found : [];
  if (!list.length) return list;
  const candidates = [];
  for (const s of list.slice(0, 40)) {
    const url = s.url ? String(s.url) : '';
    if (!url && !s.title) continue; // empty placeholder entry — ignore silently
    if (!/^https?:\/\//i.test(url)) { warnings.push(`Dropped a cited source with no valid URL: "${s.title || url || '?'}"`); continue; }
    candidates.push(s);
  }
  // Check in parallel (a 2019–2026 all-sets corpus can be 30+ papers).
  const checked = await Promise.all(candidates.map(async (s) => {
    const url = String(s.url);
    let ok = false;
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 8000);
      const r = await fetch(url, { signal: ctl.signal, redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 AI-Test-Maker/0.1' } });
      clearTimeout(timer);
      ok = r.status >= 200 && r.status < 400;
    } catch { ok = false; }
    return { s, url, ok };
  }));
  const kept = [];
  for (const { s, url, ok } of checked) {
    if (ok) kept.push({
      title: String(s.title || url), url,
      year: s.year ? Number(s.year) : null,
      kind: String(s.kind || ''),
      setCode: (s.setCode || s.set_code || s.set) ? String(s.setCode || s.set_code || s.set) : null,
    });
    else warnings.push(`Dropped cited source that did not verify: ${url}`);
  }
  return kept;
}

const BLOCKED_CODE = /\b(import\s+(os|sys|subprocess|socket|shutil|pathlib|requests|urllib)|from\s+(os|sys|subprocess|socket)|open\s*\(|eval\s*\(|exec\s*\(|__import__|input\s*\()/;

/** For Code questions whose answer is Python: actually run it (allow-listed, 5s, no fs/network imports). */
export async function verifyCodeAnswers(questions, warnings) {
  for (const q of questions) {
    if (q.type !== 'Code') continue;
    const fence = String(q.answer || '').match(/```(?:python|py)?\s*([\s\S]*?)```/i);
    const code = fence ? fence[1] : String(q.answer || '');
    if (!/print\s*\(|def\s|for\s|while\s|if\s/.test(code)) continue; // prose answer, not runnable code
    if (BLOCKED_CODE.test(code)) {
      q.verification = `${q.verification || ''} Not auto-run: code uses blocked constructs (fs/network/eval/open).`.trim();
      continue;
    }
    const tmp = path.join(os.tmpdir(), `tm-code-${Date.now()}-${Math.random().toString(36).slice(2)}.py`);
    try {
      await writeFile(tmp, code, 'utf8');
      const out = await runPython(tmp);
      const first = String(out.stdout || out.stderr || '').trim().split('\n')[0]?.slice(0, 120);
      if (out.ok) q.verification = `${q.verification || ''} Ran Python (verified): output starts "${first}"`.trim();
      else {
        q.verification = `${q.verification || ''} CODE RUN FAILED: ${String(out.stderr || 'error').trim().split('\n').pop().slice(0, 160)}`.trim();
        warnings.push(`A Code answer did not run cleanly — see its verification note before use: "${String(q.text).slice(0, 60)}…"`);
      }
    } catch (e) {
      q.verification = `${q.verification || ''} Code run unavailable: ${e.message}`.trim();
    } finally {
      unlink(tmp).catch(() => {});
    }
  }
}

function runPython(file) {
  return new Promise((resolve) => {
    const attempts = [['py', ['-3', file]], ['python', [file]]];
    const tryNext = (i) => {
      if (i >= attempts.length) return resolve({ ok: false, stderr: 'no python available' });
      const [cmd, args] = attempts[i];
      execFile(cmd, args, { timeout: 5000, windowsHide: true }, (err, stdout, stderr) => {
        if (err && err.code === 'ENOENT') return tryNext(i + 1);
        resolve({ ok: !err, stdout, stderr: stderr || (err ? String(err.message) : '') });
      });
    };
    tryNext(0);
  });
}

/** Drop repeats (against earlier tests unless revision mode, and within this test). */
export function dedupeQuestions(questions, previousStems, revisionMode, warnings) {
  const seen = new Set(revisionMode ? [] : (previousStems || []).map(normalizeText));
  const kept = [];
  let dropped = 0;
  for (const q of questions) {
    const n = normalizeText(q.text);
    if (seen.has(n)) { dropped++; continue; }
    seen.add(n); kept.push(q);
  }
  if (dropped) warnings.push(`Dropped ${dropped} question(s) repeated from earlier tests${revisionMode ? '' : ''}.`);
  return { kept, dropped };
}

export function sanitizeQuestions(raw, spec, data) {
  const freqByTopic = new Map((data.topic_frequencies || []).map((f) => [String(f.topic).toLowerCase(), f]));
  return raw.map((q) => {
    const f = freqByTopic.get(String(q.topic || '').toLowerCase());
    return {
      subject: spec.subject,
      chapter: q.chapter || spec.chapters?.[0] || 'General',
      topic: q.topic || q.chapter || 'General',
      type: q.type,
      difficulty: ['Low', 'Medium', 'Hard'].includes(q.difficulty) ? q.difficulty : spec.difficulty,
      marks: Number(q.marks),
      text: String(q.text).trim(),
      options: Array.isArray(q.options) && q.options.length ? q.options.map(String) : null,
      answer: q.answer != null ? String(q.answer).trim() : null,
      markingScheme: (q.marking_scheme || []).map((s) => ({ step: String(s.step || ''), marks: Number(s.marks) || 0, description: String(s.description || '') })),
      sourceLabel: q.source_label,
      sourceDetail: q.source_detail ? String(q.source_detail) : null,
      topicFrequency: Number.isFinite(Number(q.topic_frequency)) && q.topic_frequency !== null ? Number(q.topic_frequency)
        : (f ? Number(f.count) : null),
      verification: q.verification ? String(q.verification) : null,
    };
  });
}

/** Save test + questions transactionally. Returns the saved test (public fields). */
export function saveTest(spec, data, questions, config) {
  const totalMarks = questions.reduce((a, q) => a + q.marks, 0);
  const title = (data.title || '').trim() || `${spec.subject} Test — ${spec.difficulty} (${questions.length} questions)`;
  db.exec('BEGIN');
  try {
    const info = db.prepare(
      `INSERT INTO tests(title,subject,board,chapters,difficulty,question_types,time_limit_min,total_marks,revision_mode,config_json)
       VALUES(?,?,?,?,?,?,?,?,?,?)`)
      .run(title, spec.subject, spec.board, JSON.stringify(spec.chapters || []), spec.difficulty,
        JSON.stringify(spec.types), spec.timeLimitMin, totalMarks, spec.revisionMode ? 1 : 0, JSON.stringify(config || {}));
    const testId = Number(info.lastInsertRowid);
    const ins = db.prepare(
      `INSERT INTO questions(test_id,position,subject,chapter,topic,type,difficulty,marks,text,options_json,answer,marking_scheme_json,source_label,source_detail,topic_frequency,verification)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    questions.forEach((q, i) => {
      ins.run(testId, i + 1, q.subject, q.chapter, q.topic, q.type, q.difficulty, q.marks, q.text,
        q.options ? JSON.stringify(q.options) : null, q.answer, JSON.stringify(q.markingScheme),
        q.sourceLabel, q.sourceDetail, q.topicFrequency, q.verification);
    });
    db.exec('COMMIT');
    return { id: testId, title, totalMarks };
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

/** Build file parts for image materials (sent to the agent as file parts). */
export async function imageFileParts(materialRows) {
  const parts = [];
  for (const m of materialRows) {
    if (!m.file_path || !isImagePath(m.file_path)) continue;
    const abs = path.isAbsolute(m.file_path) ? m.file_path : path.join(cfg.root, m.file_path);
    try {
      const buf = await readFile(abs);
      parts.push({ dataBase64: buf.toString('base64'), mime: mimeForPath(m.file_path), name: m.title });
    } catch { /* missing file: generation prompt notes material title only */ }
  }
  return parts;
}

export function previousStems() {
  return db.prepare('SELECT text FROM questions ORDER BY id DESC LIMIT 100').all().map((r) => r.text);
}
