export interface SavedCustomShip {
  id: string;
  name: string;
  ext: string;
  buffer: ArrayBuffer;
  yawDeg: number;
  scale: number;
  createdAt: number;
}

const DB_NAME = 'aetheris_ships_v1';
const STORE_NAME = 'ships';
const DB_VERSION = 1;

function openShipDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

export async function listSavedShips(): Promise<SavedCustomShip[]> {
  try {
    const db = await openShipDb();
    return await new Promise<SavedCustomShip[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result as SavedCustomShip[] | undefined) ?? [];
        rows.sort((a, b) => a.createdAt - b.createdAt);
        resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveCustomShip(ship: SavedCustomShip): Promise<void> {
  try {
    const db = await openShipDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(ship);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Non-fatal if storage quota is exceeded
  }
}

export async function updateSavedShipTransform(
  id: string,
  yawDeg: number,
  scale: number,
): Promise<void> {
  try {
    const db = await openShipDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const record = getReq.result as SavedCustomShip | undefined;
        if (!record) {
          resolve();
          return;
        }
        record.yawDeg = yawDeg;
        record.scale = scale;
        const putReq = store.put(record);
        putReq.onsuccess = () => resolve();
        putReq.onerror = () => reject(putReq.error);
      };
      getReq.onerror = () => reject(getReq.error);
    });
  } catch {
    // Ignore storage update errors
  }
}

export async function deleteSavedShip(id: string): Promise<void> {
  try {
    const db = await openShipDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Ignore storage delete errors
  }
}
