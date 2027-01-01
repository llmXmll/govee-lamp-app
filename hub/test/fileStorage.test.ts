/**
 * @jest-environment node
 *
 * The hub's store on disk: data.json written atomically (temp file + rename), a backup at most
 * every 10 minutes when the data changed, the newest 20 kept.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { BACKUP_EVERY_MS, BACKUPS_KEPT, createFileStorage } from '../src/fileStorage';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lamp-hub-store-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const backups = () => (fs.existsSync(path.join(dir, 'backups')) ? fs.readdirSync(path.join(dir, 'backups')).sort() : []);

test('the global constraints values', () => {
  expect(BACKUP_EVERY_MS).toBe(10 * 60 * 1000);
  expect(BACKUPS_KEPT).toBe(20);
});

test('setItem lands in data.json via a temp file; getItem reads it back in a new storage', async () => {
  const s = createFileStorage(dir);
  expect(s.getItem('lamp-studio')).toBeNull();
  s.setItem('lamp-studio', '{"a":1}');
  expect(s.getItem('lamp-studio')).toBe('{"a":1}');
  s.setItem('lamp-studio', '{"a":2}');
  await s.flush();
  expect(fs.readFileSync(path.join(dir, 'data.json'), 'utf8')).toBe('{"a":2}');
  expect(fs.readdirSync(dir).filter((f) => f.includes('.tmp'))).toEqual([]);
  expect(createFileStorage(dir).getItem('lamp-studio')).toBe('{"a":2}');

  s.removeItem('lamp-studio');
  await s.flush();
  expect(fs.existsSync(path.join(dir, 'data.json'))).toBe(false);
});

test('one backup per 10 minutes when the data changed, newest 20 kept', async () => {
  let t = Date.parse('2026-12-03T10:00:00.000Z');
  const s = createFileStorage(dir, { now: () => t });
  s.setItem('lamp-studio', 'v1');
  await s.flush();
  expect(backups()).toEqual(['data-2026-12-03T10-00-00.000Z.json']);

  t += 60_000;
  s.setItem('lamp-studio', 'v2');
  await s.flush();
  expect(backups()).toHaveLength(1); // too soon

  t += BACKUP_EVERY_MS;
  s.setItem('lamp-studio', 'v2');
  await s.flush();
  expect(backups()).toHaveLength(2); // v2 differs from the last backup (v1)
  expect(fs.readFileSync(path.join(dir, 'backups', backups()[1]!), 'utf8')).toBe('v2');

  t += BACKUP_EVERY_MS;
  s.setItem('lamp-studio', 'v2');
  await s.flush();
  expect(backups()).toHaveLength(2); // unchanged since the last backup

  for (let i = 0; i < 25; i++) {
    t += BACKUP_EVERY_MS;
    s.setItem('lamp-studio', `w${i}`);
    await s.flush();
  }
  const kept = backups();
  expect(kept).toHaveLength(20);
  expect(fs.readFileSync(path.join(dir, 'backups', kept[kept.length - 1]!), 'utf8')).toBe('w24');
});
