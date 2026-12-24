import { config as loadEnv } from 'dotenv';
import { existsSync, readFileSync, readdirSync } from 'fs';
import { execFileSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');

loadEnv({ path: path.join(root, '.env') });
loadEnv({ path: path.join(here, '..', '.env') });

export const cfg = {
  root,
  port: Number(process.env.PORT || 8787),
  agentProvider: (process.env.AGENT_PROVIDER || 'opencode').toLowerCase(),
  opencode: {
    baseUrlConfigured: process.env.OPENCODE_BASE_URL || '',
    password: process.env.OPENCODE_SERVER_PASSWORD || '',
    cliPath: process.env.OPENCODE_CLI_PATH || '',
    model: process.env.OPENCODE_MODEL || '', // "providerID/modelID"
    timeoutMs: Number(process.env.OPENCODE_TIMEOUT_MS || 180000),
  },
};

function findCli() {
  if (cfg.opencode.cliPath && existsSync(cfg.opencode.cliPath)) return cfg.opencode.cliPath;
  const bases = [
    process.env.APPDATA && path.join(process.env.APPDATA, 'ai.opencode.desktop', 'cli'),
    process.env.APPDATA && path.join(process.env.APPDATA, 'rune-opencode.stable', 'cli'),
    process.env.USERPROFILE && path.join(process.env.USERPROFILE, '.cache', 'opencode'),
  ].filter(Boolean);
  for (const base of bases) {
    if (!existsSync(base)) continue;
    const direct = path.join(base, 'opencode-cli.exe');
    if (existsSync(direct)) return direct;
    try {
      for (const entry of readdirSync(base)) {
        for (const cand of [
          path.join(base, entry, 'opencode-cli.exe'),
          path.join(base, entry, 'x64', 'opencode-cli.exe'),
        ]) {
          if (existsSync(cand)) return cand;
        }
      }
    } catch { /* next candidate */ }
  }
  return '';
}

/** Ask the local OpenCode service where it listens. Returns '' if unavailable. */
export function discoverServiceUrl() {
  const cli = findCli();
  if (!cli) return '';
  try {
    const out = execFileSync(cli, ['service', 'status'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
    const m = out.match(/https?:\/\/[^\s"']+/i);
    return m ? m[0].replace(/\/$/, '') : '';
  } catch {
    return '';
  }
}

/** Desktop service password (backend only). Never sent to the browser. */
export function desktopServicePassword() {
  if (cfg.opencode.password) return cfg.opencode.password;
  const p = path.join(process.env.USERPROFILE || '', '.config', 'opencode', 'service.json');
  try {
    return JSON.parse(readFileSync(p, 'utf8')).password || '';
  } catch {
    return '';
  }
}

export function resolveBaseUrl() {
  if (cfg.opencode.baseUrlConfigured) return cfg.opencode.baseUrlConfigured.replace(/\/$/, '');
  return discoverServiceUrl() || 'http://127.0.0.1:4096';
}
