import assert from 'node:assert/strict';
import test from 'node:test';
import { PROTOCOL_VERSION, crc32 } from '../protocol.ts';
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
