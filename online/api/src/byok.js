import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto';
import { db } from './db.js';

/**
 * BYOK (Bring Your Own Key) vault.
 * Visitors can paste their own model API key (OpenRouter / OpenAI / Anthropic /
 * Google / Zen / GitHub / custom OpenAI-compatible). Keys are:
 *  - AES-256-GCM encrypted at rest with BYOK_ENCRYPTION_KEY (server env)
 *  - scoped to a random client id stored in the browser (localStorage `tm_client_id`)
 *  - NEVER returned to the browser, NEVER logged
 *  - used only for that client's agent calls; deleted instantly on request
 * Without BYOK_ENCRYPTION_KEY set, BYOK is disabled and the server falls back
 * to its own env keys (OPENCODE_API_KEY / GITHUB_TOKEN) for everyone.
 */
const ENC_KEY_RAW = process.env.BYOK_ENCRYPTION_KEY || '';

function encKey() {
  if (!ENC_KEY_RAW) return null;
  // Accept hex (64 chars) or any passphrase (scrypt-derived)
  if (/^[0-9a-fA-F]{64}$/.test(ENC_KEY_RAW)) return Buffer.from(ENC_KEY_RAW, 'hex');
  return scryptSync(ENC_KEY_RAW, 'ai-test-maker-byok-v1', 32);
}

export const byokEnabled = () => !!encKey();

export function encryptSecret(plain) {
  const key = encKey();
  if (!key) throw new Error('BYOK is not enabled on this server (BYOK_ENCRYPTION_KEY missing).');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

export function decryptSecret(stored) {
  const key = encKey();
  if (!key || !stored) return null;
  try {
    const [, ivB64, tagB64, dataB64] = String(stored).split(':');
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
  } catch { return null; }
}

export const PROVIDERS = {
  openrouter: {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: ['meta/muse-ember-1.1:free', 'meta/muse-ember-1.1', 'openai/gpt-4o-mini', 'anthropic/claude-sonnet-4.5', 'google/gemini-2.5-flash'],
    visionModels: new Set(['meta/muse-ember-1.1:free', 'meta/muse-ember-1.1', 'openai/gpt-4o-mini']),
    keyHint: 'sk-or-…',
    signup: 'https://openrouter.ai/keys',
  },
  zen: {
    label: 'OpenCode Zen (Muse Ember)',
    baseUrl: 'https://opencode.ai/inference/openai/v1',
    models: ['muse-ember-1.1'],
    visionModels: new Set(['muse-ember-1.1']),
    keyHint: 'sk-…',
    signup: 'https://opencode.ai/console/models',
  },
  openai: {
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini'],
    visionModels: new Set(['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini']),
    keyHint: 'sk-…',
    signup: 'https://platform.openai.com/api-keys',
  },
  anthropic: {
    label: 'Anthropic (Claude)',
    baseUrl: 'https://api.anthropic.com/v1',
    models: ['claude-sonnet-4-5', 'claude-haiku-4-5'],
    visionModels: new Set(['claude-sonnet-4-5', 'claude-haiku-4-5']),
    keyHint: 'sk-ant-…',
    signup: 'https://console.anthropic.com/settings/keys',
  },
  google: {
    label: 'Google AI Studio (Gemini)',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    visionModels: new Set(['gemini-2.5-flash', 'gemini-2.5-pro']),
    keyHint: 'AIza…',
    signup: 'https://aistudio.google.com/apikey',
  },
  github: {
    label: 'GitHub Models',
    baseUrl: 'https://models.github.ai/inference',
    models: ['gpt-4o-mini', 'gpt-4o'],
    visionModels: new Set(['gpt-4o-mini', 'gpt-4o']),
    keyHint: 'ghp_… / github_pat_…',
    signup: 'https://github.com/settings/tokens',
  },
  custom: {
    label: 'Custom OpenAI-compatible',
    baseUrl: '',
    models: [],
    visionModels: new Set(),
    keyHint: 'your key',
    signup: '',
  },
};

export async function saveClientKey(clientId, { provider, model, baseUrl, apiKey }) {
  if (!byokEnabled()) throw new Error('BYOK is not enabled on this server yet (owner must set BYOK_ENCRYPTION_KEY).');
  if (!clientId || clientId.length < 8) throw new Error('Invalid client id.');
  const p = PROVIDERS[provider];
  if (!p) throw new Error(`Unknown provider "${provider}".`);
  const url = (baseUrl || p.baseUrl || '').replace(/\/$/, '');
  if (!url) throw new Error('No base URL for this provider — enter a custom base URL.');
  if (!apiKey || String(apiKey).trim().length < 8) throw new Error('API key looks too short.');
  const enc = encryptSecret(String(apiKey).trim());
  await db.prepare(
    `INSERT INTO client_keys(client_id,provider,model,base_url,api_key_enc,vision,updated_at)
     VALUES(?,?,?,?,?,?,datetime('now'))
     ON CONFLICT(client_id) DO UPDATE SET provider=excluded.provider, model=excluded.model,
       base_url=excluded.base_url, api_key_enc=excluded.api_key_enc, vision=excluded.vision, updated_at=datetime('now')`)
    .run(clientId, provider, model || null, url, enc, model && p.visionModels.has(model) ? 1 : 0);
  return publicKeyMeta(await getClientKey(clientId));
}

export async function getClientKey(clientId) {
  if (!clientId) return null;
  const row = await db.prepare('SELECT * FROM client_keys WHERE client_id=?').get(clientId);
  if (!row) return null;
  return { ...row, apiKey: decryptSecret(row.api_key_enc) };
}

export async function deleteClientKey(clientId) {
  if (!clientId) return false;
  const r = await db.prepare('DELETE FROM client_keys WHERE client_id=?').run(clientId);
  return r.changes > 0;
}

export function publicKeyMeta(row) {
  if (!row) return null;
  return {
    configured: true, provider: row.provider, model: row.model,
    baseUrl: row.base_url, vision: !!row.vision, updatedAt: row.updated_at,
  };
}
