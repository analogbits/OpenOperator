import fs from 'node:fs';
import path from 'node:path';
import tty from 'node:tty';
import { CleanRoomOperator } from './cleanRoomOperator.ts';
import type { ByteTransport } from './cleanRoomOperator.ts';
import {
  PROTOCOL_VERSION,
  ProtocolError,
  Status,
  USB_PRODUCT_IDS,
  USB_VENDOR_ID,
} from './protocol.ts';

export { PROTOCOL_VERSION, CleanRoomOperator };

function isPosix(): boolean {
  return process.platform === 'darwin' || process.platform === 'linux';
}

class PosixTtyByteTransport implements ByteTransport {
  private readonly input: tty.ReadStream;
  private readonly output: tty.WriteStream;
  private readonly queue: Uint8Array[] = [];
  private readonly waiters: Array<(chunk: Uint8Array | null) => void> = [];
  private ended = false;
  private closed = false;

  constructor(devicePath: string) {
    if (!isPosix()) {
      throw new ProtocolError(
        `the tty backend supports macOS and Linux, not ${process.platform}: falling back to Web Serial`,
        { code: 'unavailable' }
      );
    }
    let fd: number;
    try {
      fd = fs.openSync(
        devicePath,
        fs.constants.O_RDWR | fs.constants.O_NOCTTY | fs.constants.O_NONBLOCK
      );
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      throw new ProtocolError(`Cannot open ${devicePath}: ${(err as Error).message}`, {
        code: code === 'ENOENT' ? 'no_device' : 'io',
        cause: err,
      });
    }
    if (!tty.isatty(fd)) {
      fs.closeSync(fd);
      throw new ProtocolError(`${devicePath} is not a serial TTY`, { code: 'io' });
    }
    this.input = new tty.ReadStream(fd);
    this.input.setRawMode(true);
    this.output = new tty.WriteStream(fd);
    this.input.on('data', (chunk: Buffer) => {
      const bytes = new Uint8Array(chunk);
      const waiter = this.waiters.shift();
      if (waiter) waiter(bytes);
      else this.queue.push(bytes);
    });
    const finish = () => {
      this.ended = true;
      for (const waiter of this.waiters.splice(0)) waiter(null);
    };
    this.input.on('end', finish);
    this.input.on('error', finish);
    this.output.on('error', finish);
  }

  read(): Promise<Uint8Array | null> {
    const next = this.queue.shift();
    if (next) return Promise.resolve(next);
    if (this.ended) return Promise.resolve(null);
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  write(data: Uint8Array): Promise<void> {
    if (this.ended) {
      return Promise.reject(new ProtocolError('serial port closed', { code: 'io' }));
    }
    return new Promise((resolve, reject) => {
      this.output.write(data, (err) => {
        if (err) {
          reject(new ProtocolError(`Write failed: ${err.message}`, { code: 'io', cause: err }));
        } else {
          resolve();
        }
      });
    });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.ended = true;
    for (const waiter of this.waiters.splice(0)) waiter(null);
    this.input.destroy();
    this.output.destroy();
  }
}

function readSysfsHex(filePath: string): number | null {
  try {
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    const parsed = parseInt(raw, 16);
    return Number.isNaN(parsed) ? null : parsed;
  } catch {
    return null;
  }
}

function linuxMatchesOperator(ttyName: string): boolean {
  const usbDir = path.join('/sys/class/tty', ttyName, 'device', '..');
  const vid = readSysfsHex(path.join(usbDir, 'idVendor'));
  const pid = readSysfsHex(path.join(usbDir, 'idProduct'));
  if (vid === null || pid === null) return true;
  return vid === USB_VENDOR_ID && USB_PRODUCT_IDS.includes(pid);
}

export async function listPorts(): Promise<string[]> {
  if (!isPosix()) {
    throw new ProtocolError(
      `the tty backend supports macOS and Linux, not ${process.platform}: falling back to Web Serial`,
      { code: 'unavailable' }
    );
  }
  const entries = fs.readdirSync('/dev');
  if (process.platform === 'darwin') {
    return entries
      .filter((name) => name.startsWith('cu.usbmodem'))
      .sort()
      .map((name) => `/dev/${name}`);
  }
  return entries
    .filter((name) => name.startsWith('ttyACM') && linuxMatchesOperator(name))
    .sort()
    .map((name) => `/dev/${name}`);
}

export async function openNodeSerial(options: { path?: string } | string = {}): Promise<CleanRoomOperator> {
  const devicePath = typeof options === 'string' ? options : options.path;
  if (devicePath) {
    return new CleanRoomOperator(new PosixTtyByteTransport(devicePath));
  }
  const candidates = await listPorts();
  let firmwareTooOldErr: ProtocolError | null = null;
  for (const candidate of candidates) {
    let op: CleanRoomOperator;
    try {
      op = new CleanRoomOperator(new PosixTtyByteTransport(candidate));
    } catch {
      continue;
    }
    try {
      await op.ping();
      return op;
    } catch (err) {
      if (err instanceof ProtocolError && err.status === Status.UNKNOWN_COMMAND) {
        firmwareTooOldErr ??= err;
      }
      await op.close().catch(() => {});
    }
  }
  if (firmwareTooOldErr) throw firmwareTooOldErr;
  throw new ProtocolError('No GB Operator detected on USB serial ports', { code: 'no_device' });
}
