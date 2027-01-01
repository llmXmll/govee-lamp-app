/**
 * @jest-environment node
 *
 * The Mac package's one file: `node hub/build.mjs` bundles the hub, and nothing in it may reach
 * React Native, Expo or AsyncStorage (they are not there on the Mac).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

jest.setTimeout(60_000);

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'hub', 'dist', 'lamp-hub.mjs');

test('the hub bundles into one file without React Native, Expo or AsyncStorage', () => {
  execFileSync(process.execPath, [path.join(ROOT, 'hub', 'build.mjs')], { cwd: ROOT, stdio: 'pipe' });
  expect(fs.existsSync(OUT)).toBe(true);
  const code = fs.readFileSync(OUT, 'utf8');
  // No import or require of them, and no module of theirs bundled in (esbuild marks each with `// node_modules/<path>`).
  const imports = code.match(/(?:\bfrom\s*|\brequire\(\s*|\bimport\(\s*)["'](?:react-native|expo|expo-[\w-]+|@react-native-async-storage\/[\w-]+)(?:\/[^"']*)?["']/g);
  expect(imports).toBeNull();
  expect(code.match(/^\/\/ node_modules\/(?:react-native|expo|@react-native-async-storage)\b.*$/gm)).toBeNull();
  expect(code).not.toContain('AsyncStorage');
  expect(code).toContain('Lamp hub running.');
});
