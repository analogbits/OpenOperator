/**
 * Clean-room, MIT-licensed wire protocol implementation for Epilogue Operator
 * hardware (firmware with SDK protocol v1, e.g., GB Operator 10.1.0+).
 *
 * No code is derived from or linked against @epilogue/opsdk.
 */

export const PROTOCOL_VERSION = 1;
export const ALIGN = 512;
export const CAMERA_FRAME_SIZE = 3584;
export const RTC_SIZE = 64;

export const USB_VENDOR_ID = 0x16d0;
export const USB_PRODUCT_IDS: readonly number[] = Object.freeze([0x123d, 0x123e, 0x134d]);

export const BAUD_RATE = 115200;
export const DEFAULT_TIMEOUT_MS = 5000;
export const CMD_SIZE = 64;
export const PKT_SIZE = 512;

export const Status = Object.freeze({
  OK: 0x00,
  UNKNOWN_COMMAND: 0x01,
  UNSUPPORTED: 0x02,
  BAD_ARGUMENT: 0x03,
  NO_CARTRIDGE: 0x04,
  CART_UNSTABLE: 0x05,
  ABORTED: 0x06,
  TIMEOUT: 0x07,
  NOT_PERMITTED: 0x09,
  NO_SESSION: 0x0b,
  CART_ERROR: 0x0c,
} as const);
export type Status = (typeof Status)[keyof typeof Status];

export const Op = Object.freeze({
  PING: 0xa0,
  GET_INFO: 0xa1,
  CART_STATUS: 0xa2,
  SESSION_BEGIN: 0xa4,
  SESSION_END: 0xa5,
  ROM_READ: 0xa8,
  ROM_CRC32: 0xa9,
  SAVE_READ: 0xb1,
  SAVE_WRITE: 0xb2,
  SAVE_CRC32: 0xb3,
  RTC_READ: 0xb4,
  RTC_WRITE: 0xb5,
  LED_SET: 0xb8,
  LED_RELEASE: 0xb9,
  CAMERA_START: 0xba,
  CAMERA_CAPTURE: 0xbb,
  CAMERA_STOP: 0xbc,
  SENSOR_READ: 0xbd,
  RUMBLE_SET: 0xbe,
} as const);
export type Op = (typeof Op)[keyof typeof Op];

export const Device = Object.freeze({
  GB_OPERATOR: 0,
  SN_OPERATOR: 1,
  N64_OPERATOR: 2,
} as const);
export type Device = (typeof Device)[keyof typeof Device];

export const Platform = Object.freeze({
  EMPTY: 0x00,
  GB: 0x20,
  GBA: 0x30,
  SNES: 0x50,
  N64: 0x60,
  UNKNOWN: 0xe0,
} as const);
export type Platform = (typeof Platform)[keyof typeof Platform];

export const READ_ONLY_OPS: ReadonlySet<number> = new Set([
  Op.PING,
  Op.GET_INFO,
  Op.CART_STATUS,
  Op.ROM_READ,
  Op.ROM_CRC32,
  Op.SAVE_READ,
  Op.SAVE_CRC32,
  Op.RTC_READ,
  Op.SENSOR_READ,
]);

export interface Cartridge {
  raw: Uint8Array;
  platform: Platform;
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
  headerBytes: Uint8Array;
}

export interface DeviceInfo {
  protocolVersion: number;
  deviceId: number;
  boardRevision: number;
  appVersion: [number, number, number];
  sysVersion: [number, number, number];
  capabilities: number;
  serial: string;
  sessionIdleTimeoutS: number;
  has(op: number): boolean;
}

export interface CameraSettings {
  exposure: number;
  gain: number;
  verticalEdge: boolean;
  edgeOperation: number;
  edgeRatio: number;
  invert: boolean;
  vref: number;
  zeroCalibration: boolean;
  outputRefVoltage: number;
  matrix: Uint8Array;
}

export interface SensorReading {
  kind: number;
  x: number;
  y: number;
  z: number;
}

export type ProgressCallback = (done: number, total: number) => boolean | void;

export interface TraceEvent {
  kind: 'send' | 'receive' | 'event';
  op: number;
  data?: Uint8Array;
  message?: string;
}

export class ProtocolError extends Error {
  readonly status: Status | null;
  readonly code: string | null;
  readonly lost: boolean;
  readonly op: number | null;

  constructor(
    message: string,
    opts: { status?: Status | null; code?: string | null; lost?: boolean; op?: number | null; cause?: unknown } = {}
  ) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = 'ProtocolError';
    this.status = opts.status ?? null;
    this.code = opts.code ?? null;
    this.lost = opts.lost ?? false;
    this.op = opts.op ?? null;
  }
}

export function isStatus(e: unknown, status: Status): e is ProtocolError {
  return e instanceof ProtocolError && e.status === status;
}

const STATUS_LABELS: Readonly<Record<number, string>> = {
  [Status.OK]: 'ok',
  [Status.UNKNOWN_COMMAND]: 'unknown command (firmware older than 10.1.0)',
  [Status.UNSUPPORTED]: 'not supported by this cartridge or device',
  [Status.BAD_ARGUMENT]: 'bad argument',
  [Status.NO_CARTRIDGE]: 'no cartridge',
  [Status.CART_UNSTABLE]: 'cartridge connection unstable',
  [Status.ABORTED]: 'aborted',
  [Status.TIMEOUT]: 'device timed out waiting for data',
  [Status.NOT_PERMITTED]: 'not permitted on this cartridge',
  [Status.NO_SESSION]: 'no session open',
  [Status.CART_ERROR]: 'cartridge did not complete the operation',
};

export function statusText(status: number): string {
  return STATUS_LABELS[status] ?? `status 0x${status.toString(16)}`;
}

export function opName(op: number): string {
  return (Object.keys(Op) as (keyof typeof Op)[]).find((k) => Op[k] === op) ?? `0x${op.toString(16)}`;
}

// IEEE / zlib CRC-32 for ROM & save data integrity
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let b = 0; b < 8; b++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(data: ArrayLike<number>, seed = 0): number {
  let c = ~seed >>> 0;
  for (let i = 0; i < data.length; i++) {
    c = CRC32_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  }
  return ~c >>> 0;
}

// CRC-32/MPEG-2 used to seal 64-byte command frames
export function crc32Mpeg2(data: ArrayLike<number>, length: number): number {
  let crc = 0xffffffff;
  for (let i = 0; i < length; i++) {
    crc ^= data[i] << 24;
    for (let b = 0; b < 8; b++) {
      crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
    }
  }
  return crc >>> 0;
}

export function readU32LE(buf: ArrayLike<number>, offset: number): number {
  return (buf[offset] | (buf[offset + 1] << 8) | (buf[offset + 2] << 16) | (buf[offset + 3] << 24)) >>> 0;
}

export function writeU32LE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = value & 0xff;
  buf[offset + 1] = (value >>> 8) & 0xff;
  buf[offset + 2] = (value >>> 16) & 0xff;
  buf[offset + 3] = (value >>> 24) & 0xff;
}

export function sealCommand(packet: Uint8Array): Uint8Array {
  writeU32LE(packet, 0x3c, crc32Mpeg2(packet, 0x3c));
  return packet;
}

export function buildCommand(
  op: number,
  fields: {
    saveChip?: number;
    romSize?: number;
    saveSize?: number;
    data?: ArrayLike<number> | null;
    requestId?: number;
  } = {}
): Uint8Array {
  const pkt = new Uint8Array(CMD_SIZE);
  pkt[0] = op;
  pkt[1] = fields.saveChip ?? 0;
  writeU32LE(pkt, 0x02, (fields.romSize ?? 0) >>> 0);
  writeU32LE(pkt, 0x06, (fields.saveSize ?? 0) >>> 0);
  if (fields.data) {
    const maxLen = Math.min(fields.data.length, 0x3b - 0x0a);
    for (let i = 0; i < maxLen; i++) pkt[0x0a + i] = fields.data[i];
  }
  pkt[0x3b] = fields.requestId ?? 0;
  return sealCommand(pkt);
}

const KNOWN_PLATFORMS = new Set<number>(Object.values(Platform));

function mapSaveChipProtocol(chipType: number): number {
  const overrides: Record<number, number> = { 0x40: 0x40, 0x41: 0x02, 0x42: 0x01, 0x43: 0x03 };
  if (chipType in overrides) return overrides[chipType];
  return ({ 0x10: 0x01, 0x20: 0x02, 0x30: 0x03 } as Record<number, number>)[chipType & 0xf0] ?? 0;
}

export function parseSignature(raw: Uint8Array): Cartridge {
  const typeByte = raw[0x02];
  const platBits = typeByte & 0xf0;
  const flagBits = typeByte & 0x0f;
  const romShift = raw[0x05];
  const saveShift = raw[0x06];
  const saveChipType = raw[0x07];
  const pow2Rom = romShift && romShift < 32 ? 2 ** romShift : 0;
  const codedRom = raw[0x0a];
  let exactRom = codedRom && codedRom >> 2 < 29 ? (2 * (codedRom & 3) + 1) * 2 ** (codedRom >> 2) : 0;
  if (exactRom && pow2Rom && exactRom > pow2Rom) exactRom = pow2Rom;
  const shiftSave = saveShift && saveShift < 32 ? 2 ** saveShift : 0;

  return {
    raw: raw.slice(0, PKT_SIZE),
    platform: (KNOWN_PLATFORMS.has(platBits) ? platBits : Platform.UNKNOWN) as Platform,
    typeByte,
    flashcart: (flagBits & 0x0b) !== 0,
    counterfeit: (flagBits & 0x04) !== 0,
    headerValid: raw[0x03] !== 0,
    checksumValid: raw[0x04] !== 0,
    romSize: exactRom || pow2Rom,
    saveSize: saveChipType === 0x24 ? 98304 : shiftSave,
    saveChipType,
    saveChip: mapSaveChipProtocol(saveChipType),
    revision: raw[0x08],
    region: raw[0x09],
    headerBytes: raw.slice(0x0d, 0x14),
  };
}

export function sameCartridge(a: Cartridge, b: Cartridge): boolean {
  return (
    (a.typeByte & 0xf0) === (b.typeByte & 0xf0) &&
    a.romSize === b.romSize &&
    a.saveSize === b.saveSize &&
    a.saveChipType === b.saveChipType &&
    a.revision === b.revision &&
    a.region === b.region &&
    a.headerBytes.length === b.headerBytes.length &&
    a.headerBytes.every((v, i) => v === b.headerBytes[i])
  );
}

/**
 * Merge pre-session `cartStatus()` and in-session `sessionBegin()` (`CART_STATUS` with `[0x01]`)
 * signatures for the same inserted cartridge so any flashcart/counterfeit flags only reported once
 * 5V bus power is active are promoted cleanly.
 */
export function mergeCartridgeSignatures(base: Cartridge, inSession?: Cartridge | null): Cartridge {
  if (!inSession || !sameCartridge(base, inSession)) return base;
  const flashcart = Boolean(base.flashcart || inSession.flashcart);
  const counterfeit = Boolean(base.counterfeit || inSession.counterfeit);
  const mergedTypeByte = (inSession.typeByte & 0xf0) | ((base.typeByte | inSession.typeByte) & 0x0f);
  return {
    ...inSession,
    typeByte: mergedTypeByte,
    flashcart,
    counterfeit,
  };
}

export function cameraDefaults(): CameraSettings {
  const layout = [0, 30, 24, 6, 15, 45, 39, 21, 12, 42, 36, 18, 3, 33, 27, 9];
  const q = [0, 1, 2, 3].map((i) => Math.min(0x82 + i * 0x12, 255));
  const matrix = new Uint8Array(48);
  for (let c = 0; c < 3; c++) {
    let acc = q[c] << 4;
    const inc = q[c + 1] - q[c];
    for (let px = 0; px < 16; px++) {
      matrix[c + layout[px]] = (acc >> 4) & 0xff;
      acc = (acc + inc) & 0xffff;
    }
  }
  return {
    exposure: 0x1000,
    gain: 0,
    verticalEdge: false,
    edgeOperation: 0,
    edgeRatio: 0x40,
    invert: false,
    vref: 0x03,
    zeroCalibration: true,
    outputRefVoltage: 0,
    matrix,
  };
}

export function decodeCameraFrame(frame: Uint8Array): Uint8Array {
  const pixels = new Uint8Array(128 * 112);
  for (let tile = 0; tile < 16 * 14; tile++) {
    for (let row = 0; row < 8; row++) {
      const lo = frame[tile * 16 + row * 2] ?? 0;
      const hi = frame[tile * 16 + row * 2 + 1] ?? 0;
      for (let col = 0; col < 8; col++) {
        const bit = 7 - col;
        const v = ((lo >> bit) & 1) | (((hi >> bit) & 1) << 1);
        pixels[(Math.floor(tile / 16) * 8 + row) * 128 + (tile % 16) * 8 + col] = 255 - v * 85;
      }
    }
  }
  return pixels;
}
