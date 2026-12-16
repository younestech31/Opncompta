const IDB_NAME = 'notaire_treasury_wasm_v1';
const IDB_STORE = 'sqlite_snapshots';
const IDB_KEY = 'active_db';

/** Preview storage, preserving the historical IndexedDB location and format. */
export class IndexedDbSnapshotStore {
  private open(): Promise<IDBDatabase> {
    if (typeof indexedDB === 'undefined') {
      return Promise.reject(new Error('IndexedDB غير متاح؛ لا يمكن حفظ البيانات المحلية.'));
    }
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE);
      };
      let blocked = false;
      req.onsuccess = () => { if (blocked) req.result.close(); else resolve(req.result); };
      req.onerror = () => reject(req.error ?? new Error('فشل فتح التخزين المحلي.'));
      req.onblocked = () => { blocked = true; reject(new Error('فتح التخزين المحلي محجوب بنافذة أخرى.')); };
    });
  }

  async load(): Promise<Uint8Array | null> {
    const db = await this.open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
        req.onsuccess = () => {
          if (req.result === undefined) resolve(null);
          else if (req.result instanceof Uint8Array) resolve(req.result);
          else reject(new Error('صيغة لقطة قاعدة البيانات المخزنة غير صالحة.'));
        };
        req.onerror = () => reject(req.error ?? new Error('تعذرت قراءة قاعدة البيانات المحلية.'));
        tx.onabort = () => reject(tx.error ?? new Error('أُلغيت قراءة قاعدة البيانات المحلية.'));
      });
    } finally { db.close(); }
  }

  /** Atomic compare-and-swap: never overwrite a snapshot changed by another instance. */
  async saveIfUnchanged(expected: Uint8Array | null, next: Uint8Array): Promise<void> {
    const db = await this.open();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        const store = tx.objectStore(IDB_STORE);
        const read = store.get(IDB_KEY);
        let conflict = false;
        read.onsuccess = () => {
          const current: unknown = read.result;
          const matches = expected === null
            ? current === undefined
            : current instanceof Uint8Array && current.length === expected.length &&
              current.every((byte, index) => byte === expected[index]);
          if (!matches) {
            conflict = true;
            tx.abort();
            return;
          }
          store.put(next, IDB_KEY);
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('تعذر حفظ قاعدة البيانات المحلية.'));
        tx.onabort = () => reject(conflict
          ? new Error('تغيرت قاعدة المعاينة في نافذة أخرى؛ أوقف العمل واحتفظ بنسخة من البيانات الحالية قبل إعادة التحميل.')
          : tx.error ?? new Error('أُلغي حفظ قاعدة البيانات المحلية.'));
      });
    } finally { db.close(); }
  }
}
