// The browser SDK's budget (errors plan): under 10 kB gzipped, minified,
// for what an app that imports everything ships.
import { build } from 'esbuild';
import { gzipSync } from 'node:zlib';

const BUDGET = 10 * 1024;
for (const entry of ['src/index.ts', 'src/react.ts']) {
  const r = await build({ entryPoints: [entry], bundle: true, minify: true, write: false, format: 'esm', external: ['react'], target: 'es2020', define: { __ZS_VERSION__: '"0.0.0"' } });
  const gz = gzipSync(r.outputFiles[0].contents).length;
  console.log(`${entry}: ${(gz / 1024).toFixed(1)} kB gzipped`);
  if (gz > BUDGET) {
    console.error(`over the ${BUDGET / 1024} kB budget`);
    process.exitCode = 1;
  }
}
