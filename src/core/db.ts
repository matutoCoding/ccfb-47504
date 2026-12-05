// ============================================================
// IndexedDB 持久化: 节目(Show) + 音乐资源(Blob)
// ============================================================
import type { Show } from './types';

const DB_NAME = 'water-curtain-studio';
const DB_VERSION = 1;
const STORE_SHOWS = 'shows';
const STORE_ASSETS = 'assets';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_SHOWS)) {
        const s = db.createObjectStore(STORE_SHOWS, { keyPath: 'id' });
        s.createIndex('updatedAt', 'updatedAt');
      }
      if (!db.objectStoreNames.contains(STORE_ASSETS)) {
        db.createObjectStore(STORE_ASSETS); // key = assetKey, value = Blob
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export const db = {
  async listShows(): Promise<Show[]> {
    const all = await tx<Show[]>(STORE_SHOWS, 'readonly', (s) => s.getAll() as IDBRequest<Show[]>);
    return (all || []).sort((a, b) => b.updatedAt - a.updatedAt);
  },
  async getShow(id: string): Promise<Show | undefined> {
    return tx<Show | undefined>(STORE_SHOWS, 'readonly', (s) => s.get(id) as IDBRequest<Show | undefined>);
  },
  async putShow(show: Show): Promise<void> {
    await tx(STORE_SHOWS, 'readwrite', (s) => s.put(show));
  },
  async deleteShow(id: string): Promise<void> {
    await tx(STORE_SHOWS, 'readwrite', (s) => s.delete(id));
  },
  async putAsset(key: string, blob: Blob): Promise<void> {
    await tx(STORE_ASSETS, 'readwrite', (s) => s.put(blob, key));
  },
  async getAsset(key: string): Promise<Blob | undefined> {
    return tx<Blob | undefined>(STORE_ASSETS, 'readonly', (s) => s.get(key) as IDBRequest<Blob | undefined>);
  },
  async deleteAsset(key: string): Promise<void> {
    await tx(STORE_ASSETS, 'readwrite', (s) => s.delete(key));
  },
};

/** 导出节目为 JSON 文件 */
export function exportShowJSON(show: Show): void {
  const blob = new Blob([JSON.stringify(show, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${show.title.replace(/[\\/:*?"<>|\s]+/g, '_')}.wcs.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function importShowJSON(file: File): Promise<Show> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      try {
        const data = JSON.parse(String(r.result)) as Show;
        if (!data.venue || !Array.isArray(data.clips)) throw new Error('不是有效的节目文件');
        data.id = `show_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
        data.builtin = false;
        data.createdAt = Date.now();
        data.updatedAt = Date.now();
        resolve(data);
      } catch (e) {
        reject(e);
      }
    };
    r.onerror = () => reject(r.error);
    r.readAsText(file);
  });
}
