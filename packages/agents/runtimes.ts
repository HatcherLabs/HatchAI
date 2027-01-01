type Runtime = {
  readonly monitoring?: boolean;
  readonly busy: boolean;
  close(): Promise<void>;
};
type Slot<T> = {
  pending: Promise<T>;
  value?: T;
  users: number;
  last: number;
  scheduled: boolean;
};

// Reserve before the first await, including while a provider is starting.
// Check and detach synchronously so a new request never inherits a closing host.
export class AgentRuntimes<T extends Runtime> {
  private slots = new Map<string, Slot<T>>();
  private clock: () => number;
  private timer: ReturnType<typeof setInterval>;
  constructor(now = Date.now) {
    this.clock = now;
    this.timer = setInterval(() => void this.sweep(), 60000);
    this.timer.unref();
  }
  async use<R>(
    id: string,
    open: () => Promise<T>,
    work: (runtime: T) => Promise<R>,
    scheduled = false,
  ) {
    let slot = this.slots.get(id);
    if (!slot) {
      slot = { pending: open(), users: 0, last: this.clock(), scheduled };
      this.slots.set(id, slot);
      slot.pending.catch(() => this.slots.delete(id));
    }
    slot.users++;
    try {
      const value = (slot.value = await slot.pending);
      return await work(value);
    } finally {
      slot.last = this.clock();
      slot.users--;
    }
  }
  busy(id: string) {
    const s = this.slots.get(id);
    return !!s && (!!s.users || !s.value || s.value.busy);
  }
  async retire(id: string) {
    if (this.busy(id)) throw Error("Agent busy");
    const slot = this.slots.get(id);
    this.slots.delete(id);
    await slot?.value?.close();
  }
  async sweep() {
    for (const [id, s] of this.slots) {
      if (
        !s.scheduled &&
        !s.value?.monitoring &&
        this.clock() - s.last >= 600000 &&
        !this.busy(id)
      )
        await this.retire(id).catch(() =>
          console.warn("Could not close idle agent"),
        );
    }
  }
  async close() {
    clearInterval(this.timer);
    await Promise.allSettled(
      [...this.slots.values()].map(async (s) => (await s.pending).close()),
    );
    this.slots.clear();
  }
}
