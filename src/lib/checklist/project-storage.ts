const DB_NAME = 'proofui_workspace_db';
const DB_VERSION = 1;
const STORE_NAME = 'workspace_state';
const RECENT_PROJECTS_KEY = 'recent_projects_v1';

function openWorkspaceDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function idbLoadRecentProjects<T>(legacyLocalStorageKey: string): Promise<T[]> {
  try {
    const db = await openWorkspaceDb();
    const fromIdb = await new Promise<T[] | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(RECENT_PROJECTS_KEY);
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as T[]) : null);
      req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
    });
    if (fromIdb && fromIdb.length > 0) {
      return fromIdb;
    }
  } catch {
    // Fall back to localStorage below
  }

  try {
    const raw = window.localStorage.getItem(legacyLocalStorageKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed as T[];
      }
    }
  } catch {
    // Ignore corrupt localStorage
  }

  return [];
}

export async function idbSaveRecentProjects<T>(projects: T[]): Promise<boolean> {
  try {
    const db = await openWorkspaceDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(projects, RECENT_PROJECTS_KEY);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error ?? new Error('IndexedDB write failed'));
    });
    return true;
  } catch {
    return false;
  }
}
