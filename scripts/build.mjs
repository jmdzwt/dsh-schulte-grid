import { build } from 'esbuild';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const libDir = path.join(root, 'lib');
const clientDir = path.join(root, 'client');
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));

await rm(libDir, { recursive: true, force: true });
await rm(clientDir, { recursive: true, force: true });
await mkdir(libDir, { recursive: true });
await mkdir(clientDir, { recursive: true });

// Host half: a no-op plugin row announced by cordis.patch.yml.
await build({
  entryPoints: [path.join(root, 'src/host.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  outfile: path.join(libDir, 'index.js'),
  banner: { js: '/* Generated from src/host.ts - do not edit. */' },
});

// Browser half: a CJS bundle wrapped in DSH's lazy module factory. React is
// supplied by the host's module table through the factory's require().
const result = await build({
  entryPoints: [path.join(root, 'src/index.ts')],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2020',
  write: false,
  external: ['react'],
  loader: { '.css': 'text' },
  legalComments: 'none',
});

const code = result.outputFiles[0]?.text ?? '';
if (!code) throw new Error('esbuild produced no output for src/index.ts');

const wrapped = [
  `/*! dsh-schulte-grid v${pkg.version} | MIT */`,
  'window.__ModuleLoader__.load({',
  `  id: ${JSON.stringify(pkg.name)},`,
  '  factory: (require) => {',
  '    var module = { exports: {} };',
  '    var exports = module.exports;',
  code,
  '    return module.exports;',
  '  },',
  '});',
  '',
].join('\n');

await writeFile(path.join(clientDir, 'client.js'), wrapped, 'utf8');
console.log(`built lib/index.js and client/client.js (${wrapped.length} bytes)`);
