import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeSaveHealth,
  compareHeaderReads,
  evaluateAuthenticity,
  evaluateBatteryOnlyHealth,
  evaluateRtcHealth,
  getBatteryKind,
  summarizeCheckStatus,
  verifyHeaderComplementChecksum,
} from '../diagnostics.ts';
import { parseCartridgeInfo } from '../romHeader.ts';
import { Platform } from '../protocol.ts';
import type { Cartridge } from '../protocol.ts';

function makeCart(overrides: Partial<Cartridge> = {}): Cartridge {
  return {
    raw: new Uint8Array(512),
    platform: Platform.GB,
    typeByte: Platform.GB,
    flashcart: false,
    counterfeit: false,
    headerValid: true,
    checksumValid: true,
    romSize: 1024 * 1024,
    saveSize: 32768,
    saveChipType: 0x02,
    saveChip: 0x02,
    revision: 0,
    region: 0x01,
    headerBytes: new Uint8Array(7),
    ...overrides,
  };
}

test('verifyHeaderComplementChecksum validates GB/GBC checksum', () => {
  const header = new Uint8Array(512);
  let x = 0;
  for (let i = 0x134; i <= 0x14c; i++) {
    header[i] = i & 0x3f;
    x = (x - header[i] - 1) & 0xff;
  }
  header[0x14d] = x;

  const ok = verifyHeaderComplementChecksum('GBC', header);
  assert.ok(ok && ok.valid === true);

  header[0x14d] ^= 0xff;
  const bad = verifyHeaderComplementChecksum('GBC', header);
  assert.ok(bad && bad.valid === false);
});

test('compareHeaderReads detects dirty pin differences', () => {
  const a = new Uint8Array([1, 2, 3, 4]);
  const b = new Uint8Array([1, 2, 3, 4]);
  const c = new Uint8Array([1, 9, 3, 4]);
  assert.deepEqual(compareHeaderReads(a, b), { identical: true, diffCount: 0 });
  assert.deepEqual(compareHeaderReads(a, c), { identical: false, diffCount: 1 });
});

test('analyzeSaveHealth distinguishes blank, dead-battery random, and healthy saves', () => {
  const blank = new Uint8Array(32768).fill(0xff);
  assert.equal(analyzeSaveHealth(blank).status, 'warn');

  // Random-looking SRAM (no 0x00 or 0xFF)
  const garbage = new Uint8Array(32768);
  for (let i = 0; i < garbage.length; i++) garbage[i] = ((i * 73 + 19) % 253) + 1;
  assert.equal(analyzeSaveHealth(garbage).status, 'warn');

  // Realistic save: mix of active data + zero padding
  const healthy = new Uint8Array(32768);
  for (let i = 0; i < 6500; i++) healthy[i] = (i * 17) & 0xff;
  assert.equal(analyzeSaveHealth(healthy).status, 'pass');
});

test('evaluateAuthenticity flags flashcarts and bootlegs', () => {
  const info = parseCartridgeInfo(makeCart());
  assert.equal(evaluateAuthenticity(makeCart(), info, true).status, 'pass');
  assert.equal(evaluateAuthenticity(makeCart({ counterfeit: true }), info, true).status, 'warn');
  assert.equal(evaluateAuthenticity(makeCart({ flashcart: true }), info, true).status, 'warn');
});

test('evaluateRtcHealth detects dead CR2025 reset and healthy ticking RTC', () => {
  const info = { ...parseCartridgeInfo(makeCart()), platform: 'GBC' as const, hasRtc: true };
  const reset1 = new Uint8Array(64);
  const reset2 = new Uint8Array(64);
  reset2[0] = 2; // ticking from Day 0, 00:00:00
  const deadRes = evaluateRtcHealth(info, reset1, reset2);
  assert.equal(deadRes.status, 'warn');
  assert.ok(deadRes.summary.includes('CR2025'));

  const ok1 = new Uint8Array(64);
  ok1[0] = 10; ok1[1] = 25; ok1[2] = 14; ok1[3] = 42;
  const ok2 = ok1.slice();
  ok2[0] = 12;
  assert.equal(evaluateRtcHealth(info, ok1, ok2).status, 'pass');
});

test('summarizeCheckStatus aggregates pass/warn/fail properly', () => {
  assert.equal(summarizeCheckStatus([{ id: '1', title: 'a', status: 'pass', summary: '' }]), 'healthy');
  assert.equal(summarizeCheckStatus([{ id: '1', title: 'a', status: 'warn', summary: '' }]), 'warning');
  assert.equal(
    summarizeCheckStatus([
      { id: '1', title: 'a', status: 'warn', summary: '' },
      { id: '2', title: 'b', status: 'fail', summary: '' },
    ]),
    'issues'
  );
});

test('parseCartridgeInfo detects battery-only, RTC+battery, and non-battery carts from 0x0147', () => {
  const withTypeByte = (byte: number) => {
    const header = new Uint8Array(512);
    header[0x147] = byte;
    return parseCartridgeInfo(makeCart(), header);
  };

  for (const byte of [0x03, 0x06, 0x09, 0x0d, 0x13, 0x1b, 0x1e, 0x22, 0xff]) {
    const info = withTypeByte(byte);
    assert.equal(info.hasBattery, true, `0x${byte.toString(16)} should have battery`);
    assert.equal(info.hasRtc, false, `0x${byte.toString(16)} should not have RTC`);
    assert.equal(getBatteryKind(info), 'battery-only');
  }

  for (const byte of [0x0f, 0x10]) {
    const info = withTypeByte(byte);
    assert.equal(info.hasBattery, true);
    assert.equal(info.hasRtc, true);
    assert.equal(getBatteryKind(info), 'rtc-battery');
  }

  for (const byte of [0x00, 0x01, 0x19, 0x1c]) {
    const info = withTypeByte(byte);
    assert.equal(info.hasBattery, false);
    assert.equal(info.hasRtc, false);
    assert.equal(getBatteryKind(info), 'none');
  }
});

test('evaluateBatteryOnlyHealth infers pass/warn from SRAM condition', () => {
  const header = new Uint8Array(512);
  header[0x147] = 0x1b; // MBC5+RAM+BATTERY
  const info = parseCartridgeInfo(makeCart(), header);

  const ok = evaluateBatteryOnlyHealth(info, 'healthy');
  assert.equal(ok.status, 'pass');
  assert.match(ok.summary, /Likely healthy/i);

  const corrupt = evaluateBatteryOnlyHealth(info, 'corrupt');
  assert.equal(corrupt.status, 'warn');
  assert.match(corrupt.summary, /Possible dead battery/i);

  const blank = evaluateBatteryOnlyHealth(info, 'blank');
  assert.equal(blank.status, 'warn');
  assert.match(blank.summary, /blank SRAM/i);

  const crcFail = evaluateBatteryOnlyHealth(info, 'healthy', true);
  assert.equal(crcFail.status, 'warn');
  assert.match(crcFail.summary, /CRC-32 mismatch/i);
});
