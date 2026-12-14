import { readFileSync } from 'node:fs';
import { defineConfig } from 'tsup';

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

export default defineConfig([{
  entry: ['src/index.ts', 'src/react.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  sourcemap: true,
  // react.ts imports the core from ./client: one shared copy, not two.
  splitting: true,
  treeshake: true,
  target: 'es2020',
  external: ['react'],
  define: { __ZS_VERSION__: JSON.stringify(version) },
}, {
  // The Vite plugin runs in Node at build time; it shares nothing with the
  // browser code.
  entry: ['src/vite.ts'],
  format: ['esm', 'cjs'],
  dts: true,
  sourcemap: true,
  platform: 'node',
  target: 'node20',
  external: ['vite'],
}]);
