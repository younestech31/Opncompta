import { describe, expect, it, vi } from 'vitest';
import { SnapshotQueue } from '../snapshotQueue';

describe('snapshot queue', () => {
  it('waits for the preceding write before starting the next snapshot', async () => {
    const queue = new SnapshotQueue();
    const writes: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const first = queue.enqueue(async () => { writes.push('start1'); await gate; writes.push('end1'); });
    const second = queue.enqueue(async () => { writes.push('start2'); });
    await Promise.resolve();
    expect(writes).toEqual(['start1']);
    release();
    await Promise.all([first, second, queue.flush()]);
    expect(writes).toEqual(['start1', 'end1', 'start2']);
  });

  it('latches failure and does not report later writes as durable', async () => {
    const queue = new SnapshotQueue();
    const failure = new Error('storage full');
    const next = vi.fn(async () => {});
    await expect(queue.enqueue(async () => { throw failure; })).rejects.toThrow('storage full');
    await expect(queue.enqueue(next)).rejects.toThrow('storage full');
    await expect(queue.flush()).rejects.toThrow('storage full');
    expect(next).not.toHaveBeenCalled();
  });
});
