export interface QueuedJob {
  id: string;
  run: () => Promise<void>;
}

export class JobQueue {
  private queue: QueuedJob[] = [];
  private active = false;

  get pendingCount(): number {
    return this.queue.length + (this.active ? 1 : 0);
  }

  enqueue(job: QueuedJob): number {
    this.queue.push(job);
    const position = this.queue.length + (this.active ? 1 : 0);
    void this.processNext();
    return position;
  }

  private async processNext(): Promise<void> {
    if (this.active) return;
    const next = this.queue.shift();
    if (!next) return;

    this.active = true;
    try {
      await next.run();
    } catch (err) {
      console.error(`[Queue] Job ${next.id} failed:`, err);
    } finally {
      this.active = false;
      void this.processNext();
    }
  }
}
