import { cfg } from '../config.js';
import { MockProvider } from './mockProvider.js';

/**
 * Provider picker (online edition).
 * - AGENT_PROVIDER env (Vercel/env) wins when called with no override.
 * - Optional Settings override (agentProvider in DB) is read by async routes
 *   via getProviderFor(request?) — kept simple: env first, then DB is NOT read
 *   here because DB access is async in the online edition. Use env to switch,
 *   or call getProvider(name) from handlers that already loaded the setting.
 */
import { GitHubProvider } from './githubProvider.js';
import { OpenCodeProvider } from './opencodeProvider.js';

export function getProvider(name) {
  const n = String(name || cfg.agentProvider || 'github').toLowerCase();
  if (n === 'mock') return new MockProvider();
  if (n === 'opencode') return new OpenCodeProvider();
  return new GitHubProvider();
}
