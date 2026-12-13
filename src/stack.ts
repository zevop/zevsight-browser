import type { Exception, Frame } from './types';

const MAX_FRAMES = 50;
// Chrome, Edge, Node: "    at fn (https://x/app.js:10:5)", "    at https://x/app.js:10:5"
const V8 = /^\s*at (?:(.+?) \()?((?:[a-z][\w+.-]*:|\/).*?):(\d+):(\d+)\)?\s*$/i;
// Firefox, Safari: "fn@https://x/app.js:10:5", "@https://x/app.js:10:5"
const GECKO = /^\s*(.*?)@(.*?):(\d+):(\d+)\s*$/;

/** The frames of a stack string, innermost first. Lines it cannot read are skipped. */
export function parseStack(stack: string | undefined, inApp: (file: string) => boolean): Frame[] {
  const frames: Frame[] = [];
  if (!stack) return frames;
  for (const line of stack.split('\n')) {
    const m = V8.exec(line) || GECKO.exec(line);
    if (!m) continue;
    const file = m[2]!;
    let fn = (m[1] || '').replace(/^async /, '').replace(/^new /, '');
    // Gecko's anonymous-function markers: "render/<", "x/y<".
    fn = fn.replace(/[/<]+$/, '');
    const f: Frame = { file, line: +m[3]!, column: +m[4]! };
    if (fn && fn !== '<anonymous>') f.function = fn;
    f.in_app = inApp(file);
    frames.push(f);
    if (frames.length === MAX_FRAMES) break;
  }
  return frames;
}

/** Same origin and not a dependency: the default "this is your code". */
export function defaultInApp(file: string): boolean {
  try {
    const u = new URL(file, location.href);
    return u.origin === location.origin && !/\/node_modules\/|\/\.vite\/deps\//.test(u.pathname);
  } catch {
    return false;
  }
}

function str(v: unknown): string {
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

/** An Error (and its causes) as exceptions; anything else thrown as one exception without frames. */
export function toExceptions(err: unknown, inApp: (file: string) => boolean, fallbackType = 'Error'): Exception[] {
  const out: Exception[] = [];
  let e: unknown = err;
  const seen = new Set<unknown>();
  while (e != null && out.length < 5 && !seen.has(e)) {
    seen.add(e);
    if (e instanceof Error || (typeof e === 'object' && typeof (e as Error).message === 'string' && typeof (e as Error).stack === 'string')) {
      const x = e as Error;
      out.push({ type: x.name || x.constructor?.name || 'Error', value: x.message, frames: parseStack(x.stack, inApp) });
      e = (x as { cause?: unknown }).cause;
    } else {
      out.push({ type: fallbackType, value: str(e).slice(0, 1024) });
      break;
    }
  }
  return out;
}
