import { build } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = resolve(__dirname, '..');

const entryPoint = resolve(PROJECT_ROOT, 'src/dashboard/command-center-entry.jsx');
const outFile = resolve(PROJECT_ROOT, 'src/dashboard/command-center.bundle.js');

await build({
  entryPoints: [entryPoint],
  outfile: outFile,
  bundle: true,
  platform: 'browser',
  format: 'iife',
  target: ['es2020'],
  jsx: 'automatic',
  sourcemap: true,
  logLevel: 'info',
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || 'production'),
  },
});

console.log(`[build] Command Center bundle written to ${outFile}`);
