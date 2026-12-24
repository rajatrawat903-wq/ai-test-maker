import { readFile } from 'fs/promises';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const pdfParse = require('pdf-parse');
import mammoth from 'mammoth';

export const MATERIAL_EXTS = ['.pdf', '.docx', '.txt', '.png', '.jpg', '.jpeg', '.webp'];
export const MATERIAL_MIME = {
  '.pdf': ['application/pdf'], '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.txt': ['text/plain'], '.png': ['image/png'], '.jpg': ['image/jpeg'], '.jpeg': ['image/jpeg'], '.webp': ['image/webp'],
};
const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp'];

/** Extract text server-side. Images return '' (they are sent to the agent as file parts instead). */
export async function extractMaterialText(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (IMAGE_EXTS.includes(ext)) return { text: '', pageCount: null };
  const buf = await readFile(filePath);
  if (ext === '.txt') return { text: buf.toString('utf8'), pageCount: null };
  if (ext === '.docx') {
    const r = await mammoth.extractRawText({ buffer: buf });
    return { text: r.value || '', pageCount: null };
  }
  if (ext === '.pdf') {
    const r = await pdfParse(buf);
    return { text: r.text || '', pageCount: r.numpages || null };
  }
  return { text: '', pageCount: null };
}

export function isImagePath(p) { return IMAGE_EXTS.includes(path.extname(p).toLowerCase()); }
export function mimeForPath(p) {
  const ext = path.extname(p).toLowerCase();
  return (MATERIAL_MIME[ext] || ['application/octet-stream'])[0];
}
