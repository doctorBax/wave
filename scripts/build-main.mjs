import { build } from 'esbuild';
import { mkdirSync, rmSync } from 'node:fs';

rmSync('dist/main', { recursive: true, force: true });
rmSync('dist/preload', { recursive: true, force: true });
mkdirSync('dist/main', { recursive: true });
mkdirSync('dist/preload', { recursive: true });

const common = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: false,
  logLevel: 'info',
  external: ['electron'],
};

await build({
  ...common,
  entryPoints: ['electron/main.ts'],
  outfile: 'dist/main/index.cjs',
});

await build({
  ...common,
  entryPoints: ['electron/preload.ts'],
  outfile: 'dist/preload/index.cjs',
});
