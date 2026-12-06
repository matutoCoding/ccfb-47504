// IndexedDB 封装：场地 / 设备 / 节目单 / 图片 / 音频全部本地持久化
import type {
  AudioAsset,
  FountainDevice,
  ImageAsset,
  LightDevice,
  Projector,
  Show,
  Venue,
} from '../types';

const DB_NAME = 'water-show-studio';
const DB_VERSION = 1;

export const STORES = {
  venue: 'venue',
  fountains: 'fountains',
  projectors: 'projectors',
  lights: 'lights',
  shows: 'shows',
  images: 'images',
  audio: 'audio',
  meta: 'meta',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of Object.values(STORES)) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function putRecord<T>(store: string, key: string, value: T): Promise<void> {
  await tx(store, 'readwrite', (s) => s.put(value, key));
}

export async function getRecord<T>(store: string, key: string): Promise<T | undefined> {
  return tx<T | undefined>(store, 'readonly', (s) => s.get(key) as IDBRequest<T | undefined>);
}

export async function deleteRecord(store: string, key: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.delete(key));
}

export async function getAllRecords<T>(store: string): Promise<T[]> {
  return tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
}

export async function getAllKeys(store: string): Promise<string[]> {
  return tx<IDBValidKey[]>(store, 'readonly', (s) => s.getAllKeys()).then((ks) => ks.map(String));
}

// ---- 业务实体的便捷读写 ----

export const db = {
  loadVenue: () => getRecord<Venue>(STORES.venue, 'current'),
  saveVenue: (v: Venue) => putRecord(STORES.venue, 'current', v),

  listFountains: () => getAllRecords<FountainDevice>(STORES.fountains),
  saveFountain: (f: FountainDevice) => putRecord(STORES.fountains, f.id, f),
  deleteFountain: (id: string) => deleteRecord(STORES.fountains, id),

  listProjectors: () => getAllRecords<Projector>(STORES.projectors),
  saveProjector: (p: Projector) => putRecord(STORES.projectors, p.id, p),
  deleteProjector: (id: string) => deleteRecord(STORES.projectors, id),

  listLights: () => getAllRecords<LightDevice>(STORES.lights),
  saveLight: (l: LightDevice) => putRecord(STORES.lights, l.id, l),
  deleteLight: (id: string) => deleteRecord(STORES.lights, id),

  listShows: () => getAllRecords<Show>(STORES.shows),
  saveShow: (s: Show) => putRecord(STORES.shows, s.id, { ...s, updatedAt: Date.now() }),
  deleteShow: (id: string) => deleteRecord(STORES.shows, id),

  listImages: () => getAllRecords<ImageAsset>(STORES.images),
  saveImage: (img: ImageAsset) => putRecord(STORES.images, img.id, img),
  deleteImage: (id: string) => deleteRecord(STORES.images, id),

  listAudio: () => getAllRecords<AudioAsset>(STORES.audio),
  saveAudio: (a: AudioAsset) => putRecord(STORES.audio, a.id, a),
  deleteAudio: (id: string) => deleteRecord(STORES.audio, id),
  getAudio: (id: string) => getRecord<AudioAsset>(STORES.audio, id),

  getMeta: (key: string) => getRecord<unknown>(STORES.meta, key),
  setMeta: (key: string, value: unknown) => putRecord(STORES.meta, key, value),
};
