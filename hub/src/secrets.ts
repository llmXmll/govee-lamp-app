/**
 * The hub's two private files in the data dir, both JSON with mode 0600 (only Apurv's user reads
 * them):
 * - `secrets.json`: the owner's API keys (the app's SecretName list). Values never leave the hub:
 *   clients can only ask whether one is set. Never logged.
 * - `pair-tokens.json`: the tokens hub.pair handed out, so a paired phone stays owner across hub
 *   restarts.
 * Each file is read once and kept in memory; every change rewrites it atomically (temp file, rename).
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type { SecretName } from '../../src/lib/store/secrets';
import type { PairTokens } from './dispatch';

export const SECRETS_FILE = 'secrets.json';
export const PAIR_TOKENS_FILE = 'pair-tokens.json';

export const SECRET_NAMES = ['anthropicApiKey', 'goveeApiKey', 'githubToken'] as const satisfies readonly SecretName[];
// Fails the typecheck when the app adds a SecretName this list misses.
const _allNames: Record<SecretName, true> = { anthropicApiKey: true, goveeApiKey: true, githubToken: true };
void _allNames;

export const isSecretName = (name: string): name is SecretName => (SECRET_NAMES as readonly string[]).includes(name);

export interface SecretsFile {
  get(name: SecretName): string | null;
  /** null or a blank value deletes it. */
  set(name: SecretName, value: string | null): void;
  has(name: SecretName): boolean;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null; // missing or unreadable: start empty
  }
}

/** Writes `value` as JSON with mode 0600 via a temp file and a rename. */
function writePrivateJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(tmp, 0o600); // a umask cannot loosen it, an old file's mode does not carry over
  fs.renameSync(tmp, file);
}

export function createSecretsFile(dir: string): SecretsFile {
  const file = path.join(dir, SECRETS_FILE);
  const raw = readJson(file);
  const values = new Map<SecretName, string>();
  if (typeof raw === 'object' && raw !== null) {
    for (const [k, v] of Object.entries(raw)) if (isSecretName(k) && typeof v === 'string' && v.trim()) values.set(k, v.trim());
  }
  return {
    get: (name) => values.get(name) ?? null,
    has: (name) => values.has(name),
    set(name, value) {
      if (!isSecretName(name)) throw new Error('The hub does not keep that key.');
      const clean = value?.trim() ?? '';
      if (clean) values.set(name, clean);
      else values.delete(name);
      writePrivateJson(file, Object.fromEntries(values));
    },
  };
}

export function filePairTokens(dir: string): PairTokens {
  const file = path.join(dir, PAIR_TOKENS_FILE);
  const raw = readJson(file);
  const tokens = new Set<string>(Array.isArray(raw) ? raw.filter((t): t is string => typeof t === 'string' && t !== '') : []);
  return {
    has: (token) => tokens.has(token),
    add(token) {
      tokens.add(token);
      writePrivateJson(file, [...tokens]);
    },
  };
}
