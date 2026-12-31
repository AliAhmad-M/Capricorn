import { build } from 'esbuild';
import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const distRendererDir = path.join(distDir, 'renderer');

// Clean previous build output so removed files never linger in dist/
fs.rmSync(distDir, { recursive: true, force: true });
fs.mkdirSync(distRendererDir, { recursive: true });

// 1. Compile main, preload, and shared TypeScript via tsc
const tscScript = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');

execFileSync(process.execPath, [tscScript, '-p', path.join(root, 'tsconfig.main.json')], {
  cwd: root,
  stdio: 'inherit',
});

// 2. Bundle Preact renderer with esbuild
await build({
  entryPoints: [path.join(root, 'src', 'renderer', 'main.tsx')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome130'],
  jsx: 'automatic',
  jsxImportSource: 'preact',
  sourcemap: true,
  outfile: path.join(distRendererDir, 'bundle.js'),
  logLevel: 'info',
});

// 3. Copy renderer HTML & CSS
fs.copyFileSync(
  path.join(root, 'src', 'renderer', 'index.html'),
  path.join(distRendererDir, 'index.html')
);
fs.copyFileSync(
  path.join(root, 'src', 'renderer', 'style.css'),
  path.join(distRendererDir, 'style.css')
);
fs.copyFileSync(
  path.join(root, 'src', 'renderer', 'settings.css'),
  path.join(distRendererDir, 'settings.css')
);
