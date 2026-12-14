// @zevsight/browser/vite: uploads a production build's source maps to
// ZevSight, so errors show the original file, function and line, then
// deletes them from the output so they are never deployed. Runs in Node,
// at build time; nothing here ships to the browser.
import { readdir, readFile, stat, unlink } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { gzip as gzipCb } from 'node:zlib';
import type { Plugin, ResolvedConfig } from 'vite';

const gzip = promisify(gzipCb);
const MAX_MAP_BYTES = 32 << 20;

export interface ZevSightVitePluginOptions {
  /**
   * The release your app passes to init(), e.g. the commit. Default:
   * ZEVSIGHT_RELEASE, then the CI commit (Vercel, GitHub Actions,
   * Cloudflare Pages, Netlify).
   */
  release?: string;
  /** Tells builds of one release apart. */
  dist?: string;
  /** An ingest token (zsi_…), from a CI secret. Default: ZEVSIGHT_INGEST_KEY. Never a client key. */
  ingestKey?: string;
  /** Default: ZEVSIGHT_ENDPOINT, then https://ingest.zevsight.com. */
  endpoint?: string;
  /** Delete the maps from the build after uploading (default true). */
  deleteAfterUpload?: boolean;
  /** Fail the build when an upload fails (default false: warn and deploy). */
  failOnError?: boolean;
  /** Turn the plugin off (e.g. for preview builds). */
  disabled?: boolean;
}

/**
 * The Vite plugin. Add it to `plugins` in vite.config.ts:
 *
 *   import { zevSight } from '@zevsight/browser/vite'
 *   export default defineConfig({ plugins: [react(), zevSight()] })
 *
 * It turns on hidden source maps (no sourceMappingURL in the files), uploads
 * them after the build for the release, and deletes them from the output.
 */
export function zevSight(options: ZevSightVitePluginOptions = {}): Plugin {
  let config: ResolvedConfig | undefined;
  let done = false;
  return {
    name: 'zevsight',
    apply: 'build',
    enforce: 'post',
    config(user) {
      if (options.disabled || user.build?.ssr) return;
      // Maps are made but not referenced by the built files. An explicit
      // build.sourcemap (even false) is left as it is.
      if (user.build?.sourcemap === undefined) return { build: { sourcemap: 'hidden' } };
      return undefined;
    },
    configResolved(c) {
      config = c;
    },
    closeBundle: {
      sequential: true,
      order: 'post',
      async handler() {
        if (done || options.disabled || !config || config.build.ssr) return;
        done = true;
        await uploadBuild(config, options);
      },
    },
  };
}

export default zevSight;

async function uploadBuild(config: ResolvedConfig, o: ZevSightVitePluginOptions): Promise<void> {
  const log = config.logger;
  const outDir = resolve(config.root, config.build.outDir);
  const maps = await findMaps(outDir, basePrefix(config.base));
  if (!maps.length) return;
  const remove = async () => {
    if (o.deleteAfterUpload !== false) await Promise.all(maps.map((m) => unlink(m.path).catch(() => undefined)));
  };
  const key = (o.ingestKey ?? process.env.ZEVSIGHT_INGEST_KEY ?? '').trim();
  const release = (o.release ?? releaseFromEnv() ?? '').trim();
  if (!key || !release) {
    log.warn(`[zevsight] source maps not uploaded: ${!key ? 'set ZEVSIGHT_INGEST_KEY (an ingest token, as a CI secret)' : 'no release (pass release, or set ZEVSIGHT_RELEASE)'}.`);
    await remove();
    return;
  }
  if (key.startsWith('zsc_')) {
    log.error('[zevsight] that is a client key (zsc_…); source maps need an ingest token (zsi_…). Nothing uploaded.');
    await remove();
    if (o.failOnError) throw new Error('ZevSight: wrong key for source maps');
    return;
  }
  const endpoint = (o.endpoint ?? process.env.ZEVSIGHT_ENDPOINT ?? 'https://ingest.zevsight.com').replace(/\/+$/, '');
  const results = await uploadAll(maps, { endpoint, key, release, dist: o.dist });
  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    log.warn(`[zevsight] ${results.length - failed.length} of ${maps.length} source maps uploaded for ${release}; ${failed.length} failed: ${failed[0]!.file}: ${failed[0]!.error}`);
  } else {
    log.info(`[zevsight] uploaded ${maps.length} source map${maps.length === 1 ? '' : 's'} for ${release}`);
  }
  await remove();
  if (failed.length && o.failOnError) throw new Error(`ZevSight: ${failed.length} source map uploads failed`);
}

/** The path the build is served under: "/app/" → "app/"; "/" or "./" → "". */
export function basePrefix(base: string): string {
  if (!base.startsWith('/') && !base.includes('://')) return '';
  const p = (base.includes('://') ? new URL(base).pathname : base).replace(/^\/+|\/+$/g, '');
  return p ? `${p}/` : '';
}

export interface FoundMap {
  path: string;
  file: string;
}

export async function findMaps(dir: string, prefix = ''): Promise<FoundMap[]> {
  const out: FoundMap[] = [];
  async function walk(d: string): Promise<void> {
    let ents;
    try {
      ents = await readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of ents) {
      const p = join(d, ent.name);
      if (ent.isDirectory()) await walk(p);
      else if (ent.isFile() && ent.name.endsWith('.map')) {
        out.push({ path: p, file: prefix + relative(dir, p).split(sep).join('/').slice(0, -'.map'.length) });
      }
    }
  }
  await walk(dir);
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

export function releaseFromEnv(env: Record<string, string | undefined> = process.env): string | undefined {
  return (env.ZEVSIGHT_RELEASE || env.VERCEL_GIT_COMMIT_SHA || env.GITHUB_SHA || env.CF_PAGES_COMMIT_SHA || env.COMMIT_REF || env.SOURCE_COMMIT || '').trim() || undefined;
}

interface UploadOptions {
  endpoint: string;
  key: string;
  release: string;
  dist?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

interface UploadResult {
  file: string;
  ok: boolean;
  error?: string;
  fatal?: boolean;
}

export async function uploadMap(m: FoundMap, o: UploadOptions): Promise<UploadResult> {
  const f = o.fetch ?? fetch;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  if ((await stat(m.path)).size > MAX_MAP_BYTES) return { file: m.file, ok: false, error: 'over 32 MiB' };
  const url = new URL(`${o.endpoint}/v1/sourcemaps`);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    return { file: m.file, ok: false, error: `refusing to send the key over ${url.protocol}`, fatal: true };
  }
  url.searchParams.set('release', o.release);
  url.searchParams.set('file', m.file);
  if (o.dist) url.searchParams.set('dist', o.dist);
  const body = await gzip(await readFile(m.path));
  let last = '';
  for (let attempt = 0; attempt <= 4; attempt++) {
    let res: Response;
    try {
      res = await f(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${o.key}`, 'content-type': 'application/json', 'content-encoding': 'gzip' },
        body,
        signal: AbortSignal.timeout(60_000),
      });
    } catch (e) {
      last = e instanceof Error ? e.message : String(e);
      await sleep(backoff(attempt));
      continue;
    }
    if (res.status === 201) return { file: m.file, ok: true };
    const text = await res.text().catch(() => '');
    try {
      last = (JSON.parse(text) as { message?: string }).message ?? `HTTP ${res.status}`;
    } catch {
      last = `HTTP ${res.status}`;
    }
    if (res.status === 429 || res.status === 408 || res.status >= 500) {
      const ra = Number(res.headers.get('retry-after'));
      await sleep(ra > 0 ? Math.min(ra, 30) * 1000 : backoff(attempt));
      continue;
    }
    return { file: m.file, ok: false, error: last, fatal: res.status === 401 || res.status === 403 };
  }
  return { file: m.file, ok: false, error: last || 'no answer' };
}

function backoff(attempt: number): number {
  return Math.min(500 * 2 ** attempt, 8000) * (0.5 + Math.random() / 2);
}

export async function uploadAll(maps: FoundMap[], o: UploadOptions, concurrency = 3): Promise<UploadResult[]> {
  const results: UploadResult[] = [];
  let next = 0;
  let stop = false;
  const worker = async () => {
    while (!stop && next < maps.length) {
      const r = await uploadMap(maps[next++]!, o);
      results.push(r);
      if (r.fatal) stop = true;
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, maps.length) }, worker));
  return results;
}
