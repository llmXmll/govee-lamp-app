/**
 * The hub on Apurv's Mac: `node lamp-hub.mjs` (the Start Lamp Hub.command double-click runs it).
 *
 * Flags: --port 8080, --lamp-ip 192.168.1.66, --data-dir ~/.lamp-studio, --web <folder of this
 * file>/web (else ./dist-web when run from the repo). It starts the lamp core on the data dir, the
 * web server with the secrets file, the saved pairing tokens and the AI, then prints the link, a QR
 * code of it and the pairing code. On macOS `caffeinate -i -w <pid>` keeps the Mac awake while the
 * hub runs. Ctrl+C, closing the window or a kill stops the hub (one disarm when it armed the lamp),
 * writes the data and exits (lifecycle.ts).
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import qrcode from 'qrcode-generator';

import { buildSnapshotFrom } from '../../src/lib/ai/snapshotCore';
import { HUB_PORT } from '../../src/lib/hub/protocol';
import { isUnicastTarget } from '../../src/lib/ip';
import { createAiHandler } from './ai';
import { createFileStorage } from './fileStorage';
import { createHubLamp } from './lampCore';
import { createStop, LIFECYCLE_COPY, nodeTooOld, onStopSignals } from './lifecycle';
import { interfaceAddresses } from './owner';
import { createSecretsFile, filePairTokens } from './secrets';
import { startHubServer } from './server';
import { parseTestPorts, TEST_PORTS_ENV } from './testPorts';
import { createNodeUdpSocket } from './udpNode';

const DEFAULT_LAMP_IP = '192.168.1.66';
const DEFAULT_DATA_DIR = '~/.lamp-studio';

const expandHome = (p: string) => (p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p);

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** The built web app: --web, else `web/` next to this bundle, else ./dist-web (running from the repo). */
function findWebDir(flag: string | undefined): string | null {
  if (flag) return path.resolve(expandHome(flag));
  const here = path.dirname(fileURLToPath(import.meta.url));
  for (const dir of [path.join(here, 'web'), path.resolve('dist-web')]) {
    if (fs.existsSync(path.join(dir, 'index.html'))) return dir;
  }
  return null;
}

/** The Mac's Wi-Fi address: the first IPv4 that is not loopback (en0 first). */
function lanAddress(): string | null {
  const nets = os.networkInterfaces();
  const names = Object.keys(nets).sort((a, b) => (a === 'en0' ? -1 : b === 'en0' ? 1 : 0));
  for (const name of names) {
    for (const n of nets[name] ?? []) if (n.family === 'IPv4' && !n.internal) return n.address;
  }
  return null;
}

/** The Mac's Bonjour name (what `<name>.local` answers to): scutil's LocalHostName on macOS, else the host name. */
function localHostName(): string {
  if (process.platform === 'darwin') {
    try {
      const name = execFileSync('scutil', ['--get', 'LocalHostName'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (name) return name;
    } catch {
      // not set: fall back to the host name
    }
  }
  return os.hostname().replace(/\.local\.?$/i, '').split('.')[0] || 'mac';
}

async function main() {
  if (nodeTooOld(process.versions.node)) fail(LIFECYCLE_COPY.oldNode);
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: String(HUB_PORT) },
      'lamp-ip': { type: 'string', default: DEFAULT_LAMP_IP },
      'data-dir': { type: 'string', default: DEFAULT_DATA_DIR },
      web: { type: 'string' },
    },
  });
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) fail(`--port must be a number from 1 to 65535, not "${values.port}".`);
  const lampIp = values['lamp-ip'].trim();
  if (!isUnicastTarget(lampIp)) fail(`--lamp-ip must be the lamp's address, like ${DEFAULT_LAMP_IP}, not "${lampIp}".`);
  const dataDir = path.resolve(expandHome(values['data-dir']));
  const webDir = findWebDir(values.web);
  // TEST ONLY (e2e/hub.e2e.mjs): a fake lamp's ports. Unset on the Mac: the lamp's real ports.
  const testPorts = parseTestPorts(process.env[TEST_PORTS_ENV]);
  if (testPorts instanceof Error) fail(testPorts.message);

  const storage = createFileStorage(dataDir);
  const hub = createHubLamp({
    lampIp,
    socket: createNodeUdpSocket(testPorts ? { port: testPorts.listen } : {}),
    storage,
    dataDir,
    ...(testPorts ? { ports: testPorts } : {}),
  });
  const secrets = createSecretsFile(dataDir);
  const ai = createAiHandler({
    getKey: async () => secrets.get('anthropicApiKey'),
    getStore: () => hub.store.getState(),
    snapshot: () => buildSnapshotFrom({ lamp: hub.lamp, player: hub.player, data: hub.store.getState(), now: new Date() }),
    now: () => Date.now(),
  });

  const shortName = localHostName();
  const pairCode = String(randomInt(0, 1_000_000)).padStart(6, '0');

  await hub.start();
  const server = await startHubServer({
    hub,
    port,
    webDir,
    hubName: shortName,
    pairCode,
    ownerAddresses: interfaceAddresses,
    ai,
    secrets,
    pairTokens: filePairTokens(dataDir),
  }).catch(async (e: NodeJS.ErrnoException) => {
    await hub.stop();
    if (e.code === 'EADDRINUSE') fail(`Port ${port} is busy. Is the hub already running?`);
    throw e;
  });

  let caffeinate: ReturnType<typeof spawn> | null = null;
  if (process.platform === 'darwin') {
    caffeinate = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' });
    caffeinate.on('error', () => undefined); // no caffeinate: the Mac may sleep, the hub still runs
  }

  const ip = lanAddress();
  const ipLink = ip ? `http://${ip}:${server.port}` : null;
  const localLink = `http://${shortName}.local:${server.port}`;
  console.log(`Lamp hub running. Open ${localLink}${ipLink ? ` or ${ipLink}` : ''}`);
  const qr = qrcode(0, 'M');
  qr.addData(ipLink ?? localLink);
  qr.make();
  // White blocks on black whatever the Terminal's colours, so the camera reads it the right way round.
  for (const line of qr.createASCII(1, 2).split('\n')) console.log(`\x1b[97;40m${line}\x1b[0m`);
  console.log(`Pairing code: ${pairCode}`);
  if (!webDir) console.log('The web app is not next to the hub. Run npm run hub:package.');
  console.log('Press Ctrl+C to stop the hub.');

  const stop = createStop({
    steps: [
      { name: 'close the web server', run: () => server.close() },
      { name: 'stop the lamp', run: () => hub.stop() },
      { name: 'save the data', run: () => storage.flush() },
      { name: 'stop caffeinate', run: () => void caffeinate?.kill() },
    ],
    exit: (code) => process.exit(code),
    log: (message) => console.log(message),
  });
  onStopSignals(process, stop);
}

main().catch((e: unknown) => {
  console.error(`The hub stopped: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
