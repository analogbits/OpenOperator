import type { Cartridge } from './protocol.ts';
import type { ParsedCartridgeInfo } from './romHeader.ts';
import { formatBytes, formatCrc32 } from './romHeader.ts';
import { decodeRtc, detectRtcFormat, evaluateRtcBenchmark } from './rtc.ts';

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'skip' | 'running';

export interface DiagnosticCheck {
  id: string;
  title: string;
  status: CheckStatus;
  summary: string;
  detail?: string;
}

export interface DiagnosticReport {
  cartTitle: string;
  platform: string;
  gameCode: string;
  ranAtIso: string;
  overall: 'healthy' | 'warning' | 'issues';
  checks: DiagnosticCheck[];
  romCrc32Hex?: string;
  saveCrc32Hex?: string;
}

/**
 * Pure helper: verify the GB/GBC header complement checksum (0x134..0x14C -> 0x14D)
 * or the GBA header complement checksum (0xA0..0xBC -> 0xBD).
 */
export function verifyHeaderComplementChecksum(
  platform: 'GB' | 'GBC' | 'GBA' | 'SNES' | 'N64' | 'Empty' | 'Unknown',
  header: Uint8Array
): { expected: number; actual: number; valid: boolean } | null {
  if ((platform === 'GB' || platform === 'GBC') && header.length >= 0x14e) {
    let x = 0;
    for (let i = 0x134; i <= 0x14c; i++) {
      x = (x - header[i] - 1) & 0xff;
    }
    const actual = header[0x14d];
    return { expected: x, actual, valid: x === actual };
  }
  if (platform === 'GBA' && header.length >= 0xbe) {
    let chk = 0;
    for (let i = 0xa0; i <= 0xbc; i++) {
      chk = (chk - header[i]) & 0xff;
    }
    const expected = (chk - 0x19) & 0xff;
    const actual = header[0xbd];
    return { expected, actual, valid: expected === actual };
  }
  return null;
}

/**
 * Pure helper: compare two header reads byte-for-byte to detect dirty pins / flaky contact.
 */
export function compareHeaderReads(
  a: Uint8Array,
  b: Uint8Array
): { identical: boolean; diffCount: number } {
  const len = Math.max(a.length, b.length);
  let diffCount = 0;
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) diffCount += 1;
  }
  return { identical: diffCount === 0, diffCount };
}

export type SaveCondition = 'healthy' | 'blank' | 'corrupt';

export type BatteryKind = 'rtc-battery' | 'battery-only' | 'none';

export function getBatteryKind(info: ParsedCartridgeInfo): BatteryKind {
  if (info.hasRtc) return 'rtc-battery';
  if (info.hasBattery) return 'battery-only';
  return 'none';
}

/**
 * Pure helper: analyze save memory contents to spot empty, healthy, or random dead-battery SRAM.
 */
export function analyzeSaveHealth(bytes: Uint8Array): {
  status: 'pass' | 'warn';
  condition: SaveCondition;
  summary: string;
  detail: string;
} {
  if (bytes.byteLength === 0) {
    return {
      status: 'warn',
      condition: 'blank',
      summary: 'Empty buffer (0 B)',
      detail: 'No save bytes were returned.',
    };
  }
  let zeroCount = 0;
  let ffCount = 0;
  for (let i = 0; i < bytes.byteLength; i++) {
    if (bytes[i] === 0x00) zeroCount += 1;
    else if (bytes[i] === 0xff) ffCount += 1;
  }
  const activeBytes = bytes.byteLength - zeroCount - ffCount;
  const activeRatio = activeBytes / bytes.byteLength;
  const padRatio = (zeroCount + ffCount) / bytes.byteLength;

  if (zeroCount === bytes.byteLength || ffCount === bytes.byteLength) {
    return {
      status: 'warn',
      condition: 'blank',
      summary: 'Blank / uninitialized save memory',
      detail: `All ${formatBytes(bytes.byteLength)} are ${zeroCount === bytes.byteLength ? '0x00' : '0xFF'}. Normal for a new game or freshly replaced battery.`,
    };
  }

  // Random unpowered SRAM typically has almost no 0x00 / 0xFF padding (~99% active)
  if (activeRatio > 0.97 && padRatio < 0.03 && bytes.byteLength >= 8192) {
    return {
      status: 'warn',
      condition: 'corrupt',
      summary: 'Possible corrupt or dead-battery SRAM',
      detail: `${(activeRatio * 100).toFixed(1)}% non-empty random-looking bytes (${activeBytes.toLocaleString()} / ${bytes.byteLength.toLocaleString()} B). Often seen when a coin-cell battery has died.`,
    };
  }

  return {
    status: 'pass',
    condition: 'healthy',
    summary: 'Healthy save structure detected',
    detail: `${(activeRatio * 100).toFixed(1)}% active data (${activeBytes.toLocaleString()} B) with normal padding (${zeroCount.toLocaleString()} × 0x00, ${ffCount.toLocaleString()} × 0xFF).`,
  };
}

/**
 * Pure helper: infer battery health for non-RTC battery-backed GB/GBC cartridges
 * from the read-only SRAM health analysis.
 */
export function evaluateBatteryOnlyHealth(
  info: ParsedCartridgeInfo,
  saveCondition: SaveCondition | null,
  saveCrcMismatch = false
): DiagnosticCheck {
  const chipLabel = info.cartridgeTypeName ? ` (${info.cartridgeTypeName})` : '';
  const disclaimer =
    'Without a clock chip, battery health is inferred from SRAM retention rather than a live voltage/tick test.';

  if (saveCondition === null || saveCrcMismatch) {
    return {
      id: 'rtc',
      title: 'Battery / RTC Clock Health',
      status: saveCrcMismatch ? 'warn' : 'skip',
      summary: saveCrcMismatch
        ? 'Unverified — save read CRC-32 mismatch'
        : 'Unverified — save memory was not read',
      detail: `${disclaimer}${chipLabel ? ` Header: ${info.cartridgeTypeName}.` : ''}`,
    };
  }

  if (saveCondition === 'healthy') {
    return {
      id: 'rtc',
      title: 'Battery / RTC Clock Health',
      status: 'pass',
      summary: 'Likely healthy (inferred from intact SRAM — no RTC present)',
      detail: `${disclaimer}${chipLabel}`,
    };
  }

  if (saveCondition === 'corrupt') {
    return {
      id: 'rtc',
      title: 'Battery / RTC Clock Health',
      status: 'warn',
      summary: 'Possible dead battery (corrupt/random SRAM — no RTC present)',
      detail: `${disclaimer}${chipLabel} Unpowered SRAM often fills with random bytes when the coin cell dies.`,
    };
  }

  return {
    id: 'rtc',
    title: 'Battery / RTC Clock Health',
    status: 'warn',
    summary: 'Unverified — blank SRAM, no RTC (save in-game to verify retention)',
    detail: `${disclaimer}${chipLabel}`,
  };
}

/**
 * Pure helper: evaluate cartridge authenticity from firmware signature flags + header checks.
 */
export function evaluateAuthenticity(
  cart: Cartridge,
  info: ParsedCartridgeInfo,
  headerCheckValid: boolean | null
): DiagnosticCheck {
  if (cart.flashcart || info.flashcart) {
    const fromProfile = !cart.flashcart && info.hardwareMode === 'rewritable-flashcart';
    return {
      id: 'authenticity',
      title: 'Authenticity (OEM vs Repro)',
      status: 'warn',
      summary: fromProfile ? 'Rewritable flashcart (board profile)' : 'Flashcart detected',
      detail: fromProfile
        ? 'Classified as an unofficial rewritable flashcart (e.g. BennVenn MBC3000 whose CPLD emulates OEM MBC3 on passive SDK reads).'
        : 'GB Operator firmware flagged this cartridge as a programmable flashcart.',
    };
  }
  if (cart.counterfeit || info.counterfeit) {
    const fromProfile = !cart.counterfeit && info.hardwareMode === 'unofficial-repro';
    return {
      id: 'authenticity',
      title: 'Authenticity (OEM vs Repro)',
      status: 'warn',
      summary: fromProfile ? 'Unofficial reproduction (board profile)' : 'Reproduction / bootleg flagged',
      detail: fromProfile
        ? 'Classified as an unofficial non-rewritable reproduction cartridge.'
        : 'GB Operator hardware signature indicates this is likely a repro or unofficial cartridge.',
    };
  }
  if (!cart.headerValid || headerCheckValid === false) {
    return {
      id: 'authenticity',
      title: 'Authenticity (OEM vs Repro)',
      status: 'warn',
      summary: 'Inconclusive (header issue)',
      detail: 'Clean the gold contacts and re-run diagnostics to confirm authenticity.',
    };
  }
  return {
    id: 'authenticity',
    title: 'Authenticity (OEM vs Repro)',
    status: 'pass',
    summary: 'Official / OEM signature',
    detail: `No reproduction or flashcart flags reported for ${info.title} (${info.platform}).`,
  };
}

/**
 * Pure helper: evaluate RTC & battery health from two reads taken in the same session.
 */
export function evaluateRtcHealth(
  info: ParsedCartridgeInfo,
  read1: Uint8Array,
  read2: Uint8Array
): DiagnosticCheck {
  const format = detectRtcFormat(info.platform, info.hasRtc);
  const dec1 = decodeRtc(read1, format);
  const dec2 = decodeRtc(read2, format);

  if (format === 'unknown') {
    return {
      id: 'rtc',
      title: 'Battery / RTC Clock Health',
      status: 'skip',
      summary: 'No recognized RTC chip',
      detail: 'Unrecognized or non-RTC cartridge; clock check skipped.',
    };
  }

  const ticked = read1[0] !== read2[0] || read1[1] !== read2[1] || read1[2] !== read2[2];
  const looksReset =
    dec2.halted ||
    (format === 'mbc3' && dec2.day === 0 && dec2.hour === 0 && dec2.minute === 0) ||
    (format === 's3511a' && dec2.year === 2000 && dec2.month === 1 && dec2.day === 1);
  const batteryType = info.platform === 'GBA' ? 'CR1616' : 'CR2025';

  if (looksReset) {
    return {
      id: 'rtc',
      title: 'Battery / RTC Clock Health',
      status: 'warn',
      summary: `Clock reset — possible dead ${batteryType} battery`,
      detail: `Read 1: ${dec1.summary} → Read 2: ${dec2.summary}. ${ticked ? 'Clock ticks while powered, but starts at zero.' : 'Clock did not advance.'}`,
    };
  }

  return {
    id: 'rtc',
    title: 'Battery / RTC Clock Health',
    status: ticked ? 'pass' : 'warn',
    summary: ticked ? `RTC healthy & ticking (${dec2.summary})` : `RTC read OK, did not tick (${dec2.summary})`,
    detail: `Read 1: ${dec1.summary} → Read 2: ${dec2.summary}.`,
  };
}

export function evaluateRtcTwoPhaseHealth(
  info: ParsedCartridgeInfo,
  bench: {
    startRaw: Uint8Array;
    poweredEndRaw: Uint8Array;
    poweredWallMs: number;
    unpoweredEndRaw: Uint8Array;
    unpoweredWallMs: number;
  }
): DiagnosticCheck {
  const format = detectRtcFormat(info.platform, info.hasRtc);
  const batteryType = info.platform === 'GBA' ? 'CR1616' : 'CR2025';
  const res = evaluateRtcBenchmark({
    format,
    batteryType,
    ...bench,
  });
  const decEnd = decodeRtc(bench.unpoweredEndRaw, format);

  if (res.verdict === 'unknown') {
    return {
      id: 'rtc',
      title: 'Battery / RTC Clock Health',
      status: 'skip',
      summary: 'No recognized RTC chip',
      detail: res.explanation,
    };
  }

  if (res.verdict === 'healthy') {
    return {
      id: 'rtc',
      title: 'Battery / RTC Clock Health',
      status: 'pass',
      summary: `${res.headline} · ${decEnd.summary}`,
      detail: res.explanation,
    };
  }

  return {
    id: 'rtc',
    title: 'Battery / RTC Clock Health',
    status: res.verdict === 'halted' ? 'fail' : 'warn',
    summary: res.headline,
    detail: res.explanation,
  };
}

export function formatReportAsText(report: DiagnosticReport): string {
  const lines = [
    `OpenOperator Cartridge Diagnostics Report`,
    `Game: ${report.cartTitle} (${report.platform}${report.gameCode ? ` · ${report.gameCode}` : ''})`,
    `Time: ${new Date(report.ranAtIso).toLocaleString()}`,
    `Overall: ${report.overall.toUpperCase()}`,
    '',
  ];
  for (const c of report.checks) {
    const tag = c.status.toUpperCase().padEnd(4, ' ');
    lines.push(`[${tag}] ${c.title}: ${c.summary}`);
    if (c.detail) lines.push(`       ${c.detail}`);
  }
  if (report.romCrc32Hex) lines.push('', `ROM CRC-32:  ${report.romCrc32Hex}`);
  if (report.saveCrc32Hex) lines.push(`Save CRC-32: ${report.saveCrc32Hex}`);
  return lines.join('\n');
}

export function summarizeCheckStatus(checks: DiagnosticCheck[]): 'healthy' | 'warning' | 'issues' {
  if (checks.some((c) => c.status === 'fail')) return 'issues';
  if (checks.some((c) => c.status === 'warn')) return 'warning';
  return 'healthy';
}

export function formatCrcLine(label: string, local: number, device: number | null): string {
  const l = formatCrc32(local);
  if (device === null) return `${label} ${l}`;
  const d = formatCrc32(device);
  return local >>> 0 === device >>> 0 ? `${label} ${l} (matched device)` : `${label} ${l} ≠ device ${d}`;
}

/**
 * Verify the GB/GBC 16-bit global checksum stored at 0x14E..0x14F (big-endian sum
 * of every ROM byte excluding 0x14E and 0x14F).
 */
export function verifyGbGlobalChecksum(
  platform: 'GB' | 'GBC' | 'GBA' | 'SNES' | 'N64' | 'Empty' | 'Unknown',
  rom: Uint8Array
): { expected: number; actual: number; valid: boolean } | null {
  if ((platform !== 'GB' && platform !== 'GBC') || rom.byteLength < 0x150) return null;
  const expected = (rom[0x14e] << 8) | rom[0x14f];
  let actual = 0;
  for (let i = 0; i < rom.byteLength; i++) {
    if (i === 0x14e || i === 0x14f) continue;
    actual = (actual + rom[i]) & 0xffff;
  }
  return { expected, actual, valid: actual === expected };
}

/**
 * Diff two full ROM reads by 16 KiB bank to pinpoint dirty/unstable pins vs. bit rot.
 */
export function diffRomByBank(
  a: Uint8Array,
  b: Uint8Array,
  bankSize = 16384
): {
  diffCount: number;
  badBanks: Array<{ bank: number; count: number }>;
  samples: string[];
} {
  const len = Math.min(a.byteLength, b.byteLength);
  let diffCount = Math.abs(a.byteLength - b.byteLength);
  const bankCounts = new Map<number, number>();
  const samples: string[] = [];

  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) {
      diffCount += 1;
      const bank = Math.floor(i / bankSize);
      bankCounts.set(bank, (bankCounts.get(bank) || 0) + 1);
      if (samples.length < 4) {
        samples.push(
          `0x${i.toString(16).toUpperCase().padStart(5, '0')} (bank ${bank}): 0x${a[i].toString(16).toUpperCase().padStart(2, '0')} vs 0x${b[i].toString(16).toUpperCase().padStart(2, '0')}`
        );
      }
    }
  }

  const badBanks = Array.from(bankCounts.entries())
    .sort((x, y) => y[1] - x[1])
    .map(([bank, count]) => ({ bank, count }));
  return { diffCount, badBanks, samples };
}

/**
 * Build a plain-English high-level overview + actionable next steps from completed checks.
 */
export function buildDiagnosticOverview(
  checks: DiagnosticCheck[],
  info: ParsedCartridgeInfo
): { headline: string; points: string[] } | null {
  const issues = checks.filter((c) => c.status === 'fail' || c.status === 'warn');
  if (issues.length === 0) return null;

  const hasFail = issues.some((c) => c.status === 'fail');
  const points: string[] = [];

  for (const c of issues) {
    if (c.id === 'rom_crc') {
      if (c.status === 'warn' && /transient/i.test(c.summary)) {
        points.push(
          'ROM chip is healthy — Pass 1 had a one-off read glitch, and Pass 2 matched the device cleanly. A quick pin wipe prevents future glitches.'
        );
      } else {
        points.push(
          'ROM read mismatch — clean the gold contacts lightly with 90%+ isopropyl alcohol, re-seat firmly, and re-run diagnostics to confirm it is not bit rot.'
        );
      }
    } else if (c.id === 'contacts') {
      points.push(
        'Unstable contact pins detected — clean the edge connector with isopropyl alcohol and cotton swab before backing up or writing saves.'
      );
    } else if (c.id === 'checksum') {
      points.push(
        'Header complement checksum failed — common on ROM hacks, reproductions, or dirty pin reads.'
      );
    } else if (c.id === 'authenticity') {
      points.push(
        info.flashcart
          ? 'Programmable flashcart detected — retail box art and direct hardware RTC writes are safely restricted.'
          : 'Cartridge appears unofficial/reproduction or had a header issue — back up saves regularly.'
      );
    } else if (c.id === 'save') {
      if (/blank|uninitialized/i.test(c.summary)) {
        points.push(
          'Save memory is completely blank — normal for a new game, or a sign that an old CR2025 coin-cell battery lost power.'
        );
      } else {
        points.push(
          'Save memory looks unusual or failed CRC verification — keep a backup and avoid overwriting until contacts are cleaned.'
        );
      }
    } else if (c.id === 'rtc') {
      if (/no rtc/i.test(c.summary)) {
        points.push(
          'No RTC clock chip on this cart — test battery retention by saving in-game, unplugging for 1 minute, and re-running diagnostics.'
        );
      } else {
        points.push(
          'RTC battery may be weak, dry, or halted — back up your save first before replacing the coin cell.'
        );
      }
    }
  }

  return {
    headline: hasFail
      ? 'Action needed — at least one hardware or read check failed'
      : 'No critical damage detected — review the notes below',
    points,
  };
}
