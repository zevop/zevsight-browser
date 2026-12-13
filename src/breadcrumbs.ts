import type { Breadcrumb } from './types';

type Add = (b: Omit<Breadcrumb, 'ts'>) => void;

const cut = (s: string, n = 300) => (s.length > n ? s.slice(0, n) + '…' : s);

/** A URL without its query and fragment (they often carry tokens and personal data). */
export function bareUrl(u: string): string {
  try {
    const x = new URL(u, location.href);
    return x.origin === location.origin ? x.pathname : x.origin + x.pathname;
  } catch {
    return cut(u.split(/[?#]/)[0] ?? '', 200);
  }
}

function text(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v instanceof Error) return `${v.name}: ${v.message}`;
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

/** "button#save.primary": what was clicked, never its text. */
export function describe(el: Element | null): string {
  const parts: string[] = [];
  for (let e = el, i = 0; e && e.nodeType === 1 && i < 3; e = e.parentElement, i++) {
    let s = e.tagName.toLowerCase();
    if (e.id) s += '#' + e.id;
    const cls = typeof e.className === 'string' ? e.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : [];
    if (cls.length) s += '.' + cls.join('.');
    const label = e.getAttribute('aria-label') ?? e.getAttribute('data-testid');
    if (label) s += `[${cut(label, 40)}]`;
    parts.unshift(s);
    if (e.id) break;
  }
  return parts.join(' > ');
}

export function console_(add: Add): void {
  const levels = { debug: 'debug', info: 'info', log: 'info', warn: 'warning', error: 'error' } as const;
  for (const name of Object.keys(levels) as Array<keyof typeof levels>) {
    const orig = console[name];
    if (typeof orig !== 'function') continue;
    console[name] = function (...args: unknown[]) {
      try {
        add({ category: 'console', level: levels[name], message: cut(args.map(text).join(' ')) });
      } catch {
        /* never break the app */
      }
      return orig.apply(this, args);
    };
  }
}

export function clicks(add: Add): void {
  document.addEventListener(
    'click',
    (e) => {
      try {
        const t = e.target instanceof Element ? e.target : null;
        if (t) add({ category: 'ui.click', message: describe(t) });
      } catch {
        /* never break the app */
      }
    },
    { capture: true, passive: true },
  );
}

export function navigation(add: Add, onChange: (path: string) => void): void {
  let last = location.pathname;
  const moved = () => {
    const to = location.pathname;
    if (to === last) return;
    add({ category: 'navigation', data: { from: last, to } });
    last = to;
    onChange(to);
  };
  for (const m of ['pushState', 'replaceState'] as const) {
    const orig = history[m];
    history[m] = function (this: History, ...args: Parameters<History['pushState']>) {
      const r = orig.apply(this, args);
      try {
        moved();
      } catch {
        /* never break the app */
      }
      return r;
    };
  }
  addEventListener('popstate', moved);
}

/** fetch and XHR: method, URL (no query), status and time. Never bodies or headers. */
export function http(add: Add, skip: (url: string) => boolean): void {
  const origFetch = globalThis.fetch;
  if (typeof origFetch === 'function') {
    globalThis.fetch = function (input: RequestInfo | URL, init?: RequestInit) {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase();
      const start = Date.now();
      const p = origFetch.call(globalThis, input as RequestInfo, init);
      if (skip(url)) return p;
      const note = (status: string, level?: Breadcrumb['level']) => {
        try {
          add({ category: 'http', level, data: { method, url: bareUrl(url), status, ms: String(Date.now() - start) } });
        } catch {
          /* never break the app */
        }
      };
      p.then(
        (r) => note(String(r.status), r.status >= 500 ? 'error' : r.status >= 400 ? 'warning' : undefined),
        () => note('failed', 'error'),
      );
      return p;
    };
  }
  const X = globalThis.XMLHttpRequest;
  if (!X) return;
  const open = X.prototype.open;
  const send = X.prototype.send;
  type Tagged = XMLHttpRequest & { __zs?: { method: string; url: string } };
  X.prototype.open = function (this: Tagged, method: string, url: string | URL, ...rest: unknown[]) {
    this.__zs = { method: String(method).toUpperCase(), url: String(url) };
    return (open as (...a: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof X.prototype.open;
  X.prototype.send = function (this: Tagged, body?: Document | XMLHttpRequestBodyInit | null) {
    const info = this.__zs;
    if (info && !skip(info.url)) {
      const start = Date.now();
      this.addEventListener('loadend', () => {
        try {
          const s = this.status;
          add({
            category: 'http',
            level: s === 0 || s >= 500 ? 'error' : s >= 400 ? 'warning' : undefined,
            data: { method: info.method, url: bareUrl(info.url), status: s ? String(s) : 'failed', ms: String(Date.now() - start) },
          });
        } catch {
          /* never break the app */
        }
      });
    }
    return send.call(this, body);
  };
}
