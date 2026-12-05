import type { CalibrationPoint } from '../core/calibration';
import type { Control } from '../core/controls';
import type { UtmZone } from '../core/projection';
import type { TransformKind } from '../core/transform';

/**
 * Saved maps and tracks in the browser (IndexedDB). Data belongs to the page origin:
 * http://localhost:5173 (dev) and a deployed site have separate libraries.
 */

export interface SavedMap {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  image: Blob;
  imageName: string;
  width: number;
  height: number;
  zone: UtmZone | null;
  kind: TransformKind;
  points: CalibrationPoint[];
  controls: Control[];
}

export type SavedMapSummary = Pick<SavedMap, 'id' | 'name' | 'updatedAt' | 'width' | 'height'> & { trackCount: number };

export interface SavedTrack {
  id: string;
  mapId: string;
  name: string;
  color: string;
  /** Original GPX text: re-parsed on load, so parser improvements apply to old tracks. */
  gpx: string;
  createdAt: number;
}

const DB_NAME = 'rogaine-track-viewer';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('maps', { keyPath: 'id' });
      d.createObjectStore('tracks', { keyPath: 'id' }).createIndex('mapId', 'mapId');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });
}

function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const newId = () => crypto.randomUUID();

export async function listMaps(): Promise<SavedMapSummary[]> {
  const d = await db();
  const tx = d.transaction(['maps', 'tracks'], 'readonly');
  const maps = await result(tx.objectStore('maps').getAll() as IDBRequest<SavedMap[]>);
  const tracks = await result(tx.objectStore('tracks').getAll() as IDBRequest<SavedTrack[]>);
  const counts = new Map<string, number>();
  for (const t of tracks) counts.set(t.mapId, (counts.get(t.mapId) ?? 0) + 1);
  return maps
    .map((m) => ({ id: m.id, name: m.name, updatedAt: m.updatedAt, width: m.width, height: m.height, trackCount: counts.get(m.id) ?? 0 }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getMap(id: string): Promise<{ map: SavedMap; tracks: SavedTrack[] } | null> {
  const d = await db();
  const tx = d.transaction(['maps', 'tracks'], 'readonly');
  const map = await result(tx.objectStore('maps').get(id) as IDBRequest<SavedMap | undefined>);
  if (!map) return null;
  const tracks = await result(tx.objectStore('tracks').index('mapId').getAll(id) as IDBRequest<SavedTrack[]>);
  return { map, tracks: tracks.sort((a, b) => a.createdAt - b.createdAt) };
}

export async function putMap(map: SavedMap): Promise<void> {
  const tx = (await db()).transaction('maps', 'readwrite');
  tx.objectStore('maps').put(map);
  await done(tx);
}

/** Deletes the map and all its tracks. */
export async function deleteMap(id: string): Promise<void> {
  const d = await db();
  const tx = d.transaction(['maps', 'tracks'], 'readwrite');
  tx.objectStore('maps').delete(id);
  const keys = await result(tx.objectStore('tracks').index('mapId').getAllKeys(id));
  for (const k of keys) tx.objectStore('tracks').delete(k);
  await done(tx);
}

export async function putTrack(track: SavedTrack): Promise<void> {
  const tx = (await db()).transaction('tracks', 'readwrite');
  tx.objectStore('tracks').put(track);
  await done(tx);
}

export async function deleteTrack(id: string): Promise<void> {
  const tx = (await db()).transaction('tracks', 'readwrite');
  tx.objectStore('tracks').delete(id);
  await done(tx);
}

/** Asks the browser not to evict the library under storage pressure. */
export async function requestPersistence(): Promise<boolean> {
  return navigator.storage?.persist ? navigator.storage.persist() : false;
}
