import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import * as zs from '../src/client';
import { ErrorBoundary, useZevSightRoute } from '../src/react';
import type { ErrorBody, ZevSightEvent } from '../src/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('React', () => {
  it('reports a render crash once with its component stack and shows the fallback', async () => {
    const sent: ZevSightEvent[] = [];
    globalThis.fetch = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      sent.push(...JSON.parse(String(init!.body)).events);
      return new Response(null, { status: 202 });
    }) as typeof fetch;
    zs._reset();
    zs.init({ key: 'zsc_test', service: 'web', endpoint: 'https://ingest.test', breadcrumbs: { console: false } });
    vi.spyOn(console, 'error').mockImplementation(() => {});

    function Cart(): never {
      throw new TypeError('items is undefined');
    }
    function Page() {
      useZevSightRoute('/cart/:id');
      return createElement(ErrorBoundary, { fallback: ({ error }) => `Something broke: ${(error as Error).message}`, attrs: { area: 'cart' } }, createElement(Cart));
    }
    const el = document.createElement('div');
    await act(async () => createRoot(el).render(createElement(Page)));
    expect(el.textContent).toBe('Something broke: items is undefined');

    await zs.flush();
    expect(sent).toHaveLength(1);
    const b = sent[0]!.body as ErrorBody;
    expect(b).toMatchObject({ handled: false, mechanism: 'react.errorboundary', exceptions: [{ type: 'TypeError', value: 'items is undefined' }] });
    expect(b.contexts!.react!.component_stack).toContain('Cart');
    expect(b.contexts!.page!.route).toBe('/cart/:id');
    expect(sent[0]!.attrs).toMatchObject({ area: 'cart', route: '/cart/:id' });
  });
});
