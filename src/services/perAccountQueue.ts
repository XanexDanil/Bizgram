export class PerAccountTaskQueue<T> {
  private queues = new Map<string, T[]>();
  private running = new Map<string, boolean>();

  enqueue(
    accountId: string,
    task: T,
    worker: (accountId: string, task: T) => Promise<void>,
    onError?: (accountId: string, task: T, err: unknown) => void
  ): void {
    const list = this.queues.get(accountId) ?? [];
    list.push(task);
    this.queues.set(accountId, list);
    void this.drain(accountId, worker, onError);
  }

  private async drain(
    accountId: string,
    worker: (accountId: string, task: T) => Promise<void>,
    onError?: (accountId: string, task: T, err: unknown) => void
  ): Promise<void> {
    if (this.running.get(accountId)) return;
    this.running.set(accountId, true);

    try {
      while ((this.queues.get(accountId)?.length ?? 0) > 0) {
        const next = this.queues.get(accountId)!.shift()!;
        try {
          await worker(accountId, next);
        } catch (err) {
          console.error(`[queue:${accountId}] task failed:`, err);
          onError?.(accountId, next, err);
        }
      }
    } finally {
      this.running.set(accountId, false);
    }
  }

  pendingCount(accountId: string): number {
    return this.queues.get(accountId)?.length ?? 0;
  }

  isRunning(accountId: string): boolean {
    return Boolean(this.running.get(accountId));
  }

  clear(accountId: string): void {
    this.queues.set(accountId, []);
  }
}
