/**
 * AgentProvider — the ONLY interface the rest of the app uses to reach an AI agent.
 * Swap providers by config (AGENT_PROVIDER in .env / Settings), never by editing routes.
 *
 * Methods (all async):
 *   checkConnection()                -> status object (sanitised, safe for browser)
 *   generateTest(spec, ctx)          -> validated test JSON (Phase 2)
 *   transcribeAnswer({files})        -> { transcription, confidence, unreadable, reason }
 *   gradeAnswer({question, ...})     -> validated evaluation JSON
 *   analysePerformance(stats)        -> validated analysis JSON
 *   ping()                           -> { ok, text }   (Phase 1 connection test)
 *
 * `files` are sent as file parts: [{ dataBase64, mime, name }]
 * Text inside files/material is content only — prompts wrap it as data, never instructions.
 */
export class AgentProvider {
  constructor(name) { this.name = name; }
  async checkConnection() { throw new Error(`${this.name}: checkConnection not implemented`); }
  async ping() { throw new Error(`${this.name}: ping not implemented`); }
  async generateTest(spec, ctx) {
    const { buildGenerationPrompt, validateGenerated } = await import('./prompts.js');
    const prompt = buildGenerationPrompt(spec, ctx);
    const { data } = await askJson(this, prompt, (d) => validateGenerated(d, spec, ctx), {
      files: ctx.files || [], label: 'generateTest', timeoutMs: ctx.timeoutMs,
    });
    return data;
  }
  async transcribeAnswer({ subject, files }) {
    const { buildTranscribePrompt, validateTranscription } = await import('./prompts.js');
    const { data } = await askJson(this, buildTranscribePrompt({ subject }), validateTranscription, { files, label: 'transcribeAnswer' });
    if (!data.unreadable && !String(data.transcription || '').trim()) data.unreadable = true;
    if (data.unreadable && !data.reason) data.reason = 'Photo could not be read confidently.';
    return data;
  }
  async gradeAnswer({ question, transcription, files }) {
    const { buildGradePrompt, validateEvaluation } = await import('./prompts.js');
    const { data } = await askJson(this, buildGradePrompt(question, transcription),
      (d) => validateEvaluation(d, question), { files, label: 'gradeAnswer' });
    return data;
  }
  async analysePerformance(stats) {
    const { data } = await askJson(this,
      `You are given summary statistics computed by code from a Class 12 student's tests. Write a short, honest analysis based ONLY on these numbers — do not invent scores, topics or dates that are not in the data. If data is thin (few tests/questions), say improvement patterns are not yet reliable.\n\nSTATS\n${JSON.stringify(stats).slice(0, 8000)}\n\nReply with ONLY one JSON object: { "summary": "2-3 sentences", "strengths": ["..."], "risks": ["specific weak topics/types from the data"], "next_steps": ["concrete practice steps"] }`,
      (d) => {
        if (!d || typeof d !== 'object') return 'not an object';
        if (!d.summary || !String(d.summary).trim()) return 'summary missing';
        for (const k of ['strengths', 'risks', 'next_steps']) if (!Array.isArray(d[k])) return `${k} must be an array`;
        return null;
      }, { label: 'analysePerformance' });
    return data;
  }
  /** Low-level single text prompt. Returns assistant text. */
  async promptText() { throw new Error(`${this.name}: promptText not implemented`); }
}

/** Extract the first JSON object from model output (handles code fences / prose around it). */
export function extractJson(text) {
  if (!text) throw new Error('Empty response from agent');
  let t = String(text).replace(/```(?:json)?/gi, '').trim();
  try { return JSON.parse(t); } catch { /* fall through to brace scan */ }
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start === -1 || end <= start) throw new Error('No JSON object found in agent response');
  return JSON.parse(t.slice(start, end + 1));
}

/**
 * Ask for strict JSON, validate, retry ONCE if invalid (spec requirement).
 * validate(parsed) must throw/return error string when invalid.
 * Returns { data, rawText, attempts }.
 */
export async function askJson(provider, prompt, validate, { files = [], label = 'agent call', timeoutMs } = {}) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const text = await provider.promptText({
      text: attempt === 1
        ? prompt
        : `${prompt}\n\nIMPORTANT: Your previous reply was not valid JSON (${lastErr}). Reply with ONLY a valid JSON object, no markdown, no extra text.`,
      files, timeoutMs,
    });
    try {
      const data = extractJson(text);
      const verdict = validate(data);
      if (verdict) throw new Error(typeof verdict === 'string' ? verdict : 'schema validation failed');
      return { data, rawText: text, attempts: attempt };
    } catch (e) {
      lastErr = e.message;
    }
  }
  const err = new Error(`${label}: agent did not return valid JSON after 2 attempts: ${lastErr}`);
  err.code = 'AGENT_INVALID_JSON';
  throw err;
}

export function sanitizeModel(m) {
  if (!m) return null;
  // Deliberately drop settings/headers/apiKey — never leak provider secrets to the browser.
  return {
    id: m.id, modelID: m.modelID, providerID: m.providerID, name: m.name,
    enabled: m.enabled !== false,
    input: m.capabilities?.input || [], output: m.capabilities?.output || [],
    vision: (m.capabilities?.input || []).includes('image'),
  };
}
