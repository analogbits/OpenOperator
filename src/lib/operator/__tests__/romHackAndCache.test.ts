import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCartridgeHardwareMode,
  isKnownRetailCrc,
  isSerialDisconnectedError,
  parseCartridgeInfo,
  verifyCachedRomMatch,
} from '../romHeader.ts';
import { classifyCartridgeStatus } from '../cartridgeStatus.ts';
import { evaluateAuthenticity } from '../diagnostics.ts';
import { Platform } from '../protocol.ts';
import type { Cartridge } from '../protocol.ts';

function makeCart(overrides: Partial<Cartridge> = {}): Cartridge {
  return {
    raw: new Uint8Array(64),
    platform: Platform.GB,
    typeByte: 0x10,
    flashcart: false,
    counterfeit: false,
    headerValid: true,
    checksumValid: true,
    romSize: 2 * 1024 * 1024,
    saveSize: 32768,
    saveChipType: 2,
    saveChip: 2,
    revision: 0,
    region: 0x01,
    headerBytes: new Uint8Array(16),
    ...overrides,
  };
}

describe('ROM-hack detection, cache verification, and disconnect guards', () => {
  it('flags flashcart / counterfeit / checksum-mismatch carts as isCustomOrHack', () => {
    const hdr = new Uint8Array(0x150);
    hdr.set(Buffer.from('PM_CRYSTAL\0BYTE'), 0x134);
    hdr[0x143] = 0xc0;
    hdr[0x147] = 0x10;
    hdr[0x148] = 0x06;
    hdr[0x149] = 0x03;

    const hackInfo = parseCartridgeInfo(makeCart({ flashcart: true }), hdr);
    assert.equal(hackInfo.isCustomOrHack, true);
    assert.equal(hackInfo.title, 'PM_CRYSTAL');
    assert.equal(hackInfo.gameCode, 'BYTE');

    const retailInfo = parseCartridgeInfo(makeCart(), hdr);
    assert.equal(retailInfo.isCustomOrHack, false);
  });

  it('matches known retail Gen 2 CRCs (Silver/Gold/Crystal) and rejects hack/unknown CRCs', () => {
    assert.equal(isKnownRetailCrc('BYTE', '3358E30A'), true);
    assert.equal(isKnownRetailCrc('byte', 'ee6f5188'), true);
    assert.equal(isKnownRetailCrc('BYTE', 'C48FCBF1'), false);
    assert.equal(isKnownRetailCrc('AAXE', '8AD48636'), true);
    assert.equal(isKnownRetailCrc('AAXE', 'DEADBEEF'), false);
    assert.equal(isKnownRetailCrc('ZZZ9', '8AD48636'), false);
  });

  it('classifies stealth rewritable flashcarts (e.g. BennVenn MBC3000 with retail Silver) as Unofficial / Rewritable', () => {
    const hdr = new Uint8Array(0x150);
    hdr.set(Buffer.from('POKEMON_SLVAAXE'), 0x134);
    hdr[0x143] = 0x80;
    hdr[0x147] = 0x10; // MBC3+TIMER+RAM+BATTERY
    hdr[0x148] = 0x06;
    hdr[0x149] = 0x03;

    const cart = makeCart({ flashcart: false, counterfeit: false, checksumValid: true });
    const base = parseCartridgeInfo(cart, hdr);

    // Default passive SDK detection -> Official / Read-only
    const autoPill = classifyCartridgeStatus(base);
    assert.equal(autoPill.authenticityLabel, 'Official cartridge');
    assert.equal(autoPill.writabilityLabel, 'Read-only cartridge');

    // Rewritable flashcart board classification -> Unofficial (amber) / Rewritable (green), retail ROM preserved
    const rewritable = applyCartridgeHardwareMode(base, 'rewritable-flashcart');
    assert.equal(rewritable.flashcart, true);
    assert.equal(rewritable.counterfeit, false);
    assert.equal(rewritable.isCustomOrHack, false);
    const rewritablePill = classifyCartridgeStatus(rewritable);
    assert.equal(rewritablePill.authenticityLabel, 'Unofficial cartridge');
    assert.equal(rewritablePill.authenticityTone, 'amber');
    assert.equal(rewritablePill.writabilityLabel, 'Rewritable cartridge');
    assert.equal(rewritablePill.writabilityTone, 'green');

    // Diagnostics authenticity check reflects board profile
    const authDiag = evaluateAuthenticity(cart, rewritable, true);
    assert.equal(authDiag.status, 'warn');
    assert.match(authDiag.summary, /Rewritable flashcart/i);

    // Switching back to auto restores original passive detection losslessly
    const restored = applyCartridgeHardwareMode(rewritable, 'auto');
    assert.equal(restored.flashcart, false);
    assert.equal(classifyCartridgeStatus(restored).authenticityLabel, 'Official cartridge');
  });

  it('rejects corrupt cached GB/GBC ROM header bytes (e.g., 0xC9 / 0xE8)', () => {
    const bad = new Uint8Array(2 * 1024 * 1024);
    bad[0x148] = 0xc9;
    bad[0x149] = 0xe8;
    const res = verifyCachedRomMatch(bad, bad.byteLength, 'GBC');
    assert.equal(res.ok, false);
    assert.match(res.reason || '', /0xC9/);
  });

  it('rejects cached ROM whose header differs from the live cartridge header', () => {
    const cached = new Uint8Array(2 * 1024 * 1024);
    cached[0x148] = 0x06;
    cached[0x149] = 0x03;
    cached[0x14e] = 0x11;

    const live = new Uint8Array(512);
    live[0x148] = 0x06;
    live[0x149] = 0x03;
    live[0x14e] = 0x22;

    const res = verifyCachedRomMatch(cached, cached.byteLength, 'GBC', live);
    assert.equal(res.ok, false);
    assert.match(res.reason || '', /mismatch/i);

    const same = new Uint8Array(live);
    same[0x14e] = 0x11;
    assert.equal(verifyCachedRomMatch(cached, cached.byteLength, 'GBC', same).ok, true);
  });

  it('detects OpsdkError serial port closed and hot-unplug errors', () => {
    assert.equal(isSerialDisconnectedError(new Error('OpsdkError: serial port closed')), true);
    assert.equal(isSerialDisconnectedError(new Error('Port is not open')), true);
    assert.equal(isSerialDisconnectedError(new Error('ENXIO: Device not configured')), true);
    assert.equal(isSerialDisconnectedError(new Error('CRC mismatch')), false);
  });
});
