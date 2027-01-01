import { Platform } from './protocol.ts';
import type { Cartridge } from './protocol.ts';

export type PlatformLabel = 'GB' | 'GBC' | 'GBA' | 'SNES' | 'N64' | 'Empty' | 'Unknown';

export type CartridgeHardwareMode =
  | 'auto'
  | 'rewritable-flashcart'
  | 'unofficial-repro'
  | 'official-readonly';

export interface ParsedCartridgeInfo {
  platform: PlatformLabel;
  rawPlatform: Platform;
  title: string;
  gameCode: string;
  makerCode: string;
  romSizeBytes: number;
  saveSizeBytes: number;
  saveChipType: number;
  saveChipName: string;
  revision: number;
  region: string;
  headerValid: boolean;
  checksumValid: boolean;
  flashcart: boolean;
  counterfeit: boolean;
  detectedFlashcart?: boolean;
  detectedCounterfeit?: boolean;
  hardwareMode?: CartridgeHardwareMode;
  hasRtc: boolean;
  hasBattery: boolean;
  cartridgeTypeByte?: number;
  cartridgeTypeName?: string;
  isPocketCamera: boolean;
  hasRumble: boolean;
  hasSolarOrSensor: boolean;
  isCustomOrHack: boolean;
  romCrc32Hex?: string;
  fileExtension: '.gb' | '.gbc' | '.gba' | '.sfc' | '.z64' | '.bin';
  safeFolderName: string;
}

export function isValidHardwareMode(value: unknown): value is CartridgeHardwareMode {
  return (
    value === 'auto' ||
    value === 'rewritable-flashcart' ||
    value === 'unofficial-repro' ||
    value === 'official-readonly'
  );
}

/**
 * Apply an explicit per-cartridge hardware classification override (e.g. for stealth flashcarts
 * like BennVenn MBC3000 whose CPLD impersonates an OEM Nintendo MBC3 over passive `@epilogue/opsdk`
 * reads) while preserving the underlying auto-detected flags so switching back to `'auto'` is lossless.
 */
export function applyCartridgeHardwareMode(
  info: ParsedCartridgeInfo,
  mode?: CartridgeHardwareMode | null
): ParsedCartridgeInfo {
  const normalized: CartridgeHardwareMode = isValidHardwareMode(mode) ? mode : 'auto';
  const baseFlash = info.detectedFlashcart ?? info.flashcart;
  const baseCounterfeit = info.detectedCounterfeit ?? info.counterfeit;

  if (normalized === 'rewritable-flashcart') {
    return {
      ...info,
      detectedFlashcart: baseFlash,
      detectedCounterfeit: baseCounterfeit,
      flashcart: true,
      counterfeit: false,
      hardwareMode: 'rewritable-flashcart',
    };
  }

  if (normalized === 'unofficial-repro') {
    return {
      ...info,
      detectedFlashcart: baseFlash,
      detectedCounterfeit: baseCounterfeit,
      flashcart: false,
      counterfeit: true,
      hardwareMode: 'unofficial-repro',
    };
  }

  if (normalized === 'official-readonly') {
    return {
      ...info,
      detectedFlashcart: baseFlash,
      detectedCounterfeit: baseCounterfeit,
      flashcart: false,
      counterfeit: false,
      hardwareMode: 'official-readonly',
    };
  }

  return {
    ...info,
    detectedFlashcart: baseFlash,
    detectedCounterfeit: baseCounterfeit,
    flashcart: baseFlash,
    counterfeit: baseCounterfeit,
    hardwareMode: 'auto',
  };
}

/**
 * Known official retail No-Intro CRC-32s for high-collision game codes.
 * Used to avoid falsely attaching stock retail box art/titles to ROM hacks
 * sharing an official header title/game code (e.g., Clear Crystal on PM_CRYSTAL [BYTE]).
 */
export const KNOWN_RETAIL_CRCS: Record<string, ReadonlySet<string>> = {
  AAXE: new Set([
    '8AD48636', // Pokemon - Silver Version (USA, Europe) (SGB Enhanced) (GB Compatible)
  ]),
  AAXP: new Set([
    '8AD48636',
  ]),
  AAUE: new Set([
    '6BDE3C3E', // Pokemon - Gold Version (USA, Europe) (SGB Enhanced) (GB Compatible)
  ]),
  AAUP: new Set([
    '6BDE3C3E',
  ]),
  BYTE: new Set([
    '3358E30A', // Pokemon - Crystal Version (USA, Europe) (Rev 1) / SD dump
    'EE6F5188', // Pokemon - Crystal Version (USA, Europe)
    '4D098744', // Pokemon - Crystal Version (USA) (Rev 1)
  ]),
  BYTP: new Set([
    '3358E30A',
    'EE6F5188',
  ]),
};

export function isKnownRetailCrc(gameCode: string | undefined, crcHex: string | undefined): boolean {
  if (!gameCode || !crcHex) return false;
  const set = KNOWN_RETAIL_CRCS[gameCode.toUpperCase()];
  if (!set) return false;
  return set.has(crcHex.toUpperCase());
}

/**
 * Verify a cached ROM buffer against the inserted cartridge before trusting it.
 * Checks byte length, GB/GBC header size fields, and header byte-for-byte match
 * against a live 512-byte header read from the cartridge.
 */
export function verifyCachedRomMatch(
  cached: Uint8Array,
  expectedRomSize: number,
  platform: PlatformLabel,
  liveHeaderChunk?: Uint8Array
): { ok: boolean; reason?: string } {
  if (!cached || cached.byteLength === 0) {
    return { ok: false, reason: 'Cached ROM is empty' };
  }
  if (expectedRomSize > 0 && cached.byteLength !== expectedRomSize) {
    return {
      ok: false,
      reason: `Size mismatch (cached ${cached.byteLength} B vs cart ${expectedRomSize} B)`,
    };
  }
  if ((platform === 'GB' || platform === 'GBC') && cached.byteLength >= 0x150) {
    const romSizeByte = cached[0x148];
    const ramSizeByte = cached[0x149];
    const validRomSize =
      romSizeByte <= 0x08 || romSizeByte === 0x52 || romSizeByte === 0x53 || romSizeByte === 0x54;
    if (!validRomSize) {
      return { ok: false, reason: `Corrupt GB/GBC ROM size byte (0x${romSizeByte.toString(16).toUpperCase()})` };
    }
    if (ramSizeByte > 0x05) {
      return { ok: false, reason: `Corrupt GB/GBC RAM size byte (0x${ramSizeByte.toString(16).toUpperCase()})` };
    }
    if (liveHeaderChunk && liveHeaderChunk.byteLength >= 0x150) {
      for (let i = 0x100; i < 0x150; i++) {
        if (cached[i] !== liveHeaderChunk[i]) {
          return {
            ok: false,
            reason: `Header mismatch at 0x${i.toString(16).toUpperCase()} (different build or stale cache)`,
          };
        }
      }
    }
  } else if (platform === 'GBA' && cached.byteLength >= 0xc0 && liveHeaderChunk && liveHeaderChunk.byteLength >= 0xc0) {
    for (let i = 0xa0; i < 0xc0; i++) {
      if (cached[i] !== liveHeaderChunk[i]) {
        return {
          ok: false,
          reason: `GBA header mismatch at 0x${i.toString(16).toUpperCase()} (different build or stale cache)`,
        };
      }
    }
  }
  return { ok: true };
}

/**
 * Match serial-port closed / hot-unplug errors from @epilogue/opsdk / Node SerialPort.
 */
export function isSerialDisconnectedError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err ?? '');
  return /serial port closed|port is not open|not connected|device not configured|enxio|eio\b|disconnected/i.test(
    msg
  );
}

const REGION_NAMES: Record<number, string> = {
  0x00: 'Japan',
  0x01: 'International',
  0x10: 'Europe / International',
  0x4a: 'Japan (J)',
  0x45: 'USA (E)',
  0x50: 'Europe (P)',
  0x44: 'Germany (D)',
  0x46: 'France (F)',
  0x49: 'Italy (I)',
  0x53: 'Spain (S)',
};

const GBA_REGION_FROM_CODE: Record<string, string> = {
  E: 'USA (E)',
  P: 'Europe (P)',
  J: 'Japan (J)',
  D: 'Germany (D)',
  F: 'France (F)',
  I: 'Italy (I)',
  S: 'Spain (S)',
  U: 'Australia (U)',
  K: 'Korea (K)',
  X: 'Europe Multi (X)',
  Y: 'Europe Multi (Y)',
};

const KNOWN_MAKERS: Record<string, string> = {
  '01': 'Nintendo',
  '08': 'Capcom',
  '13': 'EA',
  '18': 'Hudson',
  '41': 'Ubisoft',
  '51': 'Acclaim',
  '52': 'Activision',
  '5D': 'Midway',
  '69': 'EA Sports',
  '78': 'THQ',
  '7D': 'Vivendi',
  '8P': 'Sega',
  'A4': 'Konami',
  'AF': 'Namco',
  'B2': 'Bandai',
  'C0': 'Taito',
  'E9': 'Natsume',
  'G9': 'Atlus',
};

const GB_CARTRIDGE_TYPES: Record<
  number,
  { name: string; rtc?: boolean; battery?: boolean; rumble?: boolean; sensor?: boolean; camera?: boolean }
> = {
  0x00: { name: 'ROM ONLY' },
  0x01: { name: 'MBC1' },
  0x02: { name: 'MBC1+RAM' },
  0x03: { name: 'MBC1+RAM+BATTERY', battery: true },
  0x05: { name: 'MBC2' },
  0x06: { name: 'MBC2+BATTERY', battery: true },
  0x08: { name: 'ROM+RAM' },
  0x09: { name: 'ROM+RAM+BATTERY', battery: true },
  0x0b: { name: 'MMM01' },
  0x0c: { name: 'MMM01+RAM' },
  0x0d: { name: 'MMM01+RAM+BATTERY', battery: true },
  0x0f: { name: 'MBC3+TIMER+BATTERY', rtc: true, battery: true },
  0x10: { name: 'MBC3+TIMER+RAM+BATTERY', rtc: true, battery: true },
  0x11: { name: 'MBC3' },
  0x12: { name: 'MBC3+RAM' },
  0x13: { name: 'MBC3+RAM+BATTERY', battery: true },
  0x19: { name: 'MBC5' },
  0x1a: { name: 'MBC5+RAM' },
  0x1b: { name: 'MBC5+RAM+BATTERY', battery: true },
  0x1c: { name: 'MBC5+RUMBLE', rumble: true },
  0x1d: { name: 'MBC5+RUMBLE+RAM', rumble: true },
  0x1e: { name: 'MBC5+RUMBLE+RAM+BATTERY', rumble: true, battery: true },
  0x22: { name: 'MBC7+SENSOR+RUMBLE+RAM+BATTERY', rumble: true, sensor: true, battery: true },
  0xfc: { name: 'POCKET CAMERA', camera: true },
  0xfd: { name: 'BANDAI TAMA5', rtc: true, battery: true },
  0xfe: { name: 'HuC3', rtc: true, battery: true },
  0xff: { name: 'HuC1+RAM+BATTERY', battery: true },
};

const SAVE_CHIP_NAMES: Record<number, string> = {
  0x00: 'None',
  0x01: 'EEPROM',
  0x02: 'SRAM',
  0x03: 'Flash',
  0x24: 'SRAM (96 KiB)',
  0x40: 'Flash (Special)',
};

function decodeAscii(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0) break;
    if (b >= 0x20 && b <= 0x7e) {
      out += String.fromCharCode(b);
    }
  }
  return out.trim();
}

export function sanitizeFileName(input: string): string {
  const cleaned = input
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || 'UNKNOWN_CART';
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes % 1024 === 0 ? 0 : 1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes % (1024 * 1024) === 0 ? 0 : 2)} MiB`;
}

export function formatCrc32(crc: number): string {
  return (crc >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

/**
 * Parse cartridge metadata from the @epilogue/opsdk signature packet.
 * When a full ROM dump (or header chunk) is available, pass `romHeader` to
 * enrich title, game code, GBC flag, RTC, rumble, and Pocket Camera detection.
 */
export function parseCartridgeInfo(cart: Cartridge, romHeader?: Uint8Array): ParsedCartridgeInfo {
  const rawPlatform = cart.platform;
  let platform: PlatformLabel = 'Unknown';
  let fileExtension: ParsedCartridgeInfo['fileExtension'] = '.bin';

  switch (rawPlatform) {
    case Platform.EMPTY:
      platform = 'Empty';
      break;
    case Platform.GB:
      platform = 'GB';
      fileExtension = '.gb';
      break;
    case Platform.GBA:
      platform = 'GBA';
      fileExtension = '.gba';
      break;
    case Platform.SNES:
      platform = 'SNES';
      fileExtension = '.sfc';
      break;
    case Platform.N64:
      platform = 'N64';
      fileExtension = '.z64';
      break;
    default:
      platform = 'Unknown';
  }

  let title = decodeAscii(cart.headerBytes) || (platform === 'Empty' ? 'No Cartridge' : 'Untitled Cartridge');
  let gameCode = '';
  let makerCode = '';
  let hasRtc = false;
  let hasBattery = false;
  let cartridgeTypeByte: number | undefined;
  let cartridgeTypeName: string | undefined;
  let isPocketCamera = false;
  let hasRumble = false;
  let hasSolarOrSensor = false;
  let detectedRegion: string | null = null;
  let detectedRevision = cart.revision;

  if (romHeader && romHeader.length >= 0x150 && rawPlatform === Platform.GB) {
    const cgbFlag = romHeader[0x143];
    if (cgbFlag === 0x80 || cgbFlag === 0xc0) {
      platform = 'GBC';
      fileExtension = '.gbc';
    }
    const titleEnd = cgbFlag === 0x80 || cgbFlag === 0xc0 ? 0x13f : 0x143;
    const parsedTitle = decodeAscii(romHeader.subarray(0x134, titleEnd));
    if (parsedTitle) title = parsedTitle;
    if (cgbFlag === 0x80 || cgbFlag === 0xc0) {
      gameCode = decodeAscii(romHeader.subarray(0x13f, 0x143));
    }
    const rawMaker = decodeAscii(romHeader.subarray(0x144, 0x146));
    makerCode = rawMaker ? (KNOWN_MAKERS[rawMaker] ? `${KNOWN_MAKERS[rawMaker]} (${rawMaker})` : rawMaker) : '';

    const mbcByte = romHeader[0x147];
    cartridgeTypeByte = mbcByte;
    const mbcInfo = GB_CARTRIDGE_TYPES[mbcByte];
    if (mbcInfo) {
      cartridgeTypeName = mbcInfo.name;
      hasRtc = Boolean(mbcInfo.rtc);
      hasBattery = Boolean(mbcInfo.battery);
      hasRumble = Boolean(mbcInfo.rumble);
      hasSolarOrSensor = Boolean(mbcInfo.sensor);
      isPocketCamera = Boolean(mbcInfo.camera);
    }
    if (title.toUpperCase().includes('GAMEBOYCAMERA') || title.toUpperCase().includes('GAME BOY CAMERA')) {
      isPocketCamera = true;
    }
  } else if (romHeader && romHeader.length >= 0xc0 && rawPlatform === Platform.GBA) {
    const parsedTitle = decodeAscii(romHeader.subarray(0xa0, 0xac));
    if (parsedTitle) title = parsedTitle;
    gameCode = decodeAscii(romHeader.subarray(0xac, 0xb0));
    const rawMaker = decodeAscii(romHeader.subarray(0xb0, 0xb2));
    makerCode = rawMaker ? (KNOWN_MAKERS[rawMaker] ? `${KNOWN_MAKERS[rawMaker]} (${rawMaker})` : rawMaker) : '';
    detectedRevision = romHeader[0xbc] ?? cart.revision;

    if (gameCode.length === 4) {
      detectedRegion = GBA_REGION_FROM_CODE[gameCode[3]] ?? null;
    }

    // Expanded GBA RTC / Solar / Gyro / Tilt / Rumble detection
    if (/^(AXV|AXP|BPE|U3I|U32|U33|RZW|KYG|BMX|B4Z|A2A)/.test(gameCode)) {
      if (/^(AXV|AXP|BPE|U3I|U32|U33|BMX)/.test(gameCode)) {
        hasRtc = true;
        hasBattery = true;
      }
      if (/^(U3I|U32|U33|RZW|KYG)/.test(gameCode)) hasSolarOrSensor = true;
      if (/^(RZW|V49|B4Z)/.test(gameCode)) hasRumble = true;
    }
  }

  const saveChipName =
    SAVE_CHIP_NAMES[cart.saveChipType] ??
    SAVE_CHIP_NAMES[cart.saveChip] ??
    (cart.saveSize > 0
      ? rawPlatform === Platform.GBA
        ? cart.saveSize <= 8192
          ? 'EEPROM'
          : cart.saveSize === 32768
            ? 'SRAM'
            : 'Flash'
        : `Chip 0x${cart.saveChipType.toString(16).toUpperCase()}`
      : 'None');

  const region =
    detectedRegion ??
    REGION_NAMES[cart.region] ??
    `0x${cart.region.toString(16).toUpperCase().padStart(2, '0')}`;
  const folderBase = gameCode ? `${title} [${gameCode}]` : title;
  const isCustomOrHack = Boolean(cart.flashcart || cart.counterfeit || !cart.checksumValid);

  return {
    platform,
    rawPlatform,
    title,
    gameCode,
    makerCode,
    romSizeBytes: cart.romSize,
    saveSizeBytes: cart.saveSize,
    saveChipType: cart.saveChipType,
    saveChipName,
    revision: detectedRevision,
    region,
    headerValid: cart.headerValid,
    checksumValid: cart.checksumValid,
    flashcart: cart.flashcart,
    counterfeit: cart.counterfeit,
    detectedFlashcart: cart.flashcart,
    detectedCounterfeit: cart.counterfeit,
    hardwareMode: 'auto',
    hasRtc,
    hasBattery,
    cartridgeTypeByte,
    cartridgeTypeName,
    isPocketCamera,
    hasRumble,
    hasSolarOrSensor,
    isCustomOrHack,
    fileExtension,
    safeFolderName: sanitizeFileName(folderBase),
  };
}
