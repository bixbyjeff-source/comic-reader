import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

// Everything lives in IndexedDB, in separate stores so the home screen only
// ever reads small things (metadata + thumbnails), never the big comic files.
export interface ComicMeta {
  id: string;
  fileName: string;
  format: 'cbz' | 'pdf';
  size: number;
  title: string;
  subtitle?: string;
  pageCount?: number;
  status: 'processing' | 'ready' | 'error';
  error?: string;
  addedAt: number;
}

export interface Progress {
  id: string;
  page: number;
  finished: boolean;
  rtl: boolean;
  lastOpened: number;
}

interface Schema extends DBSchema {
  comics: { key: string; value: ComicMeta };
  files: { key: string; value: Blob };
  covers: { key: string; value: Blob };
  progress: { key: string; value: Progress };
}

let dbp: Promise<IDBPDatabase<Schema>> | undefined;
export function getDB() {
  return (dbp ??= openDB<Schema>('comic-reader', 1, {
    upgrade(db) {
      db.createObjectStore('comics', { keyPath: 'id' });
      db.createObjectStore('files');
      db.createObjectStore('covers');
      db.createObjectStore('progress', { keyPath: 'id' });
    },
  }));
}

// --- change notifications (the UI re-renders when something changes) ---
const listeners = new Set<() => void>();
export const onChange = (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); };
export const notify = () => listeners.forEach((cb) => cb());

export async function listComics(): Promise<ComicMeta[]> {
  return (await (await getDB()).getAll('comics')).sort((a, b) => b.addedAt - a.addedAt);
}
export async function getComic(id: string) { return (await getDB()).get('comics', id); }
export async function saveComic(meta: ComicMeta) { await (await getDB()).put('comics', meta); notify(); }
export async function putFile(id: string, blob: Blob) { await (await getDB()).put('files', blob, id); }
export async function getFile(id: string) { return (await getDB()).get('files', id); }
export async function putCover(id: string, blob: Blob) { await (await getDB()).put('covers', blob, id); }
export async function getCover(id: string) { return (await getDB()).get('covers', id); }
export async function getProgress(id: string) { return (await getDB()).get('progress', id); }
export async function listProgress() { return (await getDB()).getAll('progress'); }
// `refreshUi: false` is used while reading, so the library behind the reader doesn't re-render on every page.
export async function saveProgress(p: Progress, refreshUi = true) {
  await (await getDB()).put('progress', p);
  if (refreshUi) notify();
}

export async function removeComic(id: string) {
  const db = await getDB();
  const tx = db.transaction(['comics', 'files', 'covers', 'progress'], 'readwrite');
  await Promise.all([
    tx.objectStore('comics').delete(id),
    tx.objectStore('files').delete(id),
    tx.objectStore('covers').delete(id),
    tx.objectStore('progress').delete(id),
    tx.done,
  ]);
  notify();
}
