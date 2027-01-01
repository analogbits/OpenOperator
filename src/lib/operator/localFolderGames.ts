import { crc32 } from './protocol.ts';
import { stripRtcFooter } from './OpenOperatorClient.ts';
import { formatCrc32 } from './romHeader.ts';
import { timestampForFile } from './saveVault.ts';
import type { SaveBackupRecord } from './saveVault.ts';

export interface LocalFolderGame {
  id: string;
  /** Display title (from meta.json if present, else ROM stem). */
  displayTitle: string;
  /** Folder name for display / backup grouping. */
  folderName: string;
  /** Subdirectory path relative to the user-picked root folder ([] when user picked the game folder directly). */
  subPath: string[];
  /** Writable directory handle for this specific game folder (null when loaded via read-only input fallback or native Electron path). */
  dirHandle: FileSystemDirectoryHandle | null;
  /** Native absolute folder path when loaded inside the Electron Desktop app. */
  nativeDirPath?: string | null;
  /** True when `nativeDirPath` resides inside the Desktop `~/Documents/OpenOperator` vault. */
  isInsideVault?: boolean;
  romFileName: string;
  romStem: string;
  platform: 'GB' | 'GBC' | 'GBA';
  /** Active save filename matched to this ROM (e.g. `POKEMON_SLV [AAXE].local.sav` or `.sav`), or null if none exists yet. */
  saveFileName: string | null;
  /** Additional sibling save filenames in the folder (e.g. both `.local.sav` and `.sav`) to keep updated in lockstep. */
  allSaveFileNames: string[];
  /** Matched 48-byte or 64-byte RTC sidecar filename (e.g. `POKEMON_SLV [AAXE].local.rtc`), if present. */
  rtcFileName: string | null;
  coverDataUrl: string | null;
  loadFiles: () => Promise<{
    romBytes: Uint8Array;
    saveBytes: Uint8Array | null;
    rtcBytes: Uint8Array | null;
    backups: SaveBackupRecord[];
  }>;
}

interface RawEntryFile {
  name: string;
  lastModified: number;
  getBytes: () => Promise<Uint8Array>;
  getText: () => Promise<string>;
}

const IGNORED_DIRS = new Set(['backups', '_index', '.git', 'node_modules', '.DS_Store']);
const ROM_RE = /\.(gb|gbc|gba)$/i;
const SAVE_RE = /\.(sav|srm)$/i;
const RTC_RE = /\.rtc$/i;

export function getRomStem(fileName: string): string {
  return fileName.replace(/\.(gb|gbc|gba)$/i, '');
}

export function getSaveStem(fileName: string): string {
  return fileName.replace(/\.local\.(sav|srm)$/i, '').replace(/\.(sav|srm)$/i, '');
}

export function getRtcStem(fileName: string): string {
  return fileName.replace(/\.local\.rtc$/i, '').replace(/\.rtc$/i, '');
}

function detectPlatformFromName(fileName: string): 'GB' | 'GBC' | 'GBA' {
  if (/\.gba$/i.test(fileName)) return 'GBA';
  if (/\.gbc$/i.test(fileName)) return 'GBC';
  return 'GB';
}

/**
 * Given all files inside a single directory, pairs each ROM with its connected
 * `.local.sav` / `.sav` / `.srm` (picking the newest modified save, preferring `.local.sav` on ties)
 * and its `.local.rtc` / `.rtc` sidecar.
 */
export function matchGamesInDirectory(params: {
  folderName: string;
  subPath: string[];
  dirHandle: FileSystemDirectoryHandle | null;
  files: RawEntryFile[];
  backupFiles?: RawEntryFile[];
  metaTitle?: string | null;
  coverDataUrl?: string | null;
}): LocalFolderGame[] {
  const { folderName, subPath, dirHandle, files, backupFiles = [], metaTitle, coverDataUrl = null } = params;
  const romFiles = files.filter((f) => ROM_RE.test(f.name) && !f.name.startsWith('._'));
  if (romFiles.length === 0) return [];

  const saveFiles = files.filter((f) => SAVE_RE.test(f.name) && !f.name.startsWith('._'));
  const rtcFiles = files.filter((f) => RTC_RE.test(f.name) && !f.name.startsWith('._'));

  return romFiles.map((rom) => {
    const romStem = getRomStem(rom.name);
    const stemLower = romStem.toLowerCase();

    // 1. Match saves by exact stem (`<stem>.local.sav`, `<stem>.sav`, `<stem>.srm`),
    // or fall back to sole save file when directory only holds 1 ROM + 1 save.
    let matchingSaves = saveFiles.filter((s) => getSaveStem(s.name).toLowerCase() === stemLower);
    if (matchingSaves.length === 0 && romFiles.length === 1 && saveFiles.length === 1) {
      matchingSaves = [saveFiles[0]];
    }

    // Sort newest first; break ties by preferring `.local.sav` (OpenOperator active vault save)
    matchingSaves.sort((a, b) => {
      if (b.lastModified !== a.lastModified) return b.lastModified - a.lastModified;
      const aLocal = /\.local\.(sav|srm)$/i.test(a.name) ? 1 : 0;
      const bLocal = /\.local\.(sav|srm)$/i.test(b.name) ? 1 : 0;
      return bLocal - aLocal;
    });

    const primarySave = matchingSaves[0] ?? null;

    // 2. Match RTC sidecar (`.local.rtc` or `.rtc`)
    let matchingRtcs = rtcFiles.filter((r) => getRtcStem(r.name).toLowerCase() === stemLower);
    if (matchingRtcs.length === 0 && romFiles.length === 1 && rtcFiles.length === 1) {
      matchingRtcs = [rtcFiles[0]];
    }
    matchingRtcs.sort((a, b) => b.lastModified - a.lastModified);
    const primaryRtc = matchingRtcs[0] ?? null;

    const displayTitle =
      romFiles.length === 1 && metaTitle && metaTitle.trim().length > 0 ? metaTitle.trim() : romStem;

    return {
      id: [...subPath, rom.name].join('/') || rom.name,
      displayTitle,
      folderName,
      subPath,
      dirHandle,
      romFileName: rom.name,
      romStem,
      platform: detectPlatformFromName(rom.name),
      saveFileName: primarySave?.name ?? null,
      allSaveFileNames: matchingSaves.map((s) => s.name),
      rtcFileName: primaryRtc?.name ?? null,
      coverDataUrl: romFiles.length === 1 ? coverDataUrl : null,
      loadFiles: async () => {
        const romBytes = await rom.getBytes();
        const saveBytes = primarySave ? await primarySave.getBytes() : null;
        const rtcBytes = primaryRtc ? await primaryRtc.getBytes() : null;
        const backups: SaveBackupRecord[] = [];
        for (const bf of backupFiles) {
          if (!SAVE_RE.test(bf.name) || bf.name.startsWith('._')) continue;
          try {
            const bBytes = await bf.getBytes();
            const reasonMatch = bf.name.match(/_(manual|pre-write|play-sync)_/i);
            const reason = (reasonMatch?.[1]?.toLowerCase() as SaveBackupRecord['reason']) ?? 'manual';
            backups.push({
              id: `${folderName}/${bf.name}`,
              gameFolder: folderName,
              fileName: bf.name,
              timestampIso: new Date(bf.lastModified || Date.now()).toISOString(),
              reason,
              sizeBytes: bBytes.byteLength,
              crc32Hex: formatCrc32(crc32(bBytes)),
              bytes: bBytes,
              savedToDisk: true,
            });
          } catch {
            // skip unreadable backup file
          }
        }
        backups.sort((a, b) => b.timestampIso.localeCompare(a.timestampIso));
        return { romBytes, saveBytes, rtcBytes, backups };
      },
    };
  });
}

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

type IterableDirHandle = FileSystemDirectoryHandle & {
  values?: () => AsyncIterable<FileSystemHandle>;
  entries?: () => AsyncIterable<[string, FileSystemHandle]>;
};

async function listDirectoryChildren(dir: FileSystemDirectoryHandle): Promise<FileSystemHandle[]> {
  const itDir = dir as IterableDirHandle;
  const out: FileSystemHandle[] = [];
  if (typeof itDir.values === 'function') {
    for await (const handle of itDir.values()) {
      out.push(handle);
    }
  } else if (typeof itDir.entries === 'function') {
    for await (const [, handle] of itDir.entries()) {
      out.push(handle);
    }
  }
  return out;
}

async function scanSingleDirHandle(
  dir: FileSystemDirectoryHandle,
  folderName: string,
  subPath: string[]
): Promise<{ games: LocalFolderGame[]; subDirs: FileSystemDirectoryHandle[] }> {
  const children = await listDirectoryChildren(dir);
  const files: RawEntryFile[] = [];
  const backupFiles: RawEntryFile[] = [];
  const subDirs: FileSystemDirectoryHandle[] = [];
  let metaTitle: string | null = null;
  let coverDataUrl: string | null = null;

  for (const child of children) {
    if (child.kind === 'directory') {
      const subDir = child as FileSystemDirectoryHandle;
      if (child.name === 'backups') {
        try {
          const bChildren = await listDirectoryChildren(subDir);
          for (const bc of bChildren) {
            if (bc.kind !== 'file') continue;
            const fh = bc as FileSystemFileHandle;
            const f = await fh.getFile();
            backupFiles.push({
              name: f.name,
              lastModified: f.lastModified,
              getBytes: async () => new Uint8Array(await (await fh.getFile()).arrayBuffer()),
              getText: async () => (await fh.getFile()).text(),
            });
          }
        } catch {
          // ignore unreadable backups subdir
        }
      } else if (!IGNORED_DIRS.has(child.name) && !child.name.startsWith('.')) {
        subDirs.push(subDir);
      }
      continue;
    }

    const fh = child as FileSystemFileHandle;
    let fileObj: File;
    try {
      fileObj = await fh.getFile();
    } catch {
      continue;
    }

    if (child.name === 'meta.json') {
      try {
        const parsed = JSON.parse(await fileObj.text()) as { displayTitle?: string };
        if (parsed.displayTitle) metaTitle = parsed.displayTitle;
      } catch {
        // ignore malformed meta.json
      }
      continue;
    }

    if (/^cover\.(png|jpe?g|webp)$/i.test(child.name)) {
      try {
        const mime = /\.png$/i.test(child.name)
          ? 'image/png'
          : /\.webp$/i.test(child.name)
            ? 'image/webp'
            : 'image/jpeg';
        coverDataUrl = bytesToDataUrl(new Uint8Array(await fileObj.arrayBuffer()), mime);
      } catch {
        // ignore unreadable cover
      }
      continue;
    }

    files.push({
      name: fileObj.name,
      lastModified: fileObj.lastModified,
      // Re-fetch from handle on load so if the file on disk was updated externally we read latest bytes!
      getBytes: async () => new Uint8Array(await (await fh.getFile()).arrayBuffer()),
      getText: async () => (await fh.getFile()).text(),
    });
  }

  const games = matchGamesInDirectory({
    folderName,
    subPath,
    dirHandle: dir,
    files,
    backupFiles,
    metaTitle,
    coverDataUrl,
  });

  return { games, subDirs };
}

/**
 * Scans a picked `FileSystemDirectoryHandle` (either a single game folder like
 * `POKEMON_SLV [AAXE]` or a multi-game parent vault like `OpenOperator/`).
 */
export async function scanLocalDirectoryHandle(
  rootHandle: FileSystemDirectoryHandle
): Promise<LocalFolderGame[]> {
  const rootScan = await scanSingleDirHandle(rootHandle, rootHandle.name, []);
  const allGames = [...rootScan.games];

  for (const subDir of rootScan.subDirs) {
    const subScan = await scanSingleDirHandle(subDir, subDir.name, [subDir.name]);
    allGames.push(...subScan.games);
  }

  return allGames.sort((a, b) => a.displayTitle.localeCompare(b.displayTitle));
}

/**
 * Fallback scanner for browsers without `showDirectoryPicker` (Safari / Firefox / iOS)
 * using `<input type="file" webkitdirectory multiple />`.
 */
export async function scanFallbackFileList(
  fileList: FileList | File[],
  fallbackFolderName = 'Local Folder'
): Promise<{ folderName: string; games: LocalFolderGame[] }> {
  const arr = Array.from(fileList);
  if (arr.length === 0) return { folderName: fallbackFolderName, games: [] };

  // Group files by their immediate parent folder from webkitRelativePath
  const firstRel = (arr[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
  const rootName = firstRel.split('/')[0] || fallbackFolderName;

  interface Bucket {
    folderName: string;
    subPath: string[];
    files: RawEntryFile[];
    backupFiles: RawEntryFile[];
    metaFile?: File;
    coverFile?: File;
  }
  const buckets = new Map<string, Bucket>();
  const ensureBucket = (key: string, folderName: string, subPath: string[]): Bucket => {
    let b = buckets.get(key);
    if (!b) {
      b = { folderName, subPath, files: [], backupFiles: [] };
      buckets.set(key, b);
    }
    return b;
  };

  for (const f of arr) {
    const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    const parts = rel.split('/').filter(Boolean);
    if (parts.some((p) => p.startsWith('.') || p === '_index' || p === 'node_modules')) continue;

    // Possible layouts:
    // 1. [rootDir, file] -> single game folder
    // 2. [rootDir, 'backups', file] -> backup of rootDir
    // 3. [rootDir, gameDir, file] -> multi-game vault
    // 4. [rootDir, gameDir, 'backups', file] -> backup of gameDir
    let bucket: Bucket | null = null;
    let isBackup = false;

    if (parts.length <= 1) {
      bucket = ensureBucket('', fallbackFolderName, []);
    } else if (parts.length === 2) {
      bucket = ensureBucket(parts[0], parts[0], []);
    } else if (parts.length === 3 && parts[1] === 'backups') {
      bucket = ensureBucket(parts[0], parts[0], []);
      isBackup = true;
    } else if (parts.length === 3) {
      bucket = ensureBucket(`${parts[0]}/${parts[1]}`, parts[1], [parts[1]]);
    } else if (parts.length === 4 && parts[2] === 'backups') {
      bucket = ensureBucket(`${parts[0]}/${parts[1]}`, parts[1], [parts[1]]);
      isBackup = true;
    }

    if (!bucket) continue;

    const entry: RawEntryFile = {
      name: f.name,
      lastModified: f.lastModified,
      getBytes: async () => new Uint8Array(await f.arrayBuffer()),
      getText: async () => f.text(),
    };

    if (isBackup) {
      bucket.backupFiles.push(entry);
    } else if (f.name === 'meta.json') {
      bucket.metaFile = f;
    } else if (/^cover\.(png|jpe?g|webp)$/i.test(f.name)) {
      bucket.coverFile = f;
    } else {
      bucket.files.push(entry);
    }
  }

  const allGames: LocalFolderGame[] = [];
  for (const b of buckets.values()) {
    let metaTitle: string | null = null;
    let coverDataUrl: string | null = null;
    if (b.metaFile) {
      try {
        const parsed = JSON.parse(await b.metaFile.text()) as { displayTitle?: string };
        if (parsed.displayTitle) metaTitle = parsed.displayTitle;
      } catch {
        // ignore
      }
    }
    if (b.coverFile) {
      try {
        const mime = /\.png$/i.test(b.coverFile.name)
          ? 'image/png'
          : /\.webp$/i.test(b.coverFile.name)
            ? 'image/webp'
            : 'image/jpeg';
        coverDataUrl = bytesToDataUrl(new Uint8Array(await b.coverFile.arrayBuffer()), mime);
      } catch {
        // ignore
      }
    }
    allGames.push(
      ...matchGamesInDirectory({
        folderName: b.folderName,
        subPath: b.subPath,
        dirHandle: null,
        files: b.files,
        backupFiles: b.backupFiles,
        metaTitle,
        coverDataUrl,
      })
    );
  }

  allGames.sort((a, b) => a.displayTitle.localeCompare(b.displayTitle));
  return { folderName: rootName, games: allGames };
}

export interface NativeDirectoryScannerBridge {
  scanDirectory(targetDirPath?: string): Promise<{
    rootPath: string;
    folderName: string;
    dirs: Array<{
      dirPath: string;
      folderName: string;
      subPath: string[];
      isInsideVault: boolean;
      files: Array<{ name: string; lastModified: number }>;
      backupFiles: Array<{ name: string; lastModified: number }>;
      metaTitle: string | null;
      coverDataUrl: string | null;
    }>;
  }>;
  readDirectoryFile(dirPath: string, relFile: string): Promise<number[] | null>;
}

/**
 * Scans a native filesystem folder (or the default `~/Documents/OpenOperator` vault)
 * via the Electron Desktop IPC bridge using the exact same ROM + `.local.sav`/`.sav` + `.local.rtc`
 * matching rules as the browser File System Access scanner.
 */
export async function scanNativeDesktopDirectory(
  bridge: NativeDirectoryScannerBridge,
  targetDirPath?: string
): Promise<{ rootPath: string; folderName: string; games: LocalFolderGame[] }> {
  const scanned = await bridge.scanDirectory(targetDirPath);
  const decoder = new TextDecoder();
  const allGames: LocalFolderGame[] = [];

  for (const dir of scanned.dirs) {
    const rawFiles: RawEntryFile[] = dir.files.map((f) => ({
      name: f.name,
      lastModified: f.lastModified,
      getBytes: async () => {
        const arr = await bridge.readDirectoryFile(dir.dirPath, f.name);
        return arr ? Uint8Array.from(arr) : new Uint8Array(0);
      },
      getText: async () => {
        const arr = await bridge.readDirectoryFile(dir.dirPath, f.name);
        return arr ? decoder.decode(Uint8Array.from(arr)) : '';
      },
    }));

    const rawBackups: RawEntryFile[] = dir.backupFiles.map((bf) => ({
      name: bf.name,
      lastModified: bf.lastModified,
      getBytes: async () => {
        const arr = await bridge.readDirectoryFile(dir.dirPath, `backups/${bf.name}`);
        return arr ? Uint8Array.from(arr) : new Uint8Array(0);
      },
      getText: async () => {
        const arr = await bridge.readDirectoryFile(dir.dirPath, `backups/${bf.name}`);
        return arr ? decoder.decode(Uint8Array.from(arr)) : '';
      },
    }));

    const matched = matchGamesInDirectory({
      folderName: dir.folderName,
      subPath: dir.subPath,
      dirHandle: null,
      files: rawFiles,
      backupFiles: rawBackups,
      metaTitle: dir.metaTitle,
      coverDataUrl: dir.coverDataUrl,
    });

    for (const g of matched) {
      allGames.push({
        ...g,
        nativeDirPath: dir.dirPath,
        isInsideVault: dir.isInsideVault,
      });
    }
  }

  allGames.sort((a, b) => a.displayTitle.localeCompare(b.displayTitle));
  return {
    rootPath: scanned.rootPath,
    folderName: scanned.folderName,
    games: allGames,
  };
}

const STANDARD_SIZES = [512, 8192, 32768, 65536, 98304, 131072] as const;

export function splitEmulatorSaveAndRtc(
  liveBytes: Uint8Array,
  keepRtcInSave = false
): { saveBytes: Uint8Array; rtc48Bytes: Uint8Array | null } {
  for (const std of STANDARD_SIZES) {
    const extra = liveBytes.byteLength - std;
    if (extra === 48) {
      return {
        saveBytes: keepRtcInSave ? liveBytes.slice() : liveBytes.subarray(0, std).slice(),
        rtc48Bytes: liveBytes.subarray(std, std + 48).slice(),
      };
    }
    if (extra === 44 || extra === 16) {
      const stripped = stripRtcFooter(liveBytes, std);
      return {
        saveBytes: keepRtcInSave ? liveBytes.slice() : stripped.bytes.slice(),
        rtc48Bytes: null,
      };
    }
  }
  return { saveBytes: liveBytes.slice(), rtc48Bytes: null };
}

async function writeFileToDir(
  dir: FileSystemDirectoryHandle,
  fileName: string,
  bytes: Uint8Array
): Promise<void> {
  const fh = await dir.getFileHandle(fileName, { create: true });
  const writable = await fh.createWritable();
  await writable.write(bytes as Uint8Array<ArrayBuffer>);
  await writable.close();
}

/**
 * Writes updated save bytes (and 48-byte `.local.rtc` sidecar + timestamped `backups/` copy)
 * straight back into the game's opened local directory handle!
 */
export async function saveBackToLocalFolderGame(options: {
  game: LocalFolderGame;
  liveEmulatorSaveBytes: Uint8Array;
  keepRtcInSave?: boolean;
  reason?: SaveBackupRecord['reason'];
  writeNativeFile?: (dirPath: string, relFile: string, bytes: Uint8Array) => Promise<void>;
}): Promise<{
  writtenSaveFiles: string[];
  writtenRtcFile: string | null;
  backupRecord: SaveBackupRecord | null;
}> {
  const {
    game,
    liveEmulatorSaveBytes,
    keepRtcInSave = false,
    reason = 'play-sync',
    writeNativeFile,
  } = options;
  const useNative = Boolean(game.nativeDirPath && writeNativeFile);
  if (!game.dirHandle && !useNative) {
    throw new Error('Folder is read-only in this browser — use Export / Share .sav to save to disk.');
  }

  const writeRel = async (relFile: string, bytes: Uint8Array) => {
    if (useNative && game.nativeDirPath && writeNativeFile) {
      await writeNativeFile(game.nativeDirPath, relFile, bytes);
      return;
    }
    if (!game.dirHandle) return;
    if (relFile.startsWith('backups/')) {
      const backupsDir = await game.dirHandle.getDirectoryHandle('backups', { create: true });
      await writeFileToDir(backupsDir, relFile.slice('backups/'.length), bytes);
    } else {
      await writeFileToDir(game.dirHandle, relFile, bytes);
    }
  };

  const { saveBytes, rtc48Bytes } = splitEmulatorSaveAndRtc(liveEmulatorSaveBytes, keepRtcInSave);

  const targets =
    game.allSaveFileNames.length > 0
      ? [...new Set(game.allSaveFileNames)]
      : [`${game.romStem}.sav`];

  for (const name of targets) {
    await writeRel(name, saveBytes);
  }

  let writtenRtcFile: string | null = null;
  if (rtc48Bytes) {
    const rtcName = game.rtcFileName ?? `${game.romStem}.local.rtc`;
    await writeRel(rtcName, rtc48Bytes);
    writtenRtcFile = rtcName;
  }

  let backupRecord: SaveBackupRecord | null = null;
  try {
    const now = new Date();
    const sum = crc32(saveBytes);
    const crcHex = formatCrc32(sum);
    const backupName = `${timestampForFile(now)}_${reason}_${crcHex}.sav`;
    await writeRel(`backups/${backupName}`, saveBytes);
    backupRecord = {
      id: `${game.folderName}/${backupName}`,
      gameFolder: game.folderName,
      fileName: backupName,
      timestampIso: now.toISOString(),
      reason,
      sizeBytes: saveBytes.byteLength,
      crc32Hex: crcHex,
      bytes: saveBytes.slice(),
      savedToDisk: true,
    };
  } catch {
    // Non-fatal if backups subdir couldn't be written
  }

  return {
    writtenSaveFiles: targets,
    writtenRtcFile,
    backupRecord,
  };
}
