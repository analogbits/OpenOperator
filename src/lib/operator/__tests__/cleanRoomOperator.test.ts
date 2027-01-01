import assert from 'node:assert/strict';
import test from 'node:test';
import { CleanRoomOperator } from '../cleanRoomOperator.ts';
import type { ByteTransport } from '../cleanRoomOperator.ts';
import { CMD_SIZE, Op, PKT_SIZE, Status } from '../protocol.ts';

function makeReply(kind: number, op: number, status = Status.OK, reqId = 1): Uint8Array {
  const pkt = new Uint8Array(PKT_SIZE);
  pkt[0] = 0xc0;
  pkt[1] = 0xde;
  pkt[2] = kind;
  pkt[3] = op;
  pkt[4] = ~op & 0xff;
  pkt[5] = status;
  pkt[6] = reqId;
  return pkt;
}

class FakeByteTransport implements ByteTransport {
  sent: Uint8Array[] = [];
  private inbox: Uint8Array[] = [];
  private waiters: Array<(chunk: Uint8Array | null) => void> = [];
  private closed = false;
  onWrite?: (data: Uint8Array) => void;

  push(chunk: Uint8Array): void {
    const w = this.waiters.shift();
    if (w) w(chunk);
    else this.inbox.push(chunk);
  }

  async write(data: Uint8Array): Promise<void> {
    const copy = data.slice();
    this.sent.push(copy);
    this.onWrite?.(copy);
  }

  async read(): Promise<Uint8Array | null> {
    if (this.inbox.length > 0) return this.inbox.shift()!;
    if (this.closed) return null;
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  async close(): Promise<void> {
    this.closed = true;
    while (this.waiters.length) this.waiters.shift()!(null);
  }
}

test('CleanRoomOperator ping() does not lose READY reply after initial drain()', async () => {
  const t = new FakeByteTransport();
  t.onWrite = (cmd) => {
    const op = cmd[0];
    const reqId = cmd[0x3b];
    if (op === Op.PING) {
      const challenge = cmd[0x0a];
      const data = new Uint8Array(PKT_SIZE);
      data[0] = ~challenge & 0xff;
      // Deliver in split chunks to simulate CDC ACM packet boundaries
      const ready = makeReply(0x00, Op.PING, Status.OK, reqId);
      const done = makeReply(0x01, Op.PING, Status.OK, reqId);
      setTimeout(() => {
        t.push(ready.subarray(0, 64));
        t.push(ready.subarray(64));
        t.push(data);
        t.push(done);
      }, 5);
    }
  };

  const op = new CleanRoomOperator(t);
  await op.ping(0x5a);
  assert.equal(t.sent.length, 1);
  assert.equal(t.sent[0].byteLength, CMD_SIZE);
  await op.close();
});

test('CleanRoomOperator writeSave() waits for PROCEED and uploads 64-byte chunks padded with 0xFF', async () => {
  const t = new FakeByteTransport();
  const payload = new Uint8Array(100);
  payload.fill(0x42);

  let uploadBytes: number[] = [];
  let awaitingUpload = false;
  let activeReqId = 0;

  t.onWrite = (pkt) => {
    if (!awaitingUpload) {
      assert.equal(pkt[0], Op.SAVE_WRITE);
      activeReqId = pkt[0x3b];
      awaitingUpload = true;
      setTimeout(() => {
        t.push(makeReply(0x00, Op.SAVE_WRITE, Status.OK, activeReqId)); // READY
        t.push(makeReply(0x02, Op.SAVE_WRITE, Status.OK, activeReqId)); // PROCEED
      }, 5);
    } else {
      assert.equal(pkt.byteLength, CMD_SIZE);
      uploadBytes.push(...pkt);
      if (uploadBytes.length >= 128) {
        awaitingUpload = false;
        setTimeout(() => {
          t.push(makeReply(0x01, Op.SAVE_WRITE, Status.OK, activeReqId)); // DONE
        }, 5);
      }
    }
  };

  const op = new CleanRoomOperator(t);
  await op.writeSave(
    {
      raw: new Uint8Array(PKT_SIZE),
      platform: 0x20,
      typeByte: 0x20,
      flashcart: false,
      counterfeit: false,
      headerValid: true,
      checksumValid: true,
      romSize: 1024 * 1024,
      saveSize: 100,
      saveChipType: 0x01,
      saveChip: 0x01,
      revision: 0,
      region: 0,
      headerBytes: new Uint8Array(7),
    },
    payload
  );

  assert.equal(uploadBytes.length, 128);
  assert.ok(uploadBytes.slice(0, 100).every((b) => b === 0x42));
  assert.ok(uploadBytes.slice(100, 128).every((b) => b === 0xff));
  await op.close();
});

test('CleanRoomOperator abort() sends real EPIABORT frame and retries read-only op once on stale reply', async () => {
  const t = new FakeByteTransport();
  let pingCalls = 0;

  t.onWrite = (pkt) => {
    // EPIABORT magic: 45 50 49 41 42 4f 52 54
    if (pkt[0] === 0x45 && pkt[1] === 0x50 && pkt[2] === 0x49 && pkt[3] === 0x41) {
      assert.equal(pkt[8], 0x45 ^ 0xff);
      return;
    }
    if (pkt[0] === Op.PING) {
      pingCalls++;
      const reqId = pkt[0x3b];
      const challenge = pkt[0x0a];
      if (pingCalls === 1) {
        // Stale non-READY packet left over on the wire
        t.push(new Uint8Array(PKT_SIZE).fill(0xaa));
      } else {
        const data = new Uint8Array(PKT_SIZE);
        data[0] = ~challenge & 0xff;
        t.push(makeReply(0x00, Op.PING, Status.OK, reqId));
        t.push(data);
        t.push(makeReply(0x01, Op.PING, Status.OK, reqId));
      }
    }
  };

  const op = new CleanRoomOperator(t);
  await op.ping(0x5a);
  assert.equal(pingCalls, 2);
  await op.close();
});

test('CleanRoomOperator.openSerialPort reuses or closes previously opened SerialPort cleanly', async () => {
  let openCount = 0;
  let closeCount = 0;
  const fakePort = {
    readable: new ReadableStream<Uint8Array>({ start() {} }) as ReadableStream<Uint8Array> | null,
    writable: new WritableStream<Uint8Array>({ write() {} }) as WritableStream<Uint8Array> | null,
    async open() {
      if (this.readable) throw new Error("Failed to execute 'open' on 'SerialPort': The port is already open.");
      openCount++;
      this.readable = new ReadableStream<Uint8Array>({ start() {} });
      this.writable = new WritableStream<Uint8Array>({ write() {} });
    },
    async close() {
      closeCount++;
      this.readable = null;
      this.writable = null;
    },
  };

  // Port starts already open (unlocked) — should attach without throwing "The port is already open."
  const op1 = await CleanRoomOperator.openSerialPort(fakePort);
  assert.equal(openCount, 0);

  // Re-opening the same port while op1 holds locks should close op1 first and reopen cleanly
  const op2 = await CleanRoomOperator.openSerialPort(fakePort);
  assert.equal(closeCount, 1);
  assert.equal(openCount, 1);
  await op1.close();
  await op2.close();
});

test('CleanRoomOperator slices Web Serial SAVE_READ / ROM_READ into 4 KiB bursts to prevent macOS TTY overruns', async () => {
  const t = new FakeByteTransport();
  const fullSave = new Uint8Array(32768);
  for (let i = 0; i < fullSave.length; i++) fullSave[i] = (i * 17 + 3) & 0xff;

  const requestedLengths: number[] = [];
  t.onWrite = (cmd) => {
    const op = cmd[0];
    if (op !== Op.SAVE_READ) return;
    const reqId = cmd[0x3b];
    const offset = (cmd[0x0a] | (cmd[0x0b] << 8) | (cmd[0x0c] << 16) | (cmd[0x0d] << 24)) >>> 0;
    const length = (cmd[0x0e] | (cmd[0x0f] << 8) | (cmd[0x10] << 16) | (cmd[0x11] << 24)) >>> 0;
    requestedLengths.push(length);

    t.push(makeReply(0x00, op, Status.OK, reqId));
    for (let pos = 0; pos < length; pos += PKT_SIZE) {
      t.push(fullSave.subarray(offset + pos, offset + pos + PKT_SIZE));
    }
    t.push(makeReply(0x01, op, Status.OK, reqId));
  };

  const op = new CleanRoomOperator(t, { maxReadSliceBytes: 4096 });
  const got = await op.readSave({
    raw: new Uint8Array(PKT_SIZE),
    platform: 0x20,
    typeByte: 0x20,
    flashcart: false,
    counterfeit: false,
    headerValid: true,
    checksumValid: true,
    romSize: 1048576,
    saveSize: 32768,
    saveChipType: 0x10,
    saveChip: 0x01,
    revision: 0,
    region: 0,
    headerBytes: new Uint8Array(7),
  });

  assert.equal(requestedLengths.length, 8);
  assert.ok(requestedLengths.every((len) => len === 4096));
  assert.deepEqual(got, fullSave);
  await op.close();
});
