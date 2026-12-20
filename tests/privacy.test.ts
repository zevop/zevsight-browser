import { beforeEach, expect, it, vi } from 'vitest';
import * as zs from '../src/client';
import type { Breadcrumb, ErrorBody, Options, ZevSightEvent } from '../src/types';

// Before init: the SDK keeps this fetch for its own requests.
const sent: ZevSightEvent[] = [];
globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
  sent.push(...JSON.parse(String(init!.body)).events);
  return new Response('{}', { status: 202 });
}) as unknown as typeof fetch;
vi.spyOn(console, 'error').mockImplementation(() => {});

const start = (o: Partial<Options> = {}) => zs.init({ key: 'zsc_test', service: 'web', endpoint: 'https://ingest.test', ...o });
const clientError = () => new Error(`Not allowed: ${JSON.stringify({ response: { status: 200 }, request: { variables: { email: 'ada@example.com', note: 'private words' } } })}`);
const last = async () => {
  await zs.flush();
  return sent.at(-1)!.body as ErrorBody;
};

beforeEach(() => {
  sent.length = 0;
  zs._reset();
});

it('a logged or captured GraphQL error leaves its variables behind', async () => {
  start();
  const err = clientError();
  console.error('save failed', err);
  zs.captureException(err);
  const body = await last();
  expect(body.breadcrumbs!.at(-1)!.message).toBe('save failed Error: Not allowed: {"response":[redacted]');
  expect(body.exceptions![0]!.value).toBe('Not allowed: {"response":[redacted]');
  expect(JSON.stringify(sent)).not.toMatch(/private words|ada@/);
});

it('redacts breadcrumbs the app adds, their data too', async () => {
  start();
  zs.addBreadcrumb({ category: 'invite', message: 'sent to ada@example.com', data: { link: '/join?code=abc123' } });
  zs.captureMessage('x');
  expect((await last()).breadcrumbs!.at(-1)).toMatchObject({ message: 'sent to [email]', data: { link: '/join?code=[redacted]' } });
});

it('beforeBreadcrumb changes or drops a breadcrumb, and may log without looping', async () => {
  start({
    beforeBreadcrumb: (b: Breadcrumb) => {
      console.error('in the hook');
      if (b.category === 'secret') return null;
      if (b.category === 'broken') throw new Error('hook bug');
      return { ...b, message: b.message?.toUpperCase() };
    },
  });
  for (const category of ['kept', 'secret', 'broken']) zs.addBreadcrumb({ category, message: 'hello' });
  zs.captureMessage('x');
  const crumbs = (await last()).breadcrumbs!.filter((b) => b.category !== 'app');
  expect(crumbs.map((b) => [b.category, b.message])).toEqual([['kept', 'HELLO']]);
});
