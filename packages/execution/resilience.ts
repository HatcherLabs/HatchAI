import { setTimeout as delay } from "node:timers/promises";

// Release the local waiter even when a provider ignores its signal. Only the
// caller can commit results. Cancellation cannot undo an external side effect.
export async function untilAborted<T>(
  signal: AbortSignal,
  start: () => Promise<T>,
): Promise<T> {
  signal.throwIfAborted();
  const stopped = Promise.withResolvers<never>();
  const stop = () => stopped.reject(signal.reason);
  signal.addEventListener("abort", stop, { once: true });
  try {
    let work: Promise<T>;
    try {
      work = start();
    } catch (error) {
      work = Promise.reject(error);
    }
    const result = await Promise.race([stopped.promise, work]);
    signal.throwIfAborted();
    return result;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

export async function withDeadline<T>(
  ms: number,
  parent: AbortSignal,
  start: (signal: AbortSignal) => Promise<T>,
) {
  const timeout = new AbortController();
  const expire = () =>
    timeout.abort(new DOMException("Deadline exceeded", "TimeoutError"));
  const signal = AbortSignal.any([parent, timeout.signal]);
  if (ms <= 0) expire();
  const timer = setTimeout(expire, Math.ceil(ms));
  try {
    return await untilAborted(signal, () => start(signal));
  } finally {
    clearTimeout(timer);
  }
}

type Priority = "interactive" | "background";
type Pending = { priority: Priority; start: () => void };

// Per host. Leave one of four slots for a user, including while feeds back off.
export class ReadPool {
  private queue: Pending[] = [];
  private active = 0;
  private background = 0;
  private drain() {
    while (this.active < 4 && this.queue.length) {
      const first = this.queue.findIndex((q) => q.priority === "interactive");
      if (first === -1 && this.background >= 3) return;
      this.queue.splice(Math.max(0, first), 1)[0].start();
    }
  }
  async run<T>(
    priority: Priority,
    signal: AbortSignal,
    read: () => Promise<T>,
  ): Promise<T> {
    signal.throwIfAborted();
    if (
      this.queue.length >= 64 &&
      (priority === "background" || this.active === 4)
    )
      throw Error("Read queue full");
    const result = Promise.withResolvers<T>();
    const pending: Pending = {
      priority,
      start: () => {
        signal.removeEventListener("abort", cancel);
        this.active++;
        if (priority === "background") this.background++;
        const release = () => {
          this.active--;
          if (priority === "background") this.background--;
          this.drain();
        };
        untilAborted(signal, read).then(
          (value) => {
            release();
            result.resolve(value);
          },
          (error) => {
            release();
            result.reject(error);
          },
        );
      },
    };
    const cancel = () => {
      const index = this.queue.indexOf(pending);
      if (index !== -1) this.queue.splice(index, 1);
      result.reject(signal.reason);
    };
    signal.addEventListener("abort", cancel, { once: true });
    this.queue.push(pending);
    this.drain();
    return result.promise;
  }
}

// One extra request across all pages and subrequests of a logical read.
// Only Google GETs and HTTP MCP tools/list opt in. Never wrap a tool call.
export class ReadBudget {
  retries = 0;
  private expires: number;
  constructor(ms: number) {
    this.expires = performance.now() + ms;
  }
  check() {
    if (performance.now() >= this.expires)
      throw new DOMException("Read deadline exceeded", "TimeoutError");
  }
  async fetch(
    signal: AbortSignal,
    request: () => Promise<Response>,
  ): Promise<Response> {
    signal.throwIfAborted();
    this.check();
    let wait = 150;
    let response: Response | undefined;
    let failure: unknown;
    try {
      response = await request();
      if (
        this.retries ||
        ![408, 429, 500, 502, 503, 504].includes(response.status)
      )
        return response;
      const after = response.headers.get("Retry-After")?.trim();
      if (after) {
        const ms = /^\d+$/.test(after)
          ? Number(after) * 1000
          : Date.parse(after) - Date.now();
        if (!Number.isFinite(ms)) return response;
        wait = Math.max(wait, ms);
      }
    } catch (error) {
      const code = (error as { cause?: { code?: string } })?.cause?.code;
      if (
        this.retries ||
        !code ||
        ![
          "ECONNRESET",
          "EAI_AGAIN",
          "ETIMEDOUT",
          "UND_ERR_CONNECT_TIMEOUT",
          "UND_ERR_SOCKET",
        ].includes(code)
      )
        throw error;
      failure = error;
    }
    const fail = () => {
      if (response) return response;
      throw failure;
    };
    if (performance.now() + wait >= this.expires) return fail();
    void response?.body?.cancel().catch(() => {});
    await delay(wait, undefined, { signal });
    signal.throwIfAborted();
    if (performance.now() >= this.expires || this.retries) return fail();
    this.retries++;
    return request();
  }
}
