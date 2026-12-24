/**
 * Online agent — two interchangeable backends, same strict-JSON contract:
 *  1. OpenCode Zen (PREFERRED when OPENCODE_API_KEY is set):
 *     Muse Ember 1.1 via the OpenAI Responses API.
 *     Endpoint: https://opencode.ai/inference/openai/v1/responses
 *     Key:      https://opencode.ai/console/models (pay-as-you-go; Ember 1.1
 *               is $0.07/1M input — pennies per school test). The FREE
 *               "muse-ember-1.1-free" variant intentionally refuses direct
 *               gateway calls (429 FreeUsageLimitError) — it only works
 *               inside the OpenCode desktop app (local edition).
 *  2. GitHub Models fallback (GITHUB_TOKEN, chat/completions).
 * Env: OPENCODE_API_KEY, OPENCODE_MODEL (default muse-ember-1.1),
 *      GITHUB_TOKEN, GITHUB_MODEL (default gpt-4o-mini).
 */
const ZEN_RESPONSES = 'https://opencode.ai/inference/openai/v1/responses';
const GH_CHAT = 'https://models.github.ai/inference/chat/completions';
const VISION = new Set(['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini', 'muse-ember-1.1', 'muse-ember-1.1-free']);

const zenKey = () => process.env.OPENCODE_API_KEY || process.env.OPENCODE_ZEN_KEY || '';
const ghToken = () => process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
export const useZen = () => !!zenKey();
export const agentModel = () => useZen()
  ? (process.env.OPENCODE_MODEL || 'muse-ember-1.1')
  : (process.env.GITHUB_MODEL || 'gpt-4o-mini');
export const agentVision = () => VISION.has(agentModel());
export const agentConfigured = () => !!zenKey() || !!ghToken();
export const agentProviderName = () => (useZen() ? 'opencode-zen' : 'github');

async function postJson(url, token, body, timeoutMs) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON */ }
    return { res, text, json };
  } finally { clearTimeout(timer); }
}

function friendlyHttpError(label, status, json, text) {
  const msg = json?.error?.message || json?.message || text.slice(0, 200);
  if (status === 429 && /FreeUsageLimit|free.*limit/i.test(msg)) {
    return new Error('OpenCode free tier limit reached for direct API calls (free models only work inside the OpenCode app). Add a Zen API key (OPENCODE_API_KEY) for Muse Ember 1.1 — it costs pennies per test — or use the local edition.');
  }
  if (status === 401) return new Error(`${label} rejected the API key (401): ${msg}`);
  if (status === 429) return new Error(`${label} rate limit reached (429). Wait and retry, or switch model.`);
  return new Error(`${label} error (${status}): ${msg}`);
}

/** Zen via Responses API. Maps our text+image content to input_text/input_image. */
async function zenChat(contentParts, timeoutMs = 110000) {
  const input = contentParts.map((p) => p.type === 'text'
    ? { type: 'input_text', text: p.text }
    : { type: 'input_image', image_url: p.image_url.url });
  const { res, text, json } = await postJson(ZEN_RESPONSES, zenKey(), { model: agentModel(), input }, timeoutMs);
  if (!res.ok) throw friendlyHttpError('OpenCode Zen', res.status, json, text);
  // Responses API shapes: output_text shortcut, or output[].content[].text
  if (typeof json?.output_text === 'string' && json.output_text.trim()) return json.output_text;
  const parts = [];
  for (const item of json?.output || []) {
    for (const c of item?.content || []) {
      if ((c.type === 'output_text' || c.type === 'text') && c.text) parts.push(c.text);
    }
  }
  const out = parts.join('\n').trim();
  if (!out) throw new Error('OpenCode Zen returned an empty response.');
  return out;
}

async function ghChat(contentParts, timeoutMs = 110000) {
  const { res, text, json } = await postJson(GH_CHAT, ghToken(), {
    model: agentModel(),
    messages: [{ role: 'user', content: contentParts }],
    temperature: 0.2,
  }, timeoutMs);
  if (!res.ok) throw friendlyHttpError('GitHub Models', res.status, json, text);
  const out = json?.choices?.[0]?.message?.content || '';
  if (!out) throw new Error('GitHub Models returned an empty response.');
  return out;
}

async function chat(contentParts, timeoutMs) {
  if (useZen()) return zenChat(contentParts, timeoutMs);
  if (!ghToken()) throw new Error('No AI key configured. Set OPENCODE_API_KEY (Zen, for Muse Ember) or GITHUB_TOKEN in Vercel → Settings → Environment Variables.');
  return ghChat(contentParts, timeoutMs);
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
    if (!agentVision()) throw new Error(`Model ${agentModel()} cannot read images. Use a vision model (Muse Ember 1.1 / gpt-4o-mini) for photo grading.`);
    content.push({ type: 'image_url', image_url: { url: `data:${f.mime};base64,${f.dataBase64}` } });
  }
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const attemptContent = attempt === 1
      ? content
      : [...content, { type: 'text', text: `\nIMPORTANT: Your previous reply was not valid JSON (${lastErr}). Reply with ONLY a valid JSON object, no markdown, no extra text.` }];
    const text = await chat(attemptContent);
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
  const zen = useZen();
  const base = {
    provider: agentProviderName(),
    baseUrl: zen ? 'https://opencode.ai/inference/openai/v1' : 'https://models.github.ai',
    reachable: false, apiVersion: 2,
    serverVersion: zen ? 'opencode-zen' : 'github-models',
    specFound: false,
    endpoints: { chat: zen ? 'POST /inference/openai/v1/responses' : 'POST /inference/chat/completions' },
    models: [], defaultModel: null, vision: agentVision(),
    authConfigured: agentConfigured(), error: null, checkedAt: new Date().toISOString(),
  };
  const m = {
    id: agentModel(), modelID: agentModel(),
    providerID: zen ? 'opencode' : 'github',
    name: agentModel(), enabled: true,
    input: agentVision() ? ['text', 'image'] : ['text'], output: ['text'], vision: agentVision(),
  };
  base.defaultModel = m; base.selectedModel = m; base.models = [m];
  if (!agentConfigured()) {
    base.error = 'No AI key configured (set OPENCODE_API_KEY for Muse Ember, or GITHUB_TOKEN).';
    return base;
  }
  try {
    await chat([{ type: 'text', text: 'Reply with: ok' }], 30000);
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
