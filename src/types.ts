/** A stack frame, innermost first (the engine's order). */
export interface Frame {
  function?: string;
  file?: string;
  line?: number;
  column?: number;
  in_app?: boolean;
}

export interface Exception {
  type: string;
  value?: string;
  frames?: Frame[];
}

export interface Breadcrumb {
  ts: string;
  /** navigation, http, ui.click, console, log or your own. */
  category: string;
  level?: 'debug' | 'info' | 'warning' | 'error';
  message?: string;
  data?: Record<string, string>;
}

/** Who saw it: your own id for the user (not an email or a name). */
export interface User {
  id: string;
}

/** The body of an error event (engine ADR 0010). */
export interface ErrorBody {
  exceptions?: Exception[];
  message?: string;
  handled?: boolean;
  mechanism?: string;
  platform?: string;
  release?: string;
  dist?: string;
  user?: User;
  session_id?: string;
  fingerprint?: string[];
  breadcrumbs?: Breadcrumb[];
  contexts?: Record<string, Record<string, string>>;
}

/** One event as sent to /v1/ingest/client. */
export interface ZevSightEvent {
  type: 'error' | 'log';
  service: string;
  environment: string;
  ts: string;
  severity?: string;
  attrs?: Record<string, string>;
  body: ErrorBody | { message: string; [k: string]: unknown };
}

export interface Options {
  /** The client key (zsc_…). Public: it is safe in the page. */
  key: string;
  /** The service this app is, as in ZevSight (lower case, digits, . _ -). */
  service: string;
  /** Default: production. */
  environment?: string;
  /** The version running: a git sha or a version. Ties errors to deploys. */
  release?: string;
  dist?: string;
  /** Default: https://ingest.zevsight.com */
  endpoint?: string;
  /** Share of errors sent, 0 to 1. Default 1. */
  sampleRate?: number;
  /** Change or drop (return null) an event before it is sent. */
  beforeSend?: (event: ZevSightEvent) => ZevSightEvent | null;
  /** Change or drop (return null) a breadcrumb before it is kept. */
  beforeBreadcrumb?: (breadcrumb: Breadcrumb) => Breadcrumb | null;
  /** Errors whose message matches are not sent. */
  ignoreErrors?: Array<string | RegExp>;
  /** Which files are your code. Default: same origin, not node_modules. */
  inApp?: (file: string) => boolean;
  /** Breadcrumbs kept for the next error. Default 50, at most 100. */
  maxBreadcrumbs?: number;
  /** Automatic breadcrumbs, each on by default. */
  breadcrumbs?: { console?: boolean; clicks?: boolean; navigation?: boolean; http?: boolean };
  /** Most errors sent per minute from one page. Default 30. */
  maxErrorsPerMinute?: number;
  /** false: capture nothing (for example in development). */
  enabled?: boolean;
}

export type Level = 'debug' | 'info' | 'warn' | 'error';
