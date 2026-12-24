import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import { randomUUID } from 'crypto';
import { unlink } from 'fs/promises';
import { cfg } from '../config.js';
import { db } from '../db.js';
import { SUBJECTS } from '../agent/prompts.js';
import { extractMaterialText, MATERIAL_EXTS } from '../materials.js';

const dir = path.join(cfg.root, 'uploads', 'materials');
const upload = multer({
  storage: multer.diskStorage({
    destination: dir,
    filename: (_req, file, cb) => cb(null, `${Date.now()}-${randomUUID()}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 25 * 1024 * 1024 },
});

const publicMaterial = (r) => r && ({
  id: r.id, subject: r.subject, title: r.title, kind: r.kind, mime: r.mime,
  sizeBytes: r.size_bytes, pageCount: r.page_count,
  hasText: !!(r.extracted_text && r.extracted_text.length > 20),
  charCount: r.extracted_text ? r.extracted_text.length : 0,
  preview: r.extracted_text ? r.extracted_text.slice(0, 400) : '',
  createdAt: r.created_at,
});

export function materialsRouter() {
  const router = Router();

  router.get('/', (req, res) => {
    const subject = req.query.subject;
    const rows = subject
      ? db.prepare('SELECT * FROM materials WHERE subject=? ORDER BY id DESC').all(subject)
      : db.prepare('SELECT * FROM materials ORDER BY id DESC').all();
    res.json({ materials: rows.map(publicMaterial) });
  });

  router.post('/', upload.array('files', 10), async (req, res) => {
    try {
      const subject = req.body.subject || null;
      if (subject && !SUBJECTS.includes(subject)) return res.status(400).json({ error: `subject must be one of ${SUBJECTS.join(', ')}` });
      const files = req.files || [];
      if (!files.length) return res.status(400).json({ error: 'No files uploaded' });
      const saved = [];
      for (const f of files) {
        const ext = path.extname(f.originalname).toLowerCase();
        if (!MATERIAL_EXTS.includes(ext)) {
          await unlink(f.path).catch(() => {});
          return res.status(400).json({ error: `Unsupported file type ${ext} (${f.originalname}). Allowed: PDF, DOCX, TXT, PNG, JPG, WEBP.` });
        }
        let text = '', pageCount = null, extractError = null;
        try { ({ text, pageCount } = await extractMaterialText(f.path)); }
        catch (e) { extractError = e.message; }
        const rel = path.relative(cfg.root, f.path);
        const title = f.originalname;
        const info = db.prepare(
          `INSERT INTO materials(subject,title,kind,file_path,mime,size_bytes,extracted_text,page_count) VALUES(?,?,?,?,?,?,?,?)`)
          .run(subject, title, 'file', rel, f.mimetype, f.size, (text || '').slice(0, 300000) || null, pageCount);
        const row = db.prepare('SELECT * FROM materials WHERE id=?').get(Number(info.lastInsertRowid));
        saved.push({ ...publicMaterial(row), extractError });
      }
      res.status(201).json({ materials: saved });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  router.delete('/:id', async (req, res) => {
    const row = db.prepare('SELECT * FROM materials WHERE id=?').get(Number(req.params.id));
    if (!row) return res.status(404).json({ error: 'Material not found' });
    db.prepare('DELETE FROM materials WHERE id=?').run(row.id);
    if (row.file_path) await unlink(path.join(cfg.root, row.file_path)).catch(() => {});
    res.json({ ok: true });
  });

  return router;
}
