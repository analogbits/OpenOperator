import assert from 'node:assert/strict';
import test from 'node:test';
import { PROTOCOL_VERSION, Platform, crc32, mergeCartridgeSignatures } from '../protocol.ts';
import { OpenOperatorClient, OpenOperatorError, stripRtcFooter } from '../OpenOperatorClient.ts';
import { MockOperator } from '../mockOperator.ts';

test('rejects incompatible protocolVersion during initialize()', async () => {
  const mock = new MockOperator('pokemon-crystal');
  const originalInfo = mock.info.bind(mock);
  mock.info = async () => ({ ...(await originalInfo()), protocolVersion: PROTOCOL_VERSION + 99 });

  await assert.rejects(
    () => OpenOperatorClient.fromOperator(mock, 'Test'),
    (err: unknown) => err instanceof OpenOperatorError && err.code === 'PROTOCOL_MISMATCH'
  );
});

test('safeWriteSave refuses to write when pre-write backup throws', async () => {
  const mock = new MockOperator('pokemon-crystal');
  let writeCalled = false;
  const origWrite = mock.writeSave.bind(mock);
  mock.writeSave = async (cart, data) => {
    writeCalled = true;
    return origWrite(cart, data);
  };

  const client = await OpenOperatorClient.fromOperator(mock, 'Test');
  const cart = await client.inspectCartridge(true);
  const replacement = new Uint8Array(cart.saveSize).fill(0xaa);

  await assert.rejects(() =>
    client.safeWriteSave({
      expectedCart: cart,
      data: replacement,
      onBeforeWriteBackup: async () => {
        throw new Error('disk full');
      },
    })
  );

  assert.equal(writeCalled, false, 'writeSave must NOT be called if backup fails');
  assert.equal(client.isSessionActive(), false, 'session must be closed in finally');
});

test('safeWriteSave backs up previous save, writes once, never auto-retries on error, and closes session', async () => {
  const mock = new MockOperator('pokemon-crystal');
  let writeAttempts = 0;
  mock.writeSave = async () => {
    writeAttempts += 1;
    throw new Error('simulated USB disconnect');
  };

  const client = await OpenOperatorClient.fromOperator(mock, 'Test');
  const cart = await client.inspectCartridge(true);
  const originalSave = await mock.readSave();
  const expectedBackupCrc = crc32(originalSave);

  let backedUpCrc = 0;
  await assert.rejects(() =>
    client.safeWriteSave({
      expectedCart: cart,
      data: new Uint8Array(cart.saveSize).fill(0x55),
      onBeforeWriteBackup: async (_prev, _c, prevCrc) => {
        backedUpCrc = prevCrc;
      },
    })
  );

  assert.equal(backedUpCrc, expectedBackupCrc);
  assert.equal(writeAttempts, 1, 'destructive writeSave must NEVER auto-retry');
  assert.equal(client.isSessionActive(), false, 'session must be closed after failure');
});

test('safeWriteSave succeeds with matching save and post-write CRC verification', async () => {
  const mock = new MockOperator('pokemon-crystal');
  const client = await OpenOperatorClient.fromOperator(mock, 'Test');
  const cart = await client.inspectCartridge(true);
  const replacement = new Uint8Array(cart.saveSize).fill(0x42);

  let backupSize = -1;
  const result = await client.safeWriteSave({
    expectedCart: cart,
    data: replacement,
    onBeforeWriteBackup: async (prev) => {
      backupSize = prev.byteLength;
    },
  });

  assert.equal(backupSize, cart.saveSize);
  assert.equal(result.verified, true);
  assert.equal(result.writtenCrc32, crc32(replacement));
  assert.equal(result.verifiedCrc32, crc32(replacement));
  assert.equal(client.isSessionActive(), false);
});

test('safeWriteSave trims 48-byte mGBA RTC footer before flashing cartridge SRAM', async () => {
  const mock = new MockOperator('pokemon-crystal');
  const client = await OpenOperatorClient.fromOperator(mock, 'Test');
  const cart = await client.inspectCartridge(true);
  const mgbaSave = new Uint8Array(cart.saveSize + 48).fill(0x77);
  // Fill trailing 48-byte RTC footer with distinct marker bytes
  mgbaSave.fill(0xee, cart.saveSize);

  const result = await client.safeWriteSave({
    expectedCart: cart,
    data: mgbaSave,
    onBeforeWriteBackup: async () => {},
  });

  const expectedSram = mgbaSave.subarray(0, cart.saveSize);
  assert.equal(result.writtenCrc32, crc32(expectedSram));
  assert.equal(result.verified, true);
  assert.equal(client.isSessionActive(), false);
});

test('safeWriteSave rejects mismatched cartridge before touching save', async () => {
  const mock = new MockOperator('pokemon-crystal');
  const client = await OpenOperatorClient.fromOperator(mock, 'Test');
  const cart = await client.inspectCartridge(true);
  const differentCart = { ...cart, revision: cart.revision + 1 };

  await assert.rejects(
    () =>
      client.safeWriteSave({
        expectedCart: differentCart,
        data: new Uint8Array(cart.saveSize),
        onBeforeWriteBackup: async () => {},
      }),
    (err: unknown) => err instanceof OpenOperatorError && err.code === 'CART_MISMATCH'
  );
});

test('stripRtcFooter removes 16/44/48-byte emulator RTC trailers and preserves standard saves', () => {
  const raw = new Uint8Array(32768).fill(0x11);
  assert.equal(stripRtcFooter(raw, 32768).strippedBytes, 0);
  assert.equal(stripRtcFooter(raw, 32768).bytes.byteLength, 32768);

  for (const extra of [16, 44, 48]) {
    const padded = new Uint8Array(32768 + extra).fill(0x11);
    padded.fill(0xee, 32768);
    const res = stripRtcFooter(padded, 32768);
    assert.equal(res.strippedBytes, extra);
    assert.equal(res.bytes.byteLength, 32768);
  }
});

test('dumpSave verifyMultiRead throws READ_MISMATCH when consecutive reads differ', async () => {
  const mock = new MockOperator('pokemon-crystal');
  const origReadSave = mock.readSave.bind(mock);
  let reads = 0;
  mock.readSave = async () => {
    reads += 1;
    const buf = (await origReadSave()).slice();
    if (reads === 2) buf[10] ^= 0xff;
    return buf;
  };

  const client = await OpenOperatorClient.fromOperator(mock, 'Test');
  const cart = await client.inspectCartridge(true);
  await assert.rejects(
    () => client.dumpSave(cart, { verifyMultiRead: true }),
    (err: unknown) => err instanceof OpenOperatorError && err.code === 'READ_MISMATCH'
  );
});

test('safeWriteSave verifyAfterWrite detects corrupted read-back bytes', async () => {
  const mock = new MockOperator('pokemon-crystal');
  const origReadSave = mock.readSave.bind(mock);
  let reads = 0;
  mock.readSave = async () => {
    reads += 1;
    const buf = (await origReadSave()).slice();
    // 1st read is pre-write backup, 2nd read is post-write verification
    if (reads === 2) buf[0] ^= 0xff;
    return buf;
  };

  const client = await OpenOperatorClient.fromOperator(mock, 'Test');
  const cart = await client.inspectCartridge(true);
  const res = await client.safeWriteSave({
    expectedCart: cart,
    data: new Uint8Array(cart.saveSize).fill(0x22),
    verifyAfterWrite: true,
    onBeforeWriteBackup: async () => {},
  });
  assert.equal(res.verified, false);
});

test('writeRtcAndVerify blocks reproductions and flashcarts by default, allows flashcart with opt-in', async () => {
  const mock = new MockOperator('pokemon-crystal');
  const client = await OpenOperatorClient.fromOperator(mock, 'Test');
  const cart = await client.inspectCartridge(true);
  const flashcart = { ...cart, flashcart: true };
  const repro = { ...cart, counterfeit: true };

  await assert.rejects(
    () => client.writeRtcAndVerify(flashcart, new Uint8Array(64)),
    (err: unknown) => err instanceof OpenOperatorError && err.code === 'RTC_BLOCKED_UNOFFICIAL'
  );
  await assert.rejects(
    () => client.writeRtcAndVerify(repro, new Uint8Array(64), { allowFlashcart: true }),
    (err: unknown) => err instanceof OpenOperatorError && err.code === 'RTC_BLOCKED_UNOFFICIAL'
  );
  const allowed = await client.writeRtcAndVerify(flashcart, new Uint8Array(64), { allowFlashcart: true });
  assert.equal(allowed.byteLength, 64);
});

test('safeWriteSave calibrates Pokémon Silver Pokégear to live cartridge RTC so time keeps ticking on Analogue Pocket', async () => {
  const mock = new MockOperator('pokemon-crystal');
  // Override header to Pokémon Silver (AAXE) and live hardware RTC to Day 0, 21:14:03
  const origCartStatus = mock.cartStatus.bind(mock);
  const origSessionBegin = mock.sessionBegin.bind(mock);
  const patchHdr = (c: Awaited<ReturnType<typeof origCartStatus>>) => {
    const hdr = c.headerBytes.slice();
    const title = 'POKEMON_SLVAAXE';
    for (let i = 0; i < title.length && 0x34 + i < hdr.length; i++) {
      hdr[0x34 + i] = title.charCodeAt(i);
    }
    return { ...c, headerBytes: hdr };
  };
  mock.cartStatus = async () => patchHdr(await origCartStatus());
  mock.sessionBegin = async () => patchHdr(await origSessionBegin());

  let hwRtc = new Uint8Array(64);
  const hwDv = new DataView(hwRtc.buffer);
  hwDv.setUint32(0, 3, true); // sec = 03
  hwDv.setUint32(4, 14, true); // min = 14
  hwDv.setUint32(8, 21, true); // hour = 21
  hwDv.setUint32(12, 0, true); // dayLow = 0 (Sunday raw counter)
  hwDv.setUint32(16, 0, true); // dayHigh = 0, HALT = 0 (ticking!)
  mock.readRtc = async () => hwRtc.slice();
  mock.writeRtc = async (_cart, data) => {
    hwRtc = data.slice();
  };

  // Emulator save has wStart = (0, 0, 0, 0) from Force RTC (emulator virtual day=5)
  const emuSave = new Uint8Array(32768 + 48);
  emuSave[0x2009] = 0x3b;
  emuSave[0x200a] = 0x8f;
  let sum = 0;
  for (let i = 0x2009; i < 0x2d69; i++) sum = (sum + emuSave[i]) & 0xffff;
  emuSave[0x2d69] = sum & 0xff;
  emuSave[0x2d6a] = (sum >> 8) & 0xff;

  const client = await OpenOperatorClient.fromOperator(mock, 'Test');
  const cart = await client.inspectCartridge(true);
  const syncWallClock = new Date(2027, 0, 1, 21, 14, 21); // Friday Jan 1, 2027 21:14:21

  const res = await client.safeWriteSave({
    expectedCart: cart,
    data: emuSave,
    preserveHardwareRtc: true,
    targetDate: syncWallClock,
    onBeforeWriteBackup: async () => {},
  });

  assert.equal(res.verified, true);
  assert.equal(res.patchedGen2Clock, true);
  assert.equal(res.writtenSaveBytes.byteLength, 32768);

  const wDay = res.writtenSaveBytes[0x2044];
  const wHour = res.writtenSaveBytes[0x2045];
  const wMin = res.writtenSaveBytes[0x2046];
  const wSec = res.writtenSaveBytes[0x2047];

  // Now simulate unplugging the cartridge for 10 minutes (600s) and booting on Analogue Pocket!
  // Hardware RTC ticks from (Day 0, 21:14:03) -> (Day 0, 21:24:03)
  const pocketHwDay = 0;
  const pocketHwHour = 21;
  const pocketHwMin = 24;
  const pocketHwSec = 3;

  // Pokémon Silver Pokégear carry addition: (hw + wStart)
  let totalSec = pocketHwSec + wSec;
  const carryMin = Math.floor(totalSec / 60);
  totalSec %= 60;
  let totalMin = pocketHwMin + wMin + carryMin;
  const carryHour = Math.floor(totalMin / 60);
  totalMin %= 60;
  let totalHour = pocketHwHour + wHour + carryHour;
  const carryDay = Math.floor(totalHour / 24);
  totalHour %= 24;
  const pocketWeekday = (pocketHwDay + wDay + carryDay) % 7;

  // Must equal FRIDAY (5) 21:24:21 — exact real-world time 10 minutes later!
  assert.equal(pocketWeekday, 5);
  assert.equal(totalHour, 21);
  assert.equal(totalMin, 24);
  assert.equal(totalSec, 21);
});

test('rapid consecutive readRtc() calls share a single warm session without power-cycling sessionBegin/sessionEnd', async () => {
  const mock = new MockOperator('pokemon-crystal');
  let sessionBegins = 0;
  let sessionEnds = 0;
  const origBegin = mock.sessionBegin.bind(mock);
  const origEnd = mock.sessionEnd.bind(mock);
  mock.sessionBegin = async () => {
    sessionBegins += 1;
    return origBegin();
  };
  mock.sessionEnd = async () => {
    sessionEnds += 1;
    return origEnd();
  };

  const client = await OpenOperatorClient.fromOperator(mock, 'Test', undefined, {
    sessionLeaseMs: 5000,
  });
  const cart = await client.inspectCartridge(true);

  // Fire 15 rapid consecutive readRtc calls (including overlapping concurrent promises!)
  const results = await Promise.all(Array.from({ length: 15 }, () => client.readRtc(cart)));
  assert.equal(results.length, 15);
  assert.equal(sessionBegins, 1, 'must open hardware session only ONCE across 15 rapid readRtc calls');
  assert.equal(sessionEnds, 0, 'warm session must remain open during rapid reads');
  assert.equal(client.hasWarmSession(), true);

  await client.closeWarmSession('test complete');
  assert.equal(sessionEnds, 1, 'closeWarmSession must close hardware session cleanly once');
  assert.equal(client.hasWarmSession(), false);
});

test('promotes in-session flashcart flags discovered during powered sessionBegin() without CART_MISMATCH', async () => {
  const mock = new MockOperator('pokemon-crystal');
  const origCartStatus = mock.cartStatus.bind(mock);
  const origSessionBegin = mock.sessionBegin.bind(mock);

  // Outside session: passive unpowered cartStatus reports typeByte = 0x20 (flashcart: false)
  mock.cartStatus = async () => {
    const c = await origCartStatus();
    return { ...c, typeByte: Platform.GB, flashcart: false };
  };
  // Inside powered 5V session: sessionBegin reports typeByte = 0x21 (flashcart: true)
  mock.sessionBegin = async () => {
    const c = await origSessionBegin();
    return { ...c, typeByte: Platform.GB | 0x01, flashcart: true };
  };

  const client = await OpenOperatorClient.fromOperator(mock, 'Test', undefined, {
    sessionLeaseMs: 5000,
  });
  const preStatus = await client.inspectCartridge(false);
  assert.equal(preStatus.flashcart, false);

  const header = await client.readHeaderChunk(preStatus);
  assert.equal(header.byteLength, 512);

  const merged = mergeCartridgeSignatures(preStatus, client.getWarmSessionCart());
  assert.equal(merged.flashcart, true);
  assert.equal(merged.typeByte, Platform.GB | 0x01);

  // Subsequent inspectCartridge while warm preserves the promoted flashcart flag
  const warmInspect = await client.inspectCartridge(false);
  assert.equal(warmInspect.flashcart, true);

  await client.closeWarmSession('done');
});
