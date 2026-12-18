import type { LeaveCommand, ParkCommand } from '@/domain/types';

// Durable offline command queue backed by IndexedDB (with safe in-memory fallback for tests/restricted browsers).
// Strictly isolated per authenticated userId so commands NEVER replay across accounts!

export type QueuedCommandPayload =
  | { kind: 'park'; payload: ParkCommand }
  | { kind: 'leave'; payload: LeaveCommand };

export interface QueuedCommandItem {
  eventId: string;
  userId: string;
  command: QueuedCommandPayload;
  createdAt: string;
  attempts: number;
  lastError: string | null;
  status: 'pending' | 'retrying' | 'conflict';
}

const DB_NAME = 'parklink_offline_queue_v1';
const STORE_NAME = 'commands';

let memoryFallback = new Map<string, QueuedCommandItem>();

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openQueueDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'eventId' });
        store.createIndex('userId', 'userId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('INDEXEDDB_OPEN_FAILED'));
  });
}

export async function enqueueCommand(
  userId: string,
  command: QueuedCommandPayload
): Promise<QueuedCommandItem> {
  const item: QueuedCommandItem = {
    eventId: command.payload.eventId,
    userId,
    command,
    createdAt: new Date().toISOString(),
    attempts: 0,
    lastError: null,
    status: 'pending',
  };

  if (!isIndexedDbAvailable()) {
    memoryFallback.set(item.eventId, item);
    return item;
  }

  try {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    memoryFallback.set(item.eventId, item);
  }
  return item;
}

export async function listQueuedCommands(userId: string): Promise<QueuedCommandItem[]> {
  let items: QueuedCommandItem[] = [];

  if (isIndexedDbAvailable()) {
    try {
      const db = await openQueueDb();
      items = await new Promise<QueuedCommandItem[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const index = tx.objectStore(STORE_NAME).index('userId');
        const req = index.getAll(userId);
        req.onsuccess = () => resolve((req.result as QueuedCommandItem[]) ?? []);
        req.onerror = () => reject(req.error);
      });
      db.close();
    } catch {
      items = Array.from(memoryFallback.values()).filter((i) => i.userId === userId);
    }
  } else {
    items = Array.from(memoryFallback.values()).filter((i) => i.userId === userId);
  }

  // Deterministic ordering: Park commands strictly before Leave commands of same/later timestamp
  return sortQueuedCommands(items);
}

export function sortQueuedCommands(items: QueuedCommandItem[]): QueuedCommandItem[] {
  return [...items].sort((a, b) => {
    const tA = Date.parse(a.command.payload.observedAt || a.createdAt);
    const tB = Date.parse(b.command.payload.observedAt || b.createdAt);
    if (tA !== tB) return tA - tB;
    if (a.command.kind !== b.command.kind) {
      return a.command.kind === 'park' ? -1 : 1;
    }
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export async function removeQueuedCommand(eventId: string): Promise<void> {
  memoryFallback.delete(eventId);
  if (!isIndexedDbAvailable()) return;
  try {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(eventId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}

export async function updateQueuedCommand(
  eventId: string,
  patch: Partial<Pick<QueuedCommandItem, 'attempts' | 'lastError' | 'status'>>
): Promise<void> {
  const mem = memoryFallback.get(eventId);
  if (mem) memoryFallback.set(eventId, { ...mem, ...patch });

  if (!isIndexedDbAvailable()) return;
  try {
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(eventId);
      getReq.onsuccess = () => {
        const current = getReq.result as QueuedCommandItem | undefined;
        if (current) {
          store.put({ ...current, ...patch });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore
  }
}

export async function clearUserQueue(userId: string): Promise<void> {
  for (const [k, v] of memoryFallback.entries()) {
    if (v.userId === userId) memoryFallback.delete(k);
  }
  const existing = await listQueuedCommands(userId);
  for (const item of existing) {
    await removeQueuedCommand(item.eventId);
  }
}

export function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  return /fetch|network|timeout|502|503|504|429|ECONN|Failed to fetch/i.test(msg);
}

export function resetMemoryQueueForTests(): void {
  memoryFallback = new Map();
}
