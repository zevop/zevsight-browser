import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as zs from '../src/client';
import type { ErrorBody, ZevSightEvent } from '../src/types';

type Sent = { url: string; init: RequestInit; events: ZevSightEvent[] };
let sent: Sent[] = [];
let status = 202;
let offline = false;

function fakeFetch(url: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const u = String(url);
  if (offline) return Promise.reject(new Error('offline'));
  if (u.includes('/v1/ingest/client')) {
    sent.push({ url: u, init: init!, events: JSON.parse(String(init!.body)).events });
    return Promise.resolve(new Response(null, { status, headers: status === 429 ? { 'Retry-After': '1' } : {} }));
  }
  return Promise.resolve(new Response('{}', { status: u.includes('fail') ? 500 : 200 }));
}

const body = (e: ZevSightEvent) => e.body as ErrorBody;

// Installed once, like a page: the SDK wraps this fetch on the first init.
globalThis.fetch = vi.fn(fakeFetch) as typeof fetch;

beforeEach(() => {
  sent = [];
  status = 202;
  offline = false;
  vi.useFakeTimers();
  zs._reset();
  zs.init({ key: 'zsc_test', service: 'web', environment: 'staging', release: 'abc1234', endpoint: 'https://ingest.test', breadcrumbs: { console: false } });
});
afterEach(() => vi.useRealTimers());

async function flushed(): Promise<ZevSightEvent[]> {
  await zs.flush();
  return sent.flatMap((s) => s.events);
}

describe('capturing', () => {
  it('sends a caught error with its stack, release, session and the client key', async () => {
    zs.setUser({ id: 'u_42' });
    zs.setTag('plan', 'pro');
    zs.captureException(new TypeError('x is undefined'));
    const [e] = await flushed();
    expect(e!.type).toBe('error');
    expect(e!.service).toBe('web');
    expect(e!.environment).toBe('staging');
    expect(body(e!).exceptions![0]!.type).toBe('TypeError');
    expect(body(e!).exceptions![0]!.frames!.length).toBeGreaterThan(0);
    expect(body(e!)).toMatchObject({ handled: true, mechanism: 'manual', platform: 'javascript', release: 'abc1234', user: { id: 'u_42' } });
    expect(e!.attrs).toMatchObject({ plan: 'pro', release: 'abc1234', 'user.id': 'u_42', 'session.id': zs.getSessionId() });
    expect(sent[0]!.url).toBe('https://ingest.test/v1/ingest/client');
    expect((sent[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer zsc_test');
  });

  it('reports uncaught errors and unhandled rejections as crashes', async () => {
    const err = new Error('boom');
    window.dispatchEvent(new ErrorEvent('error', { error: err, message: 'boom' }));
    const rej = new Event('unhandledrejection') as Event & { reason: unknown };
    rej.reason = 'no network';
    window.dispatchEvent(rej);
    const events = await flushed();
    expect(events).toHaveLength(2);
    const [a, b] = events;
    expect(body(a!)).toMatchObject({ handled: false, mechanism: 'onerror' });
    expect(body(b!)).toMatchObject({ handled: false, mechanism: 'onunhandledrejection', exceptions: [{ type: 'UnhandledRejection', value: 'no network' }] });
  });

  it('sends the same error object once', async () => {
    const err = new Error('twice');
    zs.captureException(err, { handled: false, mechanism: 'react.errorboundary' });
    window.dispatchEvent(new ErrorEvent('error', { error: err, message: 'twice' }));
    expect(await flushed()).toHaveLength(1);
  });

  it('skips opaque cross-origin errors and ignoreErrors, and obeys beforeSend', async () => {
    zs.init({ key: 'zsc_test', service: 'web', endpoint: 'https://ingest.test', ignoreErrors: ['AbortError', /^Chunk/], beforeSend: (e) => (body(e).exceptions?.[0]?.value === 'secret' ? null : e) });
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }));
    zs.captureException(new Error('AbortError: the user aborted'));
    zs.captureException(new Error('Chunk 4 failed'));
    zs.captureException(new Error('secret'));
    zs.captureException(new Error('kept'));
    const events = await flushed();
    expect(events.map((e) => body(e).exceptions![0]!.value)).toEqual(['kept']);
  });

  it('caps errors per minute', async () => {
    zs.init({ key: 'zsc_test', service: 'web', endpoint: 'https://ingest.test', maxErrorsPerMinute: 3 });
    for (let i = 0; i < 10; i++) zs.captureException(new Error(`e${i}`));
    expect(await flushed()).toHaveLength(3);
  });

  it('keeps breadcrumbs of navigation, clicks and requests, without queries', async () => {
    history.pushState({}, '', '/cart?coupon=SECRET');
    const btn = document.createElement('button');
    btn.id = 'pay';
    document.body.appendChild(btn);
    btn.click();
    await fetch('https://api.acme.com/orders?token=abc', { method: 'post' });
    await fetch('https://api.acme.com/fail');
    await Promise.resolve();
    zs.captureMessage('checkout stuck');
    const [e] = await flushed();
    const crumbs = body(e!).breadcrumbs!;
    expect(crumbs.find((c) => c.category === 'navigation')!.data).toEqual({ from: '/', to: '/cart' });
    expect(crumbs.find((c) => c.category === 'ui.click')!.message).toBe('button#pay');
    const http = crumbs.filter((c) => c.category === 'http');
    expect(http.map((c) => [c.data!.method, c.data!.url, c.data!.status])).toEqual([
      ['POST', 'https://api.acme.com/orders', '200'],
      ['GET', 'https://api.acme.com/fail', '500'],
    ]);
    expect(http[1]!.level).toBe('error');
    expect(body(e!).contexts!.page!.url).toBe('/cart');
    expect(body(e!).message).toBe('checkout stuck');
  });

  it('sends logs with the session and release', async () => {
    zs.logger.warn('slow checkout', { step: 'pay' });
    const [e] = await flushed();
    expect(e).toMatchObject({ type: 'log', severity: 'warn', body: { message: 'slow checkout' }, attrs: { step: 'pay', release: 'abc1234' } });
  });
});

describe('delivery', () => {
  it('batches up to 20 events a request', async () => {
    for (let i = 0; i < 25; i++) zs.logger.info(`line ${i}`);
    await zs.flush();
    expect(sent.map((s) => s.events.length)).toEqual([20, 5]);
    expect(new Set(sent.map((s) => (s.init.headers as Record<string, string>)['Idempotency-Key'])).size).toBe(2);
  });

  it('waits after a 429 and sends again', async () => {
    status = 429;
    zs.logger.info('first');
    await zs.flush();
    expect(sent).toHaveLength(1);
    status = 202;
    await vi.advanceTimersByTimeAsync(1500);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.events[0]!.body).toEqual({ message: 'first' });
  });

  it('hands the queue to sendBeacon when the page is hidden', () => {
    const beacon = vi.fn(() => true);
    Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
    zs.logger.info('bye');
    window.dispatchEvent(new Event('pagehide'));
    expect(beacon).toHaveBeenCalledOnce();
    const [url, data] = beacon.mock.calls[0] as unknown as [string, string];
    expect(url).toBe('https://ingest.test/v1/ingest/client?key=zsc_test');
    expect(JSON.parse(data).events[0].body.message).toBe('bye');
  });

  it('never throws, even when fetch does', async () => {
    offline = true;
    expect(() => zs.captureException(new Error('x'))).not.toThrow();
    await expect(zs.flush()).resolves.toBeUndefined();
  });
});

describe('sdk version', () => {
  it('is package.json’s', async () => {
    const { version } = await import('../package.json');
    zs.logger.info('v');
    const [e] = await flushed();
    expect(e!.attrs!['sdk.version']).toBe(version);
  });
});
