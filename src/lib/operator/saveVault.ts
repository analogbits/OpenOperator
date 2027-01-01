import { formatCrc32 } from './romHeader.ts';

export interface SaveBackupRecord {
  id: string;
  gameFolder: string;
  fileName: string;
  timestampIso: string;
  reason: 'manual' | 'pre-write' | 'play-sync';
  sizeBytes: number;
  crc32Hex: string;
  bytes: Uint8Array;
  savedToDisk: boolean;
}

/** Formats an ISO timestamp safe for filenames on macOS, Windows, and Linux. */
export function timestampForFile(date = new Date()): string {
  return date.toISOString().replace(/[:.]/g, '-').replace('T', '_').replace('Z', '');
}

/** Minimal File System Access API helper types (Chromium). */
export interface DirectoryPickerWindow extends Window {
  showDirectoryPicker?: (options?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
}

const DB_NAME = 'openoperator-vault-v1';
const STORE_NAME = 'backups';

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function persistRecordInIndexedDb(record: SaveBackupRecord): Promise<void> {
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put({
      ...record,
      bytes: record.bytes.slice(), // ensure clean structured clone
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function listVaultBackups(gameFolder?: string): Promise<SaveBackupRecord[]> {
  const db = await openVaultDb();
  const rows = await new Promise<SaveBackupRecord[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve((req.result as SaveBackupRecord[]) ?? []);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return rows
    .filter((r) => !gameFolder || r.gameFolder === gameFolder)
    .sort((a, b) => b.timestampIso.localeCompare(a.timestampIso));
}

export async function writeBytesToFolder(
  rootHandle: FileSystemDirectoryHandle,
  subFolderPath: string[],
  fileName: string,
  bytes: Uint8Array
): Promise<void> {
  let dir = rootHandle;
  for (const part of subFolderPath) {
    dir = await dir.getDirectoryHandle(part, { create: true });
  }
  const fileHandle = await dir.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(bytes as Uint8Array<ArrayBuffer>);
  await writable.close();
}

export function triggerBrowserDownload(fileName: string, bytes: Uint8Array, mime = 'application/octet-stream'): void {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Save a timestamped versioned backup into BOTH:
 * 1. The user-chosen local folder (`<root>/<gameFolder>/backups/<ts>_<reason>.sav`), if connected.
 * 2. Local IndexedDB vault (offline persistence fallback so pre-write backups are never lost).
 */
export async function storeVersionedBackup(options: {
  rootHandle: FileSystemDirectoryHandle | null;
  gameFolder: string;
  reason: SaveBackupRecord['reason'];
  bytes: Uint8Array;
  crc32Value: number;
}): Promise<SaveBackupRecord> {
  const now = new Date();
  const ts = timestampForFile(now);
  const crc32Hex = formatCrc32(options.crc32Value);
  const fileName = `${ts}_${options.reason}_${crc32Hex}.sav`;

  let savedToDisk = false;
  if (options.rootHandle) {
    const subPath =
      options.rootHandle.name === options.gameFolder
        ? ['backups']
        : [options.gameFolder, 'backups'];
    await writeBytesToFolder(
      options.rootHandle,
      subPath,
      fileName,
      options.bytes
    );
    savedToDisk = true;
  }

  const record: SaveBackupRecord = {
    id: `${options.gameFolder}/${fileName}`,
    gameFolder: options.gameFolder,
    fileName,
    timestampIso: now.toISOString(),
    reason: options.reason,
    sizeBytes: options.bytes.byteLength,
    crc32Hex,
    bytes: options.bytes.slice(),
    savedToDisk,
  };

  await persistRecordInIndexedDb(record);
  return record;
}
