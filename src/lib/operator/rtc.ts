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

export function rtcTotalSeconds(dec: DecodedRtc): number | null {
  if (!dec.valid) return null;
  if (dec.format === 'mbc3') {
    return ((dec.day * 24 + dec.hour) * 60 + dec.minute) * 60 + dec.second;
  }
  if (dec.format === 's3511a') {
    const ms = new Date(
      dec.year ?? 2000,
      (dec.month ?? 1) - 1,
      dec.day,
      dec.hour,
      dec.minute,
      dec.second
    ).getTime();
    return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
  }
  return null;
}

export function rtcDeltaSeconds(a: DecodedRtc, b: DecodedRtc): number | null {
  const sa = rtcTotalSeconds(a);
  const sb = rtcTotalSeconds(b);
  if (sa === null || sb === null) return null;
  let diff = sb - sa;
  // Handle 512-day MBC3 counter rollover
  const wrap = 512 * 86400;
  if (a.format === 'mbc3' && diff < -wrap / 2) {
    diff += wrap;
  }
  return diff;
}

export interface RtcBenchmarkVerdict {
  verdict: 'healthy' | 'weak-battery' | 'slow-crystal' | 'halted' | 'unknown';
  poweredCartSec: number;
  poweredWallSec: number;
  poweredRate: number;
  unpoweredCartSec: number;
  unpoweredWallSec: number;
  unpoweredRate: number;
  headline: string;
  explanation: string;
}

/**
 * Evaluates a two-phase RTC hardware benchmark:
 *   Phase 1 (`VCC ON`): continuous powered USB session (tests the 32.768 kHz quartz crystal oscillator).
 *   Phase 2 (`VCC OFF`): unpowered gap between `sessionEnd()` and `sessionBegin()` (tests the internal CR2025/CR1616 coin-cell battery).
 */
export function evaluateRtcBenchmark(params: {
  format: RtcFormat;
  batteryType?: string;
  startRaw: Uint8Array;
  poweredEndRaw: Uint8Array;
  poweredWallMs: number;
  unpoweredEndRaw: Uint8Array;
  unpoweredWallMs: number;
}): RtcBenchmarkVerdict {
  const {
    format,
    batteryType = 'CR2025',
    startRaw,
    poweredEndRaw,
    poweredWallMs,
    unpoweredEndRaw,
    unpoweredWallMs,
  } = params;

  const d0 = decodeRtc(startRaw, format);
  const d1 = decodeRtc(poweredEndRaw, format);
  const d2 = decodeRtc(unpoweredEndRaw, format);

  const pSec = rtcDeltaSeconds(d0, d1);
  const uSec = rtcDeltaSeconds(d1, d2);
  const pWall = Math.max(0.5, poweredWallMs / 1000);
  const uWall = Math.max(0.5, unpoweredWallMs / 1000);

  if (format === 'unknown' || pSec === null || uSec === null) {
    return {
      verdict: 'unknown',
      poweredCartSec: 0,
      poweredWallSec: pWall,
      poweredRate: 0,
      unpoweredCartSec: 0,
      unpoweredWallSec: uWall,
      unpoweredRate: 0,
      headline: 'Unrecognized RTC format',
      explanation: 'Could not decode valid RTC registers on this cartridge.',
    };
  }

  const pRate = Math.max(0, pSec / pWall);
  const uRate = Math.max(0, uSec / uWall);

  // Integer-second register quantization can differ by ±1s at window boundaries,
  // so require > 1.35s shortfall (and rate < 0.68×) before flagging slow/lagging.
  const poweredHealthy = !d1.halted && (pWall - pSec <= 1.35 || pRate >= 0.72);
  const unpoweredHealthy = !d2.halted && (uWall - uSec <= 1.35 || uRate >= 0.72);

  if (d1.halted || (pSec <= 0 && uSec <= 0)) {
    return {
      verdict: 'halted',
      poweredCartSec: pSec,
      poweredWallSec: pWall,
      poweredRate: pRate,
      unpoweredCartSec: uSec,
      unpoweredWallSec: uWall,
      unpoweredRate: uRate,
      headline: d1.halted ? 'RTC Oscillator Halted (HALT bit set)' : 'RTC Clock Frozen (0.00×)',
      explanation: d1.halted
        ? 'The MBC3 HALT bit (bit 6 of DH) is set, pausing the clock. Click "Sync Hardware RTC to System Time" to clear HALT and restart the oscillator.'
        : `The clock did not advance either while USB-powered (0s / ${pWall.toFixed(1)}s) or on ${batteryType} battery (0s / ${uWall.toFixed(1)}s). Check the 32.768 kHz crystal cylinder and ${batteryType} battery on the PCB.`,
    };
  }

  if (poweredHealthy && !unpoweredHealthy) {
    return {
      verdict: 'weak-battery',
      poweredCartSec: pSec,
      poweredWallSec: pWall,
      poweredRate: pRate,
      unpoweredCartSec: uSec,
      unpoweredWallSec: uWall,
      unpoweredRate: uRate,
      headline: `Weak / Low ${batteryType} Coin-Cell Battery (Freezes or Lags Unpowered)`,
      explanation: `While powered by 5V USB, the crystal ticked normally (+${pSec}s in ${pWall.toFixed(1)}s = ${pRate.toFixed(2)}×), confirmimg the 32.768 kHz crystal is healthy. However, when USB power turned off, the clock only advanced +${uSec}s in ${uWall.toFixed(1)}s (${uRate.toFixed(2)}×). A tired ${batteryType} (~2.0–2.4V) can still retain your .sav SRAM while dropping too low to drive the MBC3 clock when unplugged — back up your save and replace the ${batteryType} battery soon!`,
    };
  }

  if (!poweredHealthy) {
    return {
      verdict: 'slow-crystal',
      poweredCartSec: pSec,
      poweredWallSec: pWall,
      poweredRate: pRate,
      unpoweredCartSec: uSec,
      unpoweredWallSec: uWall,
      unpoweredRate: uRate,
      headline: `Slow 32.768 kHz Quartz Crystal Oscillator (${pRate.toFixed(2)}× speed)`,
      explanation: `Even under continuous 5V USB power, the cartridge's RTC only ticked +${pSec}s in ${pWall.toFixed(1)}s (${pRate.toFixed(2)}× real speed), and +${uSec}s in ${uWall.toFixed(1)}s (${uRate.toFixed(2)}×) on battery. An aging 32.768 kHz silver crystal cylinder on the cartridge PCB (or flux/oxidation on its legs / low ${batteryType} dragging VBAT) causes the physical hardware clock to run slow on both GB Operator and Analogue Pocket.`,
    };
  }

  return {
    verdict: 'healthy',
    poweredCartSec: pSec,
    poweredWallSec: pWall,
    poweredRate: pRate,
    unpoweredCartSec: uSec,
    unpoweredWallSec: uWall,
    unpoweredRate: uRate,
    headline: `Crystal & ${batteryType} Battery Healthy (~1.00× Powered & Unpowered)`,
    explanation: `Powered crystal ticked +${pSec}s in ${pWall.toFixed(1)}s (${pRate.toFixed(2)}×) and unpowered ${batteryType} battery ticked +${uSec}s in ${uWall.toFixed(1)}s (${uRate.toFixed(2)}×). Time continues ticking accurately while unplugged.`,
  };
}
