import type { CameraSettings, Cartridge, DeviceInfo, SensorReading } from './protocol.ts';
import type { OperatorLike } from './OpenOperatorClient';
import type { SaveBackupRecord } from './saveVault';

interface SerializedCartridge {
  raw: number[];
  platform: Cartridge['platform'];
  typeByte: number;
  flashcart: boolean;
  counterfeit: boolean;
  headerValid: boolean;
  checksumValid: boolean;
  romSize: number;
  saveSize: number;
  saveChipType: number;
  saveChip: number;
  revision: number;
  region: number;
  headerBytes: number[];
}

interface SerializedDeviceInfo {
  protocolVersion: number;
  deviceId: number;
  boardRevision: number;
  appVersion: [number, number, number];
  sysVersion: [number, number, number];
  capabilities: number;
  serial: string;
  sessionIdleTimeoutS: number;
}

export interface OpenOperatorDesktopBridge {
  isDesktop: true;
  getVaultRoot(): Promise<string>;
  openVaultFolder(): Promise<string>;
  connect(portPath?: string): Promise<SerializedDeviceInfo>;
  disconnect(): Promise<boolean>;
  ping(): Promise<boolean>;
  info(): Promise<SerializedDeviceInfo>;
  cartStatus(): Promise<SerializedCartridge>;
  sessionBegin(): Promise<SerializedCartridge>;
  sessionEnd(): Promise<boolean>;
  readRom(cart: SerializedCartridge, options?: { offset?: number; length?: number }): Promise<number[]>;
  romCrc32(cart: SerializedCartridge): Promise<number>;
  readSave(cart: SerializedCartridge): Promise<number[]>;
  saveCrc32(cart: SerializedCartridge): Promise<number>;
  writeSave(cart: SerializedCartridge, dataArray: number[]): Promise<boolean>;
  onProgress?(cb: (payload: { op: string; done: number; total: number }) => void): () => void;
  onDisconnected?(cb: (payload: { reason: string }) => void): () => void;
  runSaveSync?(target?: 'all' | 'icloud' | 'pocket', direction?: 'both' | 'push' | 'pull'): Promise<{ ok: boolean; summary: string }>;
  readRtc(cart?: SerializedCartridge): Promise<number[]>;
  writeRtc(cart: SerializedCartridge | undefined, rawArray: number[]): Promise<boolean>;
  cameraStart(): Promise<boolean>;
  cameraCapture(settings?: Partial<CameraSettings>): Promise<number[]>;
  cameraStop(): Promise<boolean>;
  readSensor(): Promise<SensorReading>;
  setRumble(on: boolean): Promise<boolean>;
  vaultWriteFile(gameFolder: string, fileName: string, dataArray: number[]): Promise<string>;
  vaultReadFile(gameFolder: string, fileName: string): Promise<number[] | null>;
  vaultDeleteFile?(gameFolder: string, fileName: string): Promise<boolean>;
  vaultSaveBackup(
    gameFolder: string,
    reason: SaveBackupRecord['reason'],
    dataArray: number[],
    crc32Value: number
  ): Promise<{ fileName: string; fullPath: string; crcHex: string }>;
  vaultListBackups(gameFolder: string): Promise<Array<Omit<SaveBackupRecord, 'bytes'> & { bytes: number[] }>>;
  openPath(targetPath: string): Promise<boolean>;
  pickDirectory?(defaultPath?: string): Promise<string | null>;
  scanDirectory?(targetDirPath?: string): Promise<{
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
  readDirectoryFile?(dirPath: string, relFile: string): Promise<number[] | null>;
  writeDirectoryFile?(dirPath: string, relFile: string, dataArray: number[]): Promise<string>;
  fetchCoverArt(
    gameFolder: string,
    platform: string,
    rawTitle: string,
    gameCode?: string,
    options?: { isCustomOrHack?: boolean; romCrc32Hex?: string }
  ): Promise<{ displayTitle: string | null; coverBytes: number[]; cached: boolean } | null>;
  flasherStatus(): Promise<{
    flashgbxAvailable: boolean;
    flashgbxVersion: string | null;
    playbackInstalled: boolean;
  }>;
  openPlayback(): Promise<boolean>;
  flashInfo(mode: 'DMG' | 'AGB'): Promise<{ ok: boolean; output: string }>;
  flashRomWithFlashGBX(
    romFileName: string,
    romBytesArray: number[],
    mode: 'DMG' | 'AGB'
  ): Promise<{ ok: boolean; output: string }>;
  onFlasherLog(cb: (text: string) => void): () => void;
}

declare global {
  interface Window {
    openOperatorDesktop?: OpenOperatorDesktopBridge;
  }
}

export function getDesktopBridge(): OpenOperatorDesktopBridge | null {
  return typeof window !== 'undefined' && window.openOperatorDesktop?.isDesktop
    ? window.openOperatorDesktop
    : null;
}

function toSerializedCart(cart: Cartridge): SerializedCartridge {
  return {
    ...cart,
    raw: Array.from(cart.raw),
    headerBytes: Array.from(cart.headerBytes),
  };
}

function fromSerializedCart(raw: SerializedCartridge): Cartridge {
  return {
    ...raw,
    raw: Uint8Array.from(raw.raw),
    headerBytes: Uint8Array.from(raw.headerBytes),
  };
}

function fromSerializedInfo(raw: SerializedDeviceInfo): DeviceInfo {
  return {
    ...raw,
    has: (op: number) =>
      op >= 0xa0 && op <= 0xbf && ((raw.capabilities >>> (op - 0xa0)) & 1) === 1,
  };
}

/**
 * Renderer-side `OperatorLike` adapter that forwards commands to the Electron
 * main process running `@epilogue/opsdk/node` (`openNodeSerial`).
 */
export class DesktopOperator implements OperatorLike {
  private readonly bridge: OpenOperatorDesktopBridge;

  constructor(bridge: OpenOperatorDesktopBridge) {
    this.bridge = bridge;
  }

  async connect(portPath?: string): Promise<DeviceInfo> {
    return fromSerializedInfo(await this.bridge.connect(portPath));
  }

  async ping(): Promise<void> {
    await this.bridge.ping();
  }

  async info(): Promise<DeviceInfo> {
    return fromSerializedInfo(await this.bridge.info());
  }

  async cartStatus(): Promise<Cartridge> {
    return fromSerializedCart(await this.bridge.cartStatus());
  }

  async sessionBegin(): Promise<Cartridge> {
    return fromSerializedCart(await this.bridge.sessionBegin());
  }

  async sessionEnd(): Promise<void> {
    await this.bridge.sessionEnd();
  }

  async readRom(
    cart: Cartridge,
    options?: { offset?: number; length?: number; onProgress?: (done: number, total: number) => void }
  ): Promise<Uint8Array> {
    const off = this.bridge.onProgress?.((payload) => {
      if (payload.op === 'readRom' && options?.onProgress) {
        options.onProgress(payload.done, payload.total);
      }
    });
    try {
      const arr = await this.bridge.readRom(toSerializedCart(cart), {
        offset: options?.offset,
        length: options?.length,
      });
      return Uint8Array.from(arr);
    } finally {
      off?.();
    }
  }

  async romCrc32(cart: Cartridge): Promise<number> {
    return this.bridge.romCrc32(toSerializedCart(cart));
  }

  async readSave(
    cart: Cartridge,
    options?: { offset?: number; length?: number; signal?: AbortSignal; onProgress?: (done: number, total: number) => void }
  ): Promise<Uint8Array> {
    const off = this.bridge.onProgress?.((payload) => {
      if (payload.op === 'readSave' && options?.onProgress) {
        options.onProgress(payload.done, payload.total);
      }
    });
    try {
      const arr = await this.bridge.readSave(toSerializedCart(cart));
      return Uint8Array.from(arr);
    } finally {
      off?.();
    }
  }

  async saveCrc32(cart: Cartridge): Promise<number> {
    return this.bridge.saveCrc32(toSerializedCart(cart));
  }

  async writeSave(
    cart: Cartridge,
    data: Uint8Array,
    options?: { onProgress?: (done: number, total: number) => void }
  ): Promise<void> {
    const off = this.bridge.onProgress?.((payload) => {
      if (payload.op === 'writeSave' && options?.onProgress) {
        options.onProgress(payload.done, payload.total);
      }
    });
    try {
      await this.bridge.writeSave(toSerializedCart(cart), Array.from(data));
    } finally {
      off?.();
    }
  }

  async readRtc(cart?: Cartridge): Promise<Uint8Array> {
    const arr = await this.bridge.readRtc(cart ? toSerializedCart(cart) : undefined);
    return Uint8Array.from(arr);
  }

  async writeRtc(cart: Cartridge | undefined, raw: Uint8Array): Promise<void> {
    await this.bridge.writeRtc(cart ? toSerializedCart(cart) : undefined, Array.from(raw));
  }

  async cameraStart(): Promise<void> {
    await this.bridge.cameraStart();
  }

  async cameraCapture(settings?: Partial<CameraSettings>): Promise<Uint8Array> {
    const arr = await this.bridge.cameraCapture(settings);
    return Uint8Array.from(arr);
  }

  async cameraStop(): Promise<void> {
    await this.bridge.cameraStop();
  }

  async readSensor(): Promise<SensorReading> {
    return this.bridge.readSensor();
  }

  async setRumble(on: boolean): Promise<void> {
    await this.bridge.setRumble(on);
  }

  async close(): Promise<void> {
    await this.bridge.disconnect();
  }
}
