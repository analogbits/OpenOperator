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
