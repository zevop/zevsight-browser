// @vitest-environment node
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { basePrefix, releaseFromEnv, zevSight } from '../src/vite';

type Upload = { url: URL; auth: string; map: { version: number; sourcesContent?: string[] } };

let server: Server;
let endpoint = '';
const uploads: Upload[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = gunzipSync(Buffer.concat(chunks)).toString();
      uploads.push({ url: new URL(req.url!, 'http://x'), auth: String(req.headers.authorization), map: JSON.parse(body) });
      res.writeHead(201, { 'content-type': 'application/json' }).end('{"bytes":1,"sources_content":true}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const a = server.address();
  endpoint = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});

afterAll(() => server.close());

function app(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'zs-vite-')));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'index.html'), '<script type="module" src="/src/main.ts"></script>');
  writeFileSync(join(root, 'src', 'main.ts'), "export function pay(n: number) {\n  if (n > 1) throw new Error('over ' + n)\n}\npay(2)\n");
  return root;
}

function walk(d: string): string[] {
  return readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
}

describe('zevSight vite plugin', () => {
  it('uploads hidden maps for the release and deletes them', async () => {
    const root = app();
    await build({ root, logLevel: 'silent', base: '/app/', plugins: [zevSight({ release: 'abc123', ingestKey: 'zsi_test', endpoint })] });
    const files = walk(join(root, 'dist'));
    expect(files.some((f) => f.endsWith('.map'))).toBe(false);
    const js = files.find((f) => f.endsWith('.js'))!;
    expect(readFileSync(js, 'utf8')).not.toContain('sourceMappingURL');
    expect(uploads).toHaveLength(1);
    const u = uploads[0]!;
    expect(u.auth).toBe('Bearer zsi_test');
    expect(u.url.searchParams.get('release')).toBe('abc123');
    expect(u.url.searchParams.get('file')).toMatch(/^app\/assets\/index-[\w-]+\.js$/);
    expect(u.map.version).toBe(3);
    expect(u.map.sourcesContent?.join('')).toContain("throw new Error('over ' + n)");
  });

  it('without a key: nothing uploaded, maps still removed', async () => {
    const root = app();
    const before = uploads.length;
    const saved = process.env.ZEVSIGHT_INGEST_KEY;
    delete process.env.ZEVSIGHT_INGEST_KEY;
    await build({ root, logLevel: 'silent', plugins: [zevSight({ release: 'r', endpoint })] });
    process.env.ZEVSIGHT_INGEST_KEY = saved;
    expect(uploads.length).toBe(before);
    expect(walk(join(root, 'dist')).some((f) => f.endsWith('.map'))).toBe(false);
  });

  it('refuses a client key', async () => {
    const root = app();
    const before = uploads.length;
    await expect(build({ root, logLevel: 'silent', plugins: [zevSight({ release: 'r', ingestKey: 'zsc_public', endpoint, failOnError: true })] })).rejects.toThrow(/wrong key/);
    expect(uploads.length).toBe(before);
  });

  it('helpers', () => {
    expect(basePrefix('/')).toBe('');
    expect(basePrefix('./')).toBe('');
    expect(basePrefix('/app/')).toBe('app/');
    expect(basePrefix('https://cdn.example.com/static/')).toBe('static/');
    expect(releaseFromEnv({ VERCEL_GIT_COMMIT_SHA: 'sha' })).toBe('sha');
    expect(releaseFromEnv({})).toBeUndefined();
  });
});
