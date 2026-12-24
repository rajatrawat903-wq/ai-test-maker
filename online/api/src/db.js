import { createClient } from '@libsql/client';

/**
 * Online DB (Turso/libSQL). Same schema as the local edition.
 * Set TURSO_DATABASE_URL + TURSO_AUTH_TOKEN in Vercel env for persistence.
 * Without them, an in-memory DB is used (data resets on cold start) — fine
 * for trying the UI, not for real tests.
 */
const client = createClient({
  url: process.env.TURSO_DATABASE_URL || ':memory:',
  authToken: process.env.TURSO_AUTH_TOKEN || undefined,
});

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS materials (id INTEGER PRIMARY KEY AUTOINCREMENT, subject TEXT, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'file', file_path TEXT, mime TEXT, size_bytes INTEGER, extracted_text TEXT, page_count INTEGER, data_url TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS tests (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, subject TEXT NOT NULL, board TEXT NOT NULL DEFAULT 'CBSE', chapters TEXT NOT NULL DEFAULT '[]', difficulty TEXT NOT NULL DEFAULT 'Medium', question_types TEXT NOT NULL DEFAULT '[]', time_limit_min INTEGER NOT NULL DEFAULT 60, total_marks INTEGER NOT NULL DEFAULT 0, revision_mode INTEGER NOT NULL DEFAULT 0, config_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS questions (id INTEGER PRIMARY KEY AUTOINCREMENT, test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE, position INTEGER NOT NULL, subject TEXT NOT NULL, chapter TEXT, topic TEXT, type TEXT NOT NULL, difficulty TEXT, marks REAL NOT NULL DEFAULT 1, text TEXT NOT NULL, options_json TEXT, answer TEXT, marking_scheme_json TEXT, source_label TEXT, source_detail TEXT, topic_frequency INTEGER, verification TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS attempts (id INTEGER PRIMARY KEY AUTOINCREMENT, test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE, status TEXT NOT NULL DEFAULT 'in_progress', started_at TEXT, submitted_at TEXT, time_used_sec INTEGER, score REAL, max_score REAL, percentage REAL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS answers (id INTEGER PRIMARY KEY AUTOINCREMENT, attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE, question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE, given_answer TEXT, is_correct INTEGER, marks_obtained REAL, mistake_type TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(attempt_id, question_id))`,
  `CREATE TABLE IF NOT EXISTS answer_images (id INTEGER PRIMARY KEY AUTOINCREMENT, answer_id INTEGER NOT NULL REFERENCES answers(id) ON DELETE CASCADE, data_url TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, rotation INTEGER NOT NULL DEFAULT 0, transcription TEXT, transcription_confidence REAL, unreadable INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS evaluations (id INTEGER PRIMARY KEY AUTOINCREMENT, answer_id INTEGER NOT NULL UNIQUE REFERENCES answers(id) ON DELETE CASCADE, marks_given REAL, marks_max REAL, step_marks_json TEXT, correct_points TEXT, missing_points TEXT, model_answer TEXT, tip TEXT, mistake_type TEXT, confidence REAL, needs_review INTEGER NOT NULL DEFAULT 0, manual_marks REAL, manual_note TEXT, raw_json TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'running', summary_json TEXT, result_json TEXT, error TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE TABLE IF NOT EXISTS client_keys (client_id TEXT PRIMARY KEY, provider TEXT NOT NULL, model TEXT, base_url TEXT NOT NULL, api_key_enc TEXT NOT NULL, vision INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT (datetime('now')))`,
  `CREATE INDEX IF NOT EXISTS idx_questions_test ON questions(test_id)`,
  `CREATE INDEX IF NOT EXISTS idx_answers_attempt ON answers(attempt_id)`,
];

let ready = null;
export function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      for (const s of STATEMENTS) await client.execute(s);
      await client.execute("UPDATE jobs SET status='failed', error='Server restarted while this was running — please try again.' WHERE status='running'");
      await client.execute({ sql: "INSERT OR IGNORE INTO settings(key,value) VALUES('board','CBSE')", args: [] });
      await client.execute({ sql: "INSERT OR IGNORE INTO settings(key,value) VALUES('agentProvider','github')", args: [] });
    })();
  }
  return ready;
}

function stmt(sql) {
  return {
    async get(...args) {
      await ensureSchema();
      const r = await client.execute({ sql, args });
      const row = r.rows[0];
      return row ? { ...row } : undefined;
    },
    async all(...args) {
      await ensureSchema();
      const r = await client.execute({ sql, args });
      return r.rows.map((row) => ({ ...row }));
    },
    async run(...args) {
      await ensureSchema();
      const r = await client.execute({ sql, args });
      return { changes: Number(r.rowsAffected || 0), lastInsertRowid: r.lastInsertRowid != null ? Number(r.lastInsertRowid) : 0 };
    },
  };
}

export const db = {
  prepare: (sql) => stmt(sql),
  async exec(sql) {
    await ensureSchema();
    for (const s of sql.split(';').map((x) => x.trim()).filter(Boolean)) {
      if (/^(BEGIN|COMMIT|ROLLBACK)$/i.test(s)) continue;
      await client.execute(s);
    }
  },
};

export async function getSetting(key, fallback = '') {
  const row = await db.prepare('SELECT value FROM settings WHERE key=?').get(key);
  return row ? row.value : fallback;
}
export async function setSetting(key, value) {
  await db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
}
export async function tableCounts() {
  await ensureSchema();
  const out = {};
  for (const t of ['materials', 'tests', 'questions', 'attempts', 'answers', 'answer_images', 'evaluations']) {
    const r = await db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get();
    out[t] = Number(r?.n || 0);
  }
  return out;
}
export { client };
