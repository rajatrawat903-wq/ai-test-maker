import { cfg } from '../config.js';
import { OpenCodeProvider } from './opencodeProvider.js';
import { MockProvider } from './mockProvider.js';
import { getSetting } from '../db.js';

/** The single place that picks a provider. Change AGENT_PROVIDER in .env or Settings. */
export function getProvider() {
  const name = (getSetting('agentProvider', cfg.agentProvider) || cfg.agentProvider).toLowerCase();
  if (name === 'mock') return new MockProvider();
  return new OpenCodeProvider();
}
