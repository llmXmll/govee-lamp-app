/**
 * @jest-environment node
 *
 * The hub's secrets file and its pairing tokens file: JSON in the data dir, mode 0600, read back
 * after a restart.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createSecretsFile, filePairTokens, PAIR_TOKENS_FILE, SECRETS_FILE } from '../src/secrets';

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lamp-hub-secrets-'));
  dirs.push(d);
  return d;
};
const mode = (file: string) => fs.statSync(file).mode & 0o777;

afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

test('secrets: set, has, get, survive a restart, mode 0600', () => {
  const dir = path.join(tmp(), 'nested');
  const secrets = createSecretsFile(dir);
  expect(secrets.has('goveeApiKey')).toBe(false);
  expect(secrets.get('goveeApiKey')).toBeNull();

  secrets.set('goveeApiKey', '  gv-123  ');
  expect(secrets.has('goveeApiKey')).toBe(true);
  expect(secrets.get('goveeApiKey')).toBe('gv-123');
  expect(mode(path.join(dir, SECRETS_FILE))).toBe(0o600);

  const again = createSecretsFile(dir);
  expect(again.get('goveeApiKey')).toBe('gv-123');
  expect(again.has('githubToken')).toBe(false);

  again.set('goveeApiKey', null);
  expect(again.has('goveeApiKey')).toBe(false);
  again.set('githubToken', '   ');
  expect(again.has('githubToken')).toBe(false);
  expect(createSecretsFile(dir).has('goveeApiKey')).toBe(false);
});

test('secrets: a file that is not JSON reads as empty; unknown names are refused', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, SECRETS_FILE), 'not json', { mode: 0o644 });
  const secrets = createSecretsFile(dir);
  expect(secrets.has('goveeApiKey')).toBe(false);
  expect(() => secrets.set('password' as never, 'x')).toThrow();
  secrets.set('goveeApiKey', 'g');
  expect(mode(path.join(dir, SECRETS_FILE))).toBe(0o600);
});

test('pairing tokens persist across a restart, mode 0600', () => {
  const dir = tmp();
  const tokens = filePairTokens(dir);
  expect(tokens.has('abc')).toBe(false);
  tokens.add('abc');
  expect(tokens.has('abc')).toBe(true);
  expect(mode(path.join(dir, PAIR_TOKENS_FILE))).toBe(0o600);
  const again = filePairTokens(dir);
  expect(again.has('abc')).toBe(true);
  expect(again.has('other')).toBe(false);
});
