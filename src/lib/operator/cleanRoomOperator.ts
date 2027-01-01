import {
  ALIGN,
  BAUD_RATE,
  CAMERA_FRAME_SIZE,
  CMD_SIZE,
  DEFAULT_TIMEOUT_MS,
  PKT_SIZE,
  RTC_SIZE,
  USB_PRODUCT_IDS,
  USB_VENDOR_ID,
  Op,
  ProtocolError,
  READ_ONLY_OPS,
  Status,
  buildCommand,
  cameraDefaults,
  crc32,
  opName,
  parseSignature,
  readU32LE,
  sealCommand,
  statusText,
  writeU32LE,
} from './protocol.ts';
import type {
  CameraSettings,
  Cartridge,
  DeviceInfo,
  ProgressCallback,
  SensorReading,
} from './protocol.ts';

export interface ByteTransport {
  write(data: Uint8Array): Promise<void>;
  read(): Promise<Uint8Array | null>;
  close?(): Promise<void>;
}

interface UsbEndpointLike {
  direction: 'in' | 'out';
  type: string;
  endpointNumber: number;
}

interface UsbAlternateLike {
  interfaceClass?: number;
  endpoints: UsbEndpointLike[];
}

interface UsbInterfaceLike {
  interfaceNumber: number;
  alternates: UsbAlternateLike[];
}

interface UsbDeviceLike {
  configuration: { interfaces: UsbInterfaceLike[] } | null;
  open(): Promise<void>;
  selectConfiguration(config: number): Promise<void>;
  claimInterface(iface: number): Promise<void>;
  releaseInterface?(iface: number): Promise<void>;
  transferOut(ep: number, data: BufferSource): Promise<unknown>;
  transferIn(ep: number, length: number): Promise<{ data?: DataView; status?: 'ok' | 'stall' | 'babble' }>;
  clearHalt?(direction: 'in' | 'out', ep: number): Promise<void>;
  close(): Promise<void>;
}

interface UsbApiLike {
  requestDevice(opts: { filters: Array<{ vendorId: number; productId: number }> }): Promise<UsbDeviceLike>;
}

interface SerialPortLike {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
  setSignals?: (signals: { dataTerminalReady?: boolean; requestToSend?: boolean }) => Promise<void>;
  open(opts: { baudRate: number; bufferSize: number }): Promise<void>;
  close(): Promise<void>;
}

interface SerialApiLike {
  getPorts?: () => Promise<SerialPortLike[]>;
  requestPort(opts: { filters: Array<{ usbVendorId: number; usbProductId: number }> }): Promise<SerialPortLike>;
}

const UNSTABLE_SIG = [0x55, 0xde, 0xc0, 0xde, 0xdb, 0xa1, 0x1a, 0xd5];
const ABORT_SIG = [0x45, 0x50, 0x49, 0x41, 0x42, 0x4f, 0x52, 0x54]; // "EPIABORT"
const ERROR_SIG = [0x55, 0xaa];
const REPLY_READY = 0x00;
const REPLY_DONE = 0x01;
const REPLY_PROCEED = 0x02;
const USB_VENDOR_CLASS = 0xff;
const USB_READS_IN_FLIGHT = 8;
const USB_READ_SIZE = 65536;
const STALE_QUIET_MS = 300;
const CRC_BASE_MS = 5000;
const CRC_MS_PER_KIB = 10;
/**
 * macOS XNU `/dev/cu.usbmodem*` (`AppleUSBACMData`) drops incoming CDC packets when
 * an unthrottled device burst exceeds the kernel TTY clist ring buffer (~8 KiB)
 * before Chromium's Mojo serial pipe drains it. Pacing Web Serial reads into
 * 4 KiB slices (5,120 B total on wire including READY + DONE) prevents kernel
 * TTY overruns completely while WebUSB uses full-speed hardware-NAK bulk transfers.
 */
const WEB_SERIAL_MAX_SLICE_BYTES = 4096;

const activeSerialTransports = new WeakMap<object, WebSerialByteTransport>();
const activeUsbTransports = new WeakMap<object, WebUSBByteTransport>();

function hexPreview(bytes: Uint8Array, count = 8): string {
  return Array.from(bytes.subarray(0, count))
    .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
    .join(' ');
}

function isZeroTail(p: Uint8Array, from: number): boolean {
  for (let i = from; i < p.length; i++) if (p[i] !== 0) return false;
  return true;
}

function isReplyHeader(p: Uint8Array, kind: number, op: number): boolean {
  return p[0] === 0xc0 && p[1] === 0xde && p[2] === kind && p[3] === op && p[4] === (~op & 0xff);
}

function isDonePacket(p: Uint8Array, op: number): boolean {
  return isReplyHeader(p, REPLY_DONE, op) && isZeroTail(p, 7);
}

function isUnstablePacket(p: Uint8Array): boolean {
  return UNSTABLE_SIG.every((v, i) => p[i] === v) && isZeroTail(p, UNSTABLE_SIG.length);
}

/**
 * Pump-based byte stream that keeps a single reader loop active so draining
 * stale bytes never orphans a pending read that could swallow the next reply.
 */
class ByteStream {
  private readonly transport: ByteTransport;
  private chunks: Uint8Array[] = [];
  private buffered = 0;
  private waiter: (() => void) | null = null;
  private closed = false;
  private error: unknown = null;
  private lostErr: (Error & { lost?: boolean }) | null = null;

  constructor(transport: ByteTransport) {
    this.transport = transport;
    void this.pump();
  }

  private async pump(): Promise<void> {
    for (;;) {
      let chunk: Uint8Array | null;
      try {
        chunk = await this.transport.read();
      } catch (err) {
        if (!(err as { lost?: boolean })?.lost) {
          this.error = err;
          break;
        }
        this.lostErr = err as Error;
        this.wake();
        continue;
      }
      if (!chunk) break;
      if (chunk.length > 0) {
        this.chunks.push(chunk);
        this.buffered += chunk.length;
        this.wake();
      }
    }
    this.closed = true;
    this.wake();
  }

  private wake(): void {
    const w = this.waiter;
    this.waiter = null;
    if (w) w();
  }

  private waitData(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        resolve();
      }, Math.max(0, ms));
      this.waiter = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }

  private take(count: number): Uint8Array {
    const out = new Uint8Array(count);
    let written = 0;
    while (written < count) {
      const head = this.chunks[0];
      const need = count - written;
      if (head.length <= need) {
        out.set(head, written);
        written += head.length;
        this.chunks.shift();
      } else {
        out.set(head.subarray(0, need), written);
        this.chunks[0] = head.subarray(need);
        written += need;
      }
    }
    this.buffered -= count;
    return out;
  }

  async drain(quietMs: number): Promise<number> {
    let total = 0;
    for (;;) {
      if (this.buffered > 0) {
        total += this.buffered;
        this.take(this.buffered);
      }
      this.lostErr = null;
      if (!quietMs || this.closed) return total;
      await this.waitData(quietMs);
      if (this.buffered === 0) return total;
    }
  }

  async readExact(count: number, timeoutMs: number): Promise<Uint8Array> {
    const deadline = Date.now() + timeoutMs;
    while (this.buffered < count) {
      if (this.lostErr) {
        const err = this.lostErr;
        this.lostErr = null;
        throw new ProtocolError(`Received data was lost (${err.message})`, {
          code: 'io',
          lost: true,
        });
      }
      if (this.closed) {
        const reason = this.error instanceof Error ? this.error.message : 'end of stream';
        throw new ProtocolError(`Connection closed: ${reason}`, { code: 'io' });
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new ProtocolError(`Timed out waiting for ${count} bytes`, { code: 'timeout' });
      }
      await this.waitData(remaining);
    }
    return this.take(count);
  }
}

class WebSerialByteTransport implements ByteTransport {
  private readonly port: SerialPortLike;
  private reader: ReadableStreamDefaultReader<Uint8Array>;
  private readonly writer: WritableStreamDefaultWriter<Uint8Array>;

  constructor(port: SerialPortLike) {
    if (!port.readable || !port.writable) {
      throw new ProtocolError('Serial port streams unavailable', { code: 'io' });
    }
    this.port = port;
    this.reader = port.readable.getReader();
    this.writer = port.writable.getWriter();
    activeSerialTransports.set(port, this);
  }

  async write(data: Uint8Array): Promise<void> {
    await this.writer.write(data);
  }

  async read(): Promise<Uint8Array | null> {
    try {
      const { value, done } = await this.reader.read();
      return done ? null : (value ?? new Uint8Array(0));
    } catch (err) {
      this.reader.releaseLock();
      if (!this.port.readable) throw err;
      this.reader = this.port.readable.getReader();
      const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      throw Object.assign(new Error(message), { lost: true });
    }
  }

  async close(): Promise<void> {
    activeSerialTransports.delete(this.port);
    try {
      await this.reader.cancel().catch(() => {});
      this.reader.releaseLock();
    } catch {
      // Ignore reader unlock failures
    }
    try {
      this.writer.releaseLock();
    } catch {
      // Ignore writer unlock failures
    }
    try {
      await this.port.close();
    } catch {
      // Ignore close failures
    }
  }
}

type QueuedUsbRead = { data?: DataView; status?: 'ok' | 'stall' | 'babble'; error?: unknown };

class WebUSBByteTransport implements ByteTransport {
  private readonly device: UsbDeviceLike;
  private readonly iface: number;
  private readonly inEp: number;
  private readonly outEp: number;
  private closed = false;
  private reads: Promise<QueuedUsbRead>[] = [];

  private constructor(device: UsbDeviceLike, iface: number, inEp: number, outEp: number) {
    this.device = device;
    this.iface = iface;
    this.inEp = inEp;
    this.outEp = outEp;
    activeUsbTransports.set(device, this);
    for (let i = 0; i < USB_READS_IN_FLIGHT; i++) this.queueRead();
  }

  private queueRead(): void {
    this.reads.push(
      this.device.transferIn(this.inEp, USB_READ_SIZE).then(
        (r) => r as QueuedUsbRead,
        (error: unknown) => ({ error })
      )
    );
  }

  static async open(device: UsbDeviceLike): Promise<WebUSBByteTransport> {
    const existing = activeUsbTransports.get(device);
    if (existing) {
      await existing.close().catch(() => {});
    }
    await device.open();
    try {
      if (!device.configuration) await device.selectConfiguration(1);
      const iface = device.configuration?.interfaces.find(
        (i) => i.alternates[0]?.interfaceClass === USB_VENDOR_CLASS
      );
      if (!iface) {
        await device.close().catch(() => {});
        throw new ProtocolError(
          'This Operator firmware has no WebUSB interface — click "Connect (Web Serial)" instead.',
          { code: 'unavailable' }
        );
      }
      try {
        await device.claimInterface(iface.interfaceNumber);
      } catch (claimErr) {
        await device.close().catch(() => {});
        const detail = claimErr instanceof Error ? claimErr.message : String(claimErr);
        throw new ProtocolError(
          `Unable to claim WebUSB interface (${detail}) — click "Connect (Web Serial)" instead, and make sure OpenOperator Desktop / Epilogue Playback are closed.`,
          { code: 'io', cause: claimErr }
        );
      }
      const eps = iface.alternates[0].endpoints;
      const inEp = eps.find((e) => e.direction === 'in');
      const outEp = eps.find((e) => e.direction === 'out');
      if (!inEp || !outEp) {
        await device.releaseInterface?.(iface.interfaceNumber).catch(() => {});
        await device.close().catch(() => {});
        throw new ProtocolError('WebUSB interface has no bulk IN/OUT endpoints.', { code: 'io' });
      }
      return new WebUSBByteTransport(device, iface.interfaceNumber, inEp.endpointNumber, outEp.endpointNumber);
    } catch (err) {
      if (!(err instanceof ProtocolError)) {
        await device.close().catch(() => {});
      }
      throw err;
    }
  }

  async write(data: Uint8Array): Promise<void> {
    await this.device.transferOut(this.outEp, data as BufferSource);
  }

  async read(): Promise<Uint8Array | null> {
    for (;;) {
      if (this.closed) return null;
      const next = this.reads.shift();
      if (!next) return null;
      const res = await next;
      if (this.closed) return null;
      if (res.error) throw res.error instanceof Error ? res.error : new Error('USB transfer failed');
      this.queueRead();
      if (res.status === 'stall') {
        await this.device.clearHalt?.('in', this.inEp).catch(() => {});
        continue;
      }
      if (res.data?.byteLength) {
        return new Uint8Array(res.data.buffer, res.data.byteOffset, res.data.byteLength).slice();
      }
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    activeUsbTransports.delete(this.device);
    try {
      await this.device.releaseInterface?.(this.iface).catch(() => {});
      await this.device.close();
    } catch {
      // Ignore close failures
    }
  }
}

/**
 * Clean-room, MIT-licensed Operator protocol client.
 * Never auto-retries state-changing/destructive commands.
 */
export class CleanRoomOperator {
  private readonly transport: ByteTransport;
  private readonly stream: ByteStream;
  private readonly maxReadSliceBytes: number;
  private requestId = 0;
  private stale = true;
  private chain: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(transport: ByteTransport, options: { maxReadSliceBytes?: number } = {}) {
    this.transport = transport;
    this.stream = new ByteStream(transport);
    this.maxReadSliceBytes = options.maxReadSliceBytes ?? 0;
  }

  static async requestUsbDevice(): Promise<CleanRoomOperator> {
    const usb = (navigator as Navigator & { usb?: UsbApiLike }).usb;
    if (!usb) {
      throw new ProtocolError('WebUSB is unavailable (use Chrome, Edge, Brave, or the Desktop app).', {
        code: 'unavailable',
      });
    }
    const filters = USB_PRODUCT_IDS.map((productId) => ({ vendorId: USB_VENDOR_ID, productId }));
    const device = await usb.requestDevice({ filters });
    return new CleanRoomOperator(await WebUSBByteTransport.open(device));
  }

  static async openSerialPort(port: SerialPortLike): Promise<CleanRoomOperator> {
    const existing = activeSerialTransports.get(port);
    if (existing) {
      await existing.close().catch(() => {});
    }
    const alreadyOpen = Boolean(port.readable && port.writable);
    if (alreadyOpen && (port.readable?.locked || port.writable?.locked)) {
      await port.close().catch(() => {});
    }
    if (!port.readable || !port.writable) {
      try {
        await port.open({ baudRate: BAUD_RATE, bufferSize: 1 << 20 });
      } catch (openErr) {
        const msg = openErr instanceof Error ? openErr.message : String(openErr);
        if (/already open/i.test(msg) && port.readable && port.writable && !port.readable.locked && !port.writable.locked) {
          // Safe to attach to the already-open unlocked port in this tab
        } else if (/failed to open serial port/i.test(msg)) {
          throw new ProtocolError(
            'Failed to open serial port — make sure OpenOperator Desktop, Epilogue Playback, and other browser tabs using the GB Operator are closed.',
            { code: 'io', cause: openErr }
          );
        } else {
          throw openErr;
        }
      }
    }
    await port.setSignals?.({ dataTerminalReady: true, requestToSend: true }).catch(() => {});
    return new CleanRoomOperator(new WebSerialByteTransport(port), {
      maxReadSliceBytes: WEB_SERIAL_MAX_SLICE_BYTES,
    });
  }

  static async requestPort(): Promise<CleanRoomOperator> {
    const serial = (navigator as Navigator & { serial?: SerialApiLike }).serial;
    if (!serial) {
      throw new ProtocolError('Web Serial is unavailable (use Chrome, Edge, Brave, or the Desktop app).', {
        code: 'unavailable',
      });
    }
    const filters = USB_PRODUCT_IDS.map((usbProductId) => ({
      usbVendorId: USB_VENDOR_ID,
      usbProductId,
    }));
    const port = await serial.requestPort({ filters });
    return CleanRoomOperator.openSerialPort(port);
  }

  async abort(): Promise<void> {
    const pkt = new Uint8Array(CMD_SIZE);
    for (let i = 0; i < ABORT_SIG.length; i++) {
      pkt[i] = ABORT_SIG[i];
      pkt[8 + i] = ABORT_SIG[i] ^ 0xff;
    }
    await this.transport.write(pkt);
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => {});
    return run;
  }

  private async readExact(count: number, timeoutMs: number): Promise<Uint8Array> {
    try {
      return await this.stream.readExact(count, timeoutMs);
    } catch (err) {
      if (err instanceof ProtocolError) {
        if (err.code === 'timeout') {
          this.stale = true;
        }
        if (err.lost) {
          this.stale = true;
          await this.abort().catch(() => {});
        }
      }
      throw err;
    }
  }

  private async transact(
    opts: {
      op: number;
      saveChip?: number;
      romSize?: number;
      saveSize?: number;
      data?: ArrayLike<number> | null;
      raw?: Uint8Array;
      expect?: number;
      upload?: Uint8Array;
      doneTimeoutMs?: number;
      skipWaitMs?: number;
      onProgress?: ProgressCallback;
    },
    retried = false
  ): Promise<{ data: Uint8Array; got: number }> {
    if (this.closed) {
      throw new ProtocolError('Connection closed', { code: 'io', op: opts.op });
    }
    // Never 0: older firmware answers with request id 0
    const reqId = (this.requestId = (this.requestId % 255) + 1);
    await this.stream.drain(this.stale ? STALE_QUIET_MS : 0);
    this.stale = false;

    const cmd = opts.raw
      ? (() => {
          const p = new Uint8Array(CMD_SIZE);
          p.set(opts.raw.subarray(0, 60));
          p[0] = opts.op;
          p[0x3b] = reqId;
          return sealCommand(p);
        })()
      : buildCommand(opts.op, {
          saveChip: opts.saveChip,
          romSize: opts.romSize,
          saveSize: opts.saveSize,
          data: opts.data,
          requestId: reqId,
        });

    await this.transport.write(cmd);

    // Wait for READY packet
    const ready = await this.readExact(PKT_SIZE, 3000);
    if (!isReplyHeader(ready, REPLY_READY, opts.op)) {
      await this.abort().catch(() => {});
      await this.stream.drain(STALE_QUIET_MS);
      if (!retried && READ_ONLY_OPS.has(opts.op)) {
        return this.transact(opts, true);
      }
      this.stale = true;
      throw new ProtocolError(
        READ_ONLY_OPS.has(opts.op)
          ? `${opName(opts.op)}: unexpected reply header [${hexPreview(ready)}]`
          : `${opName(opts.op)}: unexpected reply header [${hexPreview(ready)}]; command was not re-sent (verify device state before retrying)`,
        {
          code: 'protocol',
          op: opts.op,
        }
      );
    }

    let done: Uint8Array | null = null;

    // Upload payload if requested (e.g., SAVE_WRITE, RTC_WRITE)
    if (opts.upload) {
      const ack = await this.readExact(PKT_SIZE, DEFAULT_TIMEOUT_MS);
      if (isReplyHeader(ack, REPLY_DONE, opts.op)) {
        done = ack;
      } else if (!isReplyHeader(ack, REPLY_PROCEED, opts.op)) {
        this.stale = true;
        throw new ProtocolError(
          `${opName(opts.op)}: expected PROCEED ack, got [${hexPreview(ack)}]`,
          {
            code: 'protocol',
            op: opts.op,
          }
        );
      } else {
        const chunk = new Uint8Array(CMD_SIZE);
        const total = opts.upload.byteLength;
        for (let sent = 0; sent < total; sent += CMD_SIZE) {
          chunk.fill(0xff);
          chunk.set(opts.upload.subarray(sent, sent + CMD_SIZE));
          await this.transport.write(chunk.slice());
          opts.onProgress?.(Math.min(sent + CMD_SIZE, total), total);
        }
      }
    }

    // Read response packets until expect bytes collected or DONE arrives
    const expect = opts.expect ?? 0;
    const out = expect ? new Uint8Array(expect) : new Uint8Array(0);
    let got = 0;
    const dataWait =
      opts.doneTimeoutMs && expect <= PKT_SIZE
        ? opts.doneTimeoutMs
        : DEFAULT_TIMEOUT_MS + (opts.skipWaitMs ?? 0);
    while (!done && got < expect) {
      const pkt = await this.readExact(PKT_SIZE, dataWait);
      if (isDonePacket(pkt, opts.op)) {
        done = pkt;
        break;
      }
      if (isUnstablePacket(pkt)) continue;
      const copy = Math.min(PKT_SIZE, expect - got);
      out.set(pkt.subarray(0, copy), got);
      got += copy;
      opts.onProgress?.(got, expect);
    }

    // Wait for trailing DONE packet (error packets are 64 bytes)
    let deviceError = 0;
    if (!done) {
      const doneWait = opts.doneTimeoutMs ?? DEFAULT_TIMEOUT_MS;
      for (;;) {
        const head = await this.readExact(CMD_SIZE, doneWait);
        if (head[0] === ERROR_SIG[0] && head[1] === ERROR_SIG[1]) {
          deviceError = head[2];
          continue;
        }
        const rest = await this.readExact(PKT_SIZE - CMD_SIZE, DEFAULT_TIMEOUT_MS);
        const pkt = new Uint8Array(PKT_SIZE);
        pkt.set(head);
        pkt.set(rest, CMD_SIZE);
        if (isReplyHeader(pkt, REPLY_DONE, opts.op)) {
          done = pkt;
          break;
        }
      }
    }

    const reported = done[5];
    let status = reported;
    if (done[6] !== reqId) {
      if (reported === 0 && done[6] === 0) status = Status.UNKNOWN_COMMAND;
      else if (reported !== Status.UNKNOWN_COMMAND) {
        this.stale = true;
        throw new ProtocolError(`${opName(opts.op)}: request id mismatch (got ${done[6]}, expected ${reqId})`, {
          code: 'protocol',
          op: opts.op,
        });
      }
    }
    if (status !== Status.OK) {
      throw new ProtocolError(`${opName(opts.op)}: ${statusText(status)}`, {
        status: status as Status,
        op: opts.op,
      });
    }
    if (deviceError) {
      throw new ProtocolError(`${opName(opts.op)}: device error 0x${deviceError.toString(16).padStart(2, '0')}`, {
        code: 'device',
        op: opts.op,
      });
    }
    return { data: out, got };
  }

  private run<T extends { op: number }>(opts: T & Parameters<CleanRoomOperator['transact']>[0]) {
    return this.enqueue(async () => {
      try {
        return await this.transact(opts);
      } catch (err) {
        // Strictly never auto-retry state-changing commands
        if (!READ_ONLY_OPS.has(opts.op)) throw err;
        throw err;
      }
    });
  }

  async ping(challenge = 0x5a): Promise<void> {
    const { got, data } = await this.run({ op: Op.PING, data: [challenge], expect: 1 });
    if (!got) {
      throw new ProtocolError('PING: firmware does not support protocol v1 (update to 10.1.0+)', {
        status: Status.UNKNOWN_COMMAND,
        op: Op.PING,
      });
    }
    if (data[0] !== (~challenge & 0xff)) {
      throw new ProtocolError('PING: invalid device response', { code: 'protocol', op: Op.PING });
    }
  }

  async info(): Promise<DeviceInfo> {
    const { data, got } = await this.run({ op: Op.GET_INFO, expect: PKT_SIZE });
    if (got < 0x24 || String.fromCharCode(...data.subarray(0, 4)) !== 'OPSD') {
      throw new ProtocolError('GET_INFO: firmware does not support protocol v1 (update to 10.1.0+)', {
        status: Status.UNKNOWN_COMMAND,
        op: Op.GET_INFO,
      });
    }
    const serialRaw = data.subarray(0x12, 0x22);
    const end = serialRaw.indexOf(0);
    const capabilities = readU32LE(data, 0x0e);
    return {
      protocolVersion: data[0x04] | (data[0x05] << 8),
      deviceId: data[0x06],
      boardRevision: data[0x07],
      appVersion: [data[0x08], data[0x09], data[0x0a]],
      sysVersion: [data[0x0b], data[0x0c], data[0x0d]],
      capabilities,
      serial: String.fromCharCode(...serialRaw.subarray(0, end < 0 ? 16 : end)),
      sessionIdleTimeoutS: data[0x22] | (data[0x23] << 8),
      has: (op: number) => op >= 0xa0 && op <= 0xbf && ((capabilities >>> (op - 0xa0)) & 1) === 1,
    };
  }

  cartStatus(): Promise<Cartridge> {
    return this.enqueue(async () => {
      const { data, got } = await this.transact({ op: Op.CART_STATUS, expect: PKT_SIZE });
      if (got !== PKT_SIZE) throw new ProtocolError('CART_STATUS: short signature', { code: 'protocol' });
      return parseSignature(data);
    });
  }

  sessionBegin(): Promise<Cartridge> {
    return this.enqueue(async () => {
      await this.transact({ op: Op.SESSION_BEGIN });
      try {
        const { data, got } = await this.transact({
          op: Op.CART_STATUS,
          data: [0x01],
          expect: PKT_SIZE,
        });
        if (got !== PKT_SIZE) throw new ProtocolError('SESSION_BEGIN: short signature', { code: 'protocol' });
        return parseSignature(data);
      } catch (err) {
        await this.transact({ op: Op.SESSION_END }).catch(() => {});
        throw err;
      }
    });
  }

  async sessionEnd(): Promise<void> {
    await this.run({ op: Op.SESSION_END });
  }

  private async range(
    op: number,
    cart: Cartridge,
    offset: number,
    length: number,
    crc: boolean,
    onProgress?: ProgressCallback
  ) {
    if (offset < 0 || offset % ALIGN || length % ALIGN || length <= 0) {
      throw new ProtocolError(`offset and length must be positive multiples of ${ALIGN}`, {
        code: 'argument',
        op,
      });
    }
    const args = new Uint8Array(8);
    writeU32LE(args, 0, offset);
    writeU32LE(args, 4, length);

    const execRange = async () =>
      this.run({
        op,
        saveChip: cart.saveChip,
        romSize: cart.romSize,
        saveSize: cart.saveSize,
        data: args,
        expect: crc ? 4 : length,
        ...(crc ? { doneTimeoutMs: CRC_BASE_MS + Math.ceil((offset + length) / 1024) * CRC_MS_PER_KIB } : {}),
        skipWaitMs: Math.ceil(offset / 1024) * CRC_MS_PER_KIB,
        onProgress,
      });

    let res: { data: Uint8Array; got: number };
    if (this.maxReadSliceBytes > 0 && READ_ONLY_OPS.has(op)) {
      let attempt = 0;
      for (;;) {
        try {
          res = await execRange();
          break;
        } catch (err) {
          attempt++;
          const retryable =
            err instanceof ProtocolError && (err.code === 'timeout' || err.code === 'protocol' || err.lost);
          if (!retryable || attempt > 2) throw err;
          await this.enqueue(async () => {
            await this.abort().catch(() => {});
            await this.stream.drain(STALE_QUIET_MS);
            this.stale = false;
          });
        }
      }
    } else {
      res = await execRange();
    }

    const { data, got } = res;
    if (got < (crc ? 4 : length)) {
      throw new ProtocolError(`${opName(op)}: short stream`, { code: 'protocol', op });
    }
    return crc ? readU32LE(data, 0) : data;
  }

  private async slicedRangeRead(
    op: number,
    cart: Cartridge,
    offset: number,
    length: number,
    onProgress?: ProgressCallback
  ): Promise<Uint8Array> {
    if (this.maxReadSliceBytes <= 0 || length <= this.maxReadSliceBytes) {
      return (await this.range(op, cart, offset, length, false, onProgress)) as Uint8Array;
    }
    const out = new Uint8Array(length);
    for (let done = 0; done < length; done += this.maxReadSliceBytes) {
      const sliceLen = Math.min(this.maxReadSliceBytes, length - done);
      const chunk = (await this.range(op, cart, offset + done, sliceLen, false)) as Uint8Array;
      out.set(chunk, done);
      onProgress?.(done + sliceLen, length);
    }
    return out;
  }

  async readRom(
    cart: Cartridge,
    options: { offset?: number; length?: number; onProgress?: ProgressCallback } = {}
  ): Promise<Uint8Array> {
    const offset = options.offset ?? 0;
    const length = options.length ?? cart.romSize - offset;
    return this.slicedRangeRead(Op.ROM_READ, cart, offset, length, options.onProgress);
  }

  async romCrc32(cart: Cartridge, options: { offset?: number; length?: number } = {}): Promise<number> {
    const offset = options.offset ?? 0;
    const length = options.length ?? cart.romSize - offset;
    return (await this.range(Op.ROM_CRC32, cart, offset, length, true)) as number;
  }

  async readSave(
    cart: Cartridge,
    options: { offset?: number; length?: number; onProgress?: ProgressCallback } = {}
  ): Promise<Uint8Array> {
    const offset = options.offset ?? 0;
    if (options.length !== undefined) {
      return this.slicedRangeRead(Op.SAVE_READ, cart, offset, options.length, options.onProgress);
    }
    const size = cart.saveSize;
    const aligned = Math.ceil(size / ALIGN) * ALIGN;
    const data = await this.slicedRangeRead(Op.SAVE_READ, cart, offset, aligned - offset, options.onProgress);
    return data.subarray(0, Math.max(0, size - offset));
  }

  async saveCrc32(cart: Cartridge, options: { offset?: number; length?: number } = {}): Promise<number> {
    const offset = options.offset ?? 0;
    if (options.length === undefined && cart.saveSize % ALIGN !== 0) {
      return crc32(await this.readSave(cart, { offset }));
    }
    const length = options.length ?? cart.saveSize - offset;
    return (await this.range(Op.SAVE_CRC32, cart, offset, length, true)) as number;
  }

  async writeSave(
    cart: Cartridge,
    data: Uint8Array,
    options: { onProgress?: ProgressCallback } = {}
  ): Promise<void> {
    await this.run({
      op: Op.SAVE_WRITE,
      saveChip: cart.saveChip,
      romSize: cart.romSize,
      saveSize: data.byteLength,
      upload: data,
      doneTimeoutMs: 120000,
      onProgress: options.onProgress,
    });
  }

  async readRtc(cart?: Cartridge): Promise<Uint8Array> {
    const { data } = await this.run({ op: Op.RTC_READ, saveChip: cart?.saveChip ?? 0, expect: PKT_SIZE });
    return data.slice(0, RTC_SIZE);
  }

  async writeRtc(cart: Cartridge | undefined, raw: Uint8Array): Promise<void> {
    const upload = new Uint8Array(RTC_SIZE);
    upload.set(raw.subarray(0, RTC_SIZE));
    await this.run({ op: Op.RTC_WRITE, saveChip: cart?.saveChip ?? 0, upload, doneTimeoutMs: 10000 });
  }

  async setLed(
    led: {
      primary: readonly [number, number, number];
      secondary?: readonly [number, number, number];
      colorEffect?: number;
      colorDuty?: number;
      lightEffect?: number;
      lightDuty?: number;
      offset?: number;
      periodMs?: number;
    }
  ): Promise<void> {
    const b = new Uint8Array(32);
    b[0] = Op.LED_SET;
    [led.primary, led.secondary ?? led.primary].forEach((color, c) => {
      const lin = color.map((v) => Math.pow(v / 255, 2.2));
      const fields = [...lin, Math.pow(lin[0] + lin[1] + lin[2], 1 / 2.2)];
      fields.forEach((v, i) => {
        const fx = Math.trunc(v * 65536);
        const o = 0x01 + c * 12 + i * 3;
        b[o] = fx & 0xff;
        b[o + 1] = (fx >> 8) & 0xff;
        b[o + 2] = (fx >> 16) & 0xff;
      });
    });
    b[0x19] = led.colorEffect ?? 0x10;
    b[0x1a] = led.colorDuty ?? 0;
    b[0x1b] = led.lightEffect ?? 0x10;
    b[0x1c] = led.lightDuty ?? 100;
    b[0x1d] = led.offset ?? 0;
    const period = led.periodMs ?? 1000;
    b[0x1e] = period & 0xff;
    b[0x1f] = (period >> 8) & 0xff;
    await this.run({ op: Op.LED_SET, data: b });
  }

  async releaseLed(): Promise<void> {
    await this.run({ op: Op.LED_RELEASE });
  }

  async cameraStart(): Promise<void> {
    await this.run({ op: Op.CAMERA_START });
  }

  async cameraCapture(settings: Partial<CameraSettings> = {}): Promise<Uint8Array> {
    const s = { ...cameraDefaults(), ...settings };
    const body = new Uint8Array(60);
    body[1] = s.exposure & 0xff;
    body[2] = (s.exposure >> 8) & 0xff;
    body[3] = s.gain;
    body[4] = s.verticalEdge ? 1 : 0;
    body[5] = s.edgeOperation;
    body[6] = s.edgeRatio;
    body[7] = s.invert ? 1 : 0;
    body[8] = s.vref;
    body[9] = s.zeroCalibration ? 1 : 0;
    body[10] = s.outputRefVoltage;
    body.set(s.matrix.subarray(0, 48), 11);
    const { data } = await this.run({ op: Op.CAMERA_CAPTURE, raw: body, expect: CAMERA_FRAME_SIZE });
    return data;
  }

  async cameraStop(): Promise<void> {
    await this.run({ op: Op.CAMERA_STOP });
  }

  async readSensor(): Promise<SensorReading> {
    const { data } = await this.run({ op: Op.SENSOR_READ, expect: PKT_SIZE });
    return {
      kind: data[0],
      x: data[2] | (data[3] << 8),
      y: data[4] | (data[5] << 8),
      z: data[6] | (data[7] << 8),
    };
  }

  async setRumble(on: boolean): Promise<void> {
    await this.run({ op: Op.RUMBLE_SET, data: [on ? 1 : 0] });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.transport.close?.();
  }
}
