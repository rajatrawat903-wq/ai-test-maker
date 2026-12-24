/**
 * Online agent — resolution order per request:
 *  0. BYOK: the visitor's own encrypted key (X-Client-Id) — OpenRouter/OpenAI/
 *     Anthropic/Google/Zen/GitHub/custom OpenAI-compatible (chat/completions;
 *     Anthropic uses its Messages API shape via /messages on the same base).
 *  1. OpenCode Zen (OPENCODE_API_KEY): Muse Ember 1.1 via Responses API
 *     (https://opencode.ai/inference/openai/v1/responses). The FREE variant
 *     refuses direct calls (429) — paid Zen key needed ($0.07/1M).
 *  2. GitHub Models fallback (GITHUB_TOKEN, chat/completions).
 * Env: OPENCODE_API_KEY, OPENCODE_MODEL, GITHUB_TOKEN, GITHUB_MODEL,
 *      BYOK_ENCRYPTION_KEY (enables the key vault).
 */
import { getClientKey, PROVIDERS } from './byok.js';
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

/** Resolve the effective backend for one request: BYOK client key > env keys. */
export async function resolveAgent(clientId) {
  if (clientId) {
    const row = await getClientKey(clientId).catch(() => null);
    if (row?.apiKey) {
      const p = PROVIDERS[row.provider] || {};
      return {
        source: 'byok', provider: row.provider, label: p.label || row.provider,
        model: row.model || p.models?.[0] || '', baseUrl: row.base_url,
        apiKey: row.apiKey, vision: !!row.vision,
      };
    }
  }
  if (useZen()) return { source: 'env', provider: 'zen', label: 'OpenCode Zen', model: agentModel(), baseUrl: 'https://opencode.ai/inference/openai/v1', apiKey: zenKey(), vision: agentVision() };
  if (ghToken()) return { source: 'env', provider: 'github', label: 'GitHub Models', model: agentModel(), baseUrl: 'https://models.github.ai/inference', apiKey: ghToken(), vision: agentVision() };
  return { source: 'none', provider: 'none', label: 'Not configured', model: agentModel(), baseUrl: '', apiKey: '', vision: false };
}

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

/** BYOK / generic OpenAI-compatible chat (works for OpenRouter, OpenAI, Google-openai, GitHub, Zen chat, custom). */
async function compatibleChat(agent, contentParts, timeoutMs = 110000) {
  const base = String(agent.baseUrl || '').replace(/\/$/, '');
  const url = /\/chat\/completions$/.test(base) ? base : `${base}/chat/completions`;
  const { res, text, json } = await postJson(url, agent.apiKey, {
    model: agent.model,
    messages: [{ role: 'user', content: contentParts }],
    temperature: 0.2,
  }, timeoutMs);
  if (!res.ok) throw friendlyHttpError(agent.label || 'Provider', res.status, json, text);
  const out = json?.choices?.[0]?.message?.content || '';
  if (!out) throw new Error(`${agent.label || 'Provider'} returned an empty response.`);
  if (typeof out !== 'string') return JSON.stringify(out);
  return out;
}

/** Anthropic Messages API (different request/response shape). */
async function anthropicChat(agent, contentParts, timeoutMs = 110000) {
  const base = String(agent.baseUrl || 'https://api.anthropic.com/v1').replace(/\/$/, '');
  const url = /\/messages$/.test(base) ? base : `${base}/messages`;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res, text, json = null;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': agent.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: agent.model || 'claude-sonnet-4-5',
        max_tokens: 8192,
        messages: [{
          role: 'user',
          content: contentParts.map((p) => p.type === 'text'
            ? { type: 'text', text: p.text }
            : { type: 'image', source: { type: 'base64', media_type: (String(p.image_url.url).match(/^data:([^;]+);/) || [])[1] || 'image/jpeg', data: String(p.image_url.url).split(',')[1] || '' } }),
        }],
      }),
      signal: ctl.signal,
    });
    text = await res.text();
    try { json = JSON.parse(text); } catch { /* non-JSON */ }
  } finally { clearTimeout(timer); }
  if (!res.ok) throw friendlyHttpError('Anthropic', res.status, json, text);
  const out = (json?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n').trim();
  if (!out) throw new Error('Anthropic returned an empty response.');
  return out;
}

/** Zen via Responses API. Maps our text+image content to input_text/input_image. */
async function zenChat(contentParts, timeoutMs = 110000, apiKey = zenKey(), model = agentModel()) {
  const input = contentParts.map((p) => p.type === 'text'
    ? { type: 'input_text', text: p.text }
    : { type: 'input_image', image_url: p.image_url.url });
  const { res, text, json } = await postJson(ZEN_RESPONSES, apiKey, { model, input }, timeoutMs);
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

async function chat(contentParts, timeoutMs, agent) {
  const a = agent || (await resolveAgent(null));
  if (a.source === 'none') throw new Error('No AI key configured. Add your own key in Settings → "Your AI key" (BYOK), or set OPENCODE_API_KEY / GITHUB_TOKEN in Vercel env.');
  if (a.source === 'byok') {
    if (a.provider === 'anthropic') return anthropicChat(a, contentParts, timeoutMs);
    if (a.provider === 'zen') return zenChat(contentParts, timeoutMs, a.apiKey, a.model);
    return compatibleChat(a, contentParts, timeoutMs);
  }
  if (useZen()) return zenChat(contentParts, timeoutMs);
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
export async function askAgentJson(prompt, validate, { files = [], label = 'agent call', clientId = null } = {}) {
  const agent = await resolveAgent(clientId);
  const content = [{ type: 'text', text: prompt }];
  for (const f of files) {
    if (!agent.vision) throw new Error(`Model ${agent.model || '(none)'} cannot read images. Pick a vision model (Muse Ember 1.1 / GPT-4o-mini) for photo grading, or add your key in Settings.`);
    content.push({ type: 'image_url', image_url: { url: `data:${f.mime};base64,${f.dataBase64}` } });
  }
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const attemptContent = attempt === 1
      ? content
      : [...content, { type: 'text', text: `\nIMPORTANT: Your previous reply was not valid JSON (${lastErr}). Reply with ONLY a valid JSON object, no markdown, no extra text.` }];
    const text = await chat(attemptContent, undefined, agent);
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

export async function agentPing(clientId = null) {
  const data = await askAgentJson(
    'Reply with ONLY this JSON object and nothing else: {"ok":true,"message":"pong"}',
    (d) => (d && d.ok === true ? null : 'expected {"ok":true}'),
    { label: 'ping', clientId });
  return { ok: true, message: data.message || 'pong' };
}
