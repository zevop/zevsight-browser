import * as crumbs from './breadcrumbs';
import { redact } from './redact';
import { defaultInApp, toExceptions } from './stack';
import { Transport } from './transport';
import type { Breadcrumb, ErrorBody, Level, Options, User, ZevSightEvent } from './types';
import { VERSION } from './version';

export interface CaptureOptions {
  /** false: it crashed the app (default true for captureException). */
  handled?: boolean;
  /** How it was caught: "onerror", "react.errorboundary"… */
  mechanism?: string;
  /** Attributes for this event only. */
  attrs?: Record<string, string>;
  /** Extra context sections for this event only. */
  contexts?: Record<string, Record<string, string>>;
  /** Group it yourself: events with the same values are one issue. */
  fingerprint?: string[];
}

interface State {
  o: Required<Pick<Options, 'service' | 'environment' | 'sampleRate' | 'maxBreadcrumbs' | 'maxErrorsPerMinute'>> & Options;
  t: Transport;
  inApp: (file: string) => boolean;
  session: string;
  user?: User;
  attrs: Record<string, string>;
  contexts: Record<string, Record<string, string>>;
  crumbs: Breadcrumb[];
  sent: WeakSet<object>;
  minute: number;
  count: number;
}

let s: State | null = null;
// The page's hooks go in once; the fetch our own requests use is the one
// from before http breadcrumbs wrapped it.
let installed = false;
let rawFetch: typeof fetch | undefined;

const SLUG = /^[a-z0-9][a-z0-9._-]{0,63}$/;

function sessionId(): string {
  const make = () => (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(16).slice(2) + Date.now().toString(16));
  try {
    const k = 'zs.session';
    let v = sessionStorage.getItem(k);
    if (!v) sessionStorage.setItem(k, (v = make()));
    return v;
  } catch {
    return make();
  }
}

function safe<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

/**
 * Starts capturing: uncaught errors, unhandled rejections and breadcrumbs.
 * Call once, as early as you can. Calling it again replaces the options
 * (the browser hooks stay installed once).
 */
export function init(options: Options): void {
  safe(() => {
    if (options.enabled === false || typeof window === 'undefined') return;
    const service = SLUG.test(options.service) ? options.service : 'unknown';
    const environment = options.environment && SLUG.test(options.environment) ? options.environment : 'production';
    const endpoint = options.endpoint ?? 'https://ingest.zevsight.com';
    if (!installed) rawFetch = globalThis.fetch?.bind(globalThis);
    s = {
      o: { ...options, service, environment, sampleRate: options.sampleRate ?? 1, maxBreadcrumbs: Math.min(options.maxBreadcrumbs ?? 50, 100), maxErrorsPerMinute: options.maxErrorsPerMinute ?? 30 },
      t: new Transport(endpoint, options.key, rawFetch),
      inApp: options.inApp ?? defaultInApp,
      session: s?.session ?? sessionId(),
      user: s?.user,
      attrs: s?.attrs ?? {},
      contexts: s?.contexts ?? {},
      crumbs: s?.crumbs ?? [],
      sent: s?.sent ?? new WeakSet(),
      minute: 0,
      count: 0,
    };
    if (!installed) {
      installed = true;
      install();
    }
  });
}

function install(): void {
  const b = s!.o.breadcrumbs ?? {};
  const ours = (url: string) => !!s && url.startsWith((s.o.endpoint ?? 'https://ingest.zevsight.com').replace(/\/+$/, ''));
  if (b.console !== false) crumbs.console_(addBreadcrumb);
  if (b.clicks !== false) crumbs.clicks(addBreadcrumb);
  if (b.navigation !== false) crumbs.navigation(addBreadcrumb, () => {});
  if (b.http !== false) crumbs.http(addBreadcrumb, ours);

  addEventListener('error', (e) => {
    // A failed <img> or <script> is an Event, not an ErrorEvent: skip it.
    if (!(e instanceof ErrorEvent)) return;
    const err = e.error ?? (e.message ? { name: 'Error', message: e.message, stack: e.filename ? `@${e.filename}:${e.lineno}:${e.colno}` : '' } : null);
    if (!err) return;
    capture(err, { handled: false, mechanism: 'onerror' });
  });
  addEventListener('unhandledrejection', (e) => capture(e.reason, { handled: false, mechanism: 'onunhandledrejection' }, 'UnhandledRejection'));
  const away = () => s?.t.beacon();
  addEventListener('pagehide', away);
  addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && away());
}

function ignored(message: string): boolean {
  // A cross-origin script's error: the browser hides everything about it.
  if (/^Script error\.?$/.test(message)) return true;
  if (/ResizeObserver loop/.test(message)) return true;
  return (s?.o.ignoreErrors ?? []).some((p) => (typeof p === 'string' ? message.includes(p) : p.test(message)));
}

function allowed(): boolean {
  const st = s!;
  const m = Math.floor(Date.now() / 60_000);
  if (m !== st.minute) (st.minute = m), (st.count = 0);
  return ++st.count <= st.o.maxErrorsPerMinute;
}

function common(): Record<string, string> {
  const a: Record<string, string> = { ...s!.attrs, 'session.id': s!.session, 'sdk.name': 'zevsight.browser', 'sdk.version': VERSION };
  if (s!.o.release) a.release = s!.o.release;
  if (s!.user?.id) a['user.id'] = s!.user.id;
  return a;
}

function send(e: ZevSightEvent): void {
  const out = s!.o.beforeSend ? safe(() => s!.o.beforeSend!(e)) : e;
  if (out) s!.t.push(out);
}

function capture(err: unknown, opts: CaptureOptions = {}, fallbackType?: string): void {
  safe(() => {
    if (!s) return;
    if (err && typeof err === 'object') {
      if (s.sent.has(err)) return; // the same error caught twice (a boundary, then window)
      s.sent.add(err);
    }
    const exceptions = toExceptions(err, s.inApp, fallbackType);
    if (ignored(exceptions[0]?.value ?? '')) return;
    for (const x of exceptions) if (x.value) x.value = redact(x.value);
    if (Math.random() >= s.o.sampleRate || !allowed()) return;
    send(errorEvent({ exceptions }, opts));
  });
}

function errorEvent(body: ErrorBody, opts: CaptureOptions): ZevSightEvent {
  const st = s!;
  const page: Record<string, string> = { url: crumbs.bareUrl(location.href) };
  if (st.attrs.route) page.route = st.attrs.route;
  const contexts: Record<string, Record<string, string>> = {
    browser: { user_agent: navigator.userAgent, language: navigator.language },
    page,
    screen: { width: String(screen.width), height: String(screen.height) },
    ...st.contexts,
    ...opts.contexts,
  };
  return {
    type: 'error',
    service: st.o.service,
    environment: st.o.environment,
    ts: new Date().toISOString(),
    attrs: { ...common(), ...opts.attrs },
    body: {
      ...body,
      handled: opts.handled ?? true,
      mechanism: opts.mechanism ?? 'manual',
      platform: 'javascript',
      release: st.o.release,
      dist: st.o.dist,
      user: st.user,
      session_id: st.session,
      fingerprint: opts.fingerprint,
      breadcrumbs: st.crumbs.slice(),
      contexts,
    },
  };
}

/** Reports an error you caught. Never throws. */
export function captureException(err: unknown, opts?: CaptureOptions): void {
  capture(err, { handled: true, ...opts });
}

/** Reports something that is not an exception, as an error event without a stack. */
export function captureMessage(message: string, opts?: CaptureOptions): void {
  safe(() => {
    if (!s || ignored(message) || Math.random() >= s.o.sampleRate || !allowed()) return;
    send(errorEvent({ message: String(message).slice(0, 8192) }, opts ?? {}));
  });
}

/** Who is using the app: errors and logs carry user.id. Pass null when they sign out. */
export function setUser(user: User | null): void {
  if (s) s.user = user ?? undefined;
}

/** An attribute on every event from now on (searchable as attrs.<key>). */
export function setTag(key: string, value: string | null): void {
  if (!s) return;
  if (value == null) delete s.attrs[key];
  else s.attrs[key] = String(value).slice(0, 8192);
}

/** The route pattern on screen ("/projects/:id"), for errors and logs. */
export function setRoute(route: string | null): void {
  setTag('route', route);
}

/** A context section on every error from now on. Pass null to remove it. */
export function setContext(name: string, values: Record<string, string> | null): void {
  if (!s) return;
  if (values == null) delete s.contexts[name];
  else s.contexts[name] = values;
}

let inHook = false;

/**
 * Something that happened, kept for the next error (the last
 * maxBreadcrumbs). Credentials and email addresses are removed, then
 * beforeBreadcrumb may change or drop it.
 */
export function addBreadcrumb(b: Omit<Breadcrumb, 'ts'> & { ts?: string }): void {
  // inHook: a beforeBreadcrumb that logs must not call itself.
  if (!s || inHook) return;
  let crumb: Breadcrumb | null | undefined = { ts: new Date().toISOString(), ...b };
  if (crumb.message) crumb.message = redact(String(crumb.message));
  if (crumb.data) crumb.data = Object.fromEntries(Object.entries(crumb.data).map(([k, v]) => [k, redact(String(v))]));
  const hook = s.o.beforeBreadcrumb;
  if (hook) {
    inHook = true;
    const c = crumb;
    crumb = safe(() => hook(c)); // a hook that throws drops it
    inHook = false;
  }
  if (!crumb) return;
  s.crumbs.push(crumb);
  if (s.crumbs.length > s.o.maxBreadcrumbs) s.crumbs.splice(0, s.crumbs.length - s.o.maxBreadcrumbs);
}

function log(level: Level, message: string, attrs?: Record<string, string>): void {
  safe(() => {
    if (!s) return;
    addBreadcrumb({ category: 'log', level: level === 'warn' ? 'warning' : level, message: message.slice(0, 300) });
    send({ type: 'log', service: s.o.service, environment: s.o.environment, ts: new Date().toISOString(), severity: level, attrs: { ...common(), ...attrs }, body: { message: String(message) } });
  });
}

/** Log lines from the browser, next to your server's (same session.id). */
export const logger = {
  debug: (m: string, a?: Record<string, string>) => log('debug', m, a),
  info: (m: string, a?: Record<string, string>) => log('info', m, a),
  warn: (m: string, a?: Record<string, string>) => log('warn', m, a),
  error: (m: string, a?: Record<string, string>) => log('error', m, a),
};

/** Sends what is queued now. Resolves when done; never rejects. */
export function flush(): Promise<void> {
  return s ? s.t.flush() : Promise.resolve();
}

/** This page's session id (also attrs.session.id on every event). */
export function getSessionId(): string | undefined {
  return s?.session;
}

/** For tests: forget everything (hooks already installed stay). */
export function _reset(): void {
  s = null;
}
