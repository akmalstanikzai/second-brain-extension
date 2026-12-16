// Minimal promise wrapper around IndexedDB. Two stores:
//   pages  — one record per normalized URL (metadata only)
//   chunks — text passages + their embedding vectors, indexed by pageId
import type { ChunkRecord, PageRecord } from "./messages";

// Internal name kept from the project's original working title: renaming it
// would orphan data already saved by existing installs.
const DB_NAME = "second-brain";
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const pages = db.createObjectStore("pages", { keyPath: "id" });
      pages.createIndex("lastVisited", "lastVisited");
      const chunks = db.createObjectStore("chunks", { keyPath: "id" });
      chunks.createIndex("pageId", "pageId");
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
    tx.onabort = () => reject(tx.error ?? new Error("transaction aborted"));
  });
}

function result<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getPage(id: string): Promise<PageRecord | undefined> {
  const db = await open();
  return result(db.transaction("pages").objectStore("pages").get(id));
}

export async function putPage(page: PageRecord): Promise<void> {
  const db = await open();
  const tx = db.transaction("pages", "readwrite");
  tx.objectStore("pages").put(page);
  await done(tx);
}

/** Atomically replaces a page and all of its chunks. */
export async function replacePage(page: PageRecord, chunks: ChunkRecord[]): Promise<void> {
  const db = await open();
  const tx = db.transaction(["pages", "chunks"], "readwrite");
  const chunkStore = tx.objectStore("chunks");
  const oldKeys = await result(chunkStore.index("pageId").getAllKeys(page.id));
  for (const k of oldKeys) chunkStore.delete(k);
  for (const c of chunks) chunkStore.put(c);
  tx.objectStore("pages").put(page);
  await done(tx);
}

export async function deletePages(ids: string[]): Promise<void> {
  const db = await open();
  const tx = db.transaction(["pages", "chunks"], "readwrite");
  const pages = tx.objectStore("pages");
  const chunkIndex = tx.objectStore("chunks").index("pageId");
  for (const id of ids) {
    pages.delete(id);
    const keys = await result(chunkIndex.getAllKeys(id));
    for (const k of keys) tx.objectStore("chunks").delete(k);
  }
  await done(tx);
}

export async function allPages(): Promise<PageRecord[]> {
  const db = await open();
  return result(db.transaction("pages").objectStore("pages").getAll());
}

export async function allChunks(): Promise<ChunkRecord[]> {
  const db = await open();
  return result(db.transaction("chunks").objectStore("chunks").getAll());
}

export async function listPages(offset: number, limit: number): Promise<PageRecord[]> {
  const db = await open();
  const index = db.transaction("pages").objectStore("pages").index("lastVisited");
  return new Promise((resolve, reject) => {
    const out: PageRecord[] = [];
    let skipped = false;
    const req = index.openCursor(null, "prev");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor || out.length >= limit) return resolve(out);
      if (!skipped && offset > 0) {
        skipped = true;
        cursor.advance(offset);
        return;
      }
      out.push(cursor.value as PageRecord);
      cursor.continue();
    };
  });
}

export async function counts(): Promise<{ pages: number; chunks: number }> {
  const db = await open();
  const tx = db.transaction(["pages", "chunks"]);
  const [pages, chunks] = await Promise.all([
    result(tx.objectStore("pages").count()),
    result(tx.objectStore("chunks").count()),
  ]);
  return { pages, chunks };
}

export async function clearAll(): Promise<void> {
  const db = await open();
  const tx = db.transaction(["pages", "chunks"], "readwrite");
  tx.objectStore("pages").clear();
  tx.objectStore("chunks").clear();
  await done(tx);
}
