// Keeps the audio files in this browser, so that matches can be played without uploading anything.
const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("listen2-audio", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction("files", mode);
      const request = work(transaction.objectStore("files"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export const keepAudio = (hash: string, file: Blob) => run("readwrite", (store) => store.put(file, hash));
export const findAudio = (hash: string) => run<Blob | undefined>("readonly", (store) => store.get(hash));
export const dropAudio = (hash: string) => run("readwrite", (store) => store.delete(hash));
export const storedAudio = async () => (await run("readonly", (store) => store.getAllKeys())) as string[];
