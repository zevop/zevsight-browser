import { describe, expect, it } from 'vitest';
import { redact, text } from '../src/redact';

/** What graphql-request throws: the payload is in the message and on the object. */
class ClientError extends Error {
  constructor(public response: unknown, public request: unknown) {
    super(`Not allowed: ${JSON.stringify({ response, request })}`);
    this.name = 'ClientError';
  }
}
const err = new ClientError({ errors: [{ message: 'Not allowed' }], status: 200 }, { query: 'mutation X', variables: { email: 'ada@example.com', note: 'private words' } });
const line = (...args: unknown[]) => redact(args.map(text).join(' '));

describe('redact', () => {
  it('drops the payload graphql-request puts in an error, however it is logged', () => {
    expect(line('failed', err)).toBe('failed ClientError: Not allowed: {"response":[redacted]');
    const { response, request } = err;
    for (const s of [line(err.message), line({ err }), line([err]), line({ response, request }), line(JSON.stringify({ request })), line({ msg: JSON.stringify({ request }) })]) {
      expect(s).not.toMatch(/private words|ada@|mutation X/);
    }
  });

  it('uses an error, not its toJSON', () => {
    const axios = Object.assign(new Error('Request failed'), { toJSON: () => ({ config: { data: 'private words' } }) });
    expect(line({ error: axios })).toBe('{"error":"Error: Request failed"}');
  });

  it('removes credentials and addresses', () => {
    for (const [from, to] of [
      ['Authorization: Bearer abc.def-123', 'Authorization: Bearer [redacted]'],
      ['key zsi_abcdefgh12345 and sk_live_abcdefgh', 'key [redacted] and [redacted]'],
      ['jwt eyJhbGciOi.eyJzdWIi.c2ln', 'jwt [redacted]'],
      ['GET /cb?code=x1&state=y2&page=2', 'GET /cb?code=[redacted]&state=[redacted]&page=2'],
      ['access_token=abc;', 'access_token=[redacted]'],
      ['to ada.l+1@mail.example.com.', 'to [email].'],
      ['{"password":"a\\"b","ok":1}', '{"password":[redacted],"ok":1}'],
    ] as const) expect(redact(from)).toBe(to);
    expect(line({ user: { password: 'hunter2', plan: 'pro' } })).toBe('{"user":{"password":[redacted],"plan":"pro"}}');
  });

  it('keeps ordinary text', () => {
    for (const s of ['Request failed with code=404', 'loaded @zevsight/browser@0.2.0', 'The response was slow', 'Basic plan selected', "Cannot read property 'token' of undefined"]) expect(redact(s)).toBe(s);
  });

  it('stays fast on long text', () => {
    const start = Date.now();
    for (const s of ['a-'.repeat(50_000), 'a.'.repeat(50_000), '"'.repeat(100_000), '"token":"' + '\\'.repeat(50_000), '?a'.repeat(50_000)]) redact(s);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});
