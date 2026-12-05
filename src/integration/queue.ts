/**
 * Plug-in hooks are synchronous, but real apps answer over the network.
 * `TaskQueue` lets a plug-in queue async work from inside a hook:
 *
 * - work for the same key (e.g. a resident id) runs in order,
 * - at most `concurrency` tasks run at once,
 * - `flush()` resolves when everything queued so far (and anything those
 *   tasks queue in turn) has finished. The runner calls it every sim hour,
 *   so the town never runs ahead of the app.
 */
export class TaskQueue {
  readonly errors: unknown[] = [];
  private readonly chains = new Map<string | number, Promise<void>>();
  private inflight: Promise<void>[] = [];
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  /** Tasks allowed to run at once; set to 1 for a fixed, repeatable order. */
  constructor(public concurrency = 6) {}

  push(key: string | number, fn: () => Promise<unknown>): void {
    const prev = this.chains.get(key) ?? Promise.resolve();
    const next = prev
      .then(() => this.limited(fn))
      .catch((err) => {
        this.errors.push(err);
      });
    this.chains.set(key, next);
    this.inflight.push(next);
  }

  async flush(): Promise<void> {
    while (this.inflight.length > 0) {
      const batch = this.inflight;
      this.inflight = [];
      await Promise.all(batch);
    }
    this.chains.clear();
  }

  private async limited(fn: () => Promise<unknown>): Promise<void> {
    if (this.active >= this.concurrency) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active++;
    try {
      await fn();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}
