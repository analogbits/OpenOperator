/**
 * Platform-aware, strict RTC decoder/encoder for GB/GBC (MBC3) and GBA (Seiko S-3511A).
 * Preserves unknown/trailing bytes and refuses to encode unrecognized formats so
 * cartridge clock registers are never corrupted.
 */

export type RtcFormat = 'mbc3' | 's3511a' | 'unknown';

export interface DecodedRtc {
  format: RtcFormat;
  label: string;
  valid: boolean;
  summary: string;
  year?: number;
  month?: number;
  day: number;
  weekday?: number;
  hour: number;
  minute: number;
  second: number;
  halted?: boolean;
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

const toBcd = (n: number): number => ((Math.floor(n / 10) & 0x0f) << 4) | (n % 10 & 0x0f);

const fromBcd = (b: number): number | null => {
  const hi = (b >> 4) & 0x0f;
  const lo = b & 0x0f;
  if (hi > 9 || lo > 9) return null;
  return hi * 10 + lo;
};

/**
 * Determine the safest RTC register format from platform + header metadata.
 * Returns `'unknown'` when uncertain so writes are safely blocked.
 */
export function detectRtcFormat(
  platform: 'GB' | 'GBC' | 'GBA' | 'SNES' | 'N64' | 'Empty' | 'Unknown',
  hasRtc: boolean
): RtcFormat {
  if (!hasRtc) return 'unknown';
  if (platform === 'GB' || platform === 'GBC') return 'mbc3';
  if (platform === 'GBA') return 's3511a';
  return 'unknown';
}

const readU32LE = (buf: Uint8Array, offset: number): number =>
  (buf[offset] | (buf[offset + 1] << 8) | (buf[offset + 2] << 16) | (buf[offset + 3] << 24)) >>> 0;

const writeU32LE = (buf: Uint8Array, offset: number, value: number): void => {
  const v = value >>> 0;
  buf[offset] = v & 0xff;
  buf[offset + 1] = (v >>> 8) & 0xff;
  buf[offset + 2] = (v >>> 16) & 0xff;
  buf[offset + 3] = (v >>> 24) & 0xff;
};

/**
 * `@epilogue/opsdk` reports GB/GBC MBC3 RTC as 5x uint32 LE live registers (0x00..0x13)
 * followed by 5x uint32 LE latched registers (0x14..0x27), zero-padded to 64 bytes.
 * Detect that layout strictly so compact 5-byte buffers also remain supported.
 */
const isMbc3U32Layout = (raw: Uint8Array): boolean => {
  if (raw.length < 40) return false;
  return (
    raw[1] === 0 && raw[2] === 0 && raw[3] === 0 &&
    raw[5] === 0 && raw[6] === 0 && raw[7] === 0 &&
    raw[9] === 0 && raw[10] === 0 && raw[11] === 0 &&
    raw[13] === 0 && raw[14] === 0 && raw[15] === 0 &&
    raw[17] === 0 && raw[18] === 0 && raw[19] === 0
  );
};

export function decodeRtc(raw: Uint8Array, format: RtcFormat): DecodedRtc {
  if (format === 'mbc3' && raw.length >= 5) {
    const useU32 = isMbc3U32Layout(raw);
    const second = (useU32 ? readU32LE(raw, 0) : raw[0]) & 0x3f;
    const minute = (useU32 ? readU32LE(raw, 4) : raw[1]) & 0x3f;
    const hour = (useU32 ? readU32LE(raw, 8) : raw[2]) & 0x1f;
    const dayLow = (useU32 ? readU32LE(raw, 12) : raw[3]) & 0xff;
    const dayHighByte = (useU32 ? readU32LE(raw, 16) : raw[4]) & 0xff;
    const day = dayLow | ((dayHighByte & 0x01) << 8);
    const halted = Boolean(dayHighByte & 0x40);
    const valid = second <= 59 && minute <= 59 && hour <= 23 && day <= 511;
    return {
      format: 'mbc3',
      label: 'GBC MBC3 RTC',
      valid,
      day,
      hour,
      minute,
      second,
      halted,
      summary: valid
        ? `Day ${day}, ${pad2(hour)}:${pad2(minute)}:${pad2(second)}${halted ? ' (Halted)' : ''}`
        : 'Invalid MBC3 register values',
    };
  }

  if (format === 's3511a' && raw.length >= 7) {
    const yearB = fromBcd(raw[0]);
    const monthB = fromBcd(raw[1]);
    const dayB = fromBcd(raw[2]);
    const weekday = raw[3] & 0x07;
    const hourB = fromBcd(raw[4] & 0x7f);
    const minuteB = fromBcd(raw[5]);
    const secondB = fromBcd(raw[6]);

    const valid =
      yearB !== null &&
      monthB !== null &&
      dayB !== null &&
      hourB !== null &&
      minuteB !== null &&
      secondB !== null &&
      monthB >= 1 &&
      monthB <= 12 &&
      dayB >= 1 &&
      dayB <= 31 &&
      weekday <= 6 &&
      hourB <= 23 &&
      minuteB <= 59 &&
      secondB <= 59;

    const fullYear = yearB !== null ? 2000 + yearB : 2000;
    return {
      format: 's3511a',
      label: 'GBA Seiko S-3511A RTC',
      valid,
      year: fullYear,
      month: monthB ?? 1,
      day: dayB ?? 1,
      weekday,
      hour: hourB ?? 0,
      minute: minuteB ?? 0,
      second: secondB ?? 0,
      summary: valid
        ? `${fullYear}-${pad2(monthB!)}-${pad2(dayB!)} ${pad2(hourB!)}:${pad2(minuteB!)}:${pad2(secondB!)}`
        : 'Invalid S-3511A BCD register values',
    };
  }

  return {
    format: 'unknown',
    label: 'Unrecognized RTC Format',
    valid: false,
    day: 0,
    hour: 0,
    minute: 0,
    second: 0,
    summary: 'Read-only (unknown clock chip format)',
  };
}

/**
 * Safely encode a target Date into a 64-byte RTC register buffer while preserving
 * every byte outside the time registers from `previousRaw`.
 *
 * Throws if `format === 'unknown'` or if `previousRaw` was not read first.
 */
export function encodeRtcFromDate(
  date: Date,
  format: RtcFormat,
  previousRaw: Uint8Array
): Uint8Array {
  if (format === 'unknown') {
    throw new Error('Refusing to encode RTC: unrecognized clock chip format.');
  }
  if (!previousRaw || previousRaw.byteLength < 8) {
    throw new Error('Read the existing cartridge RTC first before writing.');
  }

  const out = new Uint8Array(64);
  out.set(previousRaw.subarray(0, 64));

  const sec = date.getSeconds();
  const min = date.getMinutes();
  const hour = date.getHours();

  if (format === 'mbc3') {
    const startOfYear = new Date(date.getFullYear(), 0, 1);
    const rawDayOfYear = Math.max(
      0,
      Math.floor((date.getTime() - startOfYear.getTime()) / 86_400_000)
    );
    const dayOfYear = Math.min(511, rawDayOfYear + startOfYear.getDay());
    const dayLow = dayOfYear & 0xff;
    if (isMbc3U32Layout(previousRaw)) {
      const prevDh = readU32LE(previousRaw, 16) & 0xff;
      const newDh = ((prevDh & ~0x41) | ((dayOfYear >> 8) & 0x01)) & 0xff;
      // Write live registers (0x00..0x13) and latched mirror (0x14..0x27), preserving 0x28..0x3F
      writeU32LE(out, 0, sec & 0x3f);
      writeU32LE(out, 4, min & 0x3f);
      writeU32LE(out, 8, hour & 0x1f);
      writeU32LE(out, 12, dayLow);
      writeU32LE(out, 16, newDh);
      writeU32LE(out, 20, sec & 0x3f);
      writeU32LE(out, 24, min & 0x3f);
      writeU32LE(out, 28, hour & 0x1f);
      writeU32LE(out, 32, dayLow);
      writeU32LE(out, 36, newDh);
      return out;
    }
    out[0] = sec & 0x3f;
    out[1] = min & 0x3f;
    out[2] = hour & 0x1f;
    out[3] = dayLow;
    // Clear halt (bit 6) and preserve any unrelated flags; set day high bit 0
    out[4] = ((out[4] & ~0x41) | ((dayOfYear >> 8) & 0x01)) & 0xff;
    return out;
  }

  // GBA Seiko S-3511A BCD encoding
  const year = date.getFullYear() % 100;
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const weekday = date.getDay();

  out[0] = toBcd(year);
  out[1] = toBcd(month);
  out[2] = toBcd(day);
  out[3] = weekday & 0x07;
  out[4] = toBcd(hour);
  out[5] = toBcd(min);
  out[6] = toBcd(sec);
  return out;
}
