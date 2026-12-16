/** Reject asynchronous callbacks: database transactions cannot span an event-loop turn. */
export function assertSynchronousCallback(fn: () => unknown): void {
  if (fn.constructor?.name === 'AsyncFunction') {
    throw new Error('Transaction callbacks must be synchronous');
  }
}

export function assertSynchronousResult(value: unknown): void {
  if (value !== null && (typeof value === 'object' || typeof value === 'function') &&
      typeof (value as { then?: unknown }).then === 'function') {
    throw new Error('Transaction callbacks must not return a promise');
  }
}
