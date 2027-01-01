import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeRtc,
  detectRtcFormat,
  encodeRtcFromDate,
  evaluateRtcBenchmark,
} from '../rtc.ts';

test('detectRtcFormat selects MBC3 for GBC, S-3511A for GBA, unknown otherwise', () => {
  assert.equal(detectRtcFormat('GBC', true), 'mbc3');
  assert.equal(detectRtcFormat('GB', true), 'mbc3');
  assert.equal(detectRtcFormat('GBA', true), 's3511a');
  assert.equal(detectRtcFormat('GBC', false), 'unknown');
  assert.equal(detectRtcFormat('SNES', true), 'unknown');
});

test('MBC3 uint32 LE opsdk layout decodes live hardware dump and round-trips cleanly', () => {
  const raw = new Uint8Array(64);
  // Real GB Operator capture: 09 00 00 00 07 00 00 00 12 00 00 00 10 00 00 00 00 00 00 00 ...
  raw[0] = 0x09; // sec = 9
  raw[4] = 0x07; // min = 7
  raw[8] = 0x12; // hour = 18
  raw[12] = 0x10; // dayLow = 16
  raw[16] = 0x00; // dayHigh = 0
  raw[20] = 0x09;
  raw[24] = 0x07;
  raw[28] = 0x12;
  raw[32] = 0x10;
  raw[44] = 0xab; // trailing vendor byte at 0x2C

  const decoded = decodeRtc(raw, 'mbc3');
  assert.equal(decoded.valid, true);
  assert.equal(decoded.day, 16);
  assert.equal(decoded.hour, 18);
  assert.equal(decoded.minute, 7);
  assert.equal(decoded.second, 9);
  assert.equal(decoded.summary, 'Day 16, 18:07:09');

  const target = new Date(2026, 2, 15, 14, 35, 22);
  const encoded = encodeRtcFromDate(target, 'mbc3', raw);
  const redecoded = decodeRtc(encoded, 'mbc3');
  assert.equal(redecoded.valid, true);
  assert.equal(redecoded.hour, 14);
  assert.equal(redecoded.minute, 35);
  assert.equal(redecoded.second, 22);
  assert.equal(encoded[20], 22, 'latched mirror seconds must match');
  assert.equal(encoded[44], 0xab, 'must preserve untouched trailing bytes');
});

test('MBC3 compact encode/decode round-trip preserves trailing bytes and clears halt bit', () => {
  const prev = new Uint8Array(64);
  prev[4] = 0x40; // halted bit set
  prev[13] = 0xab; // non-zero upper byte inside 0x00..0x13 selects compact mode

  const target = new Date(2026, 2, 15, 14, 35, 22);
  const encoded = encodeRtcFromDate(target, 'mbc3', prev);
  const decoded = decodeRtc(encoded, 'mbc3');

  assert.equal(decoded.valid, true);
  assert.equal(decoded.hour, 14);
  assert.equal(decoded.minute, 35);
  assert.equal(decoded.second, 22);
  assert.equal(decoded.halted, false);
  assert.equal(encoded[13], 0xab, 'must preserve untouched trailing bytes');
});

test('GBA Seiko S-3511A BCD encode/decode round-trip preserves trailing bytes', () => {
  const prev = new Uint8Array(64);
  prev[9] = 0x5f;

  const target = new Date(2026, 11, 24, 9, 42, 17);
  const encoded = encodeRtcFromDate(target, 's3511a', prev);
  const decoded = decodeRtc(encoded, 's3511a');

  assert.equal(decoded.valid, true);
  assert.equal(decoded.year, 2026);
  assert.equal(decoded.month, 12);
  assert.equal(decoded.day, 24);
  assert.equal(decoded.hour, 9);
  assert.equal(decoded.minute, 42);
  assert.equal(decoded.second, 17);
  assert.equal(encoded[9], 0x5f, 'must preserve untouched trailing bytes');
});

test('encodeRtcFromDate refuses unknown format or missing pre-read buffer', () => {
  const prev = new Uint8Array(64);
  assert.throws(() => encodeRtcFromDate(new Date(), 'unknown', prev));
  assert.throws(() => encodeRtcFromDate(new Date(), 'mbc3', new Uint8Array(0)));
});

test('evaluateRtcBenchmark distinguishes healthy, weak CR2025 battery, and slow 32.768 kHz crystal', () => {
  const mkMbc3 = (sec: number, halted = false) => {
    const b = new Uint8Array(64);
    b[0] = sec;
    b[16] = halted ? 0x40 : 0x00;
    return b;
  };

  // 1. Healthy: +4s in 4s powered, +4s in 4s unpowered
  const healthy = evaluateRtcBenchmark({
    format: 'mbc3',
    startRaw: mkMbc3(10),
    poweredEndRaw: mkMbc3(14),
    poweredWallMs: 4000,
    unpoweredEndRaw: mkMbc3(18),
    unpoweredWallMs: 4000,
  });
  assert.equal(healthy.verdict, 'healthy');

  // 2. Weak CR2025 battery: +4s in 4s powered, +0s in 4s unpowered (freezes when USB 5V cuts off)
  const weakBat = evaluateRtcBenchmark({
    format: 'mbc3',
    startRaw: mkMbc3(10),
    poweredEndRaw: mkMbc3(14),
    poweredWallMs: 4000,
    unpoweredEndRaw: mkMbc3(14),
    unpoweredWallMs: 4000,
  });
  assert.equal(weakBat.verdict, 'weak-battery');

  // 3. Slow crystal: only +1s in 4s even while 5V USB power is ON
  const slowXtal = evaluateRtcBenchmark({
    format: 'mbc3',
    startRaw: mkMbc3(10),
    poweredEndRaw: mkMbc3(11),
    poweredWallMs: 4000,
    unpoweredEndRaw: mkMbc3(12),
    unpoweredWallMs: 4000,
  });
  assert.equal(slowXtal.verdict, 'slow-crystal');

  // 4. Halted bit set
  const halted = evaluateRtcBenchmark({
    format: 'mbc3',
    startRaw: mkMbc3(10, true),
    poweredEndRaw: mkMbc3(10, true),
    poweredWallMs: 4000,
    unpoweredEndRaw: mkMbc3(10, true),
    unpoweredWallMs: 4000,
  });
  assert.equal(halted.verdict, 'halted');
});
