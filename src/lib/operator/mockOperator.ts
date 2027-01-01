import { Device, Op, PROTOCOL_VERSION, Platform, crc32 } from './protocol.ts';
import type { CameraSettings, Cartridge, DeviceInfo, SensorReading } from './protocol.ts';
import type { OperatorLike } from './OpenOperatorClient';

export type MockPreset =
  | 'pokemon-crystal'
  | 'flashcart-rewritable'
  | 'gba-emerald'
  | 'pocket-camera';

function makeCartridge(
  platform: Platform,
  title: string,
  romSize: number,
  saveSize: number,
  saveChipType: number,
  saveChip: number,
  region: number,
  revision = 0
): Cartridge {
  const headerBytes = new Uint8Array(7);
  for (let i = 0; i < Math.min(7, title.length); i++) headerBytes[i] = title.charCodeAt(i);
  return {
    raw: new Uint8Array(512),
    platform,
    typeByte: platform,
    flashcart: false,
    counterfeit: false,
    headerValid: true,
    checksumValid: true,
    romSize,
    saveSize,
    saveChipType,
    saveChip,
    revision,
    region,
    headerBytes,
  };
}

const GB_BOOT_LOGO = [
  0xce, 0xed, 0x66, 0x66, 0xcc, 0x0d, 0x00, 0x0b, 0x03, 0x73, 0x00, 0x83, 0x00, 0x0c, 0x00, 0x0d,
  0x00, 0x08, 0x11, 0x1f, 0x88, 0x89, 0x00, 0x0e, 0xdc, 0xcc, 0x6e, 0xe6, 0xdd, 0xdd, 0xd9, 0x99,
  0xbb, 0xbb, 0x67, 0x63, 0x6e, 0x0e, 0xec, 0xcc, 0xdd, 0xdc, 0x99, 0x9f, 0xbb, 0xb9, 0x33, 0x3e,
];

function buildMockRom(preset: MockPreset, romSize: number): Uint8Array {
  const rom = new Uint8Array(romSize);

  if (preset === 'pokemon-crystal' || preset === 'flashcart-rewritable' || preset === 'pocket-camera') {
    // Entry point at 0x0100: NOP; JP 0x0150
    rom.set([0x00, 0xc3, 0x50, 0x01], 0x0100);
    rom.set(GB_BOOT_LOGO, 0x0104);

    if (preset === 'pokemon-crystal' || preset === 'flashcart-rewritable') {
      const title = preset === 'flashcart-rewritable' ? 'CLEAR_CRYS' : 'PM_CRYSTAL';
      for (let i = 0; i < title.length; i++) rom[0x134 + i] = title.charCodeAt(i);
      const code = 'BYTE';
      for (let i = 0; i < 4; i++) rom[0x13f + i] = code.charCodeAt(i);
      rom[0x143] = 0xc0; // GBC only
      rom[0x144] = 0x30;
      rom[0x145] = 0x31;
      rom[0x147] = 0x10; // MBC3+TIMER+RAM+BATTERY
      rom[0x148] = 0x06; // 2 MiB ROM
      rom[0x149] = 0x03; // 32 KiB SRAM
    } else {
      const title = 'GAMEBOYCAMERA';
      for (let i = 0; i < title.length; i++) rom[0x134 + i] = title.charCodeAt(i);
      rom[0x143] = 0x00; // DMG
      rom[0x147] = 0xfc; // POCKET CAMERA
      rom[0x148] = 0x05; // 1 MiB ROM
      rom[0x149] = 0x04; // 128 KiB SRAM
    }

    // Minimal valid Z80 loop at 0x0150 that paints an LCD test pattern & idles cleanly
    rom.set(
      [
        0xf3, // DI
        0xe0, 0x40, // LDH ($FF40), A (safe LCD state)
        0x3e, 0xe4, // LD A, $E4 (BGP palette)
        0xe0, 0x47, // LDH ($FF47), A
        0x3e, 0x91, // LD A, $91 (LCD on, BG on)
        0xe0, 0x40, // LDH ($FF40), A
        0x76, // HALT
        0x00, // NOP
        0x18, 0xfc, // JR -4
      ],
      0x0150
    );

    // Header complement checksum at 0x014D
    let hdrChk = 0;
    for (let i = 0x0134; i <= 0x014c; i++) {
      hdrChk = (hdrChk - rom[i] - 1) & 0xff;
    }
    rom[0x014d] = hdrChk;

    // 16-bit big-endian global checksum at 0x014E..0x014F
    let globalSum = 0;
    for (let i = 0; i < rom.length; i++) {
      if (i !== 0x014e && i !== 0x014f) globalSum = (globalSum + rom[i]) & 0xffff;
    }
    rom[0x014e] = (globalSum >> 8) & 0xff;
    rom[0x014f] = globalSum & 0xff;
  } else {
    // Valid GBA ARM entry branch (`b .` = 0xEAFFFFFE) + header complement checksum
    rom.set([0xfe, 0xff, 0xff, 0xea], 0x00);
    rom.set(GB_BOOT_LOGO, 0x04);
    const title = 'POKEMON EMER';
    for (let i = 0; i < title.length; i++) rom[0xa0 + i] = title.charCodeAt(i);
    const code = 'BPEE';
    for (let i = 0; i < 4; i++) rom[0xac + i] = code.charCodeAt(i);
    rom[0xb0] = 0x30;
    rom[0xb1] = 0x31;
    rom[0xb2] = 0x96; // Fixed GBA header signature
    let gbaChk = 0;
    for (let i = 0xa0; i <= 0xbc; i++) gbaChk = (gbaChk - rom[i]) & 0xff;
    rom[0xbd] = (gbaChk - 0x19) & 0xff;
  }

  return rom;
}

function buildMockPocketCameraSave(size: number): Uint8Array {
  const sav = new Uint8Array(size);
  // Mark first 3 slots active, rest deleted (0xFF)
  for (let slot = 0; slot < 30; slot++) {
    sav[0x11b2 + slot] = slot < 3 ? slot : 0xff;
  }
  // Draw crisp retro geometric test patterns into the first 3 slots
  for (let slot = 0; slot < 3; slot++) {
    const base = 0x2000 + slot * 0x1000;
    for (let tileY = 0; tileY < 14; tileY++) {
      for (let tileX = 0; tileX < 16; tileX++) {
        const tileBase = base + (tileY * 16 + tileX) * 16;
        for (let row = 0; row < 8; row++) {
          let lo = 0;
          let hi = 0;
          for (let col = 0; col < 8; col++) {
            const x = tileX * 8 + col;
            const y = tileY * 8 + row;
            let shade = 0;
            if (slot === 0) {
              // Checkerboard + frame
              const border = x < 4 || x > 123 || y < 4 || y > 107;
              shade = border ? 3 : ((x >> 3) + (y >> 3)) % 4;
            } else if (slot === 1) {
              // Concentric rings
              const dx = x - 64;
              const dy = y - 56;
              const dist = Math.sqrt(dx * dx + dy * dy);
              shade = Math.floor(dist / 8) % 4;
            } else {
              // Diagonal scan gradient
              shade = Math.floor(((x + y) / 240) * 4) & 3;
            }
            if (shade & 1) lo |= 1 << (7 - col);
            if (shade & 2) hi |= 1 << (7 - col);
          }
          sav[tileBase + row * 2] = lo;
          sav[tileBase + row * 2 + 1] = hi;
        }
      }
    }
  }
  return sav;
}

/**
 * Fully offline simulated GB Operator implementing `OperatorLike` so users can
 * test the inspector, CRC verification, pre-write save backup, Play & Sync, and
 * Pocket Camera export without physical hardware connected.
 */
export class MockOperator implements OperatorLike {
  private readonly cart: Cartridge;
  private readonly rom: Uint8Array;
  private save: Uint8Array;
  private rtc: Uint8Array;
  private inSession = false;
  readonly preset: MockPreset;

  constructor(preset: MockPreset = 'pokemon-crystal') {
    this.preset = preset;
    if (preset === 'pokemon-crystal') {
      this.cart = makeCartridge(Platform.GB, 'PM_CRYS', 2 * 1024 * 1024, 32 * 1024, 0x02, 0x02, 0x01, 0);
      this.rom = buildMockRom(preset, this.cart.romSize);
      this.save = new Uint8Array(this.cart.saveSize);
      for (let i = 0; i < this.save.length; i++) this.save[i] = (i * 7 + 3) & 0xff;
    } else if (preset === 'flashcart-rewritable') {
      const base = makeCartridge(Platform.GB, 'CLEAR_C', 2 * 1024 * 1024, 32 * 1024, 0x02, 0x02, 0x01, 0);
      this.cart = { ...base, typeByte: Platform.GB | 0x01, flashcart: true, checksumValid: false };
      this.rom = buildMockRom(preset, this.cart.romSize);
      this.save = new Uint8Array(this.cart.saveSize);
      for (let i = 0; i < this.save.length; i++) this.save[i] = (i * 11 + 9) & 0xff;
    } else if (preset === 'pocket-camera') {
      this.cart = makeCartridge(Platform.GB, 'GBCAMER', 1 * 1024 * 1024, 128 * 1024, 0x02, 0x02, 0x01, 0);
      this.rom = buildMockRom(preset, this.cart.romSize);
      this.save = buildMockPocketCameraSave(this.cart.saveSize);
    } else {
      this.cart = makeCartridge(Platform.GBA, 'PKMNEME', 16 * 1024 * 1024, 128 * 1024, 0x03, 0x03, 0x45, 0);
      this.rom = buildMockRom(preset, this.cart.romSize);
      this.save = new Uint8Array(this.cart.saveSize);
      for (let i = 0; i < this.save.length; i++) this.save[i] = (i * 13 + 5) & 0xff;
    }

    // Seed simulated RTC with a realistic non-zero timestamp
    this.rtc = new Uint8Array(64);
    const now = new Date();
    if (preset === 'gba-emerald') {
      const bcd = (n: number) => ((Math.floor(n / 10) & 0x0f) << 4) | (n % 10 & 0x0f);
      this.rtc[0] = bcd(now.getFullYear() % 100);
      this.rtc[1] = bcd(now.getMonth() + 1);
      this.rtc[2] = bcd(now.getDate());
      this.rtc[3] = now.getDay() & 0x07;
      this.rtc[4] = bcd(now.getHours());
      this.rtc[5] = bcd(now.getMinutes());
      this.rtc[6] = bcd(now.getSeconds());
    } else {
      const start = new Date(now.getFullYear(), 0, 1);
      const day = Math.floor((now.getTime() - start.getTime()) / 86_400_000);
      this.rtc[0] = now.getSeconds() & 0x3f;
      this.rtc[1] = now.getMinutes() & 0x3f;
      this.rtc[2] = now.getHours() & 0x1f;
      this.rtc[3] = day & 0xff;
      this.rtc[4] = (day >> 8) & 0x01;
    }
  }

  async ping(): Promise<void> {}

  async info(): Promise<DeviceInfo> {
    const supportedOps = [
      Op.PING,
      Op.GET_INFO,
      Op.CART_STATUS,
      Op.SESSION_BEGIN,
      Op.SESSION_END,
      Op.ROM_READ,
      Op.ROM_CRC32,
      Op.SAVE_READ,
      Op.SAVE_WRITE,
      Op.SAVE_CRC32,
      Op.RTC_READ,
      Op.RTC_WRITE,
      Op.CAMERA_START,
      Op.CAMERA_CAPTURE,
      Op.CAMERA_STOP,
      Op.SENSOR_READ,
      Op.RUMBLE_SET,
    ];
    let capabilities = 0;
    for (const op of supportedOps) capabilities |= 1 << (op - 0xa0);
    return {
      protocolVersion: PROTOCOL_VERSION,
      deviceId: Device.GB_OPERATOR,
      boardRevision: 2,
      appVersion: [10, 1, 0],
      sysVersion: [1, 0, 0],
      capabilities,
      serial: 'SIM-GB-OP-0001',
      sessionIdleTimeoutS: 30,
      has: (op: number) => op >= 0xa0 && op <= 0xbf && ((capabilities >>> (op - 0xa0)) & 1) === 1,
    };
  }

  async cartStatus(): Promise<Cartridge> {
    return this.cart;
  }

  async sessionBegin(): Promise<Cartridge> {
    this.inSession = true;
    return this.cart;
  }

  async sessionEnd(): Promise<void> {
    this.inSession = false;
  }

  async readRom(
    _cart: Cartridge,
    options?: { offset?: number; length?: number }
  ): Promise<Uint8Array> {
    const offset = options?.offset ?? 0;
    const length = options?.length ?? this.rom.byteLength - offset;
    return this.rom.slice(offset, offset + length);
  }

  async romCrc32(): Promise<number> {
    return crc32(this.rom);
  }

  async readSave(): Promise<Uint8Array> {
    return this.save.slice();
  }

  async saveCrc32(): Promise<number> {
    return crc32(this.save);
  }

  async writeSave(_cart: Cartridge, data: Uint8Array): Promise<void> {
    if (!this.inSession) throw new Error('NO_SESSION: sessionBegin() required before writeSave()');
    if (data.byteLength !== this.cart.saveSize) {
      throw new Error(`Expected ${this.cart.saveSize} bytes, got ${data.byteLength}`);
    }
    this.save = data.slice();
  }

  async readRtc(): Promise<Uint8Array> {
    if (!this.inSession) throw new Error('NO_SESSION');
    return this.rtc.slice();
  }

  async writeRtc(_cart: Cartridge | undefined, raw: Uint8Array): Promise<void> {
    if (!this.inSession) throw new Error('NO_SESSION');
    const next = new Uint8Array(64);
    next.set(raw.subarray(0, 64));
    this.rtc = next;
  }

  async cameraStart(): Promise<void> {
    if (!this.inSession) throw new Error('NO_SESSION');
  }

  async cameraCapture(_settings?: Partial<CameraSettings>): Promise<Uint8Array> {
    if (!this.inSession) throw new Error('NO_SESSION');
    return this.save.slice(0x2000, 0x2000 + 3584);
  }

  async cameraStop(): Promise<void> {}

  async readSensor(): Promise<SensorReading> {
    return { kind: 1, x: 0, y: 0, z: 0 };
  }

  async setRumble(): Promise<void> {
    if (!this.inSession) throw new Error('NO_SESSION');
  }

  async close(): Promise<void> {
    this.inSession = false;
  }
}
