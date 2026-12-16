import { afterEach, describe, expect, it, vi } from 'vitest';
import { decryptBytesFromBrowserBackup, encryptBytesForBrowserBackup, triggerBlobDownload } from '../browserCryptoBackup';

afterEach(() => vi.unstubAllGlobals());

describe('preview encrypted export', () => {
  it('exports exactly the selected bytes, not other data in the same backing buffer', async () => {
    const buffer = new Uint8Array([91, 92, 1, 2, 3, 93, 94]);
    const view = buffer.subarray(2, 5);
    const encrypted = await encryptBytesForBrowserBackup(view, 'test-passphrase');
    expect(await decryptBytesFromBrowserBackup(encrypted, 'test-passphrase')).toEqual(new Uint8Array([1, 2, 3]));
    await expect(decryptBytesFromBrowserBackup(encrypted, 'incorrect-passphrase')).rejects.toThrow();
    const modified = encrypted.slice();
    modified[modified.length - 1] ^= 1;
    await expect(decryptBytesFromBrowserBackup(modified, 'test-passphrase')).rejects.toThrow();
  });
  it('uses the selected byte range for Blob download', async () => {
    const capture = vi.fn((_blob: Blob) => 'blob:test');
    const node = { click: vi.fn(), href: '', download: '' };
    vi.stubGlobal('URL', { createObjectURL: capture, revokeObjectURL: vi.fn() });
    vi.stubGlobal('document', { createElement: () => node, body: { appendChild: vi.fn(), removeChild: vi.fn() } });
    vi.useFakeTimers();
    try {
      triggerBlobDownload(new Uint8Array([7, 8, 9, 10]).subarray(1, 3), 'export.bin', 'application/octet-stream');
      const blob = capture.mock.calls[0][0] as Blob;
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([8, 9]));
      expect(node.click).toHaveBeenCalledOnce();
      vi.runAllTimers();
    } finally { vi.useRealTimers(); }
  });
});
