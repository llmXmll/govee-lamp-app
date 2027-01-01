/**
 * The hub's store on disk: a zustand `StateStorage` over the data dir (default ~/.lamp-studio/).
 *
 * - The store's persist key "lamp-studio" lives in `data.json` (shared AppData); any other key in
 *   `<key>.json`. Files are read once, synchronously, so the store hydrates at creation.
 * - Writes leave in the background, the latest value per key, each atomically: a temp file in the
 *   same dir, then a rename over the old file. `flush()` waits for every write so far.
 * - Backups (Global Constraints): `backups/data-<ISO>.json`, one at most every 10 minutes and only
 *   when the data changed since the last one; the newest 20 are kept. The ISO time has `-` for `:`
 *   so the name is safe in every file system.
 * - A failed write is logged and the hub keeps running; the next write tries again.
 */
import fs from 'node:fs';
import path from 'node:path';

import type { StateStorage } from 'zustand/middleware';

export const BACKUP_EVERY_MS = 10 * 60 * 1000;
export const BACKUPS_KEPT = 20;

const DATA_KEY = 'lamp-studio';
const DATA_FILE = 'data.json';
const BACKUP_DIR = 'backups';
const BACKUP_NAME = /^data-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2}(?:\.\d+)?Z)\.json$/;

export type FileStorage = StateStorage & {
  getItem(name: string): string | null;
  setItem(name: string, value: string): void;
  removeItem(name: string): void;
  /** Resolves once every write and removal made so far is on disk (or failed and was logged). */
  flush(): Promise<void>;
};

const fileFor = (name: string) => (name === DATA_KEY ? DATA_FILE : `${name.replace(/[^\w.-]/g, '_')}.json`);

const backupName = (t: number) => `data-${new Date(t).toISOString().replace(/:/g, '-')}.json`;

/** When a backup file was written, from its name; null for another file. */
function backupTime(file: string): number | null {
  const m = BACKUP_NAME.exec(file);
  if (!m) return null;
  const t = Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}`);
  return Number.isFinite(t) ? t : null;
}

export function createFileStorage(dir: string, o: { now?: () => number } = {}): FileStorage {
  const now = o.now ?? Date.now;
  const backupDir = path.join(dir, BACKUP_DIR);
  fs.mkdirSync(dir, { recursive: true });

  /** What each key holds as far as callers know (null: removed); disk catches up in the background. */
  const values = new Map<string, string | null>();
  /** Keys whose value still has to reach the disk. */
  const dirty = new Set<string>();
  let writing: Promise<void> = Promise.resolve();
  let scheduled = false;

  const existingBackups = () => (fs.existsSync(backupDir) ? fs.readdirSync(backupDir).filter((f) => backupTime(f) !== null).sort() : []);
  const newest = existingBackups().at(-1);
  let lastBackupAt: number | null = newest ? backupTime(newest) : null;
  let lastBackupValue: string | null = newest ? fs.readFileSync(path.join(backupDir, newest), 'utf8') : null;

  function read(name: string): string | null {
    if (!values.has(name)) {
      const file = path.join(dir, fileFor(name));
      values.set(name, fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
    }
    return values.get(name) ?? null;
  }

  async function writeAtomic(file: string, value: string): Promise<void> {
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.promises.writeFile(tmp, value, 'utf8');
    await fs.promises.rename(tmp, file);
  }

  async function backup(value: string): Promise<void> {
    const t = now();
    if (value === lastBackupValue) return;
    if (lastBackupAt !== null && t - lastBackupAt < BACKUP_EVERY_MS) return;
    await fs.promises.mkdir(backupDir, { recursive: true });
    await writeAtomic(path.join(backupDir, backupName(t)), value);
    lastBackupAt = t;
    lastBackupValue = value;
    const all = existingBackups();
    for (const old of all.slice(0, Math.max(0, all.length - BACKUPS_KEPT))) await fs.promises.rm(path.join(backupDir, old), { force: true });
  }

  async function drain(): Promise<void> {
    scheduled = false;
    for (const name of [...dirty]) {
      dirty.delete(name);
      const value = values.get(name) ?? null;
      const file = path.join(dir, fileFor(name));
      try {
        if (value === null) await fs.promises.rm(file, { force: true });
        else {
          await writeAtomic(file, value);
          if (name === DATA_KEY) await backup(value);
        }
      } catch (e) {
        console.error(`Lamp Studio hub: could not save ${file} (${e instanceof Error ? e.message : String(e)})`);
      }
    }
  }

  function schedule(name: string) {
    dirty.add(name);
    if (scheduled) return;
    scheduled = true;
    writing = writing.then(drain);
  }

  return {
    getItem: read,
    setItem(name, value) {
      values.set(name, value);
      schedule(name);
    },
    removeItem(name) {
      values.set(name, null);
      schedule(name);
    },
    flush: () => writing,
  };
}
