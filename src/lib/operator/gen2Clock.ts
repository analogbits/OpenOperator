/**
 * Pokémon Gold / Silver (EN) Gen 2 save parser & Clock Reset Password calculator.
 * Verifies the primary SRAM checksum (sum of 0x2009..0x2D68 LE at 0x2D69) before
 * trusting any extracted fields.
 */

export type Gen2Variant = 'gs' | 'crystal';

const GEN2_CHECKSUM_LAYOUT: Record<Gen2Variant, { start: number; endExclusive: number; checksumOffset: number }> = {
  // Gold / Silver (EN): sum(0x2009..0x2D68) LE at 0x2D69..0x2D6A
  gs: { start: 0x2009, endExclusive: 0x2d69, checksumOffset: 0x2d69 },
  // Crystal (EN): sum(0x2009..0x2B82) LE at 0x2D0D..0x2D0E
  crystal: { start: 0x2009, endExclusive: 0x2b83, checksumOffset: 0x2d0d },
};

function computeRangeSum(save: Uint8Array, start: number, endExclusive: number): number {
  let calc = 0;
  for (let i = start; i < endExclusive; i++) {
    calc = (calc + save[i]) & 0xffff;
  }
  return calc;
}

export interface Gen2ClockInfo {
  game: 'Gold/Silver (EN)' | 'Crystal (EN)';
  checksumValid: boolean;
  playerName: string;
  trainerId: number;
  money: number;
  resetPassword: string;
}

const decodeGen2Text = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0x50) break;
    if (b >= 0x80 && b <= 0x99) {
      out += String.fromCharCode(65 + (b - 0x80));
    } else if (b >= 0xa0 && b <= 0xb9) {
      out += String.fromCharCode(97 + (b - 0xa0));
    } else if (b === 0x7f) {
      out += ' ';
    } else {
      out += '?';
    }
  }
  return out;
};

/**
 * Compute the 5-digit Pokémon Gold/Silver (EN) Clock Reset Password from raw save bytes.
 * Formula: sum(first 5 raw name bytes before 0x50) + (idHi + idLo) + (m0 + m1 + m2).
 */
export function parseGen2ClockInfo(
  save: Uint8Array,
  variant: Gen2Variant = 'gs'
): Gen2ClockInfo | null {
  const layout = GEN2_CHECKSUM_LAYOUT[variant];
  if (!save || save.byteLength < layout.checksumOffset + 2) return null;

  const calc = computeRangeSum(save, layout.start, layout.endExclusive);
  const stored = save[layout.checksumOffset] | (save[layout.checksumOffset + 1] << 8);
  const checksumValid = calc === stored;

  const idHi = save[0x2009];
  const idLo = save[0x200a];
  const trainerId = (idHi << 8) | idLo;

  const nameRaw = save.subarray(0x200b, 0x2016);
  const playerName = decodeGen2Text(nameRaw);
  let nameSum = 0;
  for (let i = 0; i < 5 && i < nameRaw.length; i++) {
    if (nameRaw[i] === 0x50) break;
    nameSum += nameRaw[i];
  }

  const m0 = save[0x23db];
  const m1 = save[0x23dc];
  const m2 = save[0x23dd];
  const money = (m0 << 16) | (m1 << 8) | m2;

  const passwordNum = (nameSum + idHi + idLo + m0 + m1 + m2) % 10000;
  const resetPassword = String(passwordNum).padStart(5, '0');

  return {
    game: variant === 'crystal' ? 'Crystal (EN)' : 'Gold/Silver (EN)',
    checksumValid,
    playerName,
    trainerId,
    money,
    resetPassword,
  };
}

/**
 * Patch Pokémon Gold/Silver/Crystal (EN) in-save clock offset (`wStartDay/Hour/Minute/Second`
 * at 0x2044..0x2047) so Pokégear matches `targetDate` directly against the given MBC3
 * hardware RTC day/time — eliminating the need for manual `Down + Select + B` + passcode.
 *
 * Strictly verifies the primary SRAM checksum before modifying anything, and recomputes
 * the checksum cleanly afterward. Returns null if the save is too small or the checksum
 * does not match the selected variant.
 */
export function patchGen2StartClock(
  save: Uint8Array,
  rtc: { day: number; hour: number; minute: number; second: number },
  targetDate: Date,
  variant: Gen2Variant = 'gs'
): { bytes: Uint8Array; startDay: number; startHour: number; startMinute: number; startSecond: number } | null {
  const layout = GEN2_CHECKSUM_LAYOUT[variant];
  if (!save || save.byteLength < layout.checksumOffset + 2) return null;

  const calc = computeRangeSum(save, layout.start, layout.endExclusive);
  const stored = save[layout.checksumOffset] | (save[layout.checksumOffset + 1] << 8);
  if (calc !== stored) return null;

  // Compute target weekday (0=Sun..6=Sat) + time-of-day minus current RTC (mod 1 week)
  const WEEK_SEC = 7 * 86_400;
  const rtcMod = ((((rtc.day % 7) + 7) % 7) * 86_400 + rtc.hour * 3600 + rtc.minute * 60 + rtc.second) % WEEK_SEC;
  const targetMod =
    (targetDate.getDay() * 86_400 +
      targetDate.getHours() * 3600 +
      targetDate.getMinutes() * 60 +
      targetDate.getSeconds()) %
    WEEK_SEC;
  const diffSec = ((targetMod - rtcMod) % WEEK_SEC + WEEK_SEC) % WEEK_SEC;

  const startDay = Math.floor(diffSec / 86_400);
  const rem = diffSec % 86_400;
  const startHour = Math.floor(rem / 3600);
  const startMinute = Math.floor((rem % 3600) / 60);
  const startSecond = rem % 60;

  const out = save.slice();
  out[0x2044] = startDay & 0xff;
  out[0x2045] = startHour & 0xff;
  out[0x2046] = startMinute & 0xff;
  out[0x2047] = startSecond & 0xff;

  const newCalc = computeRangeSum(out, layout.start, layout.endExclusive);
  out[layout.checksumOffset] = newCalc & 0xff;
  out[layout.checksumOffset + 1] = (newCalc >> 8) & 0xff;

  return { bytes: out, startDay, startHour, startMinute, startSecond };
}

const STANDARD_SAVE_SIZES = [512, 8192, 32768, 65536, 98304, 131072] as const;

function stripSaveRtcTrailer(raw: Uint8Array): Uint8Array {
  for (const std of STANDARD_SAVE_SIZES) {
    const extra = raw.byteLength - std;
    if (extra === 48 || extra === 44 || extra === 16) {
      return raw.subarray(0, std);
    }
  }
  return raw;
}

export function getGbMbc3RtcInfo(rom: Uint8Array | null): {
  hasMbc3Rtc: boolean;
  sramSizeBytes: number;
} {
  if (!rom || rom.byteLength < 0x150) {
    return { hasMbc3Rtc: false, sramSizeBytes: 0 };
  }
  const cartType = rom[0x147];
  // 0x0F = MBC3+TIMER+BATTERY, 0x10 = MBC3+TIMER+RAM+BATTERY
  const hasMbc3Rtc = cartType === 0x0f || cartType === 0x10;
  const ramCode = rom[0x149];
  const sramByCode: Record<number, number> = {
    0x00: 0,
    0x01: 2048,
    0x02: 8192,
    0x03: 32768,
    0x04: 131072,
    0x05: 65536,
  };
  const sramSizeBytes = cartType === 0x0f ? 0 : (sramByCode[ramCode] ?? 0);
  return { hasMbc3Rtc, sramSizeBytes };
}

export function buildMgbaRtc48FromDate(targetDate: Date): {
  rtc48Bytes: Uint8Array;
  dayOfYear: number;
  hour: number;
  minute: number;
  second: number;
} {
  const startOfYear = new Date(targetDate.getFullYear(), 0, 1);
  const rawDayOfYear = Math.max(
    0,
    Math.floor((targetDate.getTime() - startOfYear.getTime()) / 86_400_000)
  );
  // Shift by Jan 1's weekday (0=Sun..6=Sat) so `dayOfYear % 7 === targetDate.getDay()`
  // on every date of the year while advancing monotonically within 0..511!
  const dayOfYear = Math.min(511, rawDayOfYear + startOfYear.getDay());
  const second = targetDate.getSeconds();
  const minute = targetDate.getMinutes();
  const hour = targetDate.getHours();
  const dl = dayOfYear & 0xff;
  const dh = (dayOfYear >> 8) & 0x01;

  const rtc48Bytes = new Uint8Array(48);
  const dv = new DataView(rtc48Bytes.buffer);
  // Live registers (0x00..0x13) + latched mirror (0x14..0x27)
  dv.setUint32(0, second, true);
  dv.setUint32(4, minute, true);
  dv.setUint32(8, hour, true);
  dv.setUint32(12, dl, true);
  dv.setUint32(16, dh, true);
  dv.setUint32(20, second, true);
  dv.setUint32(24, minute, true);
  dv.setUint32(28, hour, true);
  dv.setUint32(32, dl, true);
  dv.setUint32(36, dh, true);
  // Unix timestamp (uint64 LE at 0x28..0x2F)
  const unixS = Math.floor(targetDate.getTime() / 1000);
  dv.setUint32(40, unixS >>> 0, true);
  dv.setUint32(44, Math.floor(unixS / 0x100000000), true);

  return { rtc48Bytes, dayOfYear, hour, minute, second };
}

function detectPreferredGen2Variant(rom: Uint8Array | null): Gen2Variant[] {
  if (rom && rom.byteLength >= 0x144) {
    const title = String.fromCharCode(...rom.subarray(0x134, 0x143));
    const code = String.fromCharCode(...rom.subarray(0x13f, 0x143));
    if (/^BYT[EP]$/i.test(code) || /CRYSTAL/i.test(title)) {
      return ['crystal', 'gs'];
    }
  }
  return ['gs', 'crystal'];
}

/**
 * Aligns both the 48-byte mGBA MBC3 RTC clock AND (when the save is a valid English
 * Pokémon Gold, Silver, or Crystal save) the in-save Pokégear clock offset (`0x2044..0x2047`)
 * to `targetDate` (computer / phone local clock).
 */
export function syncSaveAndRtcToDeviceClock(
  rom: Uint8Array | null,
  rawSave: Uint8Array | null,
  targetDate: Date = new Date()
): {
  saveBytes: Uint8Array | null;
  rtc48Bytes: Uint8Array;
  combinedMgbaSaveBytes: Uint8Array | null;
  patchedGen2Variant: Gen2Variant | null;
} {
  const { rtc48Bytes, dayOfYear, hour, minute, second } = buildMgbaRtc48FromDate(targetDate);
  const mbc3 = getGbMbc3RtcInfo(rom);

  if (!rawSave || rawSave.byteLength === 0) {
    // Even when a local MBC3+TIMER ROM has no .sav file yet (e.g., Open ROM without .sav,
    // RTC test ROMs, or starting a brand new game), synthesize blank 0xFF SRAM + 48 B RTC footer
    // for mGBA's in-memory virtual FS so the clock immediately matches the local device!
    let combinedMgbaSaveBytes: Uint8Array | null = null;
    if (mbc3.hasMbc3Rtc) {
      combinedMgbaSaveBytes = new Uint8Array(mbc3.sramSizeBytes + 48);
      if (mbc3.sramSizeBytes > 0) {
        combinedMgbaSaveBytes.fill(0xff, 0, mbc3.sramSizeBytes);
      }
      combinedMgbaSaveBytes.set(rtc48Bytes, mbc3.sramSizeBytes);
    }
    return {
      saveBytes: null,
      rtc48Bytes,
      combinedMgbaSaveBytes,
      patchedGen2Variant: null,
    };
  }

  // Handle a 48-byte RTC-only buffer on 0-SRAM MBC3+TIMER carts (0x147 === 0x0F)
  if (rawSave.byteLength === 48 && mbc3.hasMbc3Rtc && mbc3.sramSizeBytes === 0) {
    return {
      saveBytes: null,
      rtc48Bytes,
      combinedMgbaSaveBytes: rtc48Bytes.slice(),
      patchedGen2Variant: null,
    };
  }

  let pureSave: Uint8Array = stripSaveRtcTrailer(rawSave).slice();
  let patchedGen2Variant: Gen2Variant | null = null;

  if (pureSave.byteLength === 32768) {
    const order = detectPreferredGen2Variant(rom);
    for (const variant of order) {
      const patched = patchGen2StartClock(
        pureSave,
        { day: dayOfYear, hour, minute, second },
        targetDate,
        variant
      );
      if (patched) {
        pureSave = patched.bytes;
        patchedGen2Variant = variant;
        break;
      }
    }
  }

  let combinedMgbaSaveBytes: Uint8Array;
  if (mbc3.hasMbc3Rtc || pureSave.byteLength === 32768) {
    combinedMgbaSaveBytes = new Uint8Array(pureSave.byteLength + 48);
    combinedMgbaSaveBytes.set(pureSave, 0);
    combinedMgbaSaveBytes.set(rtc48Bytes, pureSave.byteLength);
  } else {
    combinedMgbaSaveBytes = pureSave.slice();
  }

  return {
    saveBytes: pureSave,
    rtc48Bytes,
    combinedMgbaSaveBytes,
    patchedGen2Variant,
  };
}
