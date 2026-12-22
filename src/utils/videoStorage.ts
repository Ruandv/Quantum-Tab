/**
 * Storage for the background video.
 * Videos are too large for chrome.storage.local, so the file itself lives in IndexedDB and
 * the background widget only stores a short marker pointing at it.
 */
const DB_NAME = 'quantum-tab-media';
const STORE_NAME = 'media';
const VIDEO_KEY = 'background-video';
const MARKER_PREFIX = 'video:';

/** A new marker per upload, so that replacing a video reloads it. */
export const createVideoMarker = (): string => `${MARKER_PREFIX}${Date.now()}`;

export const isVideoBackground = (background: string): boolean =>
  background.startsWith(MARKER_PREFIX);

const openDatabase = (): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const runTransaction = async <T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> => {
  const database = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, mode);
      const request = operation(transaction.objectStore(STORE_NAME));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
};

export const saveBackgroundVideo = async (video: Blob): Promise<void> => {
  await runTransaction('readwrite', (store) => store.put(video, VIDEO_KEY));
};

export const loadBackgroundVideo = (): Promise<Blob | undefined> =>
  runTransaction<Blob | undefined>('readonly', (store) => store.get(VIDEO_KEY));

export const deleteBackgroundVideo = async (): Promise<void> => {
  await runTransaction('readwrite', (store) => store.delete(VIDEO_KEY));
};
