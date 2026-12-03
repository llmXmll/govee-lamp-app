// Bundles the hub (hub/src/main.ts) into one file, hub/dist/lamp-hub.mjs, that runs with plain
// `node` (20 or later) on the Mac: no node_modules next to it. ws's optional native add-ons stay
// out (ws works without them).
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));

await build({
  entryPoints: [path.join(here, 'src', 'main.ts')],
  outfile: path.join(here, 'dist', 'lamp-hub.mjs'),
  platform: 'node',
  format: 'esm',
  bundle: true,
  target: 'node20',
  external: ['bufferutil', 'utf-8-validate'],
  define: { 'process.env.NODE_ENV': '"production"' },
  banner: {
    // CommonJS packages in the bundle call require() for Node built-ins.
    js: "import { createRequire as __lampHubRequire } from 'node:module'; const require = __lampHubRequire(import.meta.url);",
  },
  legalComments: 'none',
  logLevel: 'warning',
});
