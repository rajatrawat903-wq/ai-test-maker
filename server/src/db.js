import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'fs';
import path from 'path';
import { cfg } from './config.js';

const dataDir = path.join(cfg.root, 'server', 'data');
mkdirSync(dataDir, { recursive: true });
export const db = new DatabaseSync(path.join(dataDir, 'testmaker.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subject TEXT, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'file',
  file_path TEXT, mime TEXT, size_bytes INTEGER,
  extracted_text TEXT, page_count INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, subject TEXT NOT NULL, board TEXT NOT NULL DEFAULT 'CBSE',
  chapters TEXT NOT NULL DEFAULT '[]', difficulty TEXT NOT NULL DEFAULT 'Medium',
  question_types TEXT NOT NULL DEFAULT '[]', time_limit_min INTEGER NOT NULL DEFAULT 60,
  total_marks INTEGER NOT NULL DEFAULT 0, revision_mode INTEGER NOT NULL DEFAULT 0,
  config_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  subject TEXT NOT NULL, chapter TEXT, topic TEXT,
  type TEXT NOT NULL, difficulty TEXT,
  marks REAL NOT NULL DEFAULT 1,
  text TEXT NOT NULL,
  options_json TEXT,
  answer TEXT,
  marking_scheme_json TEXT,
  source_label TEXT, source_detail TEXT,
  topic_frequency INTEGER,
  verification TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'in_progress',
  started_at TEXT, submitted_at TEXT, time_used_sec INTEGER,
  score REAL, max_score REAL, percentage REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  given_answer TEXT,
  is_correct INTEGER,
  marks_obtained REAL,
  mistake_type TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(attempt_id, question_id)
);
CREATE TABLE IF NOT EXISTS answer_images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  answer_id INTEGER NOT NULL REFERENCES answers(id) ON DELETE CASCADE,
  file_path TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
  rotation INTEGER NOT NULL DEFAULT 0,
  transcription TEXT, transcription_confidence REAL,
  unreadable INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS evaluations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  answer_id INTEGER NOT NULL UNIQUE REFERENCES answers(id) ON DELETE CASCADE,
  marks_given REAL, marks_max REAL,
  step_marks_json TEXT, correct_points TEXT, missing_points TEXT,
  model_answer TEXT, tip TEXT, mistake_type TEXT,
  confidence REAL, needs_review INTEGER NOT NULL DEFAULT 0,
  manual_marks REAL, manual_note TEXT,
  raw_json TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  summary_json TEXT,
  result_json TEXT,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_questions_test ON questions(test_id);
CREATE INDEX IF NOT EXISTS idx_answers_attempt ON answers(attempt_id);
`);

// Jobs interrupted by a restart can never finish — fail them honestly on boot.
try { db.prepare("UPDATE jobs SET status='failed', error='Server restarted while this was running — please try again.' WHERE status='running'").run(); } catch { /* table just created */ }

const defaults = {
  board: 'CBSE',
  agentProvider: cfg.agentProvider,
  opencodeModel: cfg.opencode.model || '',
};
for (const [k, v] of Object.entries(defaults)) {
  db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)').run(k, String(v));
}

export function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key=?').get(key);
  return row ? row.value : fallback;
}
export function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, String(value));
}
export function tableCounts() {
  const out = {};
  for (const t of ['materials', 'tests', 'questions', 'attempts', 'answers', 'answer_images', 'evaluations']) {
    out[t] = db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  }
  return out;
}
