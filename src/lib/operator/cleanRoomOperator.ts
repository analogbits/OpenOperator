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
  read(maxBytes: number, timeoutMs: number): Promise<Uint8Array>;
  close?(): Promise<void>;
}

interface UsbEndpointLike {
  direction: 'in' | 'out';
  type: string;
  endpointNumber: number;
}

interface UsbAlternateLike {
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
  transferOut(ep: number, data: BufferSource): Promise<unknown>;
  transferIn(ep: number, length: number): Promise<{ data?: DataView }>;
  close(): Promise<void>;
}

interface UsbApiLike {
  requestDevice(opts: { filters: Array<{ vendorId: number; productId: number }> }): Promise<UsbDeviceLike>;
}

interface SerialPortLike {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open(opts: { baudRate: number; bufferSize: number }): Promise<void>;
  close(): Promise<void>;
}

interface SerialApiLike {
  requestPort(opts: { filters: Array<{ usbVendorId: number; usbProductId: number }> }): Promise<SerialPortLike>;
}

const UNSTABLE_SIG = [0x55, 0xde, 0xc0, 0xde, 0xdb, 0xa1, 0x1a, 0xd5];
const REPLY_READY = 0x00;
const REPLY_DONE = 0x01;
const REPLY_PROCEED = 0x02;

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

class BufferedReader {
  private readonly transport: ByteTransport;
  private queue: Uint8Array[] = [];
  private buffered = 0;

  constructor(transport: ByteTransport) {
    this.transport = transport;
  }

  async drain(quietMs: number): Promise<void> {
    this.queue = [];
    this.buffered = 0;
    const deadline = Date.now() + quietMs;
    while (Date.now() < deadline) {
      const remaining = Math.max(10, deadline - Date.now());
      try {
        const chunk = await this.transport.read(PKT_SIZE, remaining);
        if (chunk.length === 0) break;
      } catch {
        break;
      }
    }
  }

  async readExact(count: number, timeoutMs: number): Promise<Uint8Array> {
    const deadline = Date.now() + timeoutMs;
    while (this.buffered < count) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new ProtocolError(`Timed out waiting for ${count} bytes`, { code: 'timeout' });
      }
      const chunk = await this.transport.read(count - this.buffered, remaining);
      if (chunk.length > 0) {
        this.queue.push(chunk);
        this.buffered += chunk.length;
      }
    }

    const out = new Uint8Array(count);
    let written = 0;
    while (written < count) {
      const head = this.queue[0];
      const need = count - written;
      if (head.length <= need) {
        out.set(head, written);
        written += head.length;
        this.queue.shift();
      } else {
        out.set(head.subarray(0, need), written);
        this.queue[0] = head.subarray(need);
        written += need;
      }
    }
    this.buffered -= count;
    return out;
  }
}

class WebSerialByteTransport implements ByteTransport {
  private readonly port: {
    readable: ReadableStream<Uint8Array> | null;
    writable: WritableStream<Uint8Array> | null;
    close(): Promise<void>;
  };
  private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
  private readonly writer: WritableStreamDefaultWriter<Uint8Array>;
  private leftover = new Uint8Array(0);

  constructor(port: {
    readable: ReadableStream<Uint8Array> | null;
    writable: WritableStream<Uint8Array> | null;
    close(): Promise<void>;
  }) {
    if (!port.readable || !port.writable) {
      throw new ProtocolError('Serial port streams unavailable', { code: 'io' });
    }
    this.port = port;
    this.reader = port.readable.getReader();
    this.writer = port.writable.getWriter();
  }

  async write(data: Uint8Array): Promise<void> {
    await this.writer.write(data);
  }

  async read(maxBytes: number, timeoutMs: number): Promise<Uint8Array> {
    if (this.leftover.length > 0) {
      const take = Math.min(maxBytes, this.leftover.length);
      const out = this.leftover.slice(0, take);
      this.leftover = this.leftover.slice(take);
      return out;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const res = await Promise.race([
        this.reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new ProtocolError('Serial read timeout', { code: 'timeout' })),
            timeoutMs
          );
        }),
      ]);
      if (res.done || !res.value) return new Uint8Array(0);
      if (res.value.length > maxBytes) {
        this.leftover = res.value.slice(maxBytes);
        return res.value.slice(0, maxBytes);
      }
      return res.value;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async close(): Promise<void> {
    try {
      this.reader.releaseLock();
      this.writer.releaseLock();
      await this.port.close();
    } catch {
      // Ignore close failures
    }
  }
}

class WebUSBByteTransport implements ByteTransport {
  private readonly device: UsbDeviceLike;
  private readonly inEp: number;
  private readonly outEp: number;
  private leftover = new Uint8Array(0);

  private constructor(device: UsbDeviceLike, inEp: number, outEp: number) {
    this.device = device;
    this.inEp = inEp;
    this.outEp = outEp;
  }

  static async open(device: UsbDeviceLike): Promise<WebUSBByteTransport> {
    await device.open();
    if (!device.configuration) await device.selectConfiguration(1);
    const iface = device.configuration?.interfaces.find((i) =>
      i.alternates.some(
        (a) =>
          a.endpoints.some((e) => e.direction === 'in' && e.type === 'bulk') &&
          a.endpoints.some((e) => e.direction === 'out' && e.type === 'bulk')
      )
    );
    if (!iface) {
      throw new ProtocolError('No bulk USB interface found on device', { code: 'no_device' });
    }
    const alt = iface.alternates.find(
      (a) =>
        a.endpoints.some((e) => e.direction === 'in' && e.type === 'bulk') &&
        a.endpoints.some((e) => e.direction === 'out' && e.type === 'bulk')
    )!;
    await device.claimInterface(iface.interfaceNumber);
    const inEp = alt.endpoints.find((e) => e.direction === 'in' && e.type === 'bulk')!.endpointNumber;
    const outEp = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk')!.endpointNumber;
    return new WebUSBByteTransport(device, inEp, outEp);
  }

  async write(data: Uint8Array): Promise<void> {
    await this.device.transferOut(this.outEp, data as BufferSource);
  }

  async read(maxBytes: number, timeoutMs: number): Promise<Uint8Array> {
    if (this.leftover.length > 0) {
      const take = Math.min(maxBytes, this.leftover.length);
      const out = this.leftover.slice(0, take);
      this.leftover = this.leftover.slice(take);
      return out;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const res = await Promise.race([
        this.device.transferIn(this.inEp, Math.max(PKT_SIZE, maxBytes)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new ProtocolError('WebUSB read timeout', { code: 'timeout' })),
            timeoutMs
          );
        }),
      ]);
      const data = res.data
        ? new Uint8Array(res.data.buffer, res.data.byteOffset, res.data.byteLength)
        : new Uint8Array(0);
      if (data.length > maxBytes) {
        this.leftover = data.slice(maxBytes);
        return data.slice(0, maxBytes);
      }
      return data.slice();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async close(): Promise<void> {
    try {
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
  private readonly reader: BufferedReader;
  private requestId = 0;
  private stale = true;
  private chain: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(transport: ByteTransport) {
    this.transport = transport;
    this.reader = new BufferedReader(transport);
  }

  static async requestUsbDevice(): Promise<CleanRoomOperator> {
    const usb = (navigator as Navigator & { usb?: UsbApiLike }).usb;
    if (!usb) {
      throw new ProtocolError('WebUSB is unavailable (use Chromium or Desktop app).', {
        code: 'unavailable',
      });
    }
    const filters = USB_PRODUCT_IDS.map((productId) => ({ vendorId: USB_VENDOR_ID, productId }));
    const device = await usb.requestDevice({ filters });
    return new CleanRoomOperator(await WebUSBByteTransport.open(device));
  }

  static async requestPort(): Promise<CleanRoomOperator> {
    const serial = (navigator as Navigator & { serial?: SerialApiLike }).serial;
    if (!serial) {
      throw new ProtocolError('Web Serial is unavailable (use Chromium or Desktop app).', {
        code: 'unavailable',
      });
    }
    const filters = USB_PRODUCT_IDS.map((usbProductId) => ({
      usbVendorId: USB_VENDOR_ID,
      usbProductId,
    }));
    const port = await serial.requestPort({ filters });
    await port.open({ baudRate: BAUD_RATE, bufferSize: 1 << 20 });
    return new CleanRoomOperator(new WebSerialByteTransport(port));
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => {});
    return run;
  }

  private async transact(opts: {
    op: number;
    saveChip?: number;
    romSize?: number;
    saveSize?: number;
    data?: ArrayLike<number> | null;
    raw?: Uint8Array;
    expect?: number;
    upload?: Uint8Array;
    doneTimeoutMs?: number;
    onProgress?: ProgressCallback;
  }): Promise<{ data: Uint8Array; got: number }> {
    const reqId = (this.requestId = (this.requestId + 1) & 0xff);
    if (this.stale) {
      await this.reader.drain(200);
      this.stale = false;
    }

    const cmd = opts.raw
      ? (() => {
          const p = new Uint8Array(CMD_SIZE);
          p[0] = opts.op;
          p.set(opts.raw.subarray(0, 0x3b - 1), 1);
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
    const ready = await this.reader.readExact(PKT_SIZE, 3000);
    if (ready[0] === 0x55 && ready[1] === 0xaa) {
      const status = (ready[2] as Status) ?? Status.CART_ERROR;
      throw new ProtocolError(`${opName(opts.op)}: ${statusText(status)}`, { status, op: opts.op });
    }
    if (!isReplyHeader(ready, REPLY_READY, opts.op)) {
      this.stale = true;
      throw new ProtocolError(`${opName(opts.op)}: unexpected reply header`, {
        code: 'protocol',
        op: opts.op,
      });
    }
    if (ready[5] !== Status.OK) {
      throw new ProtocolError(`${opName(opts.op)}: ${statusText(ready[5])}`, {
        status: ready[5] as Status,
        op: opts.op,
      });
    }

    // Upload payload if requested (e.g., SAVE_WRITE, RTC_WRITE)
    if (opts.upload) {
      const total = opts.upload.byteLength;
      let sent = 0;
      while (sent < total) {
        const end = Math.min(sent + PKT_SIZE, total);
        const chunk = new Uint8Array(PKT_SIZE);
        chunk.set(opts.upload.subarray(sent, end));
        await this.transport.write(chunk);
        sent = end;
        opts.onProgress?.(sent, total);

        if (sent < total && sent % (PKT_SIZE * 16) === 0) {
          const ack = await this.reader.readExact(PKT_SIZE, 10000);
          if (!isReplyHeader(ack, REPLY_PROCEED, opts.op)) {
            this.stale = true;
            throw new ProtocolError(`${opName(opts.op)}: expected PROCEED ack`, {
              code: 'protocol',
              op: opts.op,
            });
          }
        }
      }
    }

    // Read response packets until DONE
    const out = opts.expect ? new Uint8Array(opts.expect) : new Uint8Array(0);
    let got = 0;
    const timeoutMs = opts.doneTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    while (true) {
      const pkt = await this.reader.readExact(PKT_SIZE, timeoutMs);
      if (isDonePacket(pkt, opts.op)) {
        if (pkt[5] !== Status.OK) {
          throw new ProtocolError(`${opName(opts.op)}: ${statusText(pkt[5])}`, {
            status: pkt[5] as Status,
            op: opts.op,
          });
        }
        return { data: out, got };
      }
      if (isUnstablePacket(pkt)) {
        throw new ProtocolError(`${opName(opts.op)}: cartridge connection unstable`, {
          status: Status.CART_UNSTABLE,
          op: opts.op,
        });
      }
      if (opts.expect && got < opts.expect) {
        const copy = Math.min(PKT_SIZE, opts.expect - got);
        out.set(pkt.subarray(0, copy), got);
        got += copy;
        opts.onProgress?.(got, opts.expect);
      }
    }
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
    if (!got || data[0] !== (~challenge & 0xff)) {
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

  private async range(op: number, cart: Cartridge, offset: number, length: number, crc: boolean) {
    if (offset % ALIGN || length % ALIGN || length <= 0) {
      throw new ProtocolError(`offset and length must be positive multiples of ${ALIGN}`, {
        code: 'argument',
        op,
      });
    }
    const args = new Uint8Array(8);
    writeU32LE(args, 0, offset);
    writeU32LE(args, 4, length);
    const { data, got } = await this.run({
      op,
      saveChip: cart.saveChip,
      romSize: cart.romSize,
      saveSize: cart.saveSize,
      data: args,
      expect: crc ? 4 : length,
      doneTimeoutMs: crc ? 5000 + Math.ceil((offset + length) / 1024) * 10 : DEFAULT_TIMEOUT_MS,
    });
    if (got < (crc ? 4 : length)) {
      throw new ProtocolError(`${opName(op)}: short stream`, { code: 'protocol', op });
    }
    return crc ? readU32LE(data, 0) : data;
  }

  async readRom(cart: Cartridge, options: { offset?: number; length?: number } = {}): Promise<Uint8Array> {
    const offset = options.offset ?? 0;
    const length = options.length ?? cart.romSize - offset;
    return (await this.range(Op.ROM_READ, cart, offset, length, false)) as Uint8Array;
  }

  async romCrc32(cart: Cartridge, options: { offset?: number; length?: number } = {}): Promise<number> {
    const offset = options.offset ?? 0;
    const length = options.length ?? cart.romSize - offset;
    return (await this.range(Op.ROM_CRC32, cart, offset, length, true)) as number;
  }

  async readSave(cart: Cartridge): Promise<Uint8Array> {
    const size = cart.saveSize;
    const aligned = Math.ceil(size / ALIGN) * ALIGN;
    const data = (await this.range(Op.SAVE_READ, cart, 0, aligned, false)) as Uint8Array;
    return data.subarray(0, size);
  }

  async saveCrc32(cart: Cartridge): Promise<number> {
    if (cart.saveSize % ALIGN !== 0) {
      return crc32(await this.readSave(cart));
    }
    return (await this.range(Op.SAVE_CRC32, cart, 0, cart.saveSize, true)) as number;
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
