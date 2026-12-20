// What the SDK collects by itself (console lines, breadcrumbs, exception
// messages) goes through here before it is kept, so credentials, email
// addresses and request payloads stay on the device.

const HIDDEN = '[redacted]';
/** Longer text is cut before the patterns run, to bound their cost. */
const MAX_TEXT = 10_000;

// Object keys whose value is never kept.
const SECRET = 'password|passwd|passcode|pin|otp|secret|token|access_?token|refresh_?token|id_?token|api_?key|authorization|cookie|set-cookie';
const PAYLOAD = 'request|response|variables|headers|body';
const HIDDEN_KEY = new RegExp(`^(?:${SECRET}|${PAYLOAD})$`, 'i');

const RULES: Array<[RegExp, string]> = [
  // A payload serialised into a string: graphql-request and others put
  // {"response":…,"request":{"variables":…}} in the error's message. What
  // follows can't be told apart without parsing, so the rest goes.
  [new RegExp(`(\\\\?"(?:${PAYLOAD})\\\\?"\\s*:\\s*)[[{"\\\\][\\s\\S]*$`, 'i'), `$1${HIDDEN}`],
  [new RegExp(`(\\\\?"(?:${SECRET})\\\\?"\\s*:\\s*)(?:"(?:[^"\\\\]|\\\\.)*"?|\\\\"[^"\\\\]*(?:\\\\")?|[\\w.-]+)`, 'gi'), `$1${HIDDEN}`],
  [/\b(Bearer)\s+[\w.~+/=-]{6,}/gi, `$1 ${HIDDEN}`],
  [/\b(Basic)\s+[\w+/=-]{16,}/gi, `$1 ${HIDDEN}`],
  [/\beyJ[\w-]{5,}\.[\w-]+(?:\.[\w-]*)?/g, HIDDEN],
  [/\b(?:zs[a-z]|sk|pk|rk|gh[a-z])_[\w-]{8,}/g, HIDDEN],
  // key= and code= only in a URL: "code=404" in a sentence is worth keeping.
  [/([?&#][\w-]{0,30}(?:key|code|state|sig|signature)=)[^&\s"'#]+/gi, `$1${HIDDEN}`],
  [/\b([\w-]{0,30}(?:token|secret|password|api_?key)=)[^&\s"'#]+/gi, `$1${HIDDEN}`],
  [/[\w.+-]{1,64}(?:@|%40)(?:[a-z\d-]{1,63}\.){1,8}[a-z]{2,24}\b/gi, '[email]'],
];

/** Text without credentials, email addresses or serialised payloads. */
export function redact(s: string): string {
  let out = s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) : s;
  for (const [re, to] of RULES) out = out.replace(re, to);
  return out;
}

const errorText = (e: Error) => `${e.name}: ${e.message}`;

/** A console argument as text: errors as name and message, objects without their secrets and payloads. */
export function text(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v instanceof Error) return errorText(v);
  try {
    return (
      JSON.stringify(v, function (this: Record<string, unknown>, k: string, x: unknown) {
        // The value before toJSON: axios's toJSON includes the request.
        const raw = this[k];
        if (raw instanceof Error) return redact(errorText(raw));
        return x != null && HIDDEN_KEY.test(k) ? HIDDEN : x;
      }) ?? String(v)
    );
  } catch {
    return String(v);
  }
}
