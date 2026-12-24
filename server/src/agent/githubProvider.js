import { AgentProvider, askJson, extractJson, sanitizeModel } from './provider.js';

/**
 * GitHub Models provider (online edition).
 * - Endpoint: https://models.github.ai/inference/chat/completions (OpenAI-compatible)
 * - Auth: GITHUB_TOKEN env var (GitHub token with models access; classic PAT works
 *   on the free tier). Limited free quota — failures surface as a clear message.
 * - Vision: gpt-4o / gpt-4o-mini accept image_url data URLs; text-only models
 *   reject images, which we detect and report honestly.
 * Implements ONLY promptText/checkConnection/ping — generate/transcribe/grade/
 * analyse come from the shared AgentProvider implementations.
 */
const ENDPOINT = 'https://models.github.ai/inference/chat/completions';
const VISION_MODELS = new Set(['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini']);

export class GitHubProvider extends AgentProvider {
  constructor() {
    super('github');
    this.token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
    this.model = process.env.GITHUB_MODEL || process.env.OPENCODE_MODEL || 'gpt-4o-mini';
    this.timeoutMs = Number(process.env.GITHUB_TIMEOUT_MS || 120000);
  }

  get vision() { return VISION_MODELS.has(this.model); }

  async #chat(messages, timeoutMs) {
    if (!this.token) throw new Error('GITHUB_TOKEN is not configured on the server. Add it in Vercel → Settings → Environment Variables (or use the mock provider).');
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs || this.timeoutMs);
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token}` },
        body: JSON.stringify({ model: this.model, messages, temperature: 0.2 }),
        signal: ctl.signal,
      });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* non-JSON */ }
      if (!res.ok) {
        const msg = json?.error?.message || text.slice(0, 200);
        if (res.status === 401) throw new Error(`GitHub Models rejected the token (401): ${msg}. Check GITHUB_TOKEN.`);
        if (res.status === 429) throw new Error('GitHub Models rate limit / free quota reached (429). Wait a bit and retry, or switch OPENCODE_MODEL/GITHUB_MODEL to another model.');
        throw new Error(`GitHub Models error (${res.status}): ${msg}`);
      }
      return json?.choices?.[0]?.message?.content || '';
    } finally { clearTimeout(timer); }
  }

  async promptText({ text, files = [], timeoutMs }) {
    const content = [{ type: 'text', text }];
    for (const f of files) {
      if (!this.vision) throw new Error(`Model ${this.model} cannot read images. For photo grading use a vision model (e.g. gpt-4o-mini) via GITHUB_MODEL.`);
      content.push({ type: 'image_url', image_url: { url: `data:${f.mime};base64,${f.dataBase64}` } });
    }
    const out = await this.#chat([{ role: 'user', content }], timeoutMs);
    if (!out) throw new Error('GitHub Models returned an empty response.');
    return out;
  }

  async checkConnection() {
    const base = {
      provider: 'github', baseUrl: 'https://models.github.ai', reachable: false,
      apiVersion: 2, serverVersion: 'github-models', specFound: false,
      endpoints: { chat: 'POST /inference/chat/completions' },
      models: [], defaultModel: null, vision: this.vision,
      authConfigured: !!this.token, error: null, checkedAt: new Date().toISOString(),
    };
    if (!this.token) {
      base.error = 'GITHUB_TOKEN not configured. Add it in Vercel Environment Variables.';
      return base;
    }
    try {
      const text = await this.#chat([{ role: 'user', content: 'Reply with: ok' }], 30000);
      base.reachable = true;
      const m = sanitizeModel({ id: this.model, modelID: this.model, providerID: 'github', name: this.model, enabled: true, capabilities: { input: this.vision ? ['text', 'image'] : ['text'], output: ['text'] } });
      base.defaultModel = m; base.selectedModel = m; base.models = [m];
      if (!String(text).trim()) base.error = 'Model responded empty.';
    } catch (e) {
      base.error = e.message;
    }
    return base;
  }

  async ping() {
    const { data } = await askJson(this,
      'Reply with ONLY this JSON object and nothing else: {"ok":true,"message":"pong"}',
      (d) => (d && d.ok === true ? null : 'expected {"ok":true}'),
      { label: 'ping' });
    return { ok: true, message: data.message || 'pong' };
  }
}

export { extractJson };
