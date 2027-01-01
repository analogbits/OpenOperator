import { useCallback, useEffect, useRef, useState } from 'react';
import {
  FastForward,
  Gamepad2,
  Maximize2,
  Monitor,
  Pause,
  Play,
  RotateCcw,
  Rewind,
  Save,
  Settings,
  ShieldCheck,
  Square,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import mGBA from '@thenick775/mgba-wasm';
import type { mGBAEmulator } from '@thenick775/mgba-wasm';
import { formatBytes } from '../lib/operator';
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
  onLog?: (level: 'info' | 'warn' | 'error' | 'success', message: string, detail?: string) => void;
  busy: boolean;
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
  onLog,
  busy,
}: EmbeddedPlayerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const emuRef = useRef<mGBAEmulator | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const lastBootedRef = useRef<Uint8Array | null>(null);
  const mgbaLogRef = useRef<string[]>([]);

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
  const [showTouchPad, setShowTouchPad] = useState<boolean>(() =>
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(pointer: coarse)').matches || window.innerWidth <= 720)
  );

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
    async (rom: Uint8Array, romName: string, sav?: Uint8Array | null, savName?: string | null) => {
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

        let saveOverride: string | undefined;
        if (sav && sav.byteLength > 0) {
          const derivedSaveName = sanitizeMgbaFileName(
            savName || safeRomName.replace(/\.(gb|gbc|gba)$/i, '') + '.sav',
            safeRomName.replace(/\.(gb|gbc|gba)$/i, '') + '.sav'
          );
          saveOverride = `${paths.savePath}/${derivedSaveName}`;
          let payloadToLoad = sav;
          const isGbLike = /\.(gb|gbc)$/i.test(safeRomName);
          // Respect "RTC data in save file" (default: false) and "RTC Battery State Emulation" (default: true).
          // When rtcDataInSaveFile is OFF, strip any trailing 16/44/48-byte RTC footer so the save stays strictly standard size.
          if (isGbLike && !settings.rtcDataInSaveFile && sav.byteLength > 32768) {
            const extra = sav.byteLength - 32768;
            if (extra === 48 || extra === 44 || extra === 16) {
              payloadToLoad = sav.subarray(0, 32768);
            }
          }
          // In-memory mGBA virtual FS RTC seeding:
          // Keep .sav files strictly 32,768 B on disk when `rtcDataInSaveFile` is OFF
          // (stripped on backup/sync in App.tsx), while seeding mGBA's runtime clock
          // from the live physical cartridge RTC (falling back to Mac clock only if unavailable).
          const mirrorDry = settings.emulateRtcBatteryState && rtcBatteryDry;
          if (isGbLike && payloadToLoad.byteLength === 32768 && !mirrorDry) {
            const rtcFooter = new Uint8Array(48);
            const dv = new DataView(rtcFooter.buffer);
            let s: number;
            let m: number;
            let h: number;
            let dl: number;
            let dh: number;
            if (
              cartRtcRaw &&
              cartRtcRaw.byteLength >= 40 &&
              cartRtcRaw[1] === 0 && cartRtcRaw[2] === 0 && cartRtcRaw[3] === 0 &&
              cartRtcRaw[5] === 0 && cartRtcRaw[6] === 0 && cartRtcRaw[7] === 0
            ) {
              const srcDv = new DataView(cartRtcRaw.buffer, cartRtcRaw.byteOffset, cartRtcRaw.byteLength);
              s = srcDv.getUint32(0, true) & 0x3f;
              m = srcDv.getUint32(4, true) & 0x3f;
              h = srcDv.getUint32(8, true) & 0x1f;
              dl = srcDv.getUint32(12, true) & 0xff;
              dh = srcDv.getUint32(16, true) & 0x01;
            } else {
              const now = new Date();
              const startOfYear = new Date(now.getFullYear(), 0, 1);
              const dayOfYear = Math.min(
                511,
                Math.max(0, Math.floor((now.getTime() - startOfYear.getTime()) / 86_400_000))
              );
              s = now.getSeconds();
              m = now.getMinutes();
              h = now.getHours();
              dl = dayOfYear & 0xff;
              dh = (dayOfYear >> 8) & 0x01;
            }
            // Live registers (0x00..0x13) + latched mirror (0x14..0x27)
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
            // Unix timestamp (uint64 LE at 0x28..0x2F)
            const unixS = Math.floor(Date.now() / 1000);
            dv.setUint32(40, unixS >>> 0, true);
            dv.setUint32(44, Math.floor(unixS / 0x100000000), true);
            payloadToLoad = new Uint8Array(32768 + 48);
            payloadToLoad.set(sav.subarray(0, 32768), 0);
            payloadToLoad.set(rtcFooter, 32768);
          } else if (isGbLike && mirrorDry) {
            onLog?.('info', 'RTC Battery State Emulation: mirroring dry/halted cartridge battery in mGBA');
          }
          emu.FS.writeFile(saveOverride, payloadToLoad);
          await emu.FSSync().catch(() => {});
        }

        const ok = emu.loadGame(romPath, saveOverride);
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

        setLoadedGame(displayRomName);
        setLoadedSize(rom.byteLength);
        setStatus('running');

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
    [ensureCore, onLog, rtcBatteryDry, cartRtcRaw, settings.emulateRtcBatteryState, settings.rtcDataInSaveFile]
  );

  useEffect(() => {
    if (!romBytes || !romFileName) return;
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

  // Periodic local auto-save backup
  useEffect(() => {
    if (status !== 'running' || !canSyncToCart || settings.autoSaveIntervalS <= 0) return;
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
        onAutoBackupSave(live.slice());
        flashNotice('Auto-saved to vault');
      } catch {
        // ignore transient save read errors
      }
    }, settings.autoSaveIntervalS * 1000);
    return () => clearInterval(id);
  }, [status, canSyncToCart, settings.autoSaveIntervalS, onAutoBackupSave, flashNotice]);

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
    if (emu && canSyncToCart) {
      try {
        const live = emu.getSave();
        if (live && live.byteLength > 0) {
          if (settings.useLocalSaveForDeadBattery) {
            onAutoBackupSave(live.slice());
            flashNotice('Saved locally (Dead-Battery Mode)');
          } else if (settings.autoSyncSaveOnStop) {
            onSyncSaveToCart(live.slice(), `${loadedGame ?? 'emulator'}.sav`);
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
    lastBootedRef.current = null;
    lastAutoSavedHexRef.current = 0;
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

  const handleSyncToCart = () => {
    const emu = emuRef.current;
    if (!emu) return;
    const liveSave = emu.getSave();
    if (!liveSave || liveSave.byteLength === 0) {
      setErrorMsg('No active save data found in mGBA for this game.');
      return;
    }
    onSyncSaveToCart(liveSave.slice(), `${loadedGame ?? 'emulator'}.sav`);
  };

  const handleLocalRomPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    lastBootedRef.current = bytes;
    await bootGame(bytes, file.name, null, null);
    e.target.value = '';
  };

  const handleFullscreen = () => {
    containerRef.current?.requestFullscreen?.().catch(() => {});
  };

  const touchPress = (btn: string) => (e: React.PointerEvent) => {
    e.preventDefault();
    try {
      emuRef.current?.buttonPress(btn);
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

  return (
    <section className="card" ref={containerRef}>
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
          <button
            onClick={() => setShowSettings(true)}
            title="Open Player & Cartridge Settings"
          >
            <Settings size={14} />
            Settings
          </button>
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
          >
            <Upload size={14} />
            Open ROM
            <input
              type="file"
              accept=".gb,.gbc,.gba"
              onChange={handleLocalRomPick}
              style={{ display: 'none' }}
            />
          </label>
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

      {errorMsg && (
        <div className="banner error" style={{ marginBottom: '0.85rem' }}>
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Clean distraction-free gameplay stage */}
      <div
        style={{
          background: '#05070b',
          border: '1px solid var(--border)',
          borderRadius: 14,
          display: 'grid',
          placeItems: 'center',
          minHeight: 400,
          overflow: 'hidden',
          position: 'relative',
          marginBottom: '0.85rem',
          boxShadow: 'inset 0 0 60px rgba(0,0,0,0.65)',
        }}
      >
        <div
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
          <div className="muted" style={{ textAlign: 'center', padding: '2.5rem' }}>
            <div style={{ fontSize: '1.05rem', fontWeight: 650, color: 'var(--text)', marginBottom: '0.4rem' }}>
              Ready to play offline
            </div>
            <div style={{ maxWidth: 420, margin: '0 auto', lineHeight: 1.5 }}>
              Click <strong>Play Cartridge</strong> to launch your inserted GB / GBC / GBA game
              right here, or open any local ROM file.
            </div>
          </div>
        )}
        {status === 'loading' && (
          <div className="muted" style={{ position: 'absolute', bottom: 16 }}>
            Starting mGBA core…
          </div>
        )}
      </div>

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
          <button onClick={handleFullscreen} disabled={status === 'idle'} title="Fullscreen">
            <Maximize2 size={14} />
          </button>
          <button
            onClick={() => setShowTouchPad((v) => !v)}
            className={showTouchPad ? 'primary' : undefined}
            title="Show / hide on-screen touch controls"
          >
            <Gamepad2 size={14} />
          </button>
          <button
            className="primary"
            onClick={handleSyncToCart}
            disabled={!canSyncToCart || status === 'idle' || busy}
            title="Sync live save back to cartridge (with pre-write backup)"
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

      {showTouchPad && (
        <div className="touch-pad" aria-label="On-screen touch controls">
          <div className="touch-shoulders">
            <button
              type="button"
              className="touch-btn touch-shoulder-btn"
              onPointerDown={touchPress('L')}
              onPointerUp={touchRelease('L')}
              onPointerCancel={touchRelease('L')}
              onPointerLeave={touchRelease('L')}
            >
              L
            </button>
            <button
              type="button"
              className="touch-btn touch-shoulder-btn"
              onPointerDown={touchPress('R')}
              onPointerUp={touchRelease('R')}
              onPointerCancel={touchRelease('R')}
              onPointerLeave={touchRelease('R')}
            >
              R
            </button>
          </div>
          <div className="touch-main-row">
            <div className="touch-dpad">
              <div />
              <button
                type="button"
                className="touch-btn"
                aria-label="Up"
                onPointerDown={touchPress('Up')}
                onPointerUp={touchRelease('Up')}
                onPointerCancel={touchRelease('Up')}
                onPointerLeave={touchRelease('Up')}
              >
                ▲
              </button>
              <div />
              <button
                type="button"
                className="touch-btn"
                aria-label="Left"
                onPointerDown={touchPress('Left')}
                onPointerUp={touchRelease('Left')}
                onPointerCancel={touchRelease('Left')}
                onPointerLeave={touchRelease('Left')}
              >
                ◀
              </button>
              <div />
              <button
                type="button"
                className="touch-btn"
                aria-label="Right"
                onPointerDown={touchPress('Right')}
                onPointerUp={touchRelease('Right')}
                onPointerCancel={touchRelease('Right')}
                onPointerLeave={touchRelease('Right')}
              >
                ▶
              </button>
              <div />
              <button
                type="button"
                className="touch-btn"
                aria-label="Down"
                onPointerDown={touchPress('Down')}
                onPointerUp={touchRelease('Down')}
                onPointerCancel={touchRelease('Down')}
                onPointerLeave={touchRelease('Down')}
              >
                ▼
              </button>
              <div />
            </div>
            <div className="touch-ab">
              <button
                type="button"
                className="touch-btn touch-round-btn touch-b-btn"
                onPointerDown={touchPress('B')}
                onPointerUp={touchRelease('B')}
                onPointerCancel={touchRelease('B')}
                onPointerLeave={touchRelease('B')}
              >
                B
              </button>
              <button
                type="button"
                className="touch-btn touch-round-btn"
                onPointerDown={touchPress('A')}
                onPointerUp={touchRelease('A')}
                onPointerCancel={touchRelease('A')}
                onPointerLeave={touchRelease('A')}
              >
                A
              </button>
            </div>
          </div>
          <div className="touch-sys-row">
            <button
              type="button"
              className="touch-btn touch-sys-btn"
              onPointerDown={touchPress('Select')}
              onPointerUp={touchRelease('Select')}
              onPointerCancel={touchRelease('Select')}
              onPointerLeave={touchRelease('Select')}
            >
              SELECT
            </button>
            <button
              type="button"
              className="touch-btn touch-sys-btn"
              onPointerDown={touchPress('Start')}
              onPointerUp={touchRelease('Start')}
              onPointerCancel={touchRelease('Start')}
              onPointerLeave={touchRelease('Start')}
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
