import { AgentProvider, extractJson, askJson, sanitizeModel } from './provider.js';
import { cfg, resolveBaseUrl, desktopServicePassword } from '../config.js';
import { getSetting } from '../db.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function assistantTextFromMessages(messages) {
  const arr = Array.isArray(messages) ? messages : (messages?.data || []);
  for (let i = arr.length - 1; i >= 0; i--) {
    const m = arr[i];
    const role = m.role || m.type || '';
    if (!/assistant/i.test(String(role)) && m.type !== 'assistant') continue;
    const parts = m.parts || m.content || m.payload?.parts || [];
    const texts = (Array.isArray(parts) ? parts : [])
      .filter((p) => p && (p.type === 'text' || typeof p.text === 'string') && p.type !== 'reasoning')
      .map((p) => p.text || '').filter(Boolean);
    if (texts.length) return texts.join('\n').trim();
    if (typeof m.text === 'string' && m.text.trim()) return m.text.trim();
  }
  return '';
}

/**
 * OpenCode provider.
 * - Discovery reads the INSTALLED server's own spec first:
 *     v2: GET /api/info  +  GET /openapi.json   (the v2 `/doc` route serves the web app)
 *     v1: GET /global/health (JSON)  -> POST /session, POST /session/:id/message
 *   Endpoints are only used if present in the discovered spec (v2) or health (v1).
 * - Only this file talks to OpenCode. The password never leaves the backend.
 */
export class OpenCodeProvider extends AgentProvider {
  constructor() {
    super('opencode');
    this._discovery = null;
    this._discoveryAt = 0;
  }

  get baseUrl() { return resolveBaseUrl().replace(/\/$/, ''); }
  get password() { return desktopServicePassword(); }
  get headers() {
    const h = { 'Content-Type': 'application/json' };
    if (this.password) h.Authorization = 'Basic ' + Buffer.from(`opencode:${this.password}`).toString('base64');
    return h;
  }

  modelRef() {
    let raw = cfg.opencode.model;
    try { raw = getSetting('opencodeModel', '') || raw; } catch { /* db not ready in some probes */ }
    if (!raw) return null;
    const i = raw.indexOf('/');
    if (i <= 0) return null;
    return { providerID: raw.slice(0, i), id: raw.slice(i + 1) };
  }

  async fetchJson(pathname, { method = 'GET', body, timeoutMs = 30000 } = {}) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(this.baseUrl + pathname, {
        method, headers: this.headers, body: body ? JSON.stringify(body) : undefined, signal: ctl.signal,
      });
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* html */ }
      return { status: res.status, ok: res.ok, json, text, contentType: res.headers.get('content-type') || '' };
    } finally { clearTimeout(timer); }
  }

  async discover(force = false) {
    if (!force && this._discovery && Date.now() - this._discoveryAt < 60000) return this._discovery;
    const out = {
      provider: 'opencode', baseUrl: this.baseUrl, reachable: false,
      apiVersion: null, serverVersion: null, specFound: false,
      endpoints: {}, defaultModel: null, models: [], vision: false,
      authConfigured: !!this.password, error: null, checkedAt: new Date().toISOString(),
    };
    try {
      // --- v2 first -------------------------------------------------------
      const info = await this.fetchJson('/api/info');
      if (info.ok && info.json) {
        out.reachable = true; out.apiVersion = 2; out.serverVersion = info.json.version || null;
        const specRes = await this.fetchJson('/openapi.json', { timeoutMs: 30000 });
        if (specRes.ok && specRes.json?.paths) {
          out.specFound = true;
          const has = (p) => p in specRes.json.paths;
          out.endpoints = {
            sessionCreate: has('/api/session') ? 'POST /api/session' : null,
            sessionPrompt: has('/api/session/{sessionID}/prompt') ? 'POST /api/session/{sessionID}/prompt' : null,
            sessionWait: has('/api/experimental/session/{sessionID}/wait') ? 'POST /api/experimental/session/{sessionID}/wait' : null,
            sessionMessages: has('/api/session/{sessionID}/message') ? 'GET /api/session/{sessionID}/message' : null,
            modelList: has('/api/model') ? 'GET /api/model' : null,
            modelDefault: has('/api/model/default') ? 'GET /api/model/default' : null,
            generate: has('/api/session/{sessionID}/generate') ? 'POST /api/session/{sessionID}/generate' : null,
          };
        }
        if (out.endpoints.modelDefault) {
          const dm = await this.fetchJson('/api/model/default');
          out.defaultModel = sanitizeModel(dm.json?.data || null);
        }
        if (out.endpoints.modelList) {
          const ml = await this.fetchJson('/api/model');
          out.models = (ml.json?.data || []).map(sanitizeModel).filter(Boolean);
        }
        const selectedId = this.modelRef()?.id;
        const selected = selectedId ? out.models.find((m) => m.id === selectedId || m.modelID === selectedId) : null;
        out.vision = !!(selected?.vision ?? out.defaultModel?.vision);
        out.selectedModel = selected || out.defaultModel;
      } else {
        // --- v1 fallback (standalone `opencode serve`, per user spec) -----
        const health = await this.fetchJson('/global/health');
        if (health.ok && health.json && !health.contentType.includes('text/html')) {
          out.reachable = true; out.apiVersion = 1; out.serverVersion = health.json.version || null;
          out.endpoints = {
            sessionCreate: 'POST /session', sessionPrompt: 'POST /session/:id/message',
            sessionMessages: 'GET /session/:id/message', modelList: 'GET /provider',
          };
        } else {
          out.error = `No OpenCode API at ${this.baseUrl} (HTTP ${info.status}). Start the desktop app, or run: opencode serve --port 4096`;
        }
      }
    } catch (e) {
      out.error = e.name === 'AbortError' ? `Timed out reaching OpenCode at ${this.baseUrl}` : `Cannot reach OpenCode at ${this.baseUrl}: ${e.message}`;
    }
    this._discovery = out; this._discoveryAt = Date.now();
    return out;
  }

  async checkConnection() { return this.discover(true); }

  async _ensureSession(title) {
    const d = await this.discover();
    if (!d.reachable) throw new Error(d.error || 'OpenCode is not reachable');
    const model = this.modelRef();
    if (d.apiVersion === 2) {
      if (!d.endpoints.sessionCreate) throw new Error('Installed OpenCode spec has no POST /api/session — cannot create a session');
      const body = { title };
      if (model) body.model = model;
      const r = await this.fetchJson('/api/session', { method: 'POST', body });
      const id = r.json?.data?.id || r.json?.id;
      if (!r.ok || !id) throw new Error(`Create session failed (HTTP ${r.status}): ${r.text?.slice(0, 300)}`);
      return id;
    }
    const r = await this.fetchJson('/session', { method: 'POST', body: { title } });
    const id = r.json?.id || r.json?.data?.id;
    if (!r.ok || !id) throw new Error(`Create session failed (HTTP ${r.status}): ${r.text?.slice(0, 300)}`);
    return id;
  }

  /**
   * Send one prompt (text + optional file parts) in a fresh session and wait for the reply.
   * files: [{ dataBase64, mime, name }]  ->  v2 file parts [{ uri: "data:<mime>;base64,..." }]
   */
  async promptText({ text, files = [], title = 'AI Test Maker', timeoutMs: timeoutOverride }) {
    const d = await this.discover();
    const sessionId = await this._ensureSession(title);
    const timeoutMs = timeoutOverride || cfg.opencode.timeoutMs;
    if (d.apiVersion === 2) {
      const fileParts = files.map((f) => ({
        uri: `data:${f.mime};base64,${f.dataBase64}`,
        ...(f.name ? { name: f.name } : {}),
      }));
      const r = await this.fetchJson(`/api/session/${sessionId}/prompt`, { method: 'POST', body: { text, files: fileParts } });
      if (!r.ok) throw new Error(`Prompt failed (HTTP ${r.status}): ${r.text?.slice(0, 300)}`);
      const deadline = Date.now() + timeoutMs;
      let lastText = '';
      while (Date.now() < deadline) {
        // experimental wait (best-effort, short slices) then read messages
        try { await this.fetchJson(`/api/experimental/session/${sessionId}/wait`, { method: 'POST', timeoutMs: 20000 }); } catch { /* poll anyway */ }
        const msgs = await this.fetchJson(`/api/session/${sessionId}/message?limit=20&order=asc`);
        const t = assistantTextFromMessages(msgs.json);
        if (t) {
          const active = await this.fetchJson('/api/session/active').catch(() => null);
          const running = !!active?.json?.data?.[sessionId];
          lastText = t;
          if (!running) return t;
        }
        await sleep(1500);
      }
      if (lastText) return lastText;
      throw new Error(`Timed out waiting for OpenCode reply after ${Math.round(timeoutMs / 1000)}s`);
    }
    // v1: POST /session/:id/message  body { parts:[{type:'text',text}, {type:'file',...}] }
    const parts = [{ type: 'text', text }];
    for (const f of files) parts.push({ type: 'file', mime: f.mime, url: `data:${f.mime};base64,${f.dataBase64}`, filename: f.name || 'image' });
    const model = this.modelRef();
    const body = { parts, ...(model ? { model: { providerID: model.providerID, modelID: model.id } } : {}) };
    const r = await this.fetchJson(`/session/${sessionId}/message`, { method: 'POST', body, timeoutMs });
    if (!r.ok) throw new Error(`Prompt failed (HTTP ${r.status}): ${r.text?.slice(0, 300)}`);
    const t = assistantTextFromMessages(r.json);
    if (t) return t;
    // v1 sometimes returns [] and streams over SSE — poll the message list
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const msgs = await this.fetchJson(`/session/${sessionId}/message`);
      const tt = assistantTextFromMessages(msgs.json);
      if (tt) return tt;
      await sleep(1500);
    }
    throw new Error('Timed out waiting for OpenCode reply');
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
