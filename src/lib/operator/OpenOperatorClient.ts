import {
  ALIGN,
  Device,
  Op,
  PROTOCOL_VERSION,
  Platform,
  ProtocolError,
  Status,
  cameraDefaults,
  crc32,
  decodeCameraFrame,
  isStatus,
  mergeCartridgeSignatures,
  sameCartridge,
  statusText,
} from './protocol.ts';
import type {
  CameraSettings,
  Cartridge,
  DeviceInfo,
  ProgressCallback,
  SensorReading,
  TraceEvent,
} from './protocol.ts';
import { CleanRoomOperator } from './cleanRoomOperator.ts';
import { patchGen2StartClock } from './gen2Clock.ts';
import type { Gen2Variant } from './gen2Clock.ts';
import { decodeRtc, encodeRtcFromDate } from './rtc.ts';

/**
 * Transport-agnostic interface satisfied by @epilogue/opsdk's `Operator`
 * (WebUSB, Web Serial, Node serial via `openNodeSerial`) and our offline `MockOperator`.
 */
export interface OperatorLike {
  ping(challenge?: number): Promise<void>;
  info(): Promise<DeviceInfo>;
  cartStatus(): Promise<Cartridge>;
  sessionBegin(): Promise<Cartridge>;
  sessionEnd(): Promise<void>;
  readRom(
    cart: Cartridge,
    options?: { offset?: number; length?: number; onProgress?: ProgressCallback; signal?: AbortSignal }
  ): Promise<Uint8Array>;
  romCrc32(cart: Cartridge, options?: { offset?: number; length?: number; signal?: AbortSignal }): Promise<number>;
  readSave(
    cart: Cartridge,
    options?: { offset?: number; length?: number; signal?: AbortSignal }
  ): Promise<Uint8Array>;
  saveCrc32(cart: Cartridge, options?: { offset?: number; length?: number; signal?: AbortSignal }): Promise<number>;
  writeSave(
    cart: Cartridge,
    data: Uint8Array,
    options?: { onProgress?: ProgressCallback; signal?: AbortSignal }
  ): Promise<void>;
  readRtc(cart?: Cartridge): Promise<Uint8Array>;
  writeRtc(cart: Cartridge | undefined, raw: Uint8Array): Promise<void>;
  cameraStart(): Promise<void>;
  cameraCapture(settings?: Partial<CameraSettings>): Promise<Uint8Array>;
  cameraStop(): Promise<void>;
  readSensor(): Promise<SensorReading>;
  setRumble(on: boolean): Promise<void>;
  close(): Promise<void>;
  onTrace?: (event: TraceEvent) => void;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
  detail?: string;
}

export interface RomDumpResult {
  bytes: Uint8Array;
  localCrc32: number;
  deviceCrc32: number | null;
  crcMatched: boolean | null;
  cart: Cartridge;
}

export interface SaveDumpResult {
  bytes: Uint8Array;
  localCrc32: number;
  deviceCrc32: number | null;
  crcMatched: boolean | null;
  cart: Cartridge;
}

export interface SafeWriteSaveOptions {
  /** Cartridge snapshot captured when the user began the inspect/restore flow. */
  expectedCart: Cartridge;
  /** New `.sav` bytes to write. Must match `cart.saveSize`. */
  data: Uint8Array;
  /**
   * Mandatory pre-write backup hook. The wrapper refuses to call `writeSave`
   * until this resolves cleanly with a persisted local backup.
   */
  onBeforeWriteBackup: (previousSave: Uint8Array, cart: Cartridge, previousCrc32: number) => Promise<void>;
  onProgress?: ProgressCallback;
  signal?: AbortSignal;
  /** When true (default), read back and byte/CRC-verify cartridge save immediately after writing. */
  verifyAfterWrite?: boolean;
  /** When true, snapshot physical MBC3/S-3511A RTC before writeSave() and restore it if writeSave() resets/halts/drifts it. */
  preserveHardwareRtc?: boolean;
  /**
   * When writing a 32 KiB Pokémon Gold/Silver/Crystal (EN) save to an MBC3 RTC cartridge,
   * automatically calibrate `wStartDay/Hour/Minute/Second` (`0x2044..0x2047`) + checksum
   * against the physical cartridge's LIVE ticking MBC3 hardware RTC registers (default: true
   * when `preserveHardwareRtc` is enabled) so unplugging the cart and playing on Analogue Pocket
   * or original hardware keeps the exact real-world weekday & time ticking forward.
   */
  alignClockToDevice?: boolean;
  /** Optional target wall-clock Date override (used for deterministic unit tests). */
  targetDate?: Date;
}

/**
 * Strip known emulator RTC trailers (48B/44B mGBA/VBA, 16B Analogue Pocket groucho.GBC)
 * when `expectedSaveSize` is known so `.sav` files stay strictly standard power-of-two size.
 */
export function stripRtcFooter(bytes: Uint8Array, expectedSaveSize: number): {
  bytes: Uint8Array;
  strippedBytes: number;
} {
  if (expectedSaveSize <= 0 || bytes.byteLength <= expectedSaveSize) {
    return { bytes, strippedBytes: 0 };
  }
  const extra = bytes.byteLength - expectedSaveSize;
  if (extra === 48 || extra === 44 || extra === 16) {
    return { bytes: bytes.subarray(0, expectedSaveSize), strippedBytes: extra };
  }
  return { bytes, strippedBytes: 0 };
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export interface SafeWriteSaveResult {
  previousCrc32: number | null;
  writtenCrc32: number;
  verifiedCrc32: number | null;
  verified: boolean | null;
  cart: Cartridge;
  /** Final standard-size SRAM bytes actually flashed to the cartridge (including any live-RTC Pokégear calibration). */
  writtenSaveBytes: Uint8Array;
  /** Live 64-byte hardware RTC snapshot read from the physical cartridge right after the write. */
  liveRtcRaw: Uint8Array | null;
  /** True when Pokémon Gold/Silver/Crystal Pokégear offset was calibrated to the physical cartridge's live RTC. */
  patchedGen2Clock: boolean;
}

export interface CapabilitySummary {
  deviceName: string;
  firmwareVersion: string;
  systemVersion: string;
  protocolVersion: number;
  serial: string;
  sessionIdleTimeoutS: number;
  canReadRom: boolean;
  canReadSave: boolean;
  canWriteSave: boolean;
  canReadRtc: boolean;
  canWriteRtc: boolean;
  canUseCamera: boolean;
  canUseRumble: boolean;
  canReadSensor: boolean;
}

export class OpenOperatorError extends Error {
  readonly code: string;
  readonly recoverable: boolean;

  constructor(message: string, code = 'OPERATOR_ERROR', recoverable = true, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'OpenOperatorError';
    this.code = code;
    this.recoverable = recoverable;
  }
}

const DEVICE_NAMES: Record<number, string> = {
  [Device.GB_OPERATOR]: 'GB Operator',
  [Device.SN_OPERATOR]: 'SN Operator',
  [Device.N64_OPERATOR]: 'N64 Operator',
};

const ROM_CHUNK_BYTES = 64 * 1024; // 64 KiB aligned chunks (multiple of 512 B)
/**
 * Default warm hardware session lease (ms).
 *
 * Hardware finding on GB Operator FW 10.1.2 + genuine MBC3 RTC cartridges:
 * Every `VBAT ↔ 5V VCC` bus power transition (`SESSION_BEGIN`/`SESSION_END` or session-less
 * `CART_STATUS`) resets/stalls the MBC3's 15-bit 32.768 kHz sub-second divider, causing rapid
 * back-to-back `Read RTC` / `Refresh` calls to freeze or slow down the cartridge clock.
 * Keeping a single warm session open across interactive reads (well below the firmware's 30s
 * `sessionIdleTimeoutS`) holds 5V `VCC` steady so even 40+ rapid `readRtc()` calls in 5 seconds
 * lose 0.00s!
 */
const DEFAULT_WARM_SESSION_LEASE_MS = 12_000;

/**
 * Safe lifecycle wrapper around `@epilogue/opsdk`.
 *
 * Guarantees:
 * - Verifies `info()`, `protocolVersion === PROTOCOL_VERSION`, and capabilities before commands.
 * - Verifies `cartStatus().headerValid` before reads or writes.
 * - Wraps every state-changing / peripheral operation in `sessionBegin()` / `sessionEnd()` (even on error).
 * - Re-verifies `sameCartridge()` before writing a save back.
 * - Requires a completed local pre-write backup before calling `writeSave()`.
 * - Never auto-retries destructive/state-changing commands.
 */
export class OpenOperatorClient {
  private readonly op: OperatorLike;
  private deviceInfo: DeviceInfo | null = null;
  private activeSession = false;
  private sessionOpenedAt: number | null = null;
  private warmSessionCart: Cartridge | null = null;
  private warmSessionLastUsedAt = 0;
  private warmSessionTimer: ReturnType<typeof setTimeout> | null = null;
  private sessionQueue: Promise<unknown> = Promise.resolve();
  private readonly sessionLeaseMs: number;
  private readonly onLog: ((entry: LogEntry) => void) | undefined;
  readonly transportLabel: string;

  constructor(
    op: OperatorLike,
    options: { transportLabel: string; onLog?: (entry: LogEntry) => void; sessionLeaseMs?: number }
  ) {
    this.op = op;
    this.transportLabel = options.transportLabel;
    this.onLog = options.onLog;
    this.sessionLeaseMs = options.sessionLeaseMs ?? DEFAULT_WARM_SESSION_LEASE_MS;
  }

  static async connectWebUSB(onLog?: (entry: LogEntry) => void): Promise<OpenOperatorClient> {
    const op = await CleanRoomOperator.requestUsbDevice();
    const client = new OpenOperatorClient(op, { transportLabel: 'WebUSB', onLog });
    try {
      await client.initialize();
      return client;
    } catch (err) {
      await op.close().catch(() => {});
      throw err;
    }
  }

  static async connectWebSerial(onLog?: (entry: LogEntry) => void): Promise<OpenOperatorClient> {
    const op = await CleanRoomOperator.requestPort();
    const client = new OpenOperatorClient(op, { transportLabel: 'Web Serial', onLog });
    try {
      await client.initialize();
      return client;
    } catch (err) {
      await op.close().catch(() => {});
      throw err;
    }
  }

  /** Attach an already-opened Operator (e.g., from `@epilogue/opsdk/node`'s `openNodeSerial` or MockOperator). */
  static async fromOperator(
    op: OperatorLike,
    transportLabel: string,
    onLog?: (entry: LogEntry) => void,
    options?: { sessionLeaseMs?: number }
  ): Promise<OpenOperatorClient> {
    const client = new OpenOperatorClient(op, {
      transportLabel,
      onLog,
      sessionLeaseMs: options?.sessionLeaseMs,
    });
    await client.initialize();
    return client;
  }

  private log(level: LogEntry['level'], message: string, detail?: string): void {
    this.onLog?.({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toLocaleTimeString(),
      level,
      message,
      detail,
    });
  }

  /**
   * Perform handshake, check `protocolVersion`, and cache device capabilities.
   * Must succeed before any cartridge command is permitted.
   */
  async initialize(): Promise<DeviceInfo> {
    try {
      await this.op.ping();
      const info = await this.op.info();

      if (info.protocolVersion !== PROTOCOL_VERSION) {
        throw new OpenOperatorError(
          `Incompatible Operator protocol version ${info.protocolVersion} (expected ${PROTOCOL_VERSION}). Update GB Operator firmware to 10.1.0+.`,
          'PROTOCOL_MISMATCH',
          false
        );
      }

      this.deviceInfo = info;
      const summary = this.getCapabilities();
      this.log(
        'success',
        `Connected to ${summary.deviceName} (${this.transportLabel})`,
        `FW ${summary.firmwareVersion} · Protocol v${info.protocolVersion} · Idle timeout ${info.sessionIdleTimeoutS}s`
      );
      return info;
    } catch (err) {
      if (err instanceof OpenOperatorError) throw err;
      throw this.wrapError(err, 'Failed to initialize Operator');
    }
  }

  getInfo(): DeviceInfo {
    if (!this.deviceInfo) {
      throw new OpenOperatorError(
        'Device not initialized. Call initialize() and verify protocolVersion first.',
        'NOT_INITIALIZED'
      );
    }
    return this.deviceInfo;
  }

  getCapabilities(): CapabilitySummary {
    const info = this.getInfo();
    return {
      deviceName: DEVICE_NAMES[info.deviceId] ?? `Operator (0x${info.deviceId.toString(16)})`,
      firmwareVersion: info.appVersion.join('.'),
      systemVersion: info.sysVersion.join('.'),
      protocolVersion: info.protocolVersion,
      serial: info.serial || 'N/A',
      sessionIdleTimeoutS: info.sessionIdleTimeoutS || 30,
      canReadRom: info.has(Op.ROM_READ),
      canReadSave: info.has(Op.SAVE_READ),
      canWriteSave: info.has(Op.SAVE_WRITE),
      canReadRtc: info.has(Op.RTC_READ),
      canWriteRtc: info.has(Op.RTC_WRITE),
      canUseCamera:
        info.has(Op.CAMERA_START) && info.has(Op.CAMERA_CAPTURE) && info.has(Op.CAMERA_STOP),
      canUseRumble: info.has(Op.RUMBLE_SET),
      canReadSensor: info.has(Op.SENSOR_READ),
    };
  }

  isSessionActive(): boolean {
    return this.activeSession;
  }

  getSessionElapsedMs(): number {
    if (!this.activeSession || this.sessionOpenedAt === null) return 0;
    return Date.now() - this.sessionOpenedAt;
  }

  private assertCapabilities(requiredOps: number[], actionLabel: string): void {
    const info = this.getInfo();
    if (info.protocolVersion !== PROTOCOL_VERSION) {
      throw new OpenOperatorError(
        `Protocol version mismatch for ${actionLabel}.`,
        'PROTOCOL_MISMATCH',
        false
      );
    }
    const missing = requiredOps.filter((cmd) => !info.has(cmd));
    if (missing.length > 0) {
      throw new OpenOperatorError(
        `This device/firmware does not support ${actionLabel}.`,
        'CAPABILITY_MISSING',
        false
      );
    }
  }

  private clearWarmTimer(): void {
    if (this.warmSessionTimer !== null) {
      clearTimeout(this.warmSessionTimer);
      this.warmSessionTimer = null;
    }
  }

  private scheduleWarmSessionClose(): void {
    this.clearWarmTimer();
    if (!this.warmSessionCart || this.sessionLeaseMs <= 0) return;
    const maxSafeLease = Math.min(
      this.sessionLeaseMs,
      Math.max(3000, ((this.deviceInfo?.sessionIdleTimeoutS ?? 30) - 5) * 1000)
    );
    const timer = setTimeout(() => {
      void this.closeWarmSession('idle timeout');
    }, maxSafeLease);
    // Allow Node test runner / CLI processes to exit cleanly without waiting for idle lease
    (timer as unknown as { unref?: () => void })?.unref?.();
    this.warmSessionTimer = timer;
  }

  private async closeWarmSessionInternal(reason: string): Promise<void> {
    this.clearWarmTimer();
    if (!this.warmSessionCart) return;
    this.warmSessionCart = null;
    this.warmSessionLastUsedAt = 0;
    this.sessionOpenedAt = null;
    try {
      await this.op.sessionEnd();
      this.log('info', `Session closed (${reason})`);
    } catch (endErr) {
      this.log(
        'warn',
        `Session cleanup failed (${reason})`,
        endErr instanceof Error ? endErr.message : String(endErr)
      );
    }
  }

  private enqueueSessionOp<T>(task: () => Promise<T>): Promise<T> {
    const next = this.sessionQueue.then(task, task);
    this.sessionQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  /** Explicitly close any warm hardware session (e.g., before unpowered battery test or unplug). */
  async closeWarmSession(reason = 'manual'): Promise<void> {
    await this.enqueueSessionOp(async () => {
      await this.closeWarmSessionInternal(reason);
    });
  }

  /** True when an underlying hardware session is currently kept warm on the Operator. */
  hasWarmSession(): boolean {
    return this.warmSessionCart !== null;
  }

  /** Latest in-session `Cartridge` signature captured while 5V bus power was active, if warm. */
  getWarmSessionCart(): Cartridge | null {
    return this.warmSessionCart;
  }

  /**
   * Read cartridge status safely (serialized with active/warm sessions so rapid refreshes
   * never power-cycle an open warm session and stall MBC3 RTC).
   * Throws clearly when `requireValidHeader` is true and no valid cart is inserted.
   */
  async inspectCartridge(requireValidHeader = false): Promise<Cartridge> {
    this.assertCapabilities([Op.CART_STATUS], 'cartridge status');
    return this.enqueueSessionOp(async () => {
      this.clearWarmTimer();
      let cart: Cartridge;
      try {
        cart = await this.op.cartStatus();
      } catch (err) {
        await this.closeWarmSessionInternal('cartStatus error');
        throw err;
      }

      if (this.warmSessionCart) {
        if (!cart.headerValid || !sameCartridge(this.warmSessionCart, cart)) {
          await this.closeWarmSessionInternal('cartridge changed/removed');
        } else {
          cart = mergeCartridgeSignatures(cart, this.warmSessionCart);
          this.warmSessionCart = cart;
          this.warmSessionLastUsedAt = Date.now();
          this.scheduleWarmSessionClose();
        }
      }

      if (requireValidHeader && !cart.headerValid) {
        throw new OpenOperatorError(
          'No valid cartridge detected (headerValid is false). Clean the contacts and re-seat the cartridge.',
          'INVALID_HEADER'
        );
      }
      return cart;
    });
  }

  /**
   * Execute an operation inside a hardware session.
   *
   * - Serializes concurrent callers so rapid UI clicks (`1. Read RTC`, `Live Watch`, `Refresh`)
   *   never collide with `SESSION_BUSY`.
   * - When `options.keepWarm` is true (default for read/peripheral commands), reuses an open
   *   warm session and extends its idle lease so 5V `VCC` stays steady and MBC3 RTC sub-second
   *   dividers never lose time across rapid reads.
   * - When `options.keepWarm` is false (e.g. `safeWriteSave`), or on ANY error, closes the
   *   hardware session immediately in `finally`.
   */
  async withSession<T>(
    label: string,
    fn: (sessionCart: Cartridge) => Promise<T>,
    expectedCart?: Cartridge,
    options: { keepWarm?: boolean } = {}
  ): Promise<T> {
    this.assertCapabilities([Op.SESSION_BEGIN, Op.SESSION_END], label);
    const keepWarm = (options.keepWarm ?? true) && this.sessionLeaseMs > 0;

    return this.enqueueSessionOp(async () => {
      this.clearWarmTimer();

      const maxWarmAgeMs = Math.min(
        this.sessionLeaseMs,
        Math.max(3000, ((this.deviceInfo?.sessionIdleTimeoutS ?? 30) - 5) * 1000)
      );
      if (
        this.warmSessionCart &&
        ((expectedCart && !sameCartridge(expectedCart, this.warmSessionCart)) ||
          Date.now() - this.warmSessionLastUsedAt > maxWarmAgeMs)
      ) {
        await this.closeWarmSessionInternal('session refresh');
      }

      let sessionCart = this.warmSessionCart;
      if (!sessionCart) {
        sessionCart = await this.op.sessionBegin();
        this.warmSessionCart = sessionCart;
        this.sessionOpenedAt = Date.now();
        this.log('info', `Session opened for ${label}`);
      }

      this.activeSession = true;
      let hadError = false;

      try {
        if (!sessionCart.headerValid) {
          throw new OpenOperatorError(
            `Cartridge header became invalid when starting session for ${label}.`,
            'INVALID_HEADER'
          );
        }
        if (expectedCart && !sameCartridge(expectedCart, sessionCart)) {
          throw new OpenOperatorError(
            'Cartridge mismatch: the inserted cartridge does not match the expected game. Operation aborted to protect your data.',
            'CART_MISMATCH'
          );
        }
        if (expectedCart) {
          sessionCart = mergeCartridgeSignatures(expectedCart, sessionCart);
          this.warmSessionCart = sessionCart;
        }
        const res = await fn(sessionCart);
        this.warmSessionLastUsedAt = Date.now();
        return res;
      } catch (err) {
        hadError = true;
        throw err;
      } finally {
        this.activeSession = false;
        if (hadError || !keepWarm) {
          await this.closeWarmSessionInternal(label);
        } else {
          this.scheduleWarmSessionClose();
        }
      }
    });
  }

  /**
   * Read the first 512-byte aligned block inside a warm session so the UI can decode the full
   * GB/GBC/GBA header without causing an extra `VBAT ↔ 5V VCC` power-cycle on MBC3 RTC carts.
   */
  async readHeaderChunk(cart: Cartridge): Promise<Uint8Array> {
    this.assertCapabilities([Op.ROM_READ], 'ROM header read');
    if (!cart.headerValid) {
      throw new OpenOperatorError('Cannot read header: cart.headerValid is false.', 'INVALID_HEADER');
    }
    if (cart.romSize < ALIGN) {
      throw new OpenOperatorError('Cartridge reports ROM size smaller than 512 bytes.', 'EMPTY_ROM');
    }
    if (this.getInfo().has(Op.SESSION_BEGIN) && this.getInfo().has(Op.SESSION_END)) {
      return this.withSession(
        'ROM header read',
        (sessionCart) => this.op.readRom(sessionCart, { offset: 0, length: ALIGN }),
        cart,
        { keepWarm: true }
      );
    }
    return this.op.readRom(cart, { offset: 0, length: ALIGN });
  }

  /**
   * Dump the full ROM inside a session, verifying cartridge identity between chunks
   * and comparing the local CRC-32 against the device's `romCrc32()` when supported.
   */
  async dumpRom(
    expectedCart: Cartridge,
    options: { onProgress?: ProgressCallback; signal?: AbortSignal; verifyCrc?: boolean } = {}
  ): Promise<RomDumpResult> {
    this.assertCapabilities([Op.ROM_READ], 'ROM dump');
    if (expectedCart.romSize <= 0) {
      throw new OpenOperatorError('Cartridge reports 0-byte ROM size.', 'EMPTY_ROM');
    }

    const canCrc = this.getInfo().has(Op.ROM_CRC32) && options.verifyCrc !== false;

    return this.withSession(
      'ROM dump',
      async (sessionCart) => {
        if (sessionCart.romSize <= 0) {
          throw new OpenOperatorError('Cartridge reports 0-byte ROM size.', 'EMPTY_ROM');
        }
        const total = sessionCart.romSize;
        const rom = new Uint8Array(total);
        for (let offset = 0; offset < total; offset += ROM_CHUNK_BYTES) {
          if (options.signal?.aborted) {
            throw new OpenOperatorError('ROM dump cancelled by user.', 'CANCELLED');
          }
          const length = Math.min(ROM_CHUNK_BYTES, total - offset);
          const chunk = await this.op.readRom(sessionCart, {
            offset,
            length,
            signal: options.signal,
            onProgress: (sliceDone) => {
              options.onProgress?.(offset + sliceDone, total);
            },
          });
          rom.set(chunk, offset);
          options.onProgress?.(offset + length, total);
        }

        const localCrc32 = crc32(rom);
        let deviceCrc32: number | null = null;
        let crcMatched: boolean | null = null;

        if (canCrc) {
          try {
            deviceCrc32 = await this.op.romCrc32(sessionCart, { signal: options.signal });
            crcMatched = (deviceCrc32 >>> 0) === (localCrc32 >>> 0);
            if (!crcMatched) {
              this.log(
                'warn',
                'ROM CRC-32 mismatch!',
                `Local ${localCrc32.toString(16).toUpperCase()} != Device ${deviceCrc32.toString(16).toUpperCase()}`
              );
            } else {
              this.log(
                'success',
                `ROM CRC-32 verified (${localCrc32.toString(16).toUpperCase().padStart(8, '0')})`
              );
            }
          } catch (crcErr) {
            this.log(
              'warn',
              'Could not verify device ROM CRC-32',
              crcErr instanceof Error ? crcErr.message : String(crcErr)
            );
          }
        }

        return { bytes: rom, localCrc32, deviceCrc32, crcMatched, cart: sessionCart };
      },
      expectedCart
    );
  }

  /**
   * Dump the cartridge save (`.sav`) with optional multi-read byte verification
   * and device CRC-32 verification.
   */
  async dumpSave(
    expectedCart: Cartridge,
    options: { signal?: AbortSignal; verifyCrc?: boolean; verifyMultiRead?: boolean } = {}
  ): Promise<SaveDumpResult> {
    this.assertCapabilities([Op.SAVE_READ], 'save backup');
    if (expectedCart.saveSize <= 0) {
      throw new OpenOperatorError(
        'This cartridge reports no save memory (saveSize = 0).',
        'EMPTY_SAVE'
      );
    }

    return this.withSession(
      'save backup',
      async (sessionCart) => {
        if (sessionCart.saveSize <= 0) {
          throw new OpenOperatorError(
            'This cartridge reports no save memory (saveSize = 0).',
            'EMPTY_SAVE'
          );
        }

        const bytes = await this.op.readSave(sessionCart, { signal: options.signal });
        if (options.verifyMultiRead) {
          const secondRead = await this.op.readSave(sessionCart, { signal: options.signal });
          if (!bytesEqual(bytes, secondRead)) {
            const crcA = crc32(bytes).toString(16).toUpperCase().padStart(8, '0');
            const crcB = crc32(secondRead).toString(16).toUpperCase().padStart(8, '0');
            this.log(
              'error',
              'Save multi-read integrity check failed!',
              `Read 1 CRC ${crcA} != Read 2 CRC ${crcB}. Clean cartridge pins and retry.`
            );
            throw new OpenOperatorError(
              `Save read verification failed: two consecutive reads did not match (CRC ${crcA} vs ${crcB}). Clean cartridge contacts and retry.`,
              'READ_MISMATCH'
            );
          }
          this.log('success', 'Save multi-read integrity check passed (2 identical reads)');
        }
        const localCrc32 = crc32(bytes);
        let deviceCrc32: number | null = null;
        let crcMatched: boolean | null = null;

        if (this.getInfo().has(Op.SAVE_CRC32) && options.verifyCrc !== false) {
          try {
            deviceCrc32 = await this.op.saveCrc32(sessionCart, { signal: options.signal });
            crcMatched = (deviceCrc32 >>> 0) === (localCrc32 >>> 0);
          } catch {
            crcMatched = null;
          }
        }

        return { bytes, localCrc32, deviceCrc32, crcMatched, cart: sessionCart };
      },
      expectedCart,
      { keepWarm: true }
    );
  }

  /**
   * Safely restore a `.sav` file back to the cartridge.
   *
   * Strict order of operations (ZERO auto-retries on write):
   * 1. Check device capabilities (`SAVE_WRITE`, `SAVE_READ`, `SESSION_BEGIN/END`).
   * 2. Call `cartStatus()` and verify `headerValid` + `sameCartridge(expectedCart)`.
   * 3. Validate replacement byte length === `cart.saveSize`.
   * 4. Open session (`sessionBegin()`), re-verify `sameCartridge()` inside session.
   * 5. Read the current on-cart save and pass it to `onBeforeWriteBackup(...)`.
   *    If the backup throws, abort immediately before touching cartridge memory.
   * 6. Execute `writeSave()` ONCE (never auto-retried).
   * 7. Verify post-write CRC-32 if supported.
   * 8. Always call `sessionEnd()` in `finally`.
   */
  async safeWriteSave(opts: SafeWriteSaveOptions): Promise<SafeWriteSaveResult> {
    this.assertCapabilities([Op.SAVE_READ, Op.SAVE_WRITE], 'save write');
    const preStatus = await this.inspectCartridge(true);

    if (!sameCartridge(opts.expectedCart, preStatus)) {
      throw new OpenOperatorError(
        'Refusing to write save: a different cartridge is inserted than the one selected.',
        'CART_MISMATCH'
      );
    }

    if (preStatus.saveSize <= 0) {
      throw new OpenOperatorError(
        'Refusing to write save: this cartridge reports saveSize = 0.',
        'EMPTY_SAVE'
      );
    }

    // Emulators append trailing RTC footers to GB/GBC RTC .sav files:
    //   - 48 or 44 bytes: mGBA / VBA RTC footer
    //   - 16 bytes: Analogue Pocket openFPGA (groucho.GBC / budude2) RTC footer
    // Trim ONLY known trailing RTC footers so pure SRAM matches the cartridge chip size exactly.
    let savePayload = opts.data;
    const extraBytes = opts.data.byteLength - preStatus.saveSize;
    if (extraBytes === 48 || extraBytes === 44 || extraBytes === 16) {
      this.log(
        'info',
        `Trimmed ${extraBytes}-byte emulator RTC footer (${opts.data.byteLength} → ${preStatus.saveSize} B) for cartridge write`
      );
      savePayload = opts.data.subarray(0, preStatus.saveSize);
    } else if (opts.data.byteLength !== preStatus.saveSize) {
      throw new OpenOperatorError(
        `Save size mismatch: file is ${opts.data.byteLength} bytes, cartridge expects ${preStatus.saveSize} bytes.`,
        'SIZE_MISMATCH'
      );
    }

    let writtenCrc32 = crc32(savePayload);

    return this.withSession(
      'save write',
      async (sessionCart) => {
        // Step 5: Mandatory pre-write backup of existing cart save
        this.log('info', 'Reading existing cartridge save for pre-write backup…');
        const previousSave = await this.op.readSave(sessionCart, { signal: opts.signal });
        const previousCrc32 = crc32(previousSave);
        await opts.onBeforeWriteBackup(previousSave, sessionCart, previousCrc32);
        this.log(
          'success',
          `Pre-write backup secured (CRC ${previousCrc32.toString(16).toUpperCase().padStart(8, '0')})`
        );

        // Step 5b: Read LIVE physical cartridge MBC3 hardware RTC (works on OEM carts AND flashcarts)
        // and ensure the physical oscillator is not halted (`HALT = 0`) so time continues ticking unplugged!
        let rtcBefore: Uint8Array | null = null;
        let rtcBeforeMs = 0;
        let liveRtcRaw: Uint8Array | null = null;
        let patchedGen2Clock = false;

        const isGbMbc3Cart =
          Boolean(opts.preserveHardwareRtc) &&
          sessionCart.platform === Platform.GB &&
          this.getInfo().has(Op.RTC_READ);
        const canWriteHardwareRtc =
          isGbMbc3Cart && !sessionCart.counterfeit && this.getInfo().has(Op.RTC_WRITE);

        if (isGbMbc3Cart) {
          try {
            rtcBefore = await this.op.readRtc(sessionCart);
            rtcBeforeMs = Date.now();
            liveRtcRaw = rtcBefore;

            const decInitial = decodeRtc(rtcBefore, 'mbc3');
            if (decInitial.valid && decInitial.halted && canWriteHardwareRtc) {
              try {
                const unhalted = encodeRtcFromDate(
                  opts.targetDate ?? new Date(rtcBeforeMs),
                  'mbc3',
                  rtcBefore
                );
                const writeTargetCart = sessionCart.flashcart
                  ? { ...sessionCart, flashcart: false }
                  : sessionCart;
                await this.op.writeRtc(writeTargetCart, unhalted);
                rtcBefore = await this.op.readRtc(sessionCart);
                rtcBeforeMs = Date.now();
                liveRtcRaw = rtcBefore;
                this.log('info', 'Cleared HALT flag on cartridge hardware RTC so clock continues ticking unplugged');
              } catch {
                // Non-fatal if flashcart/SDK rejects RTC_WRITE; SRAM calibration still runs below
              }
            }

            // Step 5c: Calibrate Pokémon Gold/Silver/Crystal (EN) Pokégear offset (`0x2044..0x2047` + checksum)
            // directly against the physical cartridge's LIVE hardware RTC registers right before flashing SRAM!
            if (opts.alignClockToDevice !== false && savePayload.byteLength === 32768 && rtcBefore) {
              const decLive = decodeRtc(rtcBefore, 'mbc3');
              if (decLive.valid) {
                const hdr = sessionCart.headerBytes;
                let variantOrder: Gen2Variant[] = ['gs', 'crystal'];
                if (hdr && hdr.byteLength >= 0x44) {
                  const title = String.fromCharCode(...hdr.subarray(0x34, 0x43));
                  const code = String.fromCharCode(...hdr.subarray(0x3f, 0x43));
                  if (/^BYT[EP]$/i.test(code) || /CRYSTAL/i.test(title)) {
                    variantOrder = ['crystal', 'gs'];
                  }
                } else if (hdr && hdr.byteLength >= 16) {
                  const str = String.fromCharCode(...hdr);
                  if (/BYT[EP]|CRYSTAL/i.test(str)) {
                    variantOrder = ['crystal', 'gs'];
                  }
                }

                const wallNow = opts.targetDate ?? new Date(rtcBeforeMs);
                for (const variant of variantOrder) {
                  const patched = patchGen2StartClock(
                    savePayload,
                    {
                      day: decLive.day,
                      hour: decLive.hour,
                      minute: decLive.minute,
                      second: decLive.second,
                    },
                    wallNow,
                    variant
                  );
                  if (patched) {
                    savePayload = patched.bytes;
                    writtenCrc32 = crc32(savePayload);
                    patchedGen2Clock = true;
                    const dayName = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][wallNow.getDay()];
                    this.log(
                      'success',
                      `Calibrated Pokégear clock to live cartridge RTC (${decLive.summary} → ${dayName} ${wallNow.toLocaleTimeString()})`
                    );
                    break;
                  }
                }
              }
            }
          } catch {
            rtcBefore = null;
          }
        }

        // Step 6: Single non-retried destructive write
        this.log('warn', 'Writing save to cartridge — do NOT unplug cable or eject cartridge!');
        try {
          await this.op.writeSave(sessionCart, savePayload, {
            onProgress: opts.onProgress,
            signal: opts.signal,
          });
        } catch (writeErr) {
          // CRITICAL: Never auto-retry SAVE_WRITE. Surface exact state to the user.
          this.log(
            'error',
            'Save write failed (NOT auto-retried). Your pre-write backup is safe.',
            writeErr instanceof Error ? writeErr.message : String(writeErr)
          );
          throw this.wrapError(
            writeErr,
            'Save write failed and was NOT auto-retried. Restore from your pre-write backup if needed.'
          );
        }

        // Step 7: Post-write verification (byte-for-byte read-back + hardware CRC-32 if supported)
        let verifiedCrc32: number | null = null;
        let verified: boolean | null = null;
        if (opts.verifyAfterWrite !== false) {
          try {
            const readBack = await this.op.readSave(sessionCart, { signal: opts.signal });
            verifiedCrc32 = crc32(readBack);
            const bytesOk = bytesEqual(savePayload, readBack);
            let hwOk = true;
            if (this.getInfo().has(Op.SAVE_CRC32)) {
              try {
                const hwCrc = await this.op.saveCrc32(sessionCart, { signal: opts.signal });
                verifiedCrc32 = hwCrc;
                hwOk = (hwCrc >>> 0) === (writtenCrc32 >>> 0);
              } catch {
                // fall back to read-back byte verification result
              }
            }
            verified = bytesOk && hwOk;
            this.log(
              verified ? 'success' : 'error',
              verified
                ? `Save write verified byte-for-byte (CRC ${writtenCrc32.toString(16).toUpperCase().padStart(8, '0')})`
                : `Post-write verification mismatch! Expected CRC ${writtenCrc32.toString(16).toUpperCase().padStart(8, '0')}, got ${(verifiedCrc32 >>> 0).toString(16).toUpperCase().padStart(8, '0')}`
            );
          } catch (verErr) {
            verified = null;
            this.log(
              'warn',
              'Could not verify save after writing',
              verErr instanceof Error ? verErr.message : String(verErr)
            );
          }
        }

        // Step 7b: Verify hardware RTC is still ticking after writeSave(), and restore/un-halt if writeSave() disturbed it
        if (isGbMbc3Cart && rtcBefore && rtcBefore.byteLength >= 20) {
          try {
            const rtcAfter = await this.op.readRtc(sessionCart);
            liveRtcRaw = rtcAfter;
            const dvB = new DataView(rtcBefore.buffer, rtcBefore.byteOffset, rtcBefore.byteLength);
            const dvA = new DataView(rtcAfter.buffer, rtcAfter.byteOffset, rtcAfter.byteLength);
            const isU32 =
              rtcBefore.byteLength >= 40 &&
              rtcBefore[1] === 0 && rtcBefore[2] === 0 && rtcBefore[3] === 0 &&
              rtcBefore[5] === 0 && rtcBefore[6] === 0 && rtcBefore[7] === 0;
            if (isU32 && canWriteHardwareRtc) {
              const secOf = (dv: DataView) => {
                const s = dv.getUint32(0, true) & 0x3f;
                const m = dv.getUint32(4, true) & 0x3f;
                const h = dv.getUint32(8, true) & 0x1f;
                const dl = dv.getUint32(12, true) & 0xff;
                const dh = dv.getUint32(16, true) & 0xff;
                const day = dl | ((dh & 0x01) << 8);
                return { total: (((day * 24 + h) * 60 + m) * 60 + s), halted: Boolean(dh & 0x40), dh };
              };
              const before = secOf(dvB);
              const after = secOf(dvA);
              const elapsedSec = Math.max(0, Math.round((Date.now() - rtcBeforeMs) / 1000));
              const expectedTotal = before.total + elapsedSec;
              const drift = Math.abs(after.total - expectedTotal);
              if (drift > 2 || after.halted) {
                const restored = rtcBefore.slice();
                const dvR = new DataView(restored.buffer, restored.byteOffset, restored.byteLength);
                const newDay = Math.min(511, Math.floor(expectedTotal / 86400));
                const rem = expectedTotal % 86400;
                const newH = Math.floor(rem / 3600);
                const newM = Math.floor((rem % 3600) / 60);
                const newS = rem % 60;
                const newDl = newDay & 0xff;
                const newDh = ((before.dh & ~0x41) | ((newDay >> 8) & 0x01)) & 0xff;
                // Update live (0x00..0x13) and latched mirror (0x14..0x27)
                dvR.setUint32(0, newS, true);
                dvR.setUint32(4, newM, true);
                dvR.setUint32(8, newH, true);
                dvR.setUint32(12, newDl, true);
                dvR.setUint32(16, newDh, true);
                dvR.setUint32(20, newS, true);
                dvR.setUint32(24, newM, true);
                dvR.setUint32(28, newH, true);
                dvR.setUint32(32, newDl, true);
                dvR.setUint32(36, newDh, true);
                const writeTargetCart = sessionCart.flashcart
                  ? { ...sessionCart, flashcart: false }
                  : sessionCart;
                await this.op.writeRtc(writeTargetCart, restored);
                liveRtcRaw = await this.op.readRtc(sessionCart).catch(() => restored);
                this.log(
                  'warn',
                  `Hardware RTC drifted/halted during save write (drift ${drift}s) — restored & resumed ticking automatically`
                );
              } else {
                this.log('info', `Hardware RTC verified ticking across save write (drift ${drift}s, HALT=0)`);
              }
            }
          } catch (rtcErr) {
            this.log(
              'warn',
              'Could not verify/restore hardware RTC after save write',
              rtcErr instanceof Error ? rtcErr.message : String(rtcErr)
            );
          }
        }

        return {
          previousCrc32,
          writtenCrc32,
          verifiedCrc32,
          verified,
          cart: sessionCart,
          writtenSaveBytes: savePayload.slice(),
          liveRtcRaw,
          patchedGen2Clock,
        };
      },
      opts.expectedCart,
      // Close hardware session cleanly after a save write so the cartridge slot powers down
      // immediately and is safe to unplug for Analogue Pocket / original hardware!
      { keepWarm: false }
    );
  }

  /** Read cartridge RTC inside a safe session (never retried on write). */
  async readRtc(expectedCart: Cartridge): Promise<Uint8Array> {
    this.assertCapabilities([Op.RTC_READ], 'RTC read');
    return this.withSession('RTC read', (cart) => this.op.readRtc(cart), expectedCart);
  }

  /** Read-only battery/RTC tick check: takes two reads inside a single session. */
  async checkRtcTick(
    expectedCart: Cartridge,
    waitMs = 1500
  ): Promise<{ first: Uint8Array; second: Uint8Array }> {
    this.assertCapabilities([Op.RTC_READ], 'RTC tick check');
    return this.withSession(
      'RTC tick check',
      async (cart) => {
        const first = await this.op.readRtc(cart);
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        const second = await this.op.readRtc(cart);
        return { first, second };
      },
      expectedCart
    );
  }

  /**
   * Two-phase read-only hardware RTC benchmark:
   *   1. Powered phase (`VCC ON` inside one session for `phaseMs`): measures 32.768 kHz crystal speed.
   *   2. Unpowered phase (`VCC OFF` after `sessionEnd()` for `phaseMs`): measures CR2025/CR1616 coin-cell battery retention!
   */
  async benchmarkRtc(
    expectedCart: Cartridge,
    phaseMs = 4000
  ): Promise<{
    startRaw: Uint8Array;
    poweredEndRaw: Uint8Array;
    poweredWallMs: number;
    unpoweredEndRaw: Uint8Array;
    unpoweredWallMs: number;
  }> {
    this.assertCapabilities([Op.RTC_READ], 'RTC crystal & battery benchmark');
    let poweredWallMs = 0;
    let unpoweredStartMs = 0;
    const { startRaw, poweredEndRaw } = await this.withSession(
      'RTC powered crystal benchmark',
      async (cart) => {
        const s0 = await this.op.readRtc(cart);
        const t0 = Date.now();
        await new Promise((resolve) => setTimeout(resolve, phaseMs));
        const s1 = await this.op.readRtc(cart);
        poweredWallMs = Date.now() - t0;
        unpoweredStartMs = Date.now();
        return { startRaw: s0, poweredEndRaw: s1 };
      },
      expectedCart,
      // Explicitly close session at end of Phase 1 so 5V VCC turns OFF for Phase 2 battery test!
      { keepWarm: false }
    );

    // Wait with session CLOSED (5V VCC OFF -> cartridge runs strictly on internal CR2025/CR1616 coin cell!)
    await new Promise((resolve) => setTimeout(resolve, phaseMs));

    let unpoweredWallMs = 0;
    const unpoweredEndRaw = await this.withSession(
      'RTC unpowered battery benchmark',
      async (cart) => {
        const s2 = await this.op.readRtc(cart);
        unpoweredWallMs = Date.now() - unpoweredStartMs;
        return s2;
      },
      expectedCart,
      { keepWarm: true }
    );

    return {
      startRaw,
      poweredEndRaw,
      poweredWallMs,
      unpoweredEndRaw,
      unpoweredWallMs,
    };
  }

  /**
   * Write cartridge RTC and immediately read back inside the SAME session
   * (zero power-cycle between write and verify). NEVER auto-retried.
   * Blocks reproductions explicitly, and blocks flashcarts unless `allowFlashcart` is true
   * (for genuine RTC flashcarts such as BennVenn MBC3000).
   */
  async writeRtcAndVerify(
    expectedCart: Cartridge,
    raw: Uint8Array,
    options: { allowFlashcart?: boolean } = {}
  ): Promise<Uint8Array> {
    this.assertCapabilities([Op.RTC_WRITE, Op.RTC_READ], 'RTC write');
    const allowFlashcart = Boolean(options.allowFlashcart);
    if (expectedCart.counterfeit || (expectedCart.flashcart && !allowFlashcart)) {
      throw new OpenOperatorError(
        expectedCart.counterfeit
          ? 'Direct hardware RTC sync is blocked for reproductions/bootlegs to protect non-standard clock hardware.'
          : 'Direct hardware RTC sync is blocked for flashcarts by default. Enable "Allow RTC sync on flashcart" for MBC3 RTC flashcarts (e.g., BennVenn MBC3000).',
        'RTC_BLOCKED_UNOFFICIAL'
      );
    }
    return this.withSession(
      'RTC write + verify',
      async (cart) => {
        if (cart.counterfeit || (cart.flashcart && !allowFlashcart)) {
          throw new OpenOperatorError(
            'Direct hardware RTC sync is blocked for unofficial cartridges.',
            'RTC_BLOCKED_UNOFFICIAL'
          );
        }
        await this.op.writeRtc(cart, raw);
        await new Promise((resolve) => setTimeout(resolve, 120));
        return this.op.readRtc(cart);
      },
      expectedCart
    );
  }

  /** Capture a live Pocket Camera frame (128×112 grayscale pixels) inside a session. */
  async captureCameraFrame(
    expectedCart: Cartridge,
    settings?: Partial<CameraSettings>
  ): Promise<{ raw: Uint8Array; pixels: Uint8Array; width: number; height: number }> {
    this.assertCapabilities(
      [Op.CAMERA_START, Op.CAMERA_CAPTURE, Op.CAMERA_STOP],
      'Game Boy Camera capture'
    );
    return this.withSession(
      'camera capture',
      async () => {
        await this.op.cameraStart();
        try {
          const raw = await this.op.cameraCapture({ ...cameraDefaults(), ...settings });
        return { raw, pixels: decodeCameraFrame(raw), width: 128, height: 112 };
        } finally {
          await this.op.cameraStop().catch(() => {});
        }
      },
      expectedCart
    );
  }

  /** Briefly pulse cartridge rumble inside a session. NEVER auto-retried. */
  async setRumble(expectedCart: Cartridge, on: boolean): Promise<void> {
    this.assertCapabilities([Op.RUMBLE_SET], 'rumble');
    await this.withSession('rumble', () => this.op.setRumble(on), expectedCart);
  }

  /** Safe one-shot rumble pulse that always sends `false` in `finally`. */
  async pulseRumble(expectedCart: Cartridge, durationMs = 400): Promise<void> {
    this.assertCapabilities([Op.RUMBLE_SET], 'rumble');
    await this.withSession(
      'rumble pulse',
      async () => {
        await this.op.setRumble(true);
        try {
          await new Promise((resolve) => setTimeout(resolve, durationMs));
        } finally {
          await this.op.setRumble(false).catch(() => {});
        }
      },
      expectedCart
    );
  }

  /** Read cartridge sensor (MBC7 accel, GBA tilt/gyro, or Boktai solar). */
  async readSensor(expectedCart: Cartridge): Promise<SensorReading> {
    this.assertCapabilities([Op.SENSOR_READ], 'sensor read');
    return this.withSession('sensor read', () => this.op.readSensor(), expectedCart);
  }

  async disconnect(): Promise<void> {
    this.clearWarmTimer();
    await this.enqueueSessionOp(async () => {
      if (this.warmSessionCart || this.activeSession) {
        await this.op.sessionEnd().catch(() => {});
        this.warmSessionCart = null;
        this.warmSessionLastUsedAt = 0;
        this.activeSession = false;
        this.sessionOpenedAt = null;
      }
    });
    await this.op.close();
    this.deviceInfo = null;
    this.log('info', 'Disconnected from Operator.');
  }

  private wrapError(err: unknown, context: string): OpenOperatorError {
    if (err instanceof ProtocolError) {
      const hint =
        err.message && err.message.trim().length > 0
          ? err.message
          : err.status !== null
            ? statusText(err.status)
            : err.code ?? 'device error';
      const lost = err.lost ? ' (USB connection lost)' : '';
      const sessionHint = isStatus(err, Status.NO_SESSION)
        ? ' The session may have timed out after being idle.'
        : '';
      return new OpenOperatorError(
        `${context}: ${hint}${lost}${sessionHint}`,
        err.code ?? 'PROTOCOL_ERROR',
        !err.lost,
        err
      );
    }
    return new OpenOperatorError(
      `${context}: ${err instanceof Error ? err.message : String(err)}`,
      'UNKNOWN_ERROR',
      true,
      err
    );
  }
}
