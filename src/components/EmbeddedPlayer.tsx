import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  Download,
  FastForward,
  FolderInput,
  FolderOpen,
  Gamepad2,
  Maximize2,
  Monitor,
  Pause,
  Play,
  RotateCcw,
  Rewind,
  Save,
  Settings,
  Share2,
  ShieldCheck,
  Smartphone,
  Square,
  Upload,
  Usb,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import mGBA from '@thenick775/mgba-wasm';
import type { mGBAEmulator } from '@thenick775/mgba-wasm';
import { formatBytes, triggerBrowserDownload } from '../lib/operator';
import {
  buildMgbaRtc48FromDate,
  getGbMbc3RtcInfo,
  syncSaveAndRtcToDeviceClock,
} from '../lib/operator/gen2Clock';
import type { LocalFolderGame } from '../lib/operator/localFolderGames';
import type { AppSettings } from '../lib/settings';

type AspectMode = 'auto' | 'gb' | 'gba' | 'fill';
type ScreenSize = 'compact' | 'large' | 'cinema';
type SettingsTab = 'display' | 'audio' | 'saves';
type DisplayFilterId =
  | 'none'
  | 'gbc'
  | 'gbc-plus'
  | 'dmg'
  | 'pocket-mono'
  | 'gba-orig'
  | 'gba-101'
  | 'gba-ips'
  | 'crt';

interface DisplayFilterPreset {
  id: DisplayFilterId;
  label: string;
  shortDesc: string;
  cssFilter: string;
  defaultGrid: number;
  gridType: 'none' | 'lcd' | 'dot-matrix' | 'scanlines';
  swatchGradient: string;
}

const DISPLAY_FILTERS: readonly DisplayFilterPreset[] = [
  {
    id: 'gbc-plus',
    label: 'GBC+ (Pocket)',
    shortDesc: 'Vibrant Analogue Pocket–style LCD',
    cssFilter: 'saturate(1.22) contrast(1.08) brightness(1.04)',
    defaultGrid: 0.22,
    gridType: 'lcd',
    swatchGradient: 'linear-gradient(135deg, #ef4444, #eab308, #22c55e, #3b82f6)',
  },
  {
    id: 'gbc',
    label: 'GBC Original',
    shortDesc: 'Soft unlit reflective TFT',
    cssFilter: 'saturate(0.76) contrast(0.96) brightness(0.94) sepia(0.08)',
    defaultGrid: 0.24,
    gridType: 'lcd',
    swatchGradient: 'linear-gradient(135deg, #a855f7, #6366f1, #38bdf8, #86efac)',
  },
  {
    id: 'dmg',
    label: 'DMG Classic',
    shortDesc: '1989 green dot-matrix',
    cssFilter: 'grayscale(1) sepia(1) hue-rotate(42deg) saturate(2.1) contrast(1.12) brightness(0.92)',
    defaultGrid: 0.28,
    gridType: 'dot-matrix',
    swatchGradient: 'linear-gradient(135deg, #0f380f, #306230, #8bac0f, #9bbc0f)',
  },
  {
    id: 'pocket-mono',
    label: 'Pocket Mono',
    shortDesc: 'High-contrast grayscale LCD',
    cssFilter: 'grayscale(1) contrast(1.18) brightness(1.02)',
    defaultGrid: 0.24,
    gridType: 'dot-matrix',
    swatchGradient: 'linear-gradient(135deg, #111827, #4b5563, #9ca3af, #f3f4f6)',
  },
  {
    id: 'gba-orig',
    label: 'GBA Original',
    shortDesc: 'Launch unlit TFT palette',
    cssFilter: 'saturate(0.78) contrast(0.95) brightness(0.92) sepia(0.06)',
    defaultGrid: 0.22,
    gridType: 'lcd',
    swatchGradient: 'linear-gradient(135deg, #334155, #64748b, #60a5fa, #a7f3d0)',
  },
  {
    id: 'gba-101',
    label: 'GBA AGS-101',
    shortDesc: 'Rich warm backlit SP',
    cssFilter: 'saturate(1.2) contrast(1.09) brightness(1.03) sepia(0.04)',
    defaultGrid: 0.2,
    gridType: 'lcd',
    swatchGradient: 'linear-gradient(135deg, #1d4ed8, #06b6d4, #10b981, #f59e0b)',
  },
  {
    id: 'gba-ips',
    label: 'GBA IPS',
    shortDesc: 'Crisp punchy backlit IPS',
    cssFilter: 'saturate(1.15) contrast(1.06) brightness(1.03)',
    defaultGrid: 0.16,
    gridType: 'lcd',
    swatchGradient: 'linear-gradient(135deg, #2563eb, #7c3aed, #ec4899, #f97316)',
  },
  {
    id: 'crt',
    label: 'CRT Scanlines',
    shortDesc: 'Warm horizontal scanlines',
    cssFilter: 'contrast(1.1) saturate(1.1) brightness(1.02)',
    defaultGrid: 0.3,
    gridType: 'scanlines',
    swatchGradient: 'linear-gradient(135deg, #0f172a, #1e293b, #38bdf8, #f43f5e)',
  },
  {
    id: 'none',
    label: 'Raw Pixels',
    shortDesc: 'Unmodified sharp output',
    cssFilter: 'none',
    defaultGrid: 0,
    gridType: 'none',
    swatchGradient: 'linear-gradient(135deg, #0ea5e9, #22d3ee, #34d399, #a3e635)',
  },
];

function buildOverlayStyle(
  gridType: DisplayFilterPreset['gridType'],
  intensity: number
): React.CSSProperties | null {
  if (gridType === 'none' || intensity <= 0.01) return null;
  const a = intensity.toFixed(2);
  if (gridType === 'scanlines') {
    return {
      backgroundImage: `repeating-linear-gradient(to bottom, rgba(0,0,0,0) 0px, rgba(0,0,0,0) 2px, rgba(0,0,0,${a}) 2px, rgba(0,0,0,${a}) 4px)`,
    };
  }
  if (gridType === 'dot-matrix') {
    return {
      backgroundImage: `linear-gradient(to right, rgba(0,0,0,${a}) 1px, transparent 1px), linear-gradient(to bottom, rgba(0,0,0,${a}) 1px, transparent 1px)`,
      backgroundSize: '4px 4px',
    };
  }
  return {
    backgroundImage: `linear-gradient(to right, rgba(0,0,0,${a}) 1px, transparent 1px), linear-gradient(to bottom, rgba(0,0,0,${(intensity * 0.85).toFixed(2)}) 1px, transparent 1px)`,
    backgroundSize: '3px 3px',
  };
}

function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`switch ${checked ? 'on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-thumb" />
    </button>
  );
}

interface EmbeddedPlayerProps {
  romBytes: Uint8Array | null;
  romFileName: string | null;
  initialSaveBytes: Uint8Array | null;
  saveFileName: string | null;
  canSyncToCart: boolean;
  /** Physical cartridge RTC battery state (true when dry/halted). */
  rtcBatteryDry?: boolean;
  /** Live 64-byte hardware RTC snapshot read from the physical cartridge on launch. */
  cartRtcRaw?: Uint8Array | null;
  settings: AppSettings;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onAutoBackupSave: (saveBytes: Uint8Array) => void;
  onSyncSaveToCart: (saveBytes: Uint8Array, sourceLabel: string) => void;
  onLoadRomFromCart: () => void;
  onForceRedumpRom?: () => void;
  /** Optional hook so mobile/Android users can connect an Epilogue GB Operator via USB-C directly from the player. */
  onConnectReader?: () => void;
  /** Games discovered inside the user-opened local folder (`Choose Local Folder`). */
  folderGames?: LocalFolderGame[];
  activeFolderGameId?: string | null;
  canSaveToFolder?: boolean;
  onLaunchFolderGame?: (game: LocalFolderGame) => void;
  onSaveToFolder?: (liveSaveBytes: Uint8Array) => void;
  onPickLocalFolder?: () => void;
  onStop?: () => void;
  onLog?: (level: 'info' | 'warn' | 'error' | 'success', message: string, detail?: string) => void;
  busy: boolean;
}

const STANDARD_SAVE_SIZES = [512, 8192, 32768, 65536, 98304, 131072] as const;

function stripEmulatorRtcTrailer(raw: Uint8Array): Uint8Array {
  for (const std of STANDARD_SAVE_SIZES) {
    const extra = raw.byteLength - std;
    if (extra === 48 || extra === 44 || extra === 16) {
      return raw.subarray(0, std);
    }
  }
  return raw;
}

function isMobileViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth <= 640);
}

/**
 * Strip brackets, spaces, and special characters before passing filenames into
 * mGBA's Emscripten virtual filesystem (prevents load failures on names like
 * `PM_CRYSTAL [BYTE].gbc`).
 */
function sanitizeMgbaFileName(name: string, fallback = 'game.gbc'): string {
  const base = (name || fallback).trim();
  const match = base.match(/^(.*?)(\.(?:gb|gbc|gba|sav))$/i);
  const stem = match ? match[1] : base;
  const ext = match ? match[2].toLowerCase() : '.gbc';
  const safeStem = stem
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${safeStem || 'game'}${ext}`;
}

function diagnoseRomLoadFailure(rom: Uint8Array, romName: string): string | null {
  if (rom.byteLength === 0) return 'ROM buffer is empty (0 B).';
  if (/\.(gb|gbc)$/i.test(romName) && rom.byteLength >= 0x150) {
    const romSizeByte = rom[0x148];
    const ramSizeByte = rom[0x149];
    const hints: string[] = [];
    const validRomSize =
      romSizeByte <= 0x08 || romSizeByte === 0x52 || romSizeByte === 0x53 || romSizeByte === 0x54;
    if (!validRomSize) {
      hints.push(`invalid GB/GBC ROM size header byte 0x${romSizeByte.toString(16).toUpperCase()}`);
    }
    if (ramSizeByte > 0x05) {
      hints.push(`invalid GB/GBC RAM size header byte 0x${ramSizeByte.toString(16).toUpperCase()}`);
    }
    if (hints.length > 0) {
      return `Corrupt/bad dump detected (${hints.join(', ')}). Try "Force Re-dump" or "Clear Cached ROM".`;
    }
  }
  return null;
}

const DEFAULT_GAMEPAD_MAP: ReadonlyArray<{ buttonIndex: number; mgbaButton: string }> = [
  { buttonIndex: 0, mgbaButton: 'A' },
  { buttonIndex: 1, mgbaButton: 'B' },
  { buttonIndex: 4, mgbaButton: 'L' },
  { buttonIndex: 5, mgbaButton: 'R' },
  { buttonIndex: 8, mgbaButton: 'Select' },
  { buttonIndex: 9, mgbaButton: 'Start' },
  { buttonIndex: 12, mgbaButton: 'Up' },
  { buttonIndex: 13, mgbaButton: 'Down' },
  { buttonIndex: 14, mgbaButton: 'Left' },
  { buttonIndex: 15, mgbaButton: 'Right' },
];

export function EmbeddedPlayer({
  romBytes,
  romFileName,
  initialSaveBytes,
  saveFileName,
  canSyncToCart,
  rtcBatteryDry = false,
  cartRtcRaw = null,
  settings,
  onUpdateSettings,
  onAutoBackupSave,
  onSyncSaveToCart,
  onLoadRomFromCart,
  onForceRedumpRom,
  onConnectReader,
  folderGames = [],
  activeFolderGameId = null,
  canSaveToFolder = false,
  onLaunchFolderGame,
  onSaveToFolder,
  onPickLocalFolder,
  onStop,
  onLog,
  busy,
}: EmbeddedPlayerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const emuRef = useRef<mGBAEmulator | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const lastBootedRef = useRef<Uint8Array | null>(null);
  const activeRomBytesRef = useRef<Uint8Array | null>(null);
  const activeRomNameRef = useRef<string | null>(null);
  const activeSaveBytesRef = useRef<Uint8Array | null>(null);
  const activeSaveNameRef = useRef<string | null>(null);
  const mgbaLogRef = useRef<string[]>([]);
  const dpadZoneRef = useRef<HTMLDivElement>(null);
  const abZoneRef = useRef<HTMLDivElement>(null);
  const dpadPressedRef = useRef<Set<string>>(new Set());
  const abPointerMapRef = useRef<Map<number, Set<'A' | 'B'>>>(new Map());
  const abPressedRef = useRef<Set<'A' | 'B'>>(new Set());

  const mutedRef = useRef(false);
  const volumeRef = useRef(1);
  const speedRef = useRef<1 | 2 | 4 | 8>(1);
  const showFpsRef = useRef(false);
  const frameSkipRef = useRef(0);
  const autoSaveStateRef = useRef(settings.autoSaveState);
  autoSaveStateRef.current = settings.autoSaveState;
  const pauseOnBlurRef = useRef(settings.pauseOnBlur);
  pauseOnBlurRef.current = settings.pauseOnBlur;
  const lastAutoSavedHexRef = useRef<number>(0);

  const [status, setStatus] = useState<'idle' | 'loading' | 'running' | 'paused' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loadedGame, setLoadedGame] = useState<string | null>(null);
  const [loadedSize, setLoadedSize] = useState<number>(0);

  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [speed, setSpeed] = useState<1 | 2 | 4 | 8>(1);
  const [rewinding, setRewinding] = useState(false);

  const [showSettings, setShowSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('display');
  const [crispPixels, setCrispPixels] = useState(true);
  const [aspectMode, setAspectMode] = useState<AspectMode>('auto');
  const [screenSize, setScreenSize] = useState<ScreenSize>('large');
  const [showFps, setShowFps] = useState(false);
  const [frameSkip, setFrameSkip] = useState(0);
  const [displayFilter, setDisplayFilter] = useState<DisplayFilterId>('gbc-plus');
  const [gridIntensity, setGridIntensity] = useState(0.22);

  const [saveSlot, setSaveSlot] = useState<1 | 2 | 3>(1);
  const [stateNotice, setStateNotice] = useState<string | null>(null);
  const [gamepadName, setGamepadName] = useState<string | null>(null);
  const [showTouchPad, setShowTouchPad] = useState<boolean>(() => isMobileViewport());
  const [handheldMode, setHandheldMode] = useState<boolean>(false);
  const [activeDpadDirs, setActiveDpadDirs] = useState<ReadonlySet<string>>(() => new Set());
  const [activeAbBtns, setActiveAbBtns] = useState<ReadonlySet<'A' | 'B'>>(() => new Set());

  const canWebUsbInBrowser = typeof navigator !== 'undefined' && 'usb' in navigator;

  const flashNotice = useCallback((msg: string) => {
    setStateNotice(msg);
    setTimeout(() => {
      setStateNotice((prev) => (prev === msg ? null : prev));
    }, 2200);
  }, []);

  const ensureCore = useCallback(async (): Promise<mGBAEmulator> => {
    if (emuRef.current) return emuRef.current;
    const canvas = canvasRef.current;
    if (!canvas) throw new Error('Emulator canvas not ready');

    const pushMgbaLog = (line: unknown) => {
      const text = String(line ?? '').trim();
      if (!text) return;
      mgbaLogRef.current.push(text);
      if (mgbaLogRef.current.length > 40) mgbaLogRef.current.shift();
    };

    const emu = await mGBA({
      canvas,
      print: pushMgbaLog,
      printErr: pushMgbaLog,
    });
    await emu.FSInit();
    emu.setCoreSettings({
      autoSaveStateEnable: autoSaveStateRef.current,
      restoreAutoSaveStateOnLoad: autoSaveStateRef.current,
      showFpsCounter: showFpsRef.current,
      frameSkip: frameSkipRef.current,
      rewindBufferCapacity: 600,
      rewindBufferInterval: 2,
    });
    emuRef.current = emu;
    return emu;
  }, []);

  const bootGame = useCallback(
    async (
      rom: Uint8Array,
      romName: string,
      sav?: Uint8Array | null,
      savName?: string | null,
      bootOpts?: {
        rtcOverride?: Uint8Array | null;
        bypassAutoSaveState?: boolean;
        skipAutoClockSync?: boolean;
      }
    ) => {
      setErrorMsg(null);
      setStatus('loading');
      try {
        if (!window.crossOriginIsolated) {
          throw new Error(
            'mGBA WebAssembly requires cross-origin isolation (COOP/COEP headers). Launch via `npm run dev` or the standalone OpenOperator desktop app.'
          );
        }

        const emu = await ensureCore();
        const paths = emu.filePaths();

        try {
          emu.quitGame();
        } catch {
          // ignore if idle
        }

        mgbaLogRef.current = [];
        const displayRomName = romName || 'game.gbc';
        const safeRomName = sanitizeMgbaFileName(displayRomName, 'game.gbc');
        const romPath = `${paths.gamePath}/${safeRomName}`;
        emu.FS.writeFile(romPath, rom);

        const mirrorDry = settings.emulateRtcBatteryState && rtcBatteryDry;
        const isLocalPlay = !canSyncToCart;
        const isGbLike = /\.(gb|gbc)$/i.test(safeRomName);
        const mbc3Info = isGbLike ? getGbMbc3RtcInfo(rom) : { hasMbc3Rtc: false, sramSizeBytes: 0 };

        let workingSav = sav ?? null;
        let effectiveRtcRaw = bootOpts?.rtcOverride !== undefined ? bootOpts.rtcOverride : cartRtcRaw;
        let autoClockSynced = false;
        let synthesizedMgbaPayload: Uint8Array | null = null;

        const shouldForceDeviceRtc =
          !mirrorDry &&
          !bootOpts?.skipAutoClockSync &&
          (settings.autoSyncClockOnLaunch || (isLocalPlay && settings.forceLocalDeviceRtc));

        if (shouldForceDeviceRtc) {
          const synced = syncSaveAndRtcToDeviceClock(rom, workingSav, new Date());
          if (synced.saveBytes) workingSav = synced.saveBytes;
          effectiveRtcRaw = synced.rtc48Bytes;
          synthesizedMgbaPayload = synced.combinedMgbaSaveBytes;
          autoClockSynced = true;
        }

        const derivedSaveName = sanitizeMgbaFileName(
          savName || safeRomName.replace(/\.(gb|gbc|gba)$/i, '') + '.sav',
          safeRomName.replace(/\.(gb|gbc|gba)$/i, '') + '.sav'
        );

        let saveOverride: string | undefined;
        if (workingSav && workingSav.byteLength > 0) {
          saveOverride = `${paths.savePath}/${derivedSaveName}`;
          let payloadToLoad = workingSav;
          // Respect "RTC data in save file" (default: false) and "RTC Battery State Emulation" (default: true).
          // When rtcDataInSaveFile is OFF, strip any trailing 16/44/48-byte RTC footer so the save stays strictly standard size.
          if (isGbLike && !settings.rtcDataInSaveFile) {
            payloadToLoad = stripEmulatorRtcTrailer(workingSav);
          }
          activeSaveBytesRef.current = payloadToLoad.slice();
          activeSaveNameRef.current = derivedSaveName;

          const canAppendMbc3Footer =
            isGbLike &&
            !mirrorDry &&
            (mbc3Info.hasMbc3Rtc || payloadToLoad.byteLength === 32768);

          if (canAppendMbc3Footer) {
            if (effectiveRtcRaw && effectiveRtcRaw.byteLength === 48) {
              const pureSav = payloadToLoad;
              payloadToLoad = new Uint8Array(pureSav.byteLength + 48);
              payloadToLoad.set(pureSav, 0);
              payloadToLoad.set(effectiveRtcRaw, pureSav.byteLength);
            } else if (
              effectiveRtcRaw &&
              effectiveRtcRaw.byteLength >= 40 &&
              effectiveRtcRaw[1] === 0 &&
              effectiveRtcRaw[2] === 0 &&
              effectiveRtcRaw[3] === 0 &&
              effectiveRtcRaw[5] === 0 &&
              effectiveRtcRaw[6] === 0 &&
              effectiveRtcRaw[7] === 0
            ) {
              const rtcFooter = new Uint8Array(48);
              const dv = new DataView(rtcFooter.buffer);
              const srcDv = new DataView(
                effectiveRtcRaw.buffer,
                effectiveRtcRaw.byteOffset,
                effectiveRtcRaw.byteLength
              );
              const s = srcDv.getUint32(0, true) & 0x3f;
              const m = srcDv.getUint32(4, true) & 0x3f;
              const h = srcDv.getUint32(8, true) & 0x1f;
              const dl = srcDv.getUint32(12, true) & 0xff;
              const dh = srcDv.getUint32(16, true) & 0x01;
              dv.setUint32(0, s, true);
              dv.setUint32(4, m, true);
              dv.setUint32(8, h, true);
              dv.setUint32(12, dl, true);
              dv.setUint32(16, dh, true);
              dv.setUint32(20, s, true);
              dv.setUint32(24, m, true);
              dv.setUint32(28, h, true);
              dv.setUint32(32, dl, true);
              dv.setUint32(36, dh, true);
              const unixS = Math.floor(Date.now() / 1000);
              dv.setUint32(40, unixS >>> 0, true);
              dv.setUint32(44, Math.floor(unixS / 0x100000000), true);
              const pureSav = payloadToLoad;
              payloadToLoad = new Uint8Array(pureSav.byteLength + 48);
              payloadToLoad.set(pureSav, 0);
              payloadToLoad.set(rtcFooter, pureSav.byteLength);
            } else {
              // No hardware/sidecar RTC provided: align both 48B RTC and Gen 2 Pokégear (if applicable) to device time
              const synced = syncSaveAndRtcToDeviceClock(rom, payloadToLoad, new Date());
              if (synced.saveBytes) activeSaveBytesRef.current = synced.saveBytes.slice();
              if (synced.combinedMgbaSaveBytes) payloadToLoad = synced.combinedMgbaSaveBytes;
            }
          } else if (isGbLike && mirrorDry) {
            onLog?.('info', 'RTC Battery State Emulation: mirroring dry/halted cartridge battery in mGBA');
          }
          emu.FS.writeFile(saveOverride, payloadToLoad);
          await emu.FSSync().catch(() => {});
        } else if (isGbLike && mbc3Info.hasMbc3Rtc && !mirrorDry) {
          // Local MBC3+TIMER ROM opened WITHOUT an existing .sav file (e.g. Open ROM picking .gbc only,
          // RTC test ROMs, or a brand-new game): seed blank 0xFF SRAM + 48-byte device-time RTC footer
          // so mGBA immediately runs at the local device weekday & clock instead of 00:00:00 or stale IDBFS!
          saveOverride = `${paths.savePath}/${derivedSaveName}`;
          const rtc48 =
            effectiveRtcRaw && effectiveRtcRaw.byteLength === 48
              ? effectiveRtcRaw
              : buildMgbaRtc48FromDate(new Date()).rtc48Bytes;
          const seedPayload =
            synthesizedMgbaPayload ??
            (() => {
              const buf = new Uint8Array(mbc3Info.sramSizeBytes + 48);
              if (mbc3Info.sramSizeBytes > 0) buf.fill(0xff, 0, mbc3Info.sramSizeBytes);
              buf.set(rtc48, mbc3Info.sramSizeBytes);
              return buf;
            })();
          activeSaveBytesRef.current = null;
          activeSaveNameRef.current = derivedSaveName;
          emu.FS.writeFile(saveOverride, seedPayload);
          await emu.FSSync().catch(() => {});
        } else {
          activeSaveBytesRef.current = null;
          activeSaveNameRef.current = savName ?? null;
        }

        const suppressAutoRestore = Boolean(bootOpts?.bypassAutoSaveState || autoClockSynced);
        if (suppressAutoRestore) {
          emu.setCoreSettings({ restoreAutoSaveStateOnLoad: false });
          // Remove any stale /autosave/<rom>_auto.ss snapshot so an older frozen clock state cannot override device RTC
          const stem = safeRomName.replace(/\.(gb|gbc|gba)$/i, '');
          const autoSsPath = `${paths.autosave ?? '/autosave'}/${stem}_auto.ss`;
          try {
            if (emu.FS.analyzePath(autoSsPath).exists) {
              emu.FS.unlink(autoSsPath);
            }
          } catch {
            // ignore if absent
          }
        }

        const ok = emu.loadGame(romPath, saveOverride);

        if (suppressAutoRestore) {
          emu.setCoreSettings({ restoreAutoSaveStateOnLoad: autoSaveStateRef.current });
        }
        if (!ok) {
          const headerHint = diagnoseRomLoadFailure(rom, displayRomName);
          const mgbaTail = mgbaLogRef.current.slice(-6).join(' | ');
          const details = [
            `size=${rom.byteLength} B`,
            `fsPath=${romPath}`,
            headerHint,
            mgbaTail ? `mGBA: ${mgbaTail}` : null,
          ]
            .filter(Boolean)
            .join(' · ');
          throw new Error(`mGBA failed to load "${displayRomName}". ${details}`);
        }

        emu.setVolume(mutedRef.current ? 0 : volumeRef.current);
        emu.setFastForwardMultiplier(speedRef.current);
        emu.setCoreSettings({
          showFpsCounter: showFpsRef.current,
          frameSkip: frameSkipRef.current,
        });

        activeRomBytesRef.current = rom;
        activeRomNameRef.current = displayRomName;
        setLoadedGame(displayRomName);
        setLoadedSize(rom.byteLength);
        setStatus('running');
        if (isMobileViewport()) {
          setShowTouchPad(true);
          setHandheldMode(true);
        }

        const isGba = /\.gba$/i.test(safeRomName);
        setDisplayFilter((prev) => {
          if (isGba && (prev === 'gbc-plus' || prev === 'gbc')) {
            setGridIntensity(0.2);
            return 'gba-101';
          }
          if (!isGba && (prev === 'gba-101' || prev === 'gba-ips' || prev === 'gba-orig')) {
            setGridIntensity(0.22);
            return 'gbc-plus';
          }
          return prev;
        });

        canvasRef.current?.focus();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg(msg);
        setStatus('error');
        onLog?.('error', 'Embedded mGBA failed to launch ROM', msg);
      }
    },
    [
      ensureCore,
      onLog,
      canSyncToCart,
      rtcBatteryDry,
      cartRtcRaw,
      settings.autoSyncClockOnLaunch,
      settings.forceLocalDeviceRtc,
      settings.emulateRtcBatteryState,
      settings.rtcDataInSaveFile,
    ]
  );

  useEffect(() => {
    if (!romBytes || !romFileName) {
      lastBootedRef.current = null;
      return;
    }
    if (lastBootedRef.current === romBytes) return;
    lastBootedRef.current = romBytes;
    void bootGame(romBytes, romFileName, initialSaveBytes, saveFileName);
  }, [romBytes, romFileName, initialSaveBytes, saveFileName, bootGame]);

  // Close settings modal on Escape
  useEffect(() => {
    if (!showSettings) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowSettings(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showSettings]);

  // Gamepad polling
  useEffect(() => {
    const prevPressed = new Map<number, boolean>();
    let rafId = 0;

    const onConnected = (e: GamepadEvent) => setGamepadName(e.gamepad.id);
    const onDisconnected = () => setGamepadName(null);
    window.addEventListener('gamepadconnected', onConnected);
    window.addEventListener('gamepaddisconnected', onDisconnected);

    const poll = () => {
      const pads = navigator.getGamepads?.() ?? [];
      const pad = pads.find((p) => p !== null);
      if (pad && emuRef.current && status === 'running') {
        if (!gamepadName) setGamepadName(pad.id);
        for (const mapping of DEFAULT_GAMEPAD_MAP) {
          const pressed = Boolean(pad.buttons[mapping.buttonIndex]?.pressed);
          const was = prevPressed.get(mapping.buttonIndex) ?? false;
          if (pressed !== was) {
            prevPressed.set(mapping.buttonIndex, pressed);
            if (pressed) emuRef.current.buttonPress(mapping.mgbaButton);
            else emuRef.current.buttonUnpress(mapping.mgbaButton);
          }
        }
        const ax = pad.axes[0] ?? 0;
        const ay = pad.axes[1] ?? 0;
        const stickDirs: Array<[number, string, boolean]> = [
          [100, 'Left', ax < -0.5],
          [101, 'Right', ax > 0.5],
          [102, 'Up', ay < -0.5],
          [103, 'Down', ay > 0.5],
        ];
        for (const [key, btn, isOn] of stickDirs) {
          const was = prevPressed.get(key) ?? false;
          if (isOn !== was) {
            prevPressed.set(key, isOn);
            if (isOn) emuRef.current.buttonPress(btn);
            else emuRef.current.buttonUnpress(btn);
          }
        }
      }
      rafId = requestAnimationFrame(poll);
    };

    rafId = requestAnimationFrame(poll);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('gamepadconnected', onConnected);
      window.removeEventListener('gamepaddisconnected', onDisconnected);
    };
  }, [status, gamepadName]);

  // Pause automatically when window loses focus
  useEffect(() => {
    const onBlur = () => {
      if (pauseOnBlurRef.current && emuRef.current && status === 'running') {
        emuRef.current.pauseGame();
        setStatus('paused');
        flashNotice('Paused (window unfocused)');
      }
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [status, flashNotice]);

  // Periodic local auto-save backup (works for both physical cart and writable local folders)
  useEffect(() => {
    if (status !== 'running' || (!canSyncToCart && !canSaveToFolder) || settings.autoSaveIntervalS <= 0) return;
    const id = setInterval(() => {
      const emu = emuRef.current;
      if (!emu) return;
      try {
        const live = emu.getSave();
        if (!live || live.byteLength === 0) return;
        let hash = 0;
        for (let i = 0; i < live.byteLength; i++) hash = ((hash << 5) - hash + live[i]) | 0;
        if (hash === lastAutoSavedHexRef.current) return;
        lastAutoSavedHexRef.current = hash;
        if (canSaveToFolder && onSaveToFolder) {
          onSaveToFolder(live.slice());
          flashNotice('Auto-saved to folder');
        } else {
          onAutoBackupSave(live.slice());
          flashNotice('Auto-saved to vault');
        }
      } catch {
        // ignore transient save read errors
      }
    }, settings.autoSaveIntervalS * 1000);
    return () => clearInterval(id);
  }, [status, canSyncToCart, canSaveToFolder, settings.autoSaveIntervalS, onAutoBackupSave, onSaveToFolder, flashNotice]);

  useEffect(() => {
    return () => {
      try {
        emuRef.current?.quitGame();
      } catch {
        // ignore teardown
      }
      emuRef.current = null;
    };
  }, []);

  const stopEmulator = () => {
    const emu = emuRef.current;
    if (emu) {
      try {
        const live = emu.getSave();
        if (live && live.byteLength > 0) {
          if (canSaveToFolder && onSaveToFolder) {
            onSaveToFolder(live.slice());
            flashNotice('Saved to local folder');
          }
          if (canSyncToCart) {
            if (settings.useLocalSaveForDeadBattery) {
              onAutoBackupSave(live.slice());
              flashNotice('Saved locally (Dead-Battery Mode)');
            } else if (settings.autoSyncSaveOnStop) {
              onSyncSaveToCart(live.slice(), `${loadedGame ?? 'emulator'}.sav`);
            }
          }
        }
      } catch {
        // ignore
      }
    }
    try {
      emu?.quitGame();
    } catch {
      // ignore
    }
    setStatus('idle');
    setLoadedGame(null);
    setLoadedSize(0);
    setHandheldMode(false);
    activeRomBytesRef.current = null;
    activeRomNameRef.current = null;
    activeSaveBytesRef.current = null;
    activeSaveNameRef.current = null;
    lastAutoSavedHexRef.current = 0;
    onStop?.();
  };

  const togglePause = () => {
    const emu = emuRef.current;
    if (!emu) return;
    if (status === 'running') {
      emu.pauseGame();
      setStatus('paused');
    } else if (status === 'paused') {
      emu.resumeGame();
      setStatus('running');
      canvasRef.current?.focus();
    }
  };

  const toggleMute = () => {
    const next = !muted;
    mutedRef.current = next;
    setMuted(next);
    emuRef.current?.setVolume(next ? 0 : volumeRef.current);
  };

  const handleVolumeChange = (nextVol: number) => {
    volumeRef.current = nextVol;
    setVolume(nextVol);
    if (nextVol > 0 && mutedRef.current) {
      mutedRef.current = false;
      setMuted(false);
    }
    emuRef.current?.setVolume(mutedRef.current ? 0 : nextVol);
  };

  const cycleSpeed = () => {
    const next: 1 | 2 | 4 | 8 = speed === 1 ? 2 : speed === 2 ? 4 : speed === 4 ? 8 : 1;
    speedRef.current = next;
    setSpeed(next);
    emuRef.current?.setFastForwardMultiplier(next);
  };

  const setRewindActive = (active: boolean) => {
    setRewinding(active);
    try {
      emuRef.current?.toggleRewind(active);
    } catch {
      // ignore
    }
  };

  const handleShowFpsChange = (enabled: boolean) => {
    showFpsRef.current = enabled;
    setShowFps(enabled);
    emuRef.current?.setCoreSettings({ showFpsCounter: enabled });
  };

  const handleFrameSkipChange = (val: number) => {
    frameSkipRef.current = val;
    setFrameSkip(val);
    emuRef.current?.setCoreSettings({ frameSkip: val });
  };

  const handleFilterChange = (id: DisplayFilterId) => {
    setDisplayFilter(id);
    const preset = DISPLAY_FILTERS.find((f) => f.id === id) ?? DISPLAY_FILTERS[0];
    setGridIntensity(preset.defaultGrid);
  };

  const handleReset = () => {
    emuRef.current?.quickReload();
    flashNotice('Game reset');
  };

  const handleSaveState = () => {
    emuRef.current?.saveState(saveSlot);
    void emuRef.current?.FSSync().catch(() => {});
    flashNotice(`Saved Slot ${saveSlot}`);
  };

  const handleLoadState = () => {
    emuRef.current?.loadState(saveSlot);
    flashNotice(`Loaded Slot ${saveSlot}`);
  };

  // Lock page scroll while full-screen mobile handheld mode is active
  useEffect(() => {
    if (!handheldMode) return;
    const prevOverflow = document.body.style.overflow;
    const prevOverscroll = document.body.style.overscrollBehavior;
    document.body.style.overflow = 'hidden';
    document.body.style.overscrollBehavior = 'none';
    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.overscrollBehavior = prevOverscroll;
    };
  }, [handheldMode]);

  const handleSyncGameClock = async () => {
    const emu = emuRef.current;
    const rom = activeRomBytesRef.current;
    const romName = activeRomNameRef.current;
    if (!emu || !rom || !romName) return;

    const liveSave = (() => {
      try {
        const s = emu.getSave();
        if (s && s.byteLength > 0) return s.slice();
      } catch {
        // ignore
      }
      return activeSaveBytesRef.current;
    })();

    const now = new Date();
    const synced = syncSaveAndRtcToDeviceClock(rom, liveSave, now);
    await bootGame(rom, romName, synced.saveBytes, activeSaveNameRef.current, {
      rtcOverride: synced.rtc48Bytes,
      bypassAutoSaveState: true,
      skipAutoClockSync: true,
    });

    if (canSaveToFolder && onSaveToFolder && synced.saveBytes && synced.combinedMgbaSaveBytes) {
      onSaveToFolder(synced.combinedMgbaSaveBytes);
    } else if (canSyncToCart && synced.saveBytes) {
      onAutoBackupSave(synced.saveBytes);
    }

    const dayLabel = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][now.getDay()];
    const timeLabel = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const notice = synced.patchedGen2Variant
      ? `Pokégear & RTC → ${dayLabel} ${timeLabel}`
      : `Game RTC → ${dayLabel} ${timeLabel}`;
    flashNotice(notice);
    onLog?.(
      'success',
      synced.patchedGen2Variant
        ? `Synced ${romName} Pokégear & RTC to ${dayLabel} ${timeLabel}`
        : `Synced ${romName} RTC clock to ${dayLabel} ${timeLabel}`
    );
  };

  const handleSaveBackToFolder = () => {
    const emu = emuRef.current;
    if (!emu || !onSaveToFolder) return;
    const liveSave = emu.getSave();
    if (!liveSave || liveSave.byteLength === 0) {
      setErrorMsg('No active save data found in mGBA for this game (save inside the game first).');
      flashNotice('Save in-game first');
      return;
    }
    onSaveToFolder(liveSave.slice());
    flashNotice('Saved to folder');
  };

  const handleSyncToCart = () => {
    const emu = emuRef.current;
    if (!emu) return;
    const liveSave = emu.getSave();
    if (!liveSave || liveSave.byteLength === 0) {
      setErrorMsg('No active save data found in mGBA for this game (save inside the game first).');
      flashNotice('Save in-game first');
      return;
    }
    const cleanSave = settings.rtcDataInSaveFile ? liveSave.slice() : stripEmulatorRtcTrailer(liveSave).slice();
    onSyncSaveToCart(cleanSave, `${loadedGame ?? 'emulator'}.sav`);
  };

  const handleExportSaveFile = async () => {
    const emu = emuRef.current;
    if (!emu) return;
    const liveSave = emu.getSave();
    if (!liveSave || liveSave.byteLength === 0) {
      setErrorMsg('No in-game save data yet — save inside the game first, then export.');
      flashNotice('Save in-game first');
      return;
    }
    const normalized = settings.rtcDataInSaveFile ? liveSave.slice() : stripEmulatorRtcTrailer(liveSave).slice();
    const stem = (loadedGame ?? 'game').replace(/\.(gb|gbc|gba)$/i, '');
    const outName = `${stem}.sav`;

    try {
      const file = new File([normalized], outName, { type: 'application/octet-stream' });
      const nav = navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean;
      };
      if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
        await nav.share({
          files: [file],
          title: outName,
        });
        flashNotice(`Shared ${outName}`);
        onLog?.('success', `Shared hardware-compatible save: ${outName} (${formatBytes(normalized.byteLength)})`);
        return;
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      // Fall back to direct file download if Web Share failed
    }

    triggerBrowserDownload(outName, normalized);
    flashNotice(`Saved ${outName}`);
    onLog?.('success', `Exported hardware-compatible save: ${outName} (${formatBytes(normalized.byteLength)})`);
  };

  const handleLocalRomPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    const romFile = files.find((f) => /\.(gb|gbc|gba)$/i.test(f.name));
    const savFile = files.find((f) => /\.(sav|srm)$/i.test(f.name));
    e.target.value = '';

    if (romFile) {
      const romBuf = new Uint8Array(await romFile.arrayBuffer());
      const savBuf = savFile ? new Uint8Array(await savFile.arrayBuffer()) : null;
      lastBootedRef.current = romBuf;
      await bootGame(romBuf, romFile.name, savBuf, savFile?.name ?? null);
      if (savFile) {
        flashNotice(`Loaded ${savFile.name}`);
      }
      return;
    }

    if (savFile && activeRomBytesRef.current && activeRomNameRef.current) {
      const savBuf = new Uint8Array(await savFile.arrayBuffer());
      await bootGame(activeRomBytesRef.current, activeRomNameRef.current, savBuf, savFile.name);
      flashNotice(`Loaded ${savFile.name}`);
    }
  };

  const handleImportSavePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const savFile = e.target.files?.[0];
    e.target.value = '';
    if (!savFile) return;
    if (!activeRomBytesRef.current || !activeRomNameRef.current) {
      setErrorMsg('Open a ROM first (or select both ROM and .sav together via Open ROM).');
      return;
    }
    const savBuf = new Uint8Array(await savFile.arrayBuffer());
    await bootGame(activeRomBytesRef.current, activeRomNameRef.current, savBuf, savFile.name);
    flashNotice(`Loaded ${savFile.name}`);
    onLog?.('success', `Loaded save file ${savFile.name} into ${activeRomNameRef.current}`);
  };

  const handleFullscreen = () => {
    if (isMobileViewport()) {
      setShowTouchPad(true);
      setHandheldMode((v) => !v);
      return;
    }
    containerRef.current?.requestFullscreen?.().catch(() => {});
  };

  const applyDpadDirections = useCallback((nextDirs: Set<string>) => {
    const prev = dpadPressedRef.current;
    let changed = false;
    for (const dir of prev) {
      if (!nextDirs.has(dir)) {
        changed = true;
        try {
          emuRef.current?.buttonUnpress(dir);
        } catch {
          // ignore
        }
      }
    }
    for (const dir of nextDirs) {
      if (!prev.has(dir)) {
        changed = true;
        try {
          emuRef.current?.buttonPress(dir);
        } catch {
          // ignore
        }
      }
    }
    if (changed) {
      dpadPressedRef.current = nextDirs;
      setActiveDpadDirs(new Set(nextDirs));
      if (nextDirs.size > 0) {
        try {
          navigator.vibrate?.(6);
        } catch {
          // ignore unsupported vibration API
        }
      }
    }
  }, []);

  const computeDpadFromPoint = useCallback((clientX: number, clientY: number): Set<string> => {
    const el = dpadZoneRef.current;
    const dirs = new Set<string>();
    if (!el) return dirs;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = clientX - cx;
    const dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist < 13) return dirs; // Comfortable center pivot deadzone

    const angle = (Math.atan2(dy, dx) * 180) / Math.PI; // -180..180, 0 = Right, 90 = Down
    if (angle >= -67.5 && angle <= 67.5) dirs.add('Right');
    if (angle >= 22.5 && angle <= 157.5) dirs.add('Down');
    if (angle >= 112.5 || angle <= -112.5) dirs.add('Left');
    if (angle <= -22.5 && angle >= -157.5) dirs.add('Up');
    return dirs;
  }, []);

  const handleDpadPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events without active pointerId
    }
    applyDpadDirections(computeDpadFromPoint(e.clientX, e.clientY));
  };

  const handleDpadPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.buttons === 0 && e.pointerType === 'mouse') return;
    if (dpadPressedRef.current.size === 0 && !e.currentTarget.hasPointerCapture?.(e.pointerId)) return;
    e.preventDefault();
    applyDpadDirections(computeDpadFromPoint(e.clientX, e.clientY));
  };

  const handleDpadPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    applyDpadDirections(new Set());
  };

  const syncAbButtons = useCallback(() => {
    const union = new Set<'A' | 'B'>();
    for (const set of abPointerMapRef.current.values()) {
      for (const b of set) union.add(b);
    }
    const prev = abPressedRef.current;
    let changed = false;
    for (const b of prev) {
      if (!union.has(b)) {
        changed = true;
        try {
          emuRef.current?.buttonUnpress(b);
        } catch {
          // ignore
        }
      }
    }
    for (const b of union) {
      if (!prev.has(b)) {
        changed = true;
        try {
          emuRef.current?.buttonPress(b);
        } catch {
          // ignore
        }
      }
    }
    if (changed) {
      abPressedRef.current = union;
      setActiveAbBtns(new Set(union));
      if (union.size > 0) {
        try {
          navigator.vibrate?.(8);
        } catch {
          // ignore
        }
      }
    }
  }, []);

  const computeAbFromPoint = useCallback((clientX: number, clientY: number): Set<'A' | 'B'> => {
    const el = abZoneRef.current;
    const hit = new Set<'A' | 'B'>();
    if (!el) return hit;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    // B center: (35, height - 35), A center: (width - 35, 37), generous 40px radius for thumb-roll B+A
    const bDist = Math.hypot(x - 35, y - (rect.height - 35));
    const aDist = Math.hypot(x - (rect.width - 35), y - 37);
    if (bDist <= 40) hit.add('B');
    if (aDist <= 40) hit.add('A');
    return hit;
  }, []);

  const handleAbPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events without active pointerId
    }
    abPointerMapRef.current.set(e.pointerId, computeAbFromPoint(e.clientX, e.clientY));
    syncAbButtons();
  };

  const handleAbPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!abPointerMapRef.current.has(e.pointerId)) return;
    e.preventDefault();
    abPointerMapRef.current.set(e.pointerId, computeAbFromPoint(e.clientX, e.clientY));
    syncAbButtons();
  };

  const handleAbPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    abPointerMapRef.current.delete(e.pointerId);
    syncAbButtons();
  };

  const touchPress = (btn: string) => (e: React.PointerEvent) => {
    e.preventDefault();
    try {
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    } catch {
      // ignore
    }
    try {
      emuRef.current?.buttonPress(btn);
      navigator.vibrate?.(6);
    } catch {
      // ignore if idle
    }
  };

  const touchRelease = (btn: string) => (e: React.PointerEvent) => {
    e.preventDefault();
    try {
      emuRef.current?.buttonUnpress(btn);
    } catch {
      // ignore if idle
    }
  };

  const activePreset = DISPLAY_FILTERS.find((f) => f.id === displayFilter) ?? DISPLAY_FILTERS[0];
  const overlayStyle = buildOverlayStyle(activePreset.gridType, gridIntensity);
  const isGbGame = Boolean(loadedGame && /\.(gb|gbc)$/i.test(loadedGame));
  const resolvedAspect =
    aspectMode === 'gb'
      ? '10 / 9'
      : aspectMode === 'gba'
        ? '3 / 2'
        : aspectMode === 'fill'
          ? 'auto'
          : isGbGame
            ? '10 / 9'
            : '3 / 2';
  const maxWidthPx = screenSize === 'compact' ? 480 : screenSize === 'cinema' ? 960 : 680;

  const isHandheldActive = handheldMode && status !== 'idle';

  return (
    <section className={`card ${isHandheldActive ? 'handheld-shell' : ''}`} ref={containerRef}>
      {isHandheldActive ? (
        <div className="handheld-topbar">
          <div className="row" style={{ gap: '0.35rem', flexWrap: 'nowrap', minWidth: 0 }}>
            <button
              type="button"
              className="handheld-icon-btn"
              onClick={() => setHandheldMode(false)}
              title="Exit full-screen handheld view (game keeps running)"
            >
              <ArrowLeft size={14} />
              Exit
            </button>
            <span className="handheld-title">{loadedGame ?? 'OpenOperator'}</span>
            {stateNotice && (
              <span className="badge ok" style={{ fontSize: '0.68rem', padding: '0.14rem 0.45rem' }}>
                {stateNotice}
              </span>
            )}
          </div>
          <div className="row" style={{ gap: '0.3rem', flexWrap: 'nowrap' }}>
            <button
              type="button"
              className="handheld-icon-btn"
              onClick={togglePause}
              disabled={status !== 'running' && status !== 'paused'}
              aria-label={status === 'paused' ? 'Resume' : 'Pause'}
            >
              {status === 'paused' ? <Play size={13} /> : <Pause size={13} />}
            </button>
            <button
              type="button"
              className="handheld-icon-btn"
              onClick={cycleSpeed}
              title="Fast-forward speed"
            >
              <span className="mono">{speed}×</span>
            </button>
            <button
              type="button"
              className="handheld-icon-btn"
              onClick={toggleMute}
              aria-label={muted ? 'Unmute' : 'Mute'}
            >
              {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            </button>
            <button
              type="button"
              className="handheld-icon-btn"
              onClick={() => setShowSettings(true)}
              aria-label="Settings"
            >
              <Settings size={13} />
            </button>
          </div>
        </div>
      ) : (
        <div className="card-header">
          <div className="row">
            <h2 className="card-title">
              <Play size={16} style={{ color: 'var(--accent)' }} />
              {loadedGame ? loadedGame : 'mGBA Player'}
            </h2>
            {loadedGame && (
              <span className="badge">{activePreset.label}</span>
            )}
            {settings.useLocalSaveForDeadBattery && (
              <span className="badge warn">Local Save + Mac RTC</span>
            )}
            {gamepadName && (
              <span className="badge ok" title={gamepadName}>
                <Gamepad2 size={12} /> Controller
              </span>
            )}
            {stateNotice && <span className="badge ok">{stateNotice}</span>}
          </div>
          <div className="row">
            {status !== 'idle' && (
              <button
                type="button"
                onClick={() => {
                  setShowTouchPad(true);
                  setHandheldMode(true);
                }}
                title="Enter mobile handheld layout (screen at top, controls at bottom)"
              >
                <Smartphone size={14} />
                Handheld
              </button>
            )}
            <button
              type="button"
              className={settings.forceLocalDeviceRtc ? 'primary' : undefined}
              onClick={() => {
                const next = !settings.forceLocalDeviceRtc;
                onUpdateSettings({ forceLocalDeviceRtc: next });
                if (next && status !== 'idle') {
                  void handleSyncGameClock();
                } else {
                  flashNotice(next ? 'Force Local RTC: ON' : 'Force Local RTC: OFF');
                }
              }}
              disabled={busy}
              title="Force local ROMs to sync their in-game RTC (and Pokémon Gold/Silver/Crystal Pokégear) with your computer or phone clock"
            >
              <Clock size={14} />
              Force RTC: {settings.forceLocalDeviceRtc ? 'ON' : 'OFF'}
            </button>
            {status !== 'idle' && (
              <button
                type="button"
                onClick={() => void handleSyncGameClock()}
                disabled={busy}
                title="Force-sync the running game's RTC & Pokégear clock to your computer/phone's exact current weekday and time right now"
              >
                <Clock size={14} />
                Sync Time
              </button>
            )}
            <button
              onClick={() => setShowSettings(true)}
              title="Open Player & Cartridge Settings"
            >
              <Settings size={14} />
              Settings
            </button>
            {onPickLocalFolder && (
              <button
                type="button"
                onClick={onPickLocalFolder}
                disabled={busy}
                title="Open a local game folder (automatically loads ROM + connected .sav / .local.sav + .rtc)"
              >
                <FolderOpen size={14} />
                Open Folder
              </button>
            )}
            <label
              style={{
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '0.4rem',
                padding: '0.52rem 0.92rem',
                borderRadius: 10,
                border: '1px solid var(--border)',
                background: 'var(--surface-2)',
                fontSize: '0.855rem',
                fontWeight: 550,
              }}
              title="Open a local .gb / .gbc / .gba ROM (you can also select its .sav file at the same time)"
            >
              <Upload size={14} />
              Open ROM
              <input
                type="file"
                multiple
                accept=".gb,.gbc,.gba,.sav,.srm"
                onChange={handleLocalRomPick}
                style={{ display: 'none' }}
              />
            </label>
            {status !== 'idle' && (
              <label
                style={{
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  padding: '0.52rem 0.82rem',
                  borderRadius: 10,
                  border: '1px solid var(--border)',
                  background: 'var(--surface-2)',
                  fontSize: '0.855rem',
                  fontWeight: 550,
                }}
                title="Load a .sav / .srm save file into the active ROM"
              >
                <FolderInput size={14} />
                Load .sav
                <input
                  type="file"
                  accept=".sav,.srm"
                  onChange={handleImportSavePick}
                  style={{ display: 'none' }}
                />
              </label>
            )}
            {onForceRedumpRom && (
              <button
                onClick={onForceRedumpRom}
                disabled={busy}
                title="Bypass local ROM cache and re-dump fresh from the inserted cartridge"
              >
                <RotateCcw size={14} />
                Force Re-dump
              </button>
            )}
            <button
              className="primary"
              onClick={onLoadRomFromCart}
              disabled={busy}
              title="Launch inserted cartridge (uses verified local ROM cache when valid)"
            >
              <Play size={14} />
              Play Cartridge
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="banner error" style={{ marginBottom: isHandheldActive ? '0.25rem' : '0.85rem' }}>
          <span>{errorMsg}</span>
        </div>
      )}

      {!isHandheldActive && folderGames.length > 0 && (
        <div
          style={{
            marginBottom: '0.85rem',
            padding: '0.7rem 0.85rem',
            borderRadius: 12,
            background: 'rgba(15, 22, 32, 0.78)',
            border: '1px solid var(--border)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.55rem',
          }}
        >
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-soft)' }}>
              Folder Games ({folderGames.length}) — loads ROM + connected <code>.sav</code> / <code>.rtc</code>
            </span>
          </div>
          <div style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap' }}>
            {folderGames.map((g) => {
              const isActive = g.id === activeFolderGameId;
              return (
                <div
                  key={g.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.6rem',
                    padding: '0.45rem 0.65rem',
                    borderRadius: 10,
                    background: isActive ? 'rgba(52, 211, 153, 0.12)' : 'rgba(255, 255, 255, 0.03)',
                    border: isActive
                      ? '1px solid rgba(52, 211, 153, 0.5)'
                      : '1px solid var(--border)',
                  }}
                >
                  {g.coverDataUrl && (
                    <img
                      src={g.coverDataUrl}
                      alt=""
                      style={{
                        width: 30,
                        height: 30,
                        objectFit: 'cover',
                        borderRadius: 6,
                        border: '1px solid var(--border)',
                      }}
                    />
                  )}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.12rem' }}>
                    <div className="row" style={{ gap: '0.35rem' }}>
                      <strong style={{ fontSize: '0.83rem' }}>{g.displayTitle}</strong>
                      <span className="badge mono" style={{ fontSize: '0.66rem', padding: '0.1rem 0.4rem' }}>
                        {g.platform}
                      </span>
                    </div>
                    <span className="muted" style={{ fontSize: '0.72rem' }}>
                      {g.saveFileName
                        ? `Save: ${g.saveFileName}${g.rtcFileName ? ' + .rtc' : ''}`
                        : 'No .sav found yet (will create on save)'}
                    </span>
                  </div>
                  {onLaunchFolderGame && (
                    <button
                      type="button"
                      className={isActive ? undefined : 'primary'}
                      style={{ padding: '0.36rem 0.68rem', fontSize: '0.78rem' }}
                      disabled={busy}
                      onClick={() => onLaunchFolderGame(g)}
                    >
                      <Play size={12} />
                      {isActive && status !== 'idle' ? 'Reload' : 'Play'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Clean distraction-free gameplay stage — ALWAYS FIRST (TOP ON MOBILE) */}
      <div className="player-stage">
        <div
          className="player-stage-inner"
          style={{
            position: 'relative',
            width: '100%',
            height: aspectMode === 'fill' ? '100%' : 'auto',
            maxWidth: aspectMode === 'fill' ? '100%' : maxWidthPx,
            aspectRatio: resolvedAspect,
            display: status === 'idle' ? 'none' : 'block',
          }}
        >
          <canvas
            ref={canvasRef}
            width={480}
            height={320}
            tabIndex={0}
            style={{
              width: '100%',
              height: '100%',
              imageRendering: crispPixels ? 'pixelated' : 'auto',
              filter: activePreset.cssFilter,
              display: 'block',
              outline: 'none',
            }}
          />
          {overlayStyle && (
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: 0,
                pointerEvents: 'none',
                ...overlayStyle,
              }}
            />
          )}
        </div>
        {status === 'idle' && (
          <div className="muted" style={{ textAlign: 'center', padding: '2rem 1.25rem' }}>
            <div style={{ fontSize: '1.05rem', fontWeight: 650, color: 'var(--text)', marginBottom: '0.4rem' }}>
              Ready to play offline
            </div>
            <div style={{ maxWidth: 440, margin: '0 auto', lineHeight: 1.5 }}>
              Click <strong>Play Cartridge</strong> to launch your inserted GB / GBC / GBA game, or tap{' '}
              <strong>Open ROM</strong> to play any local ROM (select ROM + <code>.sav</code> together to continue an existing save).
            </div>
          </div>
        )}
        {status === 'loading' && (
          <div className="muted" style={{ position: 'absolute', bottom: 16 }}>
            Starting mGBA core…
          </div>
        )}
      </div>

      {isHandheldActive ? (
        <div className="handheld-utility-bar" aria-label="Save states and cartridge write-back">
          <div className="row" style={{ gap: '0.28rem', flexWrap: 'nowrap' }}>
            <button
              type="button"
              onClick={() => setSaveSlot((s) => (s === 1 ? 2 : s === 2 ? 3 : 1))}
              title="Cycle save state slot"
            >
              Slot S{saveSlot}
            </button>
            <button type="button" onClick={handleSaveState} disabled={status !== 'running' && status !== 'paused'}>
              Save
            </button>
            <button type="button" onClick={handleLoadState} disabled={status !== 'running' && status !== 'paused'}>
              Load
            </button>
          </div>
          <div className="row" style={{ gap: '0.28rem', flexWrap: 'nowrap' }}>
            <button
              type="button"
              onClick={() => void handleSyncGameClock()}
              disabled={busy}
              title="Save inside the game first, then tap to sync game RTC & Pokémon Gold/Silver/Crystal Pokégear to your phone/computer clock"
            >
              <Clock size={12} />
              Sync Time
            </button>
            {canSaveToFolder && onSaveToFolder && (
              <button
                type="button"
                className={canSyncToCart ? undefined : 'primary'}
                onClick={handleSaveBackToFolder}
                disabled={busy}
                title="Write updated .sav (and .local.rtc) back into your opened local folder"
              >
                <Save size={12} />
                Save Folder
              </button>
            )}
            {canSyncToCart ? (
              <button
                type="button"
                className="primary"
                onClick={handleSyncToCart}
                disabled={busy}
                title="Write live in-game save directly back onto the physical cartridge in your Epilogue GB Operator"
              >
                <Save size={12} />
                Write to Cart
              </button>
            ) : canWebUsbInBrowser && onConnectReader ? (
              <button
                type="button"
                className="primary"
                onClick={onConnectReader}
                disabled={busy}
                title="Connect plugged-in Epilogue GB Operator over USB-C (WebUSB) to write save back to cartridge"
              >
                <Usb size={12} />
                Link Reader
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void handleExportSaveFile()}
              title="Share or export standard hardware-compatible .sav (for iCloud Drive / RetroArch / Epilogue Playback)"
            >
              <Share2 size={12} />
              Share .sav
            </button>
            <label className="util-file-label" title="Load a .sav / .srm file into this game">
              <FolderInput size={12} />
              Load .sav
              <input
                type="file"
                accept=".sav,.srm"
                onChange={handleImportSavePick}
                style={{ display: 'none' }}
              />
            </label>
          </div>
        </div>
      ) : (
        <>
          {/* Playback-style sleek control dock */}
          <div className="player-dock">
            <div className="row" style={{ gap: '0.35rem' }}>
              <button
                onClick={togglePause}
                disabled={status !== 'running' && status !== 'paused'}
                title={status === 'paused' ? 'Resume' : 'Pause'}
              >
                {status === 'paused' ? <Play size={14} /> : <Pause size={14} />}
              </button>
              <button onClick={handleReset} disabled={status !== 'running' && status !== 'paused'} title="Reset">
                <RotateCcw size={14} />
              </button>
              <button onClick={stopEmulator} disabled={status === 'idle'} title="Stop (auto-syncs save if enabled)">
                <Square size={14} />
              </button>
              <button
                onMouseDown={() => setRewindActive(true)}
                onMouseUp={() => setRewindActive(false)}
                onMouseLeave={() => rewinding && setRewindActive(false)}
                disabled={status !== 'running'}
                className={rewinding ? 'primary' : undefined}
                title="Hold to rewind"
              >
                <Rewind size={14} />
              </button>
              <button onClick={cycleSpeed} disabled={status === 'idle'} title="Fast forward speed">
                <FastForward size={14} />
                <span className="mono" style={{ fontSize: '0.78rem' }}>{speed}×</span>
              </button>
              <button onClick={toggleMute} disabled={status === 'idle'} title="Mute / Unmute">
                {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={muted ? 0 : volume}
                onChange={(e) => handleVolumeChange(Number(e.target.value))}
                style={{ width: 78 }}
                aria-label="Volume"
                disabled={status === 'idle'}
              />
            </div>

            <div className="row" style={{ gap: '0.35rem' }}>
              <div className="segmented" aria-label="Save state slot">
                {([1, 2, 3] as const).map((s) => (
                  <button
                    key={s}
                    className={saveSlot === s ? 'active' : ''}
                    onClick={() => setSaveSlot(s)}
                    disabled={status === 'idle'}
                  >
                    S{s}
                  </button>
                ))}
              </div>
              <button onClick={handleSaveState} disabled={status !== 'running' && status !== 'paused'}>
                Save
              </button>
              <button onClick={handleLoadState} disabled={status !== 'running' && status !== 'paused'}>
                Load
              </button>
              <button
                onClick={() => void handleSyncGameClock()}
                disabled={status === 'idle' || busy}
                title="Save inside the game first, then click to align RTC & Pokémon Gold/Silver/Crystal Pokégear to your computer/phone clock"
              >
                <Clock size={14} />
                Sync Time
              </button>
              <button
                onClick={() => void handleExportSaveFile()}
                disabled={status === 'idle'}
                title="Export or share clean hardware-standard .sav file (for iCloud Drive / RetroArch / Epilogue Playback)"
              >
                <Download size={14} />
                Export .sav
              </button>
              <button onClick={handleFullscreen} disabled={status === 'idle'} title="Fullscreen / Handheld view">
                <Maximize2 size={14} />
              </button>
              <button
                onClick={() => setShowTouchPad((v) => !v)}
                className={showTouchPad ? 'primary' : undefined}
                title="Show / hide on-screen touch controls"
              >
                <Gamepad2 size={14} />
              </button>
              {!canSyncToCart && canWebUsbInBrowser && onConnectReader && status !== 'idle' ? (
                <button
                  onClick={onConnectReader}
                  disabled={busy}
                  title="Connect plugged-in Epilogue GB Operator via USB-C (WebUSB) to write save back to cartridge"
                >
                  <Usb size={14} />
                  Link Reader
                </button>
              ) : null}
              {canSaveToFolder && onSaveToFolder && (
                <button
                  className={canSyncToCart ? undefined : 'primary'}
                  onClick={handleSaveBackToFolder}
                  disabled={status === 'idle' || busy}
                  title="Write live .sav (and .local.rtc + backup) straight back into the opened local folder"
                >
                  <Save size={14} />
                  Save to Folder
                </button>
              )}
              <button
                className="primary"
                onClick={handleSyncToCart}
                disabled={!canSyncToCart || status === 'idle' || busy}
                title="Write live save back to physical cartridge (with pre-write backup & verification)"
              >
                <Save size={14} />
                Sync Save
              </button>
            </div>
          </div>

          <div
            className="row muted"
            style={{ marginTop: '0.65rem', fontSize: '0.75rem', justifyContent: 'space-between' }}
          >
            <span>
              <strong className="mono">Arrows</strong> D-Pad ·{' '}
              <strong className="mono">X</strong> A · <strong className="mono">Z</strong> B ·{' '}
              <strong className="mono">Enter</strong> Start ·{' '}
              <strong className="mono">Backspace</strong> Select ·{' '}
              <strong className="mono">A / S</strong> L / R
            </span>
            {loadedSize > 0 && <span className="mono">{formatBytes(loadedSize)}</span>}
          </div>
        </>
      )}

      {(showTouchPad || isHandheldActive) && (
        <div className="touch-pad" aria-label="On-screen touch controls">
          <div className="touch-shoulders">
            <button
              type="button"
              className="touch-btn touch-shoulder-btn"
              onPointerDown={touchPress('L')}
              onPointerUp={touchRelease('L')}
              onPointerCancel={touchRelease('L')}
            >
              L
            </button>
            <button
              type="button"
              className="touch-btn touch-shoulder-btn"
              onPointerDown={touchPress('R')}
              onPointerUp={touchRelease('R')}
              onPointerCancel={touchRelease('R')}
            >
              R
            </button>
          </div>
          <div className="touch-main-row">
            <div
              ref={dpadZoneRef}
              className="dpad-zone"
              role="group"
              aria-label="Directional Pad (slide thumb for directions and diagonals)"
              onPointerDown={handleDpadPointerDown}
              onPointerMove={handleDpadPointerMove}
              onPointerUp={handleDpadPointerUp}
              onPointerCancel={handleDpadPointerUp}
            >
              <div className={`dpad-arm dpad-up ${activeDpadDirs.has('Up') ? 'active' : ''}`}>▲</div>
              <div className={`dpad-arm dpad-left ${activeDpadDirs.has('Left') ? 'active' : ''}`}>◀</div>
              <div className="dpad-center" />
              <div className={`dpad-arm dpad-right ${activeDpadDirs.has('Right') ? 'active' : ''}`}>▶</div>
              <div className={`dpad-arm dpad-down ${activeDpadDirs.has('Down') ? 'active' : ''}`}>▼</div>
            </div>
            <div
              ref={abZoneRef}
              className="ab-zone"
              role="group"
              aria-label="B and A buttons (supports thumb-roll B+A)"
              onPointerDown={handleAbPointerDown}
              onPointerMove={handleAbPointerMove}
              onPointerUp={handleAbPointerUp}
              onPointerCancel={handleAbPointerUp}
            >
              <div className={`touch-btn touch-round-btn touch-b-pos ${activeAbBtns.has('B') ? 'active' : ''}`}>
                B
              </div>
              <div className={`touch-btn touch-round-btn touch-a-pos ${activeAbBtns.has('A') ? 'active' : ''}`}>
                A
              </div>
            </div>
          </div>
          <div className="touch-sys-row">
            <button
              type="button"
              className="touch-btn touch-sys-btn"
              onPointerDown={touchPress('Select')}
              onPointerUp={touchRelease('Select')}
              onPointerCancel={touchRelease('Select')}
            >
              SELECT
            </button>
            <button
              type="button"
              className="touch-btn touch-sys-btn"
              onPointerDown={touchPress('Start')}
              onPointerUp={touchRelease('Start')}
              onPointerCancel={touchRelease('Start')}
            >
              START
            </button>
          </div>
        </div>
      )}

      {/* ============================================================
          Modern Categorized Settings Modal (OpenEmu / Playback style)
          ============================================================ */}
      {showSettings && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Player Settings"
          onClick={() => setShowSettings(false)}
        >
          <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="row" style={{ gap: '0.55rem' }}>
                <Settings size={17} style={{ color: 'var(--accent)' }} />
                <strong style={{ fontSize: '1rem' }}>Settings</strong>
              </div>
              <button
                onClick={() => setShowSettings(false)}
                aria-label="Close settings"
                style={{ padding: '0.35rem 0.5rem' }}
              >
                <X size={16} />
              </button>
            </div>

            <div className="modal-tabs" role="tablist">
              <button
                className={`modal-tab ${settingsTab === 'display' ? 'active' : ''}`}
                onClick={() => setSettingsTab('display')}
              >
                <Monitor size={14} /> Display
              </button>
              <button
                className={`modal-tab ${settingsTab === 'audio' ? 'active' : ''}`}
                onClick={() => setSettingsTab('audio')}
              >
                <Volume2 size={14} /> Audio &amp; Performance
              </button>
              <button
                className={`modal-tab ${settingsTab === 'saves' ? 'active' : ''}`}
                onClick={() => setSettingsTab('saves')}
              >
                <ShieldCheck size={14} /> Saves &amp; Safety
              </button>
            </div>

            <div className="modal-body">
              {settingsTab === 'display' && (
                <>
                  <div>
                    <div className="stat-label" style={{ marginBottom: '0.55rem' }}>
                      Display Mode (Analogue Pocket &amp; Retro LCDs)
                    </div>
                    <div className="filter-grid">
                      {DISPLAY_FILTERS.map((preset) => (
                        <button
                          key={preset.id}
                          className={`filter-card ${displayFilter === preset.id ? 'active' : ''}`}
                          onClick={() => handleFilterChange(preset.id)}
                        >
                          <div
                            className="filter-swatch"
                            style={{
                              background: preset.swatchGradient,
                              filter: preset.cssFilter,
                            }}
                          />
                          <div className="filter-card-title">{preset.label}</div>
                          <div className="filter-card-sub">{preset.shortDesc}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-group">
                    <div className="setting-row">
                      <div className="setting-meta">
                        <span className="setting-label">Pixel Grid Intensity</span>
                        <span className="setting-desc">
                          Adjust LCD sub-pixel or scanline strength ({Math.round((gridIntensity / 0.45) * 100)}%).
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={0.45}
                        step={0.02}
                        value={gridIntensity}
                        disabled={activePreset.gridType === 'none'}
                        onChange={(e) => setGridIntensity(Number(e.target.value))}
                        style={{ width: 170 }}
                      />
                    </div>

                    <div className="setting-row">
                      <div className="setting-meta">
                        <span className="setting-label">Aspect Ratio</span>
                        <span className="setting-desc">Match original handheld proportions or stretch.</span>
                      </div>
                      <div className="segmented">
                        {([
                          ['auto', 'Auto'],
                          ['gb', '10:9 GB'],
                          ['gba', '3:2 GBA'],
                          ['fill', 'Fill'],
                        ] as const).map(([val, label]) => (
                          <button
                            key={val}
                            className={aspectMode === val ? 'active' : ''}
                            onClick={() => setAspectMode(val)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="setting-row">
                      <div className="setting-meta">
                        <span className="setting-label">Screen Size</span>
                        <span className="setting-desc">Max width of the gameplay viewport.</span>
                      </div>
                      <div className="segmented">
                        {([
                          ['compact', 'Compact'],
                          ['large', 'Large'],
                          ['cinema', 'Cinema'],
                        ] as const).map(([val, label]) => (
                          <button
                            key={val}
                            className={screenSize === val ? 'active' : ''}
                            onClick={() => setScreenSize(val)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="setting-row">
                      <div className="setting-meta">
                        <span className="setting-label">Crisp Nearest-Neighbor Pixels</span>
                        <span className="setting-desc">Keep pixel edges razor-sharp when scaling.</span>
                      </div>
                      <ToggleSwitch
                        checked={crispPixels}
                        onChange={setCrispPixels}
                        label="Crisp Nearest-Neighbor Pixels"
                      />
                    </div>
                  </div>
                </>
              )}

              {settingsTab === 'audio' && (
                <div className="setting-group">
                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">Output Volume</span>
                      <span className="setting-desc">
                        {muted ? 'Muted' : `${Math.round(volume * 100)}%`} · applies live with no reset.
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={muted ? 0 : volume}
                      onChange={(e) => handleVolumeChange(Number(e.target.value))}
                      style={{ width: 170 }}
                    />
                  </div>

                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">Mute Audio</span>
                      <span className="setting-desc">Silence emulator sound immediately without resetting.</span>
                    </div>
                    <ToggleSwitch checked={muted} onChange={() => toggleMute()} label="Mute Audio" />
                  </div>

                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">Frame Skip</span>
                      <span className="setting-desc">Increase only if audio crackles on older hardware.</span>
                    </div>
                    <div className="segmented">
                      {[0, 1, 2, 4].map((val) => (
                        <button
                          key={val}
                          className={frameSkip === val ? 'active' : ''}
                          onClick={() => handleFrameSkipChange(val)}
                        >
                          {val}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">Show FPS Counter</span>
                      <span className="setting-desc">Display live frame rate in the mGBA corner.</span>
                    </div>
                    <ToggleSwitch
                      checked={showFps}
                      onChange={handleShowFpsChange}
                      label="Show FPS Counter"
                    />
                  </div>

                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">Pause When Unfocused</span>
                      <span className="setting-desc">Automatically pause when switching to another app.</span>
                    </div>
                    <ToggleSwitch
                      checked={settings.pauseOnBlur}
                      onChange={(val) => onUpdateSettings({ pauseOnBlur: val })}
                      label="Pause When Unfocused"
                    />
                  </div>
                </div>
              )}

              {settingsTab === 'saves' && (
                <div className="setting-group">
                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">Cache ROMs Locally</span>
                      <span className="setting-desc">
                        Store verified ROMs in ~/Documents/OpenOperator for instant repeat launches.
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={settings.cacheRomsLocally}
                      onChange={(val) => onUpdateSettings({ cacheRomsLocally: val })}
                      label="Cache ROMs Locally"
                    />
                  </div>

                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">Auto-Sync Save on Stop</span>
                      <span className="setting-desc">
                        Flash updated .sav back to the same cartridge after creating a pre-write backup.
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={settings.autoSyncSaveOnStop}
                      onChange={(val) => onUpdateSettings({ autoSyncSaveOnStop: val })}
                      label="Auto-Sync Save on Stop"
                    />
                  </div>

                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">Verify Save is Read Properly</span>
                      <span className="setting-desc">
                        Perform multi-read byte-for-byte comparison when dumping .sav from the cartridge to prevent corrupt reads.
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={settings.verifySaveRead}
                      onChange={(val) => onUpdateSettings({ verifySaveRead: val })}
                      label="Verify Save is Read Properly"
                    />
                  </div>

                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">Verify Save After Writing Process</span>
                      <span className="setting-desc">
                        Read back and hash/byte-compare the cartridge save immediately after writing.
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={settings.verifySaveWrite}
                      onChange={(val) => onUpdateSettings({ verifySaveWrite: val })}
                      label="Verify Save After Writing Process"
                    />
                  </div>

                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">RTC data in save file</span>
                      <span className="setting-desc" style={{ color: settings.rtcDataInSaveFile ? 'var(--warn, #fbbf24)' : undefined }}>
                        Off by default to keep .sav files strictly standard size (32 KiB for GBC). Enabling increases file size (+48 B) and may break compatibility with real hardware, Analogue Pocket, and other emulators.
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={settings.rtcDataInSaveFile}
                      onChange={(val) => onUpdateSettings({ rtcDataInSaveFile: val })}
                      label="RTC data in save file"
                    />
                  </div>

                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">RTC Battery State Emulation</span>
                      <span className="setting-desc">
                        Mirror the physical cart&apos;s dry/healthy RTC battery state in mGBA. When off, emulated time-based events still run even if the cart battery is dry.
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={settings.emulateRtcBatteryState}
                      onChange={(val) => onUpdateSettings({ emulateRtcBatteryState: val })}
                      label="RTC Battery State Emulation"
                    />
                  </div>

                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">Force Device RTC on Local ROMs</span>
                      <span className="setting-desc">
                        On by default. Forces local ROMs (Open ROM, Choose Local Folder, and Desktop
                        Vault shelf — with or without an existing .sav file) to match your computer or
                        phone&apos;s exact weekday and time on launch, including Pokémon Gold / Silver /
                        Crystal Pokégear.
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={settings.forceLocalDeviceRtc}
                      onChange={(val) => onUpdateSettings({ forceLocalDeviceRtc: val })}
                      label="Force Device RTC on Local ROMs"
                    />
                  </div>

                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">Force Device RTC on Physical Cartridges Too</span>
                      <span className="setting-desc">
                        Off by default so physical cartridges boot their genuine hardware RTC chip
                        time. Turn on to also force physical cartridge launches in mGBA to match your
                        computer or phone clock.
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={settings.autoSyncClockOnLaunch}
                      onChange={(val) => onUpdateSettings({ autoSyncClockOnLaunch: val })}
                      label="Force Device RTC on Physical Cartridges Too"
                    />
                  </div>

                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">Dead-Battery Mode (Local Save + Mac RTC)</span>
                      <span className="setting-desc">
                        Resume from your latest local vault save with Mac clock RTC and save locally on Stop instead of flashing a dead battery.
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={settings.useLocalSaveForDeadBattery}
                      onChange={(val) => onUpdateSettings({ useLocalSaveForDeadBattery: val })}
                      label="Dead-Battery Mode"
                    />
                  </div>

                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">Auto-Save Backup Interval</span>
                      <span className="setting-desc">
                        Save a timestamped backup whenever in-game save memory changes.
                      </span>
                    </div>
                    <div className="segmented">
                      {([
                        [0, 'Off'],
                        [30, '30s'],
                        [60, '1m'],
                        [120, '2m'],
                        [300, '5m'],
                      ] as const).map(([val, label]) => (
                        <button
                          key={val}
                          className={settings.autoSaveIntervalS === val ? 'active' : ''}
                          onClick={() => onUpdateSettings({ autoSaveIntervalS: val })}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="setting-row">
                    <div className="setting-meta">
                      <span className="setting-label">Auto Save State (Resume)</span>
                      <span className="setting-desc">
                        Capture periodic mGBA save states and restore them automatically on launch.
                      </span>
                    </div>
                    <ToggleSwitch
                      checked={settings.autoSaveState}
                      onChange={(val) => {
                        onUpdateSettings({ autoSaveState: val });
                        emuRef.current?.setCoreSettings({
                          autoSaveStateEnable: val,
                          restoreAutoSaveStateOnLoad: val,
                        });
                      }}
                      label="Auto Save State (Resume)"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
