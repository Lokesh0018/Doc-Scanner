/** Tiny IndexedDB key/value store for the persistent upload queue (files are stored as Blobs). */
const DB = 'shm-docscan';
const STORE = 'uploads';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'key' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = () => reject(tx.error);
  }).finally(() => db.close());
}

export const idbPut = <T>(v: T) => run('readwrite', s => s.put(v)).then(() => undefined).catch(() => undefined);
export const idbDelete = (key: string) => run('readwrite', s => s.delete(key)).then(() => undefined).catch(() => undefined);
export const idbAll = <T>() => run<T[]>('readonly', s => s.getAll() as IDBRequest<T[]>).catch(() => [] as T[]);
