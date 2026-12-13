import type { ZevSightEvent } from './types';

const MAX_QUEUE = 100;
const BATCH = 20;
const DELAY = 1000;
// keepalive and sendBeacon bodies are capped at 64 KiB by browsers.
const KEEPALIVE_MAX = 60_000;

function id(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

/**
 * Batches events to /v1/ingest/client: up to 20 a request, a second after
 * the first one queued. 429 and 503 wait (Retry-After) and retry; other
 * refusals drop the batch. The queue holds at most 100 events (oldest go
 * first). When the page is hidden, what is queued goes by sendBeacon.
 * Nothing here throws.
 */
export class Transport {
  private queue: ZevSightEvent[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sending: Promise<void> | null = null;
  private pausedUntil = 0;
  private backoff = 5000;
  private readonly url: string;

  constructor(
    endpoint: string,
    private readonly key: string,
    private readonly fetchFn: typeof fetch | undefined,
  ) {
    this.url = endpoint.replace(/\/+$/, '') + '/v1/ingest/client';
  }

  push(e: ZevSightEvent): void {
    this.queue.push(e);
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    if (this.queue.length >= BATCH) void this.flush();
    else this.schedule(DELAY);
  }

  private schedule(ms: number): void {
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.flush();
    }, ms);
  }

  /** Sends everything queued; resolves when done (never rejects). */
  async flush(): Promise<void> {
    if (this.sending) await this.sending;
    while (this.queue.length && Date.now() >= this.pausedUntil) {
      const batch = this.queue.splice(0, BATCH);
      this.sending = this.send(batch);
      await this.sending;
      this.sending = null;
    }
    if (this.queue.length) this.schedule(Math.max(DELAY, this.pausedUntil - Date.now()));
  }

  private async send(batch: ZevSightEvent[]): Promise<void> {
    if (!this.fetchFn) return;
    const body = JSON.stringify({ events: batch });
    try {
      const res = await this.fetchFn(this.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json', 'Idempotency-Key': id() },
        body,
        keepalive: body.length < KEEPALIVE_MAX,
      });
      if (res.status === 429 || res.status === 503) {
        const after = Number(res.headers.get('Retry-After'));
        this.retry(batch, after > 0 ? after * 1000 : this.backoff);
        return;
      }
      this.backoff = 5000;
    } catch {
      // Offline or blocked: keep it for later.
      this.retry(batch, this.backoff);
    }
  }

  private retry(batch: ZevSightEvent[], ms: number): void {
    this.pausedUntil = Date.now() + ms;
    this.backoff = Math.min(this.backoff * 2, 60_000);
    this.queue.unshift(...batch);
    if (this.queue.length > MAX_QUEUE) this.queue.length = MAX_QUEUE;
  }

  /** The page is going away: hand what is queued to the browser. */
  beacon(): void {
    const nav = globalThis.navigator;
    if (!this.queue.length || !nav?.sendBeacon) return;
    const url = `${this.url}?key=${encodeURIComponent(this.key)}`;
    while (this.queue.length) {
      const batch = this.queue.splice(0, BATCH);
      try {
        if (!nav.sendBeacon(url, JSON.stringify({ events: batch }))) return;
      } catch {
        return;
      }
    }
  }
}
