export type DownloadMode = 'merged' | 'video' | 'audio' | 'direct';
export type DownloadStatus = 'queued' | 'downloading' | 'paused' | 'muxing' | 'saving' | 'completed' | 'error';

export interface DownloadTask {
  id: string;
  bvid: string;
  aid: number;
  cid: number;
  page: number;
  partTitle: string;
  title: string;
  owner: string;
  multipleParts: boolean;
  duration: number;
  qualityId: number;
  videoCodecs: string;
  audioCodecs: string;
  mode: DownloadMode;
  status: DownloadStatus;
  phase: string;
  progress: number;
  downloaded: number;
  total: number;
  outputName: string;
  error: string;
  requiredOrigins?: string[];
  queueOrder?: number;
  createdAt: number;
  updatedAt: number;
}

const DB_NAME = 'margin-downloads';
const DB_STORE = 'tasks';
const SETTINGS_DB = 'margin-download-settings';
const SETTINGS_STORE = 'settings';
const OPFS_ROOT = 'margin-downloads';

let database: Promise<IDBDatabase> | null = null;
let settingsDatabase: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (!database) {
    database = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(DB_STORE)) request.result.createObjectStore(DB_STORE, { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('无法打开下载记录'));
    });
  }
  return database;
}

async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, mode);
    const request = run(tx.objectStore(DB_STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('下载记录读写失败'));
    tx.onabort = () => reject(tx.error ?? new Error('下载记录事务已中止'));
  });
}

export async function saveTask(task: DownloadTask): Promise<void> {
  await transaction('readwrite', (store) => store.put(task));
}

export async function saveTasks(tasks: DownloadTask[]): Promise<void> {
  if (!tasks.length) return;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    const store = tx.objectStore(DB_STORE);
    for (const task of tasks) store.put(task);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('下载记录写入失败'));
    tx.onabort = () => reject(tx.error ?? new Error('下载记录事务已中止'));
  });
}

export async function saveQueueOrders(updates: ReadonlyArray<{ id: string; queueOrder: number }>): Promise<void> {
  if (!updates.length) return;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    const store = tx.objectStore(DB_STORE);
    for (const update of updates) {
      const request = store.get(update.id);
      request.onsuccess = () => {
        const task = request.result as DownloadTask | undefined;
        if (!task) return;
        task.queueOrder = update.queueOrder;
        store.put(task);
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('下载顺序保存失败'));
    tx.onabort = () => reject(tx.error ?? new Error('下载顺序保存已中止'));
  });
}

export async function removeTask(id: string): Promise<void> {
  await transaction('readwrite', (store) => store.delete(id));
}

export async function removeTasks(ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    const store = tx.objectStore(DB_STORE);
    for (const id of ids) store.delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('下载任务删除失败'));
    tx.onabort = () => reject(tx.error ?? new Error('下载任务删除已中止'));
  });
}

export async function listTasks(): Promise<DownloadTask[]> {
  const tasks = await transaction<DownloadTask[]>('readonly', (store) => store.getAll() as IDBRequest<DownloadTask[]>);
  return tasks.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function tasksDirectory(create = true): Promise<FileSystemDirectoryHandle> {
  if (!navigator.storage?.getDirectory) throw new Error('当前浏览器不支持 OPFS，无法进行大文件下载');
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(OPFS_ROOT, { create });
}

export async function taskDirectory(id: string, create = true): Promise<FileSystemDirectoryHandle> {
  const root = await tasksDirectory(create);
  return root.getDirectoryHandle(id, { create });
}

export async function taskFile(id: string, name: string, create = false): Promise<File | null> {
  try {
    const directory = await taskDirectory(id);
    const handle = await directory.getFileHandle(name, { create });
    return await handle.getFile();
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return null;
    throw error;
  }
}

export async function clearTaskDirectory(id: string): Promise<void> {
  try {
    const root = await tasksDirectory();
    await root.removeEntry(id, { recursive: true });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw error;
  }
}

export async function storedBytes(): Promise<number> {
  try {
    const estimate = await navigator.storage.estimate();
    return estimate.usage ?? 0;
  } catch {
    return 0;
  }
}

function openSettingsDatabase(): Promise<IDBDatabase> {
  if (!settingsDatabase) {
    settingsDatabase = new Promise((resolve, reject) => {
      const request = indexedDB.open(SETTINGS_DB, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(SETTINGS_STORE)) request.result.createObjectStore(SETTINGS_STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('无法打开下载设置'));
    });
  }
  return settingsDatabase;
}

export async function saveDownloadDirectory(handle: FileSystemDirectoryHandle): Promise<void> {
  const db = await openSettingsDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SETTINGS_STORE, 'readwrite');
    tx.objectStore(SETTINGS_STORE).put(handle, 'directory');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('保存下载位置失败'));
    tx.onabort = () => reject(tx.error ?? new Error('保存下载位置失败'));
  });
}

export async function loadDownloadDirectory(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await openSettingsDatabase();
    return await new Promise<FileSystemDirectoryHandle | null>((resolve, reject) => {
      const tx = db.transaction(SETTINGS_STORE, 'readonly');
      const request = tx.objectStore(SETTINGS_STORE).get('directory');
      request.onsuccess = () => resolve((request.result as FileSystemDirectoryHandle | undefined) ?? null);
      request.onerror = () => reject(request.error ?? new Error('读取下载位置失败'));
    });
  } catch {
    return null;
  }
}

export async function clearDownloadDirectory(): Promise<void> {
  const db = await openSettingsDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SETTINGS_STORE, 'readwrite');
    tx.objectStore(SETTINGS_STORE).delete('directory');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('重置下载位置失败'));
  });
}
