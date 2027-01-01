import assert from 'node:assert/strict';
import test from 'node:test';
import { parseGen2ClockInfo, patchGen2StartClock } from '../gen2Clock.ts';

test('parseGen2ClockInfo extracts SILVER, ID 15247, Money 4599 and password 01168', () => {
  const sav = new Uint8Array(32768);
  sav[0x2009] = 0x3b;
  sav[0x200a] = 0x8f;
  sav.set([0x92, 0x88, 0x8b, 0x95, 0x84, 0x91, 0x50], 0x200b);
  sav[0x23db] = 0x00;
  sav[0x23dc] = 0x11;
  sav[0x23dd] = 0xf7;

  let sum = 0;
  for (let i = 0x2009; i < 0x2d69; i++) {
    sum = (sum + sav[i]) & 0xffff;
  }
  sav[0x2d69] = sum & 0xff;
  sav[0x2d6a] = (sum >> 8) & 0xff;

  const info = parseGen2ClockInfo(sav);
  assert.ok(info);
  assert.equal(info.checksumValid, true);
  assert.equal(info.playerName, 'SILVER');
  assert.equal(info.trainerId, 15247);
  assert.equal(info.money, 4599);
  assert.equal(info.resetPassword, '01168');
});

test('parseGen2ClockInfo flags corrupt checksum cleanly', () => {
  const sav = new Uint8Array(32768);
  sav[0x2d69] = 0xff;
  sav[0x2d6a] = 0xff;
  const info = parseGen2ClockInfo(sav);
  assert.ok(info);
  assert.equal(info.checksumValid, false);
});

test('patchGen2StartClock aligns Pokégear offset to target weekday/time and updates checksum', () => {
  const sav = new Uint8Array(32768);
  let sum = 0;
  for (let i = 0x2009; i < 0x2d69; i++) sum = (sum + sav[i]) & 0xffff;
  sav[0x2d69] = sum & 0xff;
  sav[0x2d6a] = (sum >> 8) & 0xff;

  // Target: Friday (5) 12:45:30, RTC: Day 61 (61 % 7 = 5 = Friday) 12:40:00 -> offset 0d 0h 5m 30s
  const target = new Date(2027, 0, 1, 12, 45, 30);
  const patched = patchGen2StartClock(sav, { day: 61, hour: 12, minute: 40, second: 0 }, target);
  assert.ok(patched);
  assert.equal(patched.startDay, 0);
  assert.equal(patched.startHour, 0);
  assert.equal(patched.startMinute, 5);
  assert.equal(patched.startSecond, 30);
  assert.equal(patched.bytes[0x2044], 0);
  assert.equal(patched.bytes[0x2045], 0);
  assert.equal(patched.bytes[0x2046], 5);
  assert.equal(patched.bytes[0x2047], 30);
  assert.equal(parseGen2ClockInfo(patched.bytes)?.checksumValid, true);
});

test('patchGen2StartClock supports Crystal (EN) checksum range 0x2009..0x2B82 at 0x2D0D', () => {
  const sav = new Uint8Array(32768);
  let sum = 0;
  for (let i = 0x2009; i < 0x2b83; i++) sum = (sum + sav[i]) & 0xffff;
  sav[0x2d0d] = sum & 0xff;
  sav[0x2d0e] = (sum >> 8) & 0xff;

  const target = new Date(2027, 0, 1, 13, 0, 0); // Friday 13:00:00
  const patched = patchGen2StartClock(sav, { day: 0, hour: 12, minute: 55, second: 0 }, target, 'crystal');
  assert.ok(patched);
  assert.equal(patched.startDay, 5);
  assert.equal(patched.startHour, 0);
  assert.equal(patched.startMinute, 5);
  assert.equal(patched.startSecond, 0);
  assert.equal(patched.bytes[0x2044], 5);
  assert.equal(patched.bytes[0x2045], 0);
  assert.equal(patched.bytes[0x2046], 5);
  assert.equal(patched.bytes[0x2047], 0);
  assert.equal(parseGen2ClockInfo(patched.bytes, 'crystal')?.checksumValid, true);
  // Must NOT pass GS checksum offset check
  assert.equal(parseGen2ClockInfo(patched.bytes, 'gs')?.checksumValid, false);
});
