/**
 * Online agent: GitHub Models (OpenAI-compatible) behind the same strict-JSON
 * contract as the local edition. Serverless-safe: plain fetch, no local processes.
 * Env: GITHUB_TOKEN (required), GITHUB_MODEL (default gpt-4o-mini, vision-capable).
 */
const ENDPOINT = 'https://models.github.ai/inference/chat/completions';
const VISION = new Set(['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini']);

export const agentModel = () => process.env.GITHUB_MODEL || process.env.OPENCODE_MODEL || 'gpt-4o-mini';
export const agentVision = () => VISION.has(agentModel());
export const agentConfigured = () => !!(process.env.GITHUB_TOKEN || process.env.GH_TOKEN);

async function chat(messages, timeoutMs = 110000) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
  if (!token) throw new Error('GITHUB_TOKEN is not configured. Add it in Vercel → Settings → Environment Variables.');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ model: agentModel(), messages, temperature: 0.2 }),
      signal: ctl.signal,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON */ }
    if (!res.ok) {
      const msg = json?.error?.message || text.slice(0, 200);
      if (res.status === 401) throw new Error(`GitHub Models rejected the token (401): ${msg}`);
      if (res.status === 429) throw new Error('GitHub Models rate limit / free quota reached (429). Wait and retry, or switch GITHUB_MODEL.');
      throw new Error(`GitHub Models error (${res.status}): ${msg}`);
    }
    const out = json?.choices?.[0]?.message?.content || '';
    if (!out) throw new Error('GitHub Models returned an empty response.');
    return out;
  } finally { clearTimeout(timer); }
}

export function extractJson(text) {
  if (!text) throw new Error('Empty response from agent');
  let t = String(text).replace(/```(?:json)?/gi, '').trim();
  try { return JSON.parse(t); } catch { /* brace scan */ }
  const s = t.indexOf('{'); const e = t.lastIndexOf('}');
  if (s === -1 || e <= s) throw new Error('No JSON object found in agent response');
  return JSON.parse(t.slice(s, e + 1));
}

/** Ask for strict JSON, validate, retry once — same contract as the local app. */
export async function askAgentJson(prompt, validate, { files = [], label = 'agent call' } = {}) {
  const content = [{ type: 'text', text: prompt }];
  for (const f of files) {
    if (!agentVision()) throw new Error(`Model ${agentModel()} cannot read images. Use a vision model (gpt-4o-mini) for photo grading.`);
    content.push({ type: 'image_url', image_url: { url: `data:${f.mime};base64,${f.dataBase64}` } });
  }
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const text = await chat([{ role: 'user', content: attempt === 1 ? content : [...content, { type: 'text', text: `\nIMPORTANT: Your previous reply was not valid JSON (${lastErr}). Reply with ONLY a valid JSON object, no markdown, no extra text.` }] }]);
    try {
      const data = extractJson(text);
      const verdict = validate(data);
      if (verdict) throw new Error(typeof verdict === 'string' ? verdict : 'schema validation failed');
      return data;
    } catch (e) { lastErr = e.message; }
  }
  const err = new Error(`${label}: agent did not return valid JSON after 2 attempts: ${lastErr}`);
  err.code = 'AGENT_INVALID_JSON';
  throw err;
}

export async function agentStatus() {
  const base = {
    provider: 'github', baseUrl: 'https://models.github.ai', reachable: false,
    apiVersion: 2, serverVersion: 'github-models', specFound: false,
    endpoints: { chat: 'POST /inference/chat/completions' },
    models: [], defaultModel: null, vision: agentVision(),
    authConfigured: agentConfigured(), error: null, checkedAt: new Date().toISOString(),
  };
  const m = { id: agentModel(), modelID: agentModel(), providerID: 'github', name: agentModel(), enabled: true, input: agentVision() ? ['text', 'image'] : ['text'], output: ['text'], vision: agentVision() };
  base.defaultModel = m; base.selectedModel = m; base.models = [m];
  if (!agentConfigured()) { base.error = 'GITHUB_TOKEN not configured.'; return base; }
  try {
    await chat([{ role: 'user', content: 'Reply with: ok' }], 30000);
    base.reachable = true;
  } catch (e) { base.error = e.message; }
  return base;
}

export async function agentPing() {
  const data = await askAgentJson(
    'Reply with ONLY this JSON object and nothing else: {"ok":true,"message":"pong"}',
    (d) => (d && d.ok === true ? null : 'expected {"ok":true}'),
    { label: 'ping' });
  return { ok: true, message: data.message || 'pong' };
}
