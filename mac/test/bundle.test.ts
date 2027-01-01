/**
 * What the cloud can check of the Mac app without a Mac: the scripts parse, the plist carries the
 * keys the app relies on, and the files the build copies exist. The real build runs on the Mac.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MAC = path.join(__dirname, '..');
const ROOT = path.join(MAC, '..');
const read = (p: string) => fs.readFileSync(path.join(MAC, p), 'utf8');

test.each(['build.sh', 'install.sh', 'smooth-wifi.sh'])('%s parses', (script) => {
  const r = spawnSync('bash', ['-n', path.join(MAC, script)], { encoding: 'utf8' });
  expect(r.stderr).toBe('');
  expect(r.status).toBe(0);
});

test('Info.plist names the bundle, the Local Network reason and local networking', () => {
  const plist = read('Info.plist');
  for (const key of [
    'CFBundleIdentifier',
    'CFBundleExecutable',
    'CFBundleIconFile',
    'LSMinimumSystemVersion',
    'NSLocalNetworkUsageDescription',
    'NSAllowsLocalNetworking',
    'NSPrincipalClass',
  ]) {
    expect(plist).toContain(`<key>${key}</key>`);
  }
  expect(plist).toContain('<string>com.llmxmll.lampstudio.mac</string>');
  expect(plist).toContain('<string>Lamp Studio</string>');
  expect(plist).toContain('__VERSION__');
  expect(plist).toContain('__BUILD__');
});

test('the pinned Node is a release version the hub accepts', () => {
  const version = read('node-version').trim();
  expect(version).toMatch(/^v\d+\.\d+\.\d+$/);
  expect(Number(version.slice(1).split('.')[0])).toBeGreaterThanOrEqual(20);
});

test('build.sh copies files that exist and signs ad-hoc', () => {
  const build = read('build.sh');
  for (const file of ['assets/icon.png', 'mac/Sources/main.swift', 'mac/Info.plist', 'mac/smooth-wifi.sh', 'mac/node-version']) {
    expect(build).toContain(file);
    expect(fs.existsSync(path.join(ROOT, file))).toBe(true);
  }
  expect(build).toContain('codesign --force --deep --sign -');
  expect(build).toContain('shasum -a 256 -c');
  expect(build).not.toContain('PLACEHOLDER');
});

test('the Swift shell talks to the hub where the hub listens', () => {
  const swift = read('Sources/main.swift');
  expect(swift).toContain('let hubPort = 8080');
  expect(swift).toContain('"lamp-hub.mjs"');
  expect(swift).toContain('"smooth-wifi.sh"');
  expect(swift).toContain('Pairing code: ');
  expect(swift).toContain('Lamp hub running.');
});
