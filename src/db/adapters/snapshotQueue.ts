/** Serializes snapshots so an older write cannot finish after a newer one.
 * Once a write fails the queue stays failed: callers must not report durability. */
export class SnapshotQueue {
  private pending: Promise<void> = Promise.resolve();

  enqueue(write: () => Promise<void>): Promise<void> {
    this.pending = this.pending.then(write);
    return this.pending;
  }

  flush(): Promise<void> {
    return this.pending;
  }
}
