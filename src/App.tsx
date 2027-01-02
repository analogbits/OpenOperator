import { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, BookOpen, Camera, Cpu, Gamepad2, HardDrive, HardDriveUpload, History, Play } from 'lucide-react';
import type { Cartridge } from './lib/operator/protocol';
import {
  DesktopOperator,
  MockOperator,
  OpenOperatorClient,
  applyCartridgeHardwareMode,
  formatBytes,
  formatCrc32,
  getDesktopBridge,
  isValidHardwareMode,
  listVaultBackups,
  parseCartridgeInfo,
  storeVersionedBackup,
  triggerBrowserDownload,
  writeBytesToFolder,
} from './lib/operator';
import { stripRtcFooter } from './lib/operator/OpenOperatorClient';
import {
  KNOWN_RETAIL_CRCS,
  isKnownRetailCrc,
  isSerialDisconnectedError,
  verifyCachedRomMatch,
} from './lib/operator/romHeader';
import type {
  CapabilitySummary,
  CartridgeHardwareMode,
  DirectoryPickerWindow,
  LogEntry,
  MockPreset,
  ParsedCartridgeInfo,
  SaveBackupRecord,
} from './lib/operator';
import { buildPlaySyncFileNames, recommendedEmulator } from './lib/playSync/playSync';
import type { PlaySyncSession } from './lib/playSync/playSync';
import { loadAppSettings, saveAppSettings } from './lib/settings';
import type { AppSettings } from './lib/settings';
import { crc32, mergeCartridgeSignatures } from './lib/operator/protocol';
import { ConnectionBar } from './components/ConnectionBar';
import { CartridgeInspector } from './components/CartridgeInspector';
import { SaveManager } from './components/SaveManager';
import { PlaySyncPanel } from './components/PlaySyncPanel';
import { EmbeddedPlayer } from './components/EmbeddedPlayer';
import { CameraPanel } from './components/CameraPanel';
import { PeripheralsPanel } from './components/PeripheralsPanel';
import { DiagnosticsPanel } from './components/DiagnosticsPanel';
import { FlasherPanel } from './components/FlasherPanel';
import { HelpPanel } from './components/HelpPanel';
import { ActivityLog } from './components/ActivityLog';
import {
  analyzeSaveHealth,
  compareHeaderReads,
  diffRomByBank,
  evaluateAuthenticity,
  evaluateBatteryOnlyHealth,
  evaluateRtcHealth,
  evaluateRtcTwoPhaseHealth,
  formatCrcLine,
  getBatteryKind,
  summarizeCheckStatus,
  verifyGbGlobalChecksum,
  verifyHeaderComplementChecksum,
} from './lib/operator/diagnostics';
import type { DiagnosticCheck, DiagnosticReport, SaveCondition } from './lib/operator/diagnostics';
import {
  saveBackToLocalFolderGame,
  scanFallbackFileList,
  scanLocalDirectoryHandle,
  scanNativeDesktopDirectory,
} from './lib/operator/localFolderGames';
import type { LocalFolderGame } from './lib/operator/localFolderGames';
import { parseGen2ClockInfo, patchGen2StartClock } from './lib/operator/gen2Clock';
import { decodeRtc, detectRtcFormat } from './lib/operator/rtc';

type TabId = 'inspector' | 'player' | 'saves' | 'play' | 'camera' | 'peripherals' | 'diagnostics' | 'flasher' | 'help';

const isBrowserUnsupported =
  typeof window !== 'undefined' &&
  !getDesktopBridge() &&
  !('usb' in navigator) &&
  !('serial' in navigator);

const isIosDevice =
  typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

export default function App() {
  const desktopBridge = getDesktopBridge();
  const isDesktop = Boolean(desktopBridge);

  const clientRef = useRef<OpenOperatorClient | null>(null);
  const autoConnectAttemptedRef = useRef(false);
  const disconnectLoggedRef = useRef(false);

  const [connected, setConnected] = useState(false);
  const [transportLabel, setTransportLabel] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<CapabilitySummary | null>(null);
  const [mockPreset, setMockPreset] = useState<MockPreset>('pokemon-crystal');

  const [folderHandle, setFolderHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [folderName, setFolderName] = useState<string | null>(null);
  const [folderGames, setFolderGames] = useState<LocalFolderGame[]>([]);
  const [activeFolderGame, setActiveFolderGame] = useState<LocalFolderGame | null>(null);
  const fallbackFolderInputRef = useRef<HTMLInputElement | null>(null);

  const [cart, setCart] = useState<Cartridge | null>(null);
  const [cartInfo, setCartInfo] = useState<ParsedCartridgeInfo | null>(null);
  const [coverDataUrl, setCoverDataUrl] = useState<string | null>(null);
  const [backups, setBackups] = useState<SaveBackupRecord[]>([]);
  const [cameraSaveBytes, setCameraSaveBytes] = useState<Uint8Array | null>(null);
  const [playSession, setPlaySession] = useState<PlaySyncSession | null>(null);
  const [lastPlayExportDir, setLastPlayExportDir] = useState<string | null>(null);
  const [diagReport, setDiagReport] = useState<DiagnosticReport | null>(null);
  const [diagLiveChecks, setDiagLiveChecks] = useState<DiagnosticCheck[]>([]);
  const [diagIncludeFullRom, setDiagIncludeFullRom] = useState(false);

  // Embedded mGBA player state
  const [playerRom, setPlayerRom] = useState<Uint8Array | null>(null);
  const [playerRomName, setPlayerRomName] = useState<string | null>(null);
  const [playerSave, setPlayerSave] = useState<Uint8Array | null>(null);
  const [playerSaveName, setPlayerSaveName] = useState<string | null>(null);
  const [playerRtcBatteryDry, setPlayerRtcBatteryDry] = useState(false);
  const [playerCartRtcRaw, setPlayerCartRtcRaw] = useState<Uint8Array | null>(null);
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      saveAppSettings(next);
      return next;
    });
  }, []);

  const [activeTab, setActiveTab] = useState<TabId>('inspector');
  const [busy, setBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ label: string; done: number; total: number } | null>(null);
  const [lastRomCrc, setLastRomCrc] = useState<{ local: number; device: number | null; matched: boolean | null } | null>(null);
  const [lastSaveCrc, setLastSaveCrc] = useState<{ local: number; device: number | null; matched: boolean | null } | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);

  const pushLog = useCallback((entry: LogEntry) => {
    setLogs((prev) => [entry, ...prev].slice(0, 120));
  }, []);

  const addLocalLog = useCallback(
    (level: LogEntry['level'], message: string, detail?: string) => {
      pushLog({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        timestamp: new Date().toLocaleTimeString(),
        level,
        message,
        detail,
      });
    },
    [pushLog]
  );

  const loadBackupsForFolder = useCallback(
    async (gameFolder: string) => {
      try {
        if (desktopBridge) {
          const rows = await desktopBridge.vaultListBackups(gameFolder);
          setBackups(rows.map((r) => ({ ...r, bytes: Uint8Array.from(r.bytes) })));
          return;
        }
        const list = await listVaultBackups(gameFolder);
        setBackups(list);
      } catch {
        setBackups([]);
      }
    },
    [desktopBridge]
  );

  const persistBackup = useCallback(
    async (
      gameFolder: string,
      reason: SaveBackupRecord['reason'],
      bytes: Uint8Array,
      crcValue: number
    ): Promise<SaveBackupRecord> => {
      if (desktopBridge) {
        const res = await desktopBridge.vaultSaveBackup(
          gameFolder,
          reason,
          Array.from(bytes),
          crcValue
        );
        return {
          id: `${gameFolder}/${res.fileName}`,
          gameFolder,
          fileName: res.fileName,
          timestampIso: new Date().toISOString(),
          reason,
          sizeBytes: bytes.byteLength,
          crc32Hex: res.crcHex,
          bytes: bytes.slice(),
          savedToDisk: true,
        };
      }
      return storeVersionedBackup({
        rootHandle: folderHandle,
        gameFolder,
        reason,
        bytes,
        crc32Value: crcValue,
      });
    },
    [desktopBridge, folderHandle]
  );

  const persistGameFile = useCallback(
    async (gameFolder: string, fileName: string, bytes: Uint8Array): Promise<string | null> => {
      if (desktopBridge) {
        const fullPath = await desktopBridge.vaultWriteFile(gameFolder, fileName, Array.from(bytes));
        addLocalLog('success', `Saved to vault: ${fullPath}`);
        return fullPath;
      } else if (folderHandle) {
        const subPath = folderHandle.name === gameFolder ? [] : [gameFolder];
        await writeBytesToFolder(folderHandle, subPath, fileName, bytes);
        addLocalLog(
          'success',
          `Saved to ${[folderHandle.name, ...subPath, fileName].join('/')}`
        );
        return null;
      } else {
        triggerBrowserDownload(fileName, bytes);
        addLocalLog('success', `Downloaded ${fileName}`);
        return null;
      }
    },
    [desktopBridge, folderHandle, addLocalLog]
  );

  const handleUnexpectedDisconnect = useCallback(
    (reason?: string) => {
      clientRef.current = null;
      setConnected(false);
      setTransportLabel(null);
      setCapabilities(null);
      setCart(null);
      setCartInfo(null);
      setCameraSaveBytes(null);
      setPlaySession(null);
      setProgress(null);
      setBusy(false);
      if (!disconnectLoggedRef.current) {
        disconnectLoggedRef.current = true;
        addLocalLog('warn', 'GB Operator disconnected', reason || 'Serial port closed');
      }
    },
    [addLocalLog]
  );

  // Desktop mode: listen for main-process hot-unplug / serial-port-closed events
  useEffect(() => {
    if (!desktopBridge?.onDisconnected) return;
    return desktopBridge.onDisconnected(({ reason }) => {
      handleUnexpectedDisconnect(reason);
    });
  }, [desktopBridge, handleUnexpectedDisconnect]);

  // Browser & Desktop: release open Web Serial / WebUSB handles when tab reloads or closes
  useEffect(() => {
    const releaseOnHide = () => {
      const current = clientRef.current;
      if (current) {
        clientRef.current = null;
        void current.disconnect().catch(() => {});
      }
    };
    window.addEventListener('pagehide', releaseOnHide);
    return () => {
      window.removeEventListener('pagehide', releaseOnHide);
    };
  }, []);

  const loadCoverForFolder = useCallback(
    async (
      gameFolder: string,
      platform?: string,
      rawTitle?: string,
      gameCode?: string,
      isCustomOrHack = false,
      romCrc32Hex?: string
    ) => {
      try {
        // For unofficial/rewritable flash carts or ROM hacks, never load cached retail
        // artwork or override the header title unless CRC-32 matches a known retail dump.
        if (isCustomOrHack && !isKnownRetailCrc(gameCode, romCrc32Hex)) {
          setCoverDataUrl(null);
          return;
        }
        if (desktopBridge) {
          // Always check fetchCoverArt first so cached cover.png + upgraded meta.json displayTitle both load!
          if (platform && rawTitle) {
            const fetched = await desktopBridge.fetchCoverArt(gameFolder, platform, rawTitle, gameCode, {
              isCustomOrHack,
              romCrc32Hex,
            });
            if (fetched) {
              if (fetched.displayTitle) {
                setCartInfo((prev) =>
                  prev && prev.safeFolderName === gameFolder
                    ? { ...prev, title: fetched.displayTitle! }
                    : prev
                );
              }
              if (fetched.coverBytes.length > 0) {
                const blob = new Blob([Uint8Array.from(fetched.coverBytes)], { type: 'image/png' });
                const reader = new FileReader();
                reader.onload = () =>
                  setCoverDataUrl(typeof reader.result === 'string' ? reader.result : null);
                reader.readAsDataURL(blob);
                addLocalLog(
                  'info',
                  `Loaded ${fetched.cached ? 'cached' : 'online'} artwork for ${fetched.displayTitle ?? rawTitle}`
                );
              }
              return;
            }
          }
          const bytes = await desktopBridge.vaultReadFile(gameFolder, 'cover.png');
          if (bytes && bytes.length > 0) {
            const blob = new Blob([Uint8Array.from(bytes)], { type: 'image/png' });
            const reader = new FileReader();
            reader.onload = () => setCoverDataUrl(typeof reader.result === 'string' ? reader.result : null);
            reader.readAsDataURL(blob);
            return;
          }
        }
        const cached = localStorage.getItem(`openoperator.cover.${gameFolder}`);
        setCoverDataUrl(cached || null);
      } catch {
        setCoverDataUrl(null);
      }
    },
    [desktopBridge, addLocalLog]
  );

  const handleSetCover = useCallback(
    async (file: File) => {
      if (!cartInfo) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : null;
        if (!dataUrl) return;
        setCoverDataUrl(dataUrl);
        if (desktopBridge) {
          await desktopBridge.vaultWriteFile(cartInfo.safeFolderName, 'cover.png', Array.from(bytes));
        } else {
          try {
            localStorage.setItem(`openoperator.cover.${cartInfo.safeFolderName}`, dataUrl);
          } catch {
            // ignore quota errors
          }
        }
        addLocalLog('success', `Saved local cover art for ${cartInfo.title}`);
      };
      reader.readAsDataURL(file);
    },
    [cartInfo, desktopBridge, addLocalLog]
  );

  const handleClearCover = useCallback(() => {
    if (!cartInfo) return;
    setCoverDataUrl(null);
    try {
      localStorage.removeItem(`openoperator.cover.${cartInfo.safeFolderName}`);
    } catch {
      // ignore
    }
    addLocalLog('info', `Cleared cover art for ${cartInfo.title}`);
  }, [cartInfo, addLocalLog]);

  const readSavedHardwareMode = useCallback(
    async (safeFolderName: string): Promise<CartridgeHardwareMode> => {
      let localMode: CartridgeHardwareMode = 'auto';
      try {
        const rawMap = localStorage.getItem('openoperator.hardwareModes.v1');
        if (rawMap) {
          const parsed = JSON.parse(rawMap) as Record<string, unknown>;
          if (isValidHardwareMode(parsed[safeFolderName])) {
            localMode = parsed[safeFolderName];
          }
        }
      } catch {
        // ignore storage errors
      }

      if (desktopBridge) {
        try {
          const metaBytes = await desktopBridge.vaultReadFile(safeFolderName, 'meta.json');
          if (metaBytes && metaBytes.length > 0) {
            const metaText = new TextDecoder().decode(Uint8Array.from(metaBytes));
            const meta = JSON.parse(metaText) as { hardwareMode?: unknown };
            if (isValidHardwareMode(meta?.hardwareMode)) {
              try {
                const rawMap = localStorage.getItem('openoperator.hardwareModes.v1');
                const map = rawMap ? (JSON.parse(rawMap) as Record<string, string>) : {};
                map[safeFolderName] = meta.hardwareMode;
                localStorage.setItem('openoperator.hardwareModes.v1', JSON.stringify(map));
              } catch {
                // ignore storage errors
              }
              return meta.hardwareMode;
            }
          }
        } catch {
          // ignore unreadable meta.json
        }
      }

      return localMode;
    },
    [desktopBridge]
  );

  const handleSetHardwareMode = useCallback(
    async (mode: CartridgeHardwareMode) => {
      if (!cartInfo) return;
      const folder = cartInfo.safeFolderName;
      setCartInfo((prev) => (prev ? applyCartridgeHardwareMode(prev, mode) : prev));

      try {
        const rawMap = localStorage.getItem('openoperator.hardwareModes.v1');
        const map = rawMap ? (JSON.parse(rawMap) as Record<string, string>) : {};
        if (mode === 'auto') {
          delete map[folder];
        } else {
          map[folder] = mode;
        }
        localStorage.setItem('openoperator.hardwareModes.v1', JSON.stringify(map));
      } catch {
        // ignore storage quota errors
      }

      if (desktopBridge) {
        try {
          let existingMeta: Record<string, unknown> = {};
          const metaBytes = await desktopBridge.vaultReadFile(folder, 'meta.json');
          if (metaBytes && metaBytes.length > 0) {
            const parsed = JSON.parse(new TextDecoder().decode(Uint8Array.from(metaBytes)));
            if (parsed && typeof parsed === 'object') existingMeta = parsed as Record<string, unknown>;
          }
          if (mode === 'auto') {
            delete existingMeta.hardwareMode;
          } else {
            existingMeta.hardwareMode = mode;
          }
          const outBytes = new TextEncoder().encode(JSON.stringify(existingMeta, null, 2));
          await desktopBridge.vaultWriteFile(folder, 'meta.json', Array.from(outBytes));
        } catch {
          // ignore vault write errors
        }
      }

      const modeLabel =
        mode === 'rewritable-flashcart'
          ? 'Unofficial · Rewritable cartridge'
          : mode === 'unofficial-repro'
            ? 'Unofficial · Non-rewritable cartridge'
            : mode === 'official-readonly'
              ? 'Official · Read-only cartridge'
              : 'Auto-detect (@epilogue/opsdk)';
      addLocalLog('success', `Cartridge hardware type set to ${modeLabel}`, folder);
    },
    [cartInfo, desktopBridge, addLocalLog]
  );

  const refreshCartridge = useCallback(
    async (clientOverride?: OpenOperatorClient) => {
      const client = clientOverride ?? clientRef.current;
      if (!client) return;
      setErrorBanner(null);
      setBusy(true);
      try {
        const preStatus = await client.inspectCartridge(false);
        let headerChunk: Uint8Array | undefined;
        if (preStatus.headerValid && preStatus.romSize >= 512) {
          try {
            headerChunk = await client.readHeaderChunk(preStatus);
          } catch {
            // Fall back to signature-only metadata if header read fails
          }
        }
        const status = mergeCartridgeSignatures(preStatus, client.getWarmSessionCart());
        const baseParsed = parseCartridgeInfo(status, headerChunk);
        const savedMode = baseParsed.headerValid
          ? await readSavedHardwareMode(baseParsed.safeFolderName)
          : 'auto';
        const parsed = applyCartridgeHardwareMode(baseParsed, savedMode);
        setCart(status);
        setCartInfo(parsed);
        setCoverDataUrl(null);
        setDiagReport(null);
        setDiagLiveChecks([]);
        setLastRomCrc(null);
        setLastSaveCrc(null);
        await loadBackupsForFolder(parsed.safeFolderName);
        void loadCoverForFolder(
          parsed.safeFolderName,
          parsed.platform,
          parsed.title,
          parsed.gameCode,
          parsed.isCustomOrHack,
          parsed.romCrc32Hex
        );
        addLocalLog(
          parsed.headerValid ? 'info' : 'warn',
          `Inspected cartridge: ${parsed.title} (${parsed.platform})${parsed.isCustomOrHack ? ' [Custom / Hack]' : ''}`,
          parsed.headerValid ? undefined : 'headerValid = false'
        );
      } catch (err) {
        if (isSerialDisconnectedError(err)) {
          handleUnexpectedDisconnect(err instanceof Error ? err.message : String(err));
          return;
        }
        const msg = err instanceof Error ? err.message : String(err);
        setErrorBanner(msg);
        addLocalLog('error', 'Cartridge inspection failed', msg);
      } finally {
        setBusy(false);
      }
    },
    [addLocalLog, handleUnexpectedDisconnect, loadBackupsForFolder, loadCoverForFolder, readSavedHardwareMode]
  );

  const attachClient = useCallback(
    async (client: OpenOperatorClient) => {
      disconnectLoggedRef.current = false;
      clientRef.current = client;
      setConnected(true);
      setTransportLabel(client.transportLabel);
      setCapabilities(client.getCapabilities());
      await refreshCartridge(client);
    },
    [refreshCartridge]
  );

  const handleConnect = useCallback(
    async (mode: 'desktop' | 'webusb' | 'serial' | 'mock', silent = false) => {
      if (!silent) setErrorBanner(null);
      setBusy(true);
      try {
        if (clientRef.current) {
          const prev = clientRef.current;
          clientRef.current = null;
          await prev.disconnect().catch(() => {});
        }
        let client: OpenOperatorClient;
        if (mode === 'desktop' && desktopBridge) {
          try {
            const adapter = new DesktopOperator(desktopBridge);
            await adapter.connect();
            client = await OpenOperatorClient.fromOperator(adapter, 'Native USB Serial', pushLog);
          } catch (desktopErr) {
            const msg = desktopErr instanceof Error ? desktopErr.message : String(desktopErr);
            if (/tty backend supports macOS and Linux|serialport/i.test(msg) && 'serial' in navigator) {
              client = await OpenOperatorClient.connectWebSerial(pushLog);
            } else {
              throw desktopErr;
            }
          }
        } else if (mode === 'webusb') {
          client = await OpenOperatorClient.connectWebUSB(pushLog);
        } else if (mode === 'serial') {
          client = await OpenOperatorClient.connectWebSerial(pushLog);
        } else {
          const mock = new MockOperator(mockPreset);
          client = await OpenOperatorClient.fromOperator(mock, 'Simulated GB Operator', pushLog);
        }
        await attachClient(client);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const userCancelledPicker =
          (err instanceof Error && err.name === 'NotFoundError') ||
          /no device selected|no port selected/i.test(msg);
        if (userCancelledPicker) {
          addLocalLog('info', `Connection (${mode})`, 'Device selection cancelled');
          return;
        }
        if (!silent) setErrorBanner(msg);
        addLocalLog(silent ? 'info' : 'error', `Connection (${mode})`, msg);
      } finally {
        setBusy(false);
      }
    },
    [desktopBridge, mockPreset, pushLog, attachClient, addLocalLog]
  );

  // Desktop mode: load native vault path, populate vault games shelf, and auto-connect silently once on launch
  useEffect(() => {
    if (!desktopBridge || autoConnectAttemptedRef.current) return;
    autoConnectAttemptedRef.current = true;
    void desktopBridge.getVaultRoot().then(async (root) => {
      setFolderName(root.split(/[/\\]/).pop() || 'OpenOperator');
      if (desktopBridge.scanDirectory && desktopBridge.readDirectoryFile) {
        try {
          const { games } = await scanNativeDesktopDirectory(
            {
              scanDirectory: (p) => desktopBridge.scanDirectory!(p),
              readDirectoryFile: (d, f) => desktopBridge.readDirectoryFile!(d, f),
            },
            root
          );
          if (games.length > 0) {
            setFolderGames(games);
          }
        } catch {
          // Non-fatal if vault folder is empty on first run
        }
      }
    });
    void handleConnect('desktop', true);
  }, [desktopBridge, handleConnect]);

  const handleDisconnect = async () => {
    if (!clientRef.current) return;
    disconnectLoggedRef.current = true;
    const toClose = clientRef.current;
    clientRef.current = null;
    setConnected(false);
    setTransportLabel(null);
    setCapabilities(null);
    setCart(null);
    setCartInfo(null);
    setCameraSaveBytes(null);
    setPlaySession(null);
    setBusy(true);
    try {
      await toClose.disconnect();
    } catch {
      // ignore close errors during intentional disconnect
    } finally {
      setBusy(false);
    }
  };

  const handleLaunchFolderGame = useCallback(
    async (game: LocalFolderGame) => {
      setErrorBanner(null);
      setBusy(true);
      try {
        const { romBytes, saveBytes, rtcBytes, backups: folderBackups } = await game.loadFiles();
        setActiveFolderGame(game);
        setPlayerCartRtcRaw(rtcBytes);
        setPlayerRtcBatteryDry(false);
        setPlayerRom(romBytes.slice());
        setPlayerRomName(game.romFileName);
        setPlayerSave(saveBytes);
        setPlayerSaveName(game.saveFileName);
        if (!cart && folderBackups.length > 0) {
          setBackups(folderBackups);
        }
        if (!cart && game.coverDataUrl) {
          setCoverDataUrl(game.coverDataUrl);
        }
        setActiveTab('player');
        addLocalLog(
          'success',
          `Launched ${game.displayTitle} from local folder`,
          game.saveFileName
            ? `Loaded ${game.romFileName} + ${game.saveFileName}${game.rtcFileName ? ` + ${game.rtcFileName}` : ''}`
            : `Loaded ${game.romFileName} (no existing .sav in folder yet)`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorBanner(`Failed to load game from folder: ${msg}`);
        addLocalLog('error', 'Failed to load game from folder', msg);
      } finally {
        setBusy(false);
      }
    },
    [cart, addLocalLog]
  );

  const handleSaveToLocalFolder = useCallback(
    async (liveEmulatorSaveBytes: Uint8Array) => {
      if (!activeFolderGame) return;
      try {
        const res = await saveBackToLocalFolderGame({
          game: activeFolderGame,
          liveEmulatorSaveBytes,
          keepRtcInSave: settings.rtcDataInSaveFile,
          reason: 'play-sync',
          writeNativeFile: desktopBridge?.writeDirectoryFile
            ? async (dirPath, relFile, bytes) => {
                await desktopBridge.writeDirectoryFile!(dirPath, relFile, Array.from(bytes));
              }
            : undefined,
        });
        // Update activeFolderGame's known save filenames if this created the very first .sav
        if (activeFolderGame.allSaveFileNames.length === 0 && res.writtenSaveFiles.length > 0) {
          const updated: LocalFolderGame = {
            ...activeFolderGame,
            saveFileName: res.writtenSaveFiles[0],
            allSaveFileNames: res.writtenSaveFiles,
            rtcFileName: res.writtenRtcFile ?? activeFolderGame.rtcFileName,
          };
          setActiveFolderGame(updated);
          setFolderGames((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
        }
        if (res.backupRecord) {
          setBackups((prev) => [res.backupRecord!, ...prev]);
        }
        addLocalLog(
          'success',
          `Saved ${res.writtenSaveFiles.join(', ')}${res.writtenRtcFile ? ` + ${res.writtenRtcFile}` : ''} to ${activeFolderGame.folderName}`
        );
        if (activeFolderGame.isInsideVault && desktopBridge?.runSaveSync) {
          void desktopBridge.runSaveSync('icloud', 'push').then((syncRes) => {
            if (syncRes.ok) {
              addLocalLog('success', 'Auto-synced updated vault save & RTC to iCloud / RetroArch', syncRes.summary);
            }
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorBanner(msg);
        addLocalLog('error', 'Failed to write save back to local folder', msg);
      }
    },
    [activeFolderGame, settings.rtcDataInSaveFile, desktopBridge, addLocalLog]
  );

  const openPlayableLocalFolder = useCallback(async () => {
    setErrorBanner(null);
    if (
      desktopBridge?.pickDirectory &&
      desktopBridge?.scanDirectory &&
      desktopBridge?.readDirectoryFile
    ) {
      const pickedPath = await desktopBridge.pickDirectory();
      if (!pickedPath) return;
      setBusy(true);
      try {
        const { folderName: pickedName, games } = await scanNativeDesktopDirectory(
          {
            scanDirectory: (p) => desktopBridge.scanDirectory!(p),
            readDirectoryFile: (d, f) => desktopBridge.readDirectoryFile!(d, f),
          },
          pickedPath
        );
        setFolderHandle(null);
        setFolderName(pickedName);
        setFolderGames(games);
        setBusy(false);
        if (games.length === 1) {
          await handleLaunchFolderGame(games[0]);
        } else if (games.length > 1) {
          setActiveTab('player');
          addLocalLog(
            'success',
            `Loaded ${games.length} games from ${pickedName} — click Play to launch with connected .sav`
          );
        } else {
          setErrorBanner(`No .gb, .gbc, or .gba ROM files found in "${pickedName}".`);
        }
      } catch (err) {
        setBusy(false);
        const msg = err instanceof Error ? err.message : String(err);
        setErrorBanner(msg);
      }
      return;
    }

    const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
    if (!picker) {
      fallbackFolderInputRef.current?.click();
      return;
    }
    try {
      const handle = await picker({ mode: 'readwrite' });
      setFolderHandle(handle);
      setFolderName(handle.name);
      setBusy(true);
      const discovered = await scanLocalDirectoryHandle(handle);
      setFolderGames(discovered);
      setBusy(false);

      if (discovered.length === 1) {
        await handleLaunchFolderGame(discovered[0]);
      } else if (discovered.length > 1) {
        setActiveTab('player');
        addLocalLog(
          'success',
          `Loaded ${discovered.length} games from ${handle.name} — click Play to launch with connected .sav`
        );
      } else {
        addLocalLog(
          'info',
          `Local backup folder selected: ${handle.name}`,
          'No .gb / .gbc / .gba ROM files found inside this folder yet.'
        );
      }
    } catch (err) {
      setBusy(false);
      if (err instanceof Error && err.name === 'AbortError') return;
    }
  }, [desktopBridge, handleLaunchFolderGame, addLocalLog]);

  const handleFallbackFolderInput = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (!files || files.length === 0) return;
      setErrorBanner(null);
      setBusy(true);
      try {
        const { folderName: pickedName, games } = await scanFallbackFileList(files);
        e.target.value = '';
        setFolderHandle(null);
        setFolderName(pickedName);
        setFolderGames(games);
        if (games.length === 1) {
          await handleLaunchFolderGame(games[0]);
        } else if (games.length > 1) {
          setActiveTab('player');
          addLocalLog('success', `Found ${games.length} games in ${pickedName}`);
        } else {
          setErrorBanner(`No .gb, .gbc, or .gba ROM files found in "${pickedName}".`);
        }
      } finally {
        setBusy(false);
      }
    },
    [handleLaunchFolderGame, addLocalLog]
  );

  const handlePickFolder = async () => {
    await openPlayableLocalFolder();
  };

  const handleOpenVaultInOs = async () => {
    if (desktopBridge) {
      await desktopBridge.openVaultFolder();
    }
  };

  const handleDumpRom = async () => {
    const client = clientRef.current;
    if (!client || !cart || !cartInfo) return;
    setErrorBanner(null);
    setBusy(true);
    setProgress({ label: `Dumping ${cartInfo.title} ROM…`, done: 0, total: cart.romSize });
    try {
      const result = await client.dumpRom(cart, {
        verifyCrc: true,
        onProgress: (done, total) => setProgress({ label: `Dumping ${cartInfo.title} ROM…`, done, total }),
      });
      setLastRomCrc({ local: result.localCrc32, device: result.deviceCrc32, matched: result.crcMatched });
      const { romFileName } = buildPlaySyncFileNames(cartInfo);
      await persistGameFile(cartInfo.safeFolderName, romFileName, result.bytes);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(msg);
      addLocalLog('error', 'ROM dump failed', msg);
    } finally {
      setProgress(null);
      setBusy(false);
    }
  };

  const handleDumpSave = async (reason: SaveBackupRecord['reason'] = 'manual') => {
    const client = clientRef.current;
    if (!client || !cart || !cartInfo) return;
    setErrorBanner(null);
    setBusy(true);
    try {
      const result = await client.dumpSave(cart, {
        verifyCrc: true,
        verifyMultiRead: settings.verifySaveRead,
      });
      setLastSaveCrc({ local: result.localCrc32, device: result.deviceCrc32, matched: result.crcMatched });
      const record = await persistBackup(cartInfo.safeFolderName, reason, result.bytes, result.localCrc32);
      if (desktopBridge) {
        const cleanBytes = settings.rtcDataInSaveFile
          ? result.bytes
          : stripRtcFooter(result.bytes, cartInfo.saveSizeBytes).bytes;
        await desktopBridge.vaultWriteFile(
          cartInfo.safeFolderName,
          `${cartInfo.safeFolderName}.local.sav`,
          Array.from(cleanBytes)
        );
        if (cartInfo.hasRtc && capabilities?.canReadRtc) {
          try {
            const liveRtc = await client.readRtc(cart);
            await persistRtcSidecar(cartInfo.safeFolderName, liveRtc);
          } catch {
            // non-fatal; save backup and sync still proceed
          }
        }
      }
      if (!desktopBridge && !folderHandle) {
        triggerBrowserDownload(record.fileName, result.bytes);
      }
      if (cartInfo.isPocketCamera) {
        setCameraSaveBytes(result.bytes);
      }
      await loadBackupsForFolder(cartInfo.safeFolderName);
      addLocalLog(
        'success',
        `Save backed up (${formatCrc32(result.localCrc32)})`,
        record.savedToDisk ? `Disk Vault: ${record.fileName}` : `Local Vault: ${record.fileName}`
      );
      if (desktopBridge?.runSaveSync) {
        void desktopBridge.runSaveSync().then((res) => {
          addLocalLog(res.ok ? 'info' : 'warn', 'Auto-sync across RetroArch / iCloud / Pocket SD', res.summary);
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(msg);
      addLocalLog('error', 'Save backup failed', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleClearCachedRom = useCallback(async () => {
    if (!cartInfo || !desktopBridge?.vaultDeleteFile) return;
    const { romFileName } = buildPlaySyncFileNames(cartInfo);
    try {
      const deleted = await desktopBridge.vaultDeleteFile(cartInfo.safeFolderName, romFileName);
      setLastRomCrc(null);
      addLocalLog(
        deleted ? 'success' : 'info',
        deleted
          ? `Cleared cached ROM: ${cartInfo.safeFolderName}/${romFileName}`
          : `No cached ROM found for ${cartInfo.safeFolderName}`
      );
    } catch (err) {
      addLocalLog('error', 'Failed to clear cached ROM', err instanceof Error ? err.message : String(err));
    }
  }, [cartInfo, desktopBridge, addLocalLog]);

  const handlePlayInApp = async (forceRedump = false) => {
    const client = clientRef.current;
    if (!client || !cart || !cartInfo) return;
    setErrorBanner(null);
    setBusy(true);
    try {
      const { romFileName, saveFileName } = buildPlaySyncFileNames(cartInfo);
      let romBytes: Uint8Array | null = null;
      let loadedFromCache = false;
      let liveHeaderChunk: Uint8Array | undefined;

      if (!forceRedump && settings.cacheRomsLocally && desktopBridge) {
        const cached = await desktopBridge.vaultReadFile(cartInfo.safeFolderName, romFileName);
        if (cached && cached.length > 0) {
          const cachedArr = Uint8Array.from(cached);
          // For unofficial/rewritable carts or ROM hacks, always compare cached header bytes
          // against a quick 512B live header read so stale/colliding builds are never launched.
          if (cart.headerValid && cart.romSize >= 512) {
            try {
              liveHeaderChunk = await client.readHeaderChunk(cart);
            } catch (hdrErr) {
              if (isSerialDisconnectedError(hdrErr)) throw hdrErr;
            }
          }
          const check = verifyCachedRomMatch(cachedArr, cart.romSize, cartInfo.platform, liveHeaderChunk);
          if (check.ok) {
            romBytes = cachedArr;
            loadedFromCache = true;
            const localCrc = crc32(romBytes);
            const crcHex = formatCrc32(localCrc);
            setLastRomCrc({ local: localCrc, device: null, matched: null });
            setCartInfo((prev) =>
              prev && prev.safeFolderName === cartInfo.safeFolderName
                ? {
                    ...prev,
                    romCrc32Hex: crcHex,
                    isCustomOrHack:
                      prev.isCustomOrHack ||
                      (Boolean(prev.gameCode) &&
                        prev.gameCode.toUpperCase() in KNOWN_RETAIL_CRCS &&
                        !isKnownRetailCrc(prev.gameCode, crcHex) &&
                        prev.flashcart),
                  }
                : prev
            );
            addLocalLog('info', `Verified & loaded ${romFileName} from local vault cache (CRC ${crcHex})`);
          } else {
            addLocalLog(
              'warn',
              `Ignoring cached ROM "${romFileName}" — re-dumping fresh`,
              check.reason
            );
          }
        }
      } else if (forceRedump) {
        addLocalLog('info', `Force Re-dump: bypassing vault cache for ${romFileName}`);
      }

      if (!romBytes) {
        setProgress({ label: `Loading ${cartInfo.title} into embedded mGBA…`, done: 0, total: cart.romSize });
        const romResult = await client.dumpRom(cart, {
          verifyCrc: true,
          onProgress: (done, total) =>
            setProgress({ label: `Loading ${cartInfo.title} into embedded mGBA…`, done, total }),
        });
        romBytes = romResult.bytes;
        const crcHex = formatCrc32(romResult.localCrc32);
        setLastRomCrc({ local: romResult.localCrc32, device: romResult.deviceCrc32, matched: romResult.crcMatched });
        setCartInfo((prev) =>
          prev && prev.safeFolderName === cartInfo.safeFolderName
            ? {
                ...prev,
                romCrc32Hex: crcHex,
                isCustomOrHack:
                  prev.isCustomOrHack ||
                  (Boolean(prev.flashcart || prev.counterfeit) &&
                    Boolean(prev.gameCode) &&
                    prev.gameCode.toUpperCase() in KNOWN_RETAIL_CRCS &&
                    !isKnownRetailCrc(prev.gameCode, crcHex)),
              }
            : prev
        );
        if (settings.cacheRomsLocally && desktopBridge) {
          await desktopBridge.vaultWriteFile(cartInfo.safeFolderName, romFileName, Array.from(romBytes));
          addLocalLog('success', `Cached ${romFileName} (CRC ${crcHex}) in local vault`);
        }
      }

      let saveBytes: Uint8Array | null = null;
      if (cart.saveSize > 0) {
        const localSaveName = `${cartInfo.safeFolderName}.local.sav`;
        if (settings.useLocalSaveForDeadBattery && desktopBridge) {
          const canonical = await desktopBridge.vaultReadFile(cartInfo.safeFolderName, localSaveName);
          if (canonical && canonical.length > 0) {
            saveBytes = Uint8Array.from(canonical);
            addLocalLog('info', `Dead-Battery Mode: resumed from ${localSaveName}`);
          }
        }
        if (!saveBytes) {
          const saveResult = await client.dumpSave(cart, {
            verifyCrc: true,
            verifyMultiRead: settings.verifySaveRead,
          });
          saveBytes = saveResult.bytes;
          setLastSaveCrc({ local: saveResult.localCrc32, device: saveResult.deviceCrc32, matched: saveResult.crcMatched });
          await persistBackup(cartInfo.safeFolderName, 'play-sync', saveResult.bytes, saveResult.localCrc32);
          await loadBackupsForFolder(cartInfo.safeFolderName);
        }
      }

      // Read live physical RTC state so mGBA starts from the real cartridge clock
      // and mirrors dry battery state when "RTC Battery State Emulation" is enabled.
      let dryBattery = false;
      let liveRtcRaw: Uint8Array | null = null;
      if (cartInfo.hasRtc && capabilities?.canReadRtc) {
        try {
          if (settings.emulateRtcBatteryState) {
            const { first, second } = await client.checkRtcTick(cart, 1200);
            liveRtcRaw = second;
            const rtcHealth = evaluateRtcHealth(cartInfo, first, second);
            dryBattery = rtcHealth.status !== 'pass';
            addLocalLog(
              dryBattery ? 'warn' : 'info',
              `RTC battery check: ${rtcHealth.summary}`,
              dryBattery ? 'Embedded mGBA will mirror dry battery state.' : 'Using live cartridge RTC in mGBA.'
            );
          } else {
            liveRtcRaw = await client.readRtc(cart);
          }
        } catch (rtcErr) {
          if (isSerialDisconnectedError(rtcErr)) throw rtcErr;
        }
      }

      // Release warm hardware session now that ROM + save + RTC are loaded into embedded mGBA
      await client.closeWarmSession('emulator launch').catch(() => {});

      setActiveFolderGame(null);
      setPlayerCartRtcRaw(liveRtcRaw);
      setPlayerRtcBatteryDry(dryBattery);
      if (liveRtcRaw) {
        await persistRtcSidecar(cartInfo.safeFolderName, liveRtcRaw);
      }
      setPlayerRom(romBytes.slice());
      setPlayerRomName(romFileName);
      setPlayerSave(saveBytes);
      setPlayerSaveName(saveBytes ? saveFileName : null);
      setActiveTab('player');
      addLocalLog(
        'success',
        `Launched ${cartInfo.title} in embedded mGBA${loadedFromCache ? ' (verified cache)' : forceRedump ? ' (forced re-dump)' : ''}`
      );
    } catch (err) {
      if (isSerialDisconnectedError(err)) {
        handleUnexpectedDisconnect(err instanceof Error ? err.message : String(err));
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(msg);
      addLocalLog('error', 'Failed to launch cartridge in embedded mGBA', msg);
    } finally {
      setProgress(null);
      setBusy(false);
    }
  };

  const handleAutoBackupSave = useCallback(
    async (liveBytes: Uint8Array) => {
      if (!cartInfo) return;
      try {
        // Keep .sav strictly standard size by default unless "RTC data in save file" is enabled
        const normalized = settings.rtcDataInSaveFile
          ? liveBytes
          : stripRtcFooter(liveBytes, cartInfo.saveSizeBytes).bytes;
        const sum = crc32(normalized);
        // Always update the canonical .local.sav so Dead-Battery Mode resumes your EXACT latest progress
        if (desktopBridge) {
          await desktopBridge.vaultWriteFile(
            cartInfo.safeFolderName,
            `${cartInfo.safeFolderName}.local.sav`,
            Array.from(normalized)
          );
        }
        await persistBackup(cartInfo.safeFolderName, 'play-sync', normalized, sum);
        await loadBackupsForFolder(cartInfo.safeFolderName);
        addLocalLog('info', `Auto-saved backup (${formatCrc32(sum)}, ${normalized.byteLength} B)`);
      } catch (err) {
        addLocalLog('warn', 'Auto-save backup failed', err instanceof Error ? err.message : String(err));
      }
    },
    [cartInfo, desktopBridge, persistBackup, loadBackupsForFolder, addLocalLog, settings.rtcDataInSaveFile]
  );

  const persistRtcSidecar = useCallback(
    async (gameFolder: string, raw64: Uint8Array | null) => {
      if (!desktopBridge || !raw64 || raw64.byteLength < 40) return;
      const isU32 =
        raw64[1] === 0 && raw64[2] === 0 && raw64[3] === 0 &&
        raw64[5] === 0 && raw64[6] === 0 && raw64[7] === 0;
      if (!isU32) return;
      const srcDv = new DataView(raw64.buffer, raw64.byteOffset, raw64.byteLength);
      const s = srcDv.getUint32(0, true) & 0x3f;
      const m = srcDv.getUint32(4, true) & 0x3f;
      const h = srcDv.getUint32(8, true) & 0x1f;
      const dl = srcDv.getUint32(12, true) & 0xff;
      const dh = srcDv.getUint32(16, true) & 0xc1;
      // Encode 48-byte mGBA .rtc sidecar (separate from .sav so .sav stays strictly 32 KiB)
      const rtc48 = new Uint8Array(48);
      const dv = new DataView(rtc48.buffer);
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
      await desktopBridge.vaultWriteFile(gameFolder, `${gameFolder}.local.rtc`, Array.from(rtc48));
    },
    [desktopBridge]
  );

  const handleSafeWriteSave = async (bytes: Uint8Array, sourceLabel: string, markPlaySync = false) => {
    const client = clientRef.current;
    if (!client || !cart || !cartInfo) return;
    setErrorBanner(null);
    setBusy(true);
    setProgress({ label: `Writing ${sourceLabel} to cartridge…`, done: 0, total: bytes.byteLength });
    try {
      const result = await client.safeWriteSave({
        expectedCart: cart,
        data: bytes,
        verifyAfterWrite: settings.verifySaveWrite,
        preserveHardwareRtc: Boolean(cartInfo.hasRtc),
        onBeforeWriteBackup: async (prevBytes, _sessionCart, prevCrc) => {
          await persistBackup(cartInfo.safeFolderName, 'pre-write', prevBytes, prevCrc);
        },
        onProgress: (done, total) =>
          setProgress({ label: `Writing ${sourceLabel} to cartridge…`, done, total }),
      });

      setLastSaveCrc({
        local: result.writtenCrc32,
        device: result.verifiedCrc32,
        matched: result.verified,
      });

      if (result.liveRtcRaw) {
        setPlayerCartRtcRaw(result.liveRtcRaw);
      }

      // Keep canonical .local.sav (+ separate .local.rtc sidecar) aligned with the EXACT calibrated
      // save & live post-write cartridge RTC BEFORE running runSaveSync(), so Analogue Pocket,
      // iCloud / Mac RetroArch, and OpenOperator stay 100% in lockstep and continue ticking!
      if (desktopBridge) {
        const cleanWritten = result.writtenSaveBytes;
        await desktopBridge.vaultWriteFile(
          cartInfo.safeFolderName,
          `${cartInfo.safeFolderName}.local.sav`,
          Array.from(cleanWritten)
        );
        const freshRtc = result.liveRtcRaw ?? playerCartRtcRaw;
        if (cartInfo.hasRtc && freshRtc) {
          await persistRtcSidecar(cartInfo.safeFolderName, freshRtc);
        }
      }

      await loadBackupsForFolder(cartInfo.safeFolderName);

      if (markPlaySync) {
        setPlaySession((prev) => (prev ? { ...prev, syncedBackAtIso: new Date().toISOString() } : prev));
      }
      addLocalLog(
        result.verified === false ? 'warn' : 'success',
        `Restored ${sourceLabel} to ${cartInfo.title}`,
        `CRC ${formatCrc32(result.writtenCrc32)}`
      );
      if (desktopBridge?.runSaveSync) {
        void desktopBridge.runSaveSync().then((res) => {
          addLocalLog(res.ok ? 'info' : 'warn', 'Auto-sync across RetroArch / iCloud / Pocket SD', res.summary);
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(msg);
      addLocalLog('error', 'Save write aborted/failed', msg);
    } finally {
      setProgress(null);
      setBusy(false);
    }
  };

  const handleStartPlaySync = async () => {
    const client = clientRef.current;
    if (!client || !cart || !cartInfo) return;
    setErrorBanner(null);
    setBusy(true);
    try {
      setProgress({ label: `Preparing ${cartInfo.title} ROM…`, done: 0, total: cart.romSize });
      const romResult = await client.dumpRom(cart, {
        verifyCrc: true,
        onProgress: (done, total) =>
          setProgress({ label: `Preparing ${cartInfo.title} ROM…`, done, total }),
      });
      setLastRomCrc({ local: romResult.localCrc32, device: romResult.deviceCrc32, matched: romResult.crcMatched });

      let initialSaveCrcHex = 'NONE';
      const { romFileName, saveFileName } = buildPlaySyncFileNames(cartInfo);
      const romFullPath = await persistGameFile(cartInfo.safeFolderName, romFileName, romResult.bytes);

      if (cart.saveSize > 0) {
        const saveResult = await client.dumpSave(cart, { verifyCrc: true });
        initialSaveCrcHex = formatCrc32(saveResult.localCrc32);
        setLastSaveCrc({ local: saveResult.localCrc32, device: saveResult.deviceCrc32, matched: saveResult.crcMatched });
        await persistBackup(cartInfo.safeFolderName, 'play-sync', saveResult.bytes, saveResult.localCrc32);
        await persistGameFile(cartInfo.safeFolderName, saveFileName, saveResult.bytes);
        await loadBackupsForFolder(cartInfo.safeFolderName);
      }

      if (desktopBridge && romFullPath) {
        const exportDir = romFullPath.replace(/[/\\][^/\\]+$/, '');
        setLastPlayExportDir(exportDir);
        await desktopBridge.openPath(exportDir);
      }

      setPlaySession({
        gameFolder: cartInfo.safeFolderName,
        romFileName,
        saveFileName,
        emulatorHint: recommendedEmulator(cartInfo.platform),
        startedAtIso: new Date().toISOString(),
        romCrc32Hex: formatCrc32(romResult.localCrc32),
        initialSaveCrc32Hex: initialSaveCrcHex,
      });
      addLocalLog('success', `Play & Sync ready for ${cartInfo.title}`, `Open in ${recommendedEmulator(cartInfo.platform)}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(msg);
      addLocalLog('error', 'Play & Sync export failed', msg);
    } finally {
      setProgress(null);
      setBusy(false);
    }
  };

  const handleReadCameraSave = async () => {
    const client = clientRef.current;
    if (!client || !cart || !cartInfo) return;
    setErrorBanner(null);
    setBusy(true);
    try {
      const result = await client.dumpSave(cart, {
        verifyCrc: true,
        verifyMultiRead: settings.verifySaveRead,
      });
      setCameraSaveBytes(result.bytes);
      addLocalLog('success', 'Extracted Pocket Camera save memory for PNG export');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(msg);
      addLocalLog('error', 'Camera extraction failed', msg);
    } finally {
      setBusy(false);
    }
  };

  const handleReadRtc = useCallback(async (silent = false): Promise<Uint8Array | null> => {
    const client = clientRef.current;
    if (!client || !cart) return null;
    if (!silent) {
      setErrorBanner(null);
      setBusy(true);
    }
    try {
      const raw = await client.readRtc(cart);
      if (!silent) {
        addLocalLog('success', 'Read 64-byte RTC register block');
      }
      return raw;
    } catch (err) {
      if (isSerialDisconnectedError(err)) {
        handleUnexpectedDisconnect(err instanceof Error ? err.message : String(err));
        return null;
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (!silent) {
        setErrorBanner(msg);
        addLocalLog('error', 'RTC read failed', msg);
      }
      return null;
    } finally {
      if (!silent) {
        setBusy(false);
      }
    }
  }, [cart, addLocalLog, handleUnexpectedDisconnect]);

  const handleBenchmarkRtc = useCallback(async () => {
    const client = clientRef.current;
    if (!client || !cart) return null;
    setErrorBanner(null);
    setBusy(true);
    try {
      addLocalLog('info', 'Running 2-phase RTC benchmark (4s USB-powered crystal test + 4s unpowered battery test)…');
      const res = await client.benchmarkRtc(cart, 4000);
      addLocalLog('success', 'Completed 2-phase RTC crystal & battery benchmark');
      return res;
    } catch (err) {
      if (isSerialDisconnectedError(err)) {
        handleUnexpectedDisconnect(err instanceof Error ? err.message : String(err));
        return null;
      }
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(msg);
      addLocalLog('error', 'RTC benchmark failed', msg);
      return null;
    } finally {
      setBusy(false);
    }
  }, [cart, addLocalLog, handleUnexpectedDisconnect]);

  const handleWriteRtc = useCallback(
    async (
      raw: Uint8Array,
      options?: { allowFlashcart?: boolean; targetDate?: Date }
    ): Promise<Uint8Array | null> => {
      const client = clientRef.current;
      if (!client || !cart || !cartInfo) return null;
      setErrorBanner(null);
      setBusy(true);
      try {
        // Explicit backup-first guard: ensure a verified save backup exists before modifying hardware RTC
        let latestSaveBytes: Uint8Array | null = null;
        if (cart.saveSize > 0) {
          addLocalLog('info', 'Reading & backing up cartridge save before syncing hardware RTC…');
          const saveSnap = await client.dumpSave(cart, {
            verifyCrc: true,
            verifyMultiRead: settings.verifySaveRead,
          });
          latestSaveBytes = saveSnap.bytes;
          await persistBackup(cartInfo.safeFolderName, 'pre-write', saveSnap.bytes, saveSnap.localCrc32);
          await loadBackupsForFolder(cartInfo.safeFolderName);
        }
        const verified = await client.writeRtcAndVerify(cart, raw, options);
        await persistRtcSidecar(cartInfo.safeFolderName, verified);

        // For Pokémon Gold/Silver/Crystal (EN), automatically patch wStartDay/Hour/Min/Sec inside .sav
        // (and recompute the 16-bit checksum) so Pokégear matches the laptop clock immediately —
        // zero manual Down + Select + B passcode step required!
        const gen2Variant: 'gs' | 'crystal' | null =
          cartInfo.platform === 'GBC'
            ? /^(AAX|AAU)/.test(cartInfo.gameCode)
              ? 'gs'
              : /^BYT/.test(cartInfo.gameCode)
                ? 'crystal'
                : null
            : null;
        let finalVerifiedRtc = verified;
        if (gen2Variant && latestSaveBytes && options?.targetDate) {
          const fmt = detectRtcFormat(cartInfo.platform, cartInfo.hasRtc);
          const dec = decodeRtc(verified, fmt);
          if (dec.valid && fmt === 'mbc3') {
            const patched = patchGen2StartClock(
              latestSaveBytes,
              { day: dec.day, hour: dec.hour, minute: dec.minute, second: dec.second },
              options.targetDate,
              gen2Variant
            );
            if (patched) {
              const infoCheck = parseGen2ClockInfo(patched.bytes, gen2Variant);
              if (infoCheck?.checksumValid) {
                // CRITICAL: keep preserveHardwareRtc = true so if writeSave() stalls or halts
                // the MBC3 RTC registers during the ~3s SRAM write, safeWriteSave immediately
                // restores (rtcBefore + elapsedSec) with HALT=0!
                const wr = await client.safeWriteSave({
                  expectedCart: cart,
                  data: patched.bytes,
                  verifyAfterWrite: settings.verifySaveWrite,
                  preserveHardwareRtc: true,
                  alignClockToDevice: false,
                  onBeforeWriteBackup: async (prevBytes, _sessionCart, prevCrc) => {
                    await persistBackup(cartInfo.safeFolderName, 'pre-write', prevBytes, prevCrc);
                  },
                });
                if (wr.liveRtcRaw) {
                  finalVerifiedRtc = wr.liveRtcRaw;
                  await persistRtcSidecar(cartInfo.safeFolderName, wr.liveRtcRaw);
                }
                if (desktopBridge) {
                  await desktopBridge.vaultWriteFile(
                    cartInfo.safeFolderName,
                    `${cartInfo.safeFolderName}.local.sav`,
                    Array.from(wr.writtenSaveBytes)
                  );
                }
                setLastSaveCrc({
                  local: wr.writtenCrc32,
                  device: wr.verifiedCrc32,
                  matched: wr.verified,
                });
                await loadBackupsForFolder(cartInfo.safeFolderName);
                addLocalLog(
                  'success',
                  `Synced in-game Pokégear clock automatically (no passcode needed!)`,
                  `Offset (${patched.startDay}d ${patched.startHour}h ${patched.startMinute}m ${patched.startSecond}s)`
                );
                if (desktopBridge?.runSaveSync) {
                  void desktopBridge.runSaveSync('icloud', 'push');
                }
              }
            }
          }
        }

        addLocalLog('success', 'Synced hardware RTC to system time and verified post-write');
        return finalVerifiedRtc;
      } catch (err) {
        if (isSerialDisconnectedError(err)) {
          handleUnexpectedDisconnect(err instanceof Error ? err.message : String(err));
          return null;
        }
        const msg = err instanceof Error ? err.message : String(err);
        setErrorBanner(msg);
        addLocalLog('error', 'Hardware RTC sync blocked/failed (not auto-retried)', msg);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [
      cart,
      cartInfo,
      desktopBridge,
      settings.verifySaveRead,
      settings.verifySaveWrite,
      persistBackup,
      persistRtcSidecar,
      loadBackupsForFolder,
      handleUnexpectedDisconnect,
      addLocalLog,
    ]
  );

  const handlePulseRumble = useCallback(
    async (durationMs: number) => {
      const client = clientRef.current;
      if (!client || !cart) return;
      setErrorBanner(null);
      setBusy(true);
      try {
        await client.pulseRumble(cart, durationMs);
        addLocalLog('success', `Rumble pulse test completed (${durationMs}ms)`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorBanner(msg);
        addLocalLog('error', 'Rumble pulse failed', msg);
      } finally {
        setBusy(false);
      }
    },
    [cart, addLocalLog]
  );

  const handleReadSensor = useCallback(async () => {
    const client = clientRef.current;
    if (!client || !cart) return null;
    try {
      return await client.readSensor(cart);
    } catch (err) {
      if (isSerialDisconnectedError(err)) {
        handleUnexpectedDisconnect(err instanceof Error ? err.message : String(err));
        return null;
      }
      addLocalLog('warn', 'Sensor read failed', err instanceof Error ? err.message : String(err));
      return null;
    }
  }, [cart, addLocalLog, handleUnexpectedDisconnect]);

  const handleRunDiagnostics = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    setErrorBanner(null);
    setBusy(true);
    setDiagReport(null);
    setDiagLiveChecks([]);

    const results: DiagnosticCheck[] = [];
    const push = (check: DiagnosticCheck) => {
      const idx = results.findIndex((c) => c.id === check.id);
      if (idx >= 0) results[idx] = check;
      else results.push(check);
      setDiagLiveChecks([...results]);
    };

    try {
      // 1. Always perform a full cartridge refresh first in case the user swapped carts
      const preFreshCart = await client.inspectCartridge(false);
      let freshHeaderChunk: Uint8Array | undefined;
      if (preFreshCart.headerValid && preFreshCart.romSize >= 512) {
        try {
          freshHeaderChunk = await client.readHeaderChunk(preFreshCart);
        } catch (hdrErr) {
          if (isSerialDisconnectedError(hdrErr)) throw hdrErr;
        }
      }
      const freshCart = mergeCartridgeSignatures(preFreshCart, client.getWarmSessionCart());
      const baseActiveInfo = parseCartridgeInfo(freshCart, freshHeaderChunk);
      const savedDiagMode = baseActiveInfo.headerValid
        ? await readSavedHardwareMode(baseActiveInfo.safeFolderName)
        : 'auto';
      const activeInfo = applyCartridgeHardwareMode(baseActiveInfo, savedDiagMode);
      setCart(freshCart);
      setCartInfo(activeInfo);
      setCoverDataUrl(null);
      setLastRomCrc(null);
      setLastSaveCrc(null);
      await loadBackupsForFolder(activeInfo.safeFolderName);
      void loadCoverForFolder(
        activeInfo.safeFolderName,
        activeInfo.platform,
        activeInfo.title,
        activeInfo.gameCode,
        activeInfo.isCustomOrHack,
        activeInfo.romCrc32Hex
      );

      push({
        id: 'header',
        title: 'Cartridge Header Integrity',
        status: freshCart.headerValid ? 'pass' : 'fail',
        summary: freshCart.headerValid ? 'Valid header detected' : 'Invalid header',
        detail: freshCart.headerValid
          ? `${activeInfo.platform}${activeInfo.gameCode ? ` · ${activeInfo.gameCode}` : ''} · ${activeInfo.region} · Rev ${activeInfo.revision}`
          : 'Clean the gold contacts and re-seat the cartridge firmly.',
      });

      // 2. Pin Contact Stability (double-read 512B header block)
      let headerA: Uint8Array | null = null;
      let complementValid: boolean | null = null;
      if (freshCart.headerValid && freshCart.romSize >= 512) {
        headerA = freshHeaderChunk ?? (await client.readHeaderChunk(freshCart));
        await new Promise((r) => setTimeout(r, 120));
        const headerB = await client.readHeaderChunk(freshCart);
        const cmp = compareHeaderReads(headerA, headerB);
        push({
          id: 'contacts',
          title: 'Pin Contact Stability (Double-Read)',
          status: cmp.identical ? 'pass' : 'fail',
          summary: cmp.identical
            ? 'Two consecutive reads matched byte-for-byte'
            : `${cmp.diffCount} differing bytes between reads`,
          detail: cmp.identical
            ? 'Gold contact pins are reading cleanly and consistently.'
            : 'Dirty or oxidized contacts detected — clean with isopropyl alcohol and re-seat.',
        });

        // 3. Header Complement Checksum
        const comp = verifyHeaderComplementChecksum(activeInfo.platform, headerA);
        complementValid = comp ? comp.valid : freshCart.checksumValid;
        if (comp) {
          push({
            id: 'checksum',
            title: 'Header Complement Checksum',
            status: comp.valid ? 'pass' : 'warn',
            summary: comp.valid
              ? `Valid (0x${comp.actual.toString(16).toUpperCase().padStart(2, '0')})`
              : `Mismatch (got 0x${comp.actual.toString(16).toUpperCase().padStart(2, '0')}, expected 0x${comp.expected.toString(16).toUpperCase().padStart(2, '0')})`,
            detail: comp.valid
              ? 'Matches the expected Nintendo header complement formula.'
              : 'Common on unofficial repros, patched ROMs, or dirty pin reads.',
          });
        } else {
          push({
            id: 'checksum',
            title: 'Header Checksum',
            status: freshCart.checksumValid ? 'pass' : 'warn',
            summary: freshCart.checksumValid ? 'Firmware checksum OK' : 'Firmware checksum mismatch',
          });
        }
      } else {
        push({
          id: 'contacts',
          title: 'Pin Contact Stability (Double-Read)',
          status: 'skip',
          summary: 'Skipped (invalid header or < 512 B ROM)',
        });
      }

      // 4. Authenticity Check (OEM vs Repro / Flashcart)
      push(evaluateAuthenticity(freshCart, activeInfo, complementValid));

      // 5. Save Memory Health & CRC-32
      let saveCrc32Hex: string | undefined;
      let saveCondition: SaveCondition | null = null;
      let saveCrcMismatch = false;
      if (freshCart.headerValid && freshCart.saveSize > 0) {
        const saveResult = await client.dumpSave(freshCart, { verifyCrc: true });
        saveCrc32Hex = formatCrc32(saveResult.localCrc32);
        const health = analyzeSaveHealth(saveResult.bytes);
        saveCondition = health.condition;
        saveCrcMismatch = saveResult.crcMatched === false;
        push({
          id: 'save',
          title: 'Save Memory Health & CRC-32',
          status: saveCrcMismatch ? 'fail' : health.status,
          summary: saveCrcMismatch ? 'Save CRC-32 mismatch during read!' : health.summary,
          detail: `${health.detail} · ${formatCrcLine('CRC', saveResult.localCrc32, saveResult.deviceCrc32)}`,
        });
      } else {
        push({
          id: 'save',
          title: 'Save Memory Health & CRC-32',
          status: 'skip',
          summary: 'N/A — cartridge has no save memory',
        });
      }

      // 6. Optional Full ROM Dump, CRC-32, Automatic 2nd-Pass Diff & GB Global Checksum
      let romCrc32Hex: string | undefined;
      if (diagIncludeFullRom && freshCart.headerValid && freshCart.romSize > 0) {
        push({
          id: 'rom_crc',
          title: 'Full ROM Read & CRC-32',
          status: 'running',
          summary: 'Reading full ROM and comparing hardware CRC-32…',
        });
        const romResult = await client.dumpRom(freshCart, { verifyCrc: true });
        romCrc32Hex = formatCrc32(romResult.localCrc32);
        const globalChk = verifyGbGlobalChecksum(activeInfo.platform, romResult.bytes);
        const globalNote = globalChk
          ? ` · Global checksum ${globalChk.valid ? 'OK' : 'mismatch'} (0x${globalChk.actual.toString(16).toUpperCase().padStart(4, '0')}${globalChk.valid ? '' : ` vs 0x${globalChk.expected.toString(16).toUpperCase().padStart(4, '0')}`})`
          : '';

        if (romResult.crcMatched === false) {
          push({
            id: 'rom_crc',
            title: 'Full ROM Read & CRC-32',
            status: 'running',
            summary: 'Pass 1 mismatch — running automatic Pass 2 to isolate pin noise vs. bit rot…',
          });
          const pass2 = await client.dumpRom(freshCart, { verifyCrc: true });
          const pass2Chk = verifyGbGlobalChecksum(activeInfo.platform, pass2.bytes);
          const diff = diffRomByBank(romResult.bytes, pass2.bytes);
          romCrc32Hex = formatCrc32(pass2.localCrc32);
          setLastRomCrc({
            local: pass2.localCrc32,
            device: pass2.deviceCrc32,
            matched: pass2.crcMatched,
          });
          const bankSummary =
            diff.badBanks.length > 0
              ? ` · ${diff.diffCount} diff byte(s) in ${diff.badBanks.slice(0, 3).map((b) => `bank ${b.bank} (${b.count}B)`).join(', ')}`
              : ' · Pass 1 & Pass 2 identical';
          const sampleNote = diff.samples.length > 0 ? ` · e.g. ${diff.samples[0]}` : '';
          const p2GlobalNote = pass2Chk
            ? ` · Global checksum ${pass2Chk.valid ? 'OK' : 'mismatch'} (0x${pass2Chk.actual.toString(16).toUpperCase().padStart(4, '0')})`
            : '';

          if (pass2.crcMatched === true) {
            push({
              id: 'rom_crc',
              title: 'Full ROM Read & CRC-32',
              status: 'warn',
              summary: `Transient read glitch on Pass 1 — Pass 2 verified clean (${romCrc32Hex})`,
              detail: `${formatCrcLine('Pass 2 ROM CRC-32', pass2.localCrc32, pass2.deviceCrc32)}${p2GlobalNote}${bankSummary}${sampleNote}`,
            });
          } else {
            push({
              id: 'rom_crc',
              title: 'Full ROM Read & CRC-32',
              status: 'fail',
              summary:
                diff.diffCount > 0
                  ? `Unstable ROM read across ${diff.badBanks.length} bank(s) (likely dirty pins)`
                  : 'Consistent read, differs from device hardware CRC-32',
              detail: `${formatCrcLine('Pass 2 ROM CRC-32', pass2.localCrc32, pass2.deviceCrc32)}${p2GlobalNote}${bankSummary}${sampleNote}`,
            });
          }
        } else {
          setLastRomCrc({
            local: romResult.localCrc32,
            device: romResult.deviceCrc32,
            matched: romResult.crcMatched,
          });
          push({
            id: 'rom_crc',
            title: 'Full ROM Read & CRC-32',
            status: globalChk && !globalChk.valid ? 'warn' : 'pass',
            summary:
              globalChk && !globalChk.valid
                ? `CRC matched device (${romCrc32Hex}), but GB global checksum differs`
                : romResult.crcMatched === true
                  ? `Verified (${romCrc32Hex})`
                  : `Read complete (${romCrc32Hex})`,
            detail: `${formatCrcLine('ROM CRC-32', romResult.localCrc32, romResult.deviceCrc32)}${globalNote}`,
          });
        }
      } else {
        push({
          id: 'rom_crc',
          title: 'Full ROM Read & CRC-32',
          status: 'skip',
          summary: 'Skipped (enable toggle above to run)',
        });
      }

      // 7. Battery / RTC Clock Health (2-phase: USB-powered crystal speed + unpowered coin-cell battery retention)
      const batteryKind = getBatteryKind(activeInfo);
      if (batteryKind === 'rtc-battery' && capabilities?.canReadRtc) {
        push({
          id: 'rtc',
          title: 'Battery / RTC Clock Health',
          status: 'running',
          summary: 'Testing crystal speed (3s USB ON) & coin-cell battery retention (3s USB OFF)…',
        });
        const bench = await client.benchmarkRtc(freshCart, 3000);
        push(evaluateRtcTwoPhaseHealth(activeInfo, bench));
      } else if (batteryKind === 'battery-only') {
        push(evaluateBatteryOnlyHealth(activeInfo, saveCondition, saveCrcMismatch));
      } else {
        push({
          id: 'rtc',
          title: 'Battery / RTC Clock Health',
          status: 'skip',
          summary: 'N/A — no battery-backed save memory',
          detail:
            freshCart.saveSize > 0
              ? 'Uses non-volatile EEPROM/Flash or an unrecognized save chip.'
              : 'Cartridge has no save battery or RTC.',
        });
      }

      const finalReport: DiagnosticReport = {
        cartTitle: activeInfo.title,
        platform: activeInfo.platform,
        gameCode: activeInfo.gameCode,
        ranAtIso: new Date().toISOString(),
        overall: summarizeCheckStatus(results),
        checks: [...results],
        romCrc32Hex,
        saveCrc32Hex,
      };
      setDiagReport(finalReport);
      setDiagLiveChecks([]);
      addLocalLog(
        finalReport.overall === 'healthy' ? 'success' : 'warn',
        `Diagnostics complete for ${activeInfo.title}: ${finalReport.overall.toUpperCase()}`
      );
    } catch (err) {
      if (isSerialDisconnectedError(err)) {
        handleUnexpectedDisconnect(err instanceof Error ? err.message : String(err));
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(msg);
      addLocalLog('error', 'Diagnostics failed', msg);
    } finally {
      setBusy(false);
    }
  }, [
    capabilities,
    diagIncludeFullRom,
    addLocalLog,
    handleUnexpectedDisconnect,
    loadBackupsForFolder,
    loadCoverForFolder,
  ]);

  const handleReadSaveBytes = useCallback(async (): Promise<Uint8Array | null> => {
    const client = clientRef.current;
    if (!client || !cart || !cartInfo || cart.saveSize <= 0) return null;
    setErrorBanner(null);
    setBusy(true);
    setProgress({ label: `Reading ${cartInfo.title} save for clock reset…`, done: 0, total: cart.saveSize });
    try {
      const result = await client.dumpSave(cart, { verifyCrc: false });
      return result.bytes;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorBanner(msg);
      addLocalLog('error', 'Failed to read save for clock password', msg);
      return null;
    } finally {
      setProgress(null);
      setBusy(false);
    }
  }, [cart, cartInfo, addLocalLog]);

  return (
    <div className="app-shell">
      <ConnectionBar
        isDesktop={isDesktop}
        connected={connected}
        transportLabel={transportLabel}
        capabilities={capabilities}
        cartInfo={cartInfo}
        folderName={folderName}
        busy={busy}
        mockPreset={mockPreset}
        onMockPresetChange={setMockPreset}
        onConnectDesktop={() => void handleConnect('desktop')}
        onConnectWebUSB={() => void handleConnect('webusb')}
        onConnectWebSerial={() => void handleConnect('serial')}
        onConnectMock={() => void handleConnect('mock')}
        onDisconnect={() => void handleDisconnect()}
        onPickFolder={() => void handlePickFolder()}
        onOpenVaultInOs={isDesktop ? () => void handleOpenVaultInOs() : undefined}
        onChangeHardwareMode={(mode) => void handleSetHardwareMode(mode)}
      />

      {isBrowserUnsupported && (
        <div className="banner warn">
          {isIosDevice ? (
            <span>
              <strong>iPhone / iPad USB Limitation:</strong> Apple requires <strong>all</strong> iOS
              browsers (Safari, Chrome, Edge, Brave, Firefox) to use WebKit, which blocks direct
              USB-C access to the GB Operator — switching browsers on iPhone will not unlock direct
              cartridge read/write. Play local ROMs + <code>.sav</code> files via{' '}
              <strong>Play In App (mGBA) → Open ROM</strong> and tap <strong>Share .sav</strong>{' '}
              (iCloud Drive / Files) to write saves back to your cart on Mac, PC, or Android. See{' '}
              <strong>Help</strong> for details.
            </span>
          ) : (
            <span>
              <strong>Desktop Browser USB Limitation:</strong> This browser (e.g. Safari or Firefox)
              does not support WebUSB or Web Serial for physical GB Operator hardware. Use{' '}
              <strong>Google Chrome / Edge / Brave</strong> on macOS, Windows, Linux, or Android for
              direct USB access, launch the <strong>OpenOperator Desktop App</strong>, or use{' '}
              <strong>Open ROM</strong> / <strong>Simulate</strong> here.
            </span>
          )}
        </div>
      )}

      {errorBanner && (
        <div className="banner error" role="alert">
          <span>{errorBanner}</span>
        </div>
      )}

      {progress && (
        <div className="global-progress-card" role="status" aria-live="polite">
          <div className="global-progress-header">
            <span className="global-progress-label">{progress.label}</span>
            <span className="global-progress-stats mono">
              {progress.total > 0
                ? `${Math.min(100, Math.round((progress.done / progress.total) * 100))}% · ${formatBytes(progress.done)} / ${formatBytes(progress.total)}`
                : 'Working…'}
            </span>
          </div>
          <div className="progress-track">
            <div
              className={`progress-bar ${progress.total <= 0 ? 'indeterminate' : ''}`}
              style={{
                width:
                  progress.total > 0
                    ? `${Math.max(2, Math.min(100, (progress.done / progress.total) * 100))}%`
                    : '35%',
              }}
            />
          </div>
          {/writ|flash|sync/i.test(progress.label) && (
            <div className="global-progress-warning">
              Do NOT unplug the USB cable or eject the cartridge while writing.
            </div>
          )}
        </div>
      )}

      <nav className="tabs" aria-label="Workspace views">
        <button
          className={`tab ${activeTab === 'inspector' ? 'active' : ''}`}
          onClick={() => setActiveTab('inspector')}
        >
          <HardDrive size={15} /> Inspector &amp; Backup
        </button>
        <button
          className={`tab ${activeTab === 'player' ? 'active' : ''}`}
          onClick={() => setActiveTab('player')}
        >
          <Play size={15} /> Play In App (mGBA)
        </button>
        <button
          className={`tab ${activeTab === 'saves' ? 'active' : ''}`}
          onClick={() => setActiveTab('saves')}
        >
          <History size={15} /> Save Manager ({backups.length})
        </button>
        <button
          className={`tab ${activeTab === 'play' ? 'active' : ''}`}
          onClick={() => setActiveTab('play')}
        >
          <Gamepad2 size={15} /> Play &amp; Sync (External)
        </button>
        <button
          className={`tab ${activeTab === 'camera' ? 'active' : ''}`}
          onClick={() => setActiveTab('camera')}
        >
          <Camera size={15} /> Pocket Camera
          {cartInfo?.isPocketCamera && <span className="badge ok">Detected</span>}
        </button>
        <button
          className={`tab ${activeTab === 'peripherals' ? 'active' : ''}`}
          onClick={() => setActiveTab('peripherals')}
        >
          <Cpu size={15} /> Peripherals
          {(cartInfo?.hasRtc || cartInfo?.hasRumble || cartInfo?.hasSolarOrSensor) && (
            <span className="badge ok">Ready</span>
          )}
        </button>
        <button
          className={`tab ${activeTab === 'diagnostics' ? 'active' : ''}`}
          onClick={() => setActiveTab('diagnostics')}
        >
          <Activity size={15} /> Diagnostics
        </button>
        <button
          className={`tab ${activeTab === 'flasher' ? 'active' : ''}`}
          onClick={() => setActiveTab('flasher')}
        >
          <HardDriveUpload size={15} /> Flasher
        </button>
        <button
          className={`tab ${activeTab === 'help' ? 'active' : ''}`}
          onClick={() => setActiveTab('help')}
        >
          <BookOpen size={15} /> Help
        </button>
      </nav>

      {activeTab === 'inspector' && (
        <CartridgeInspector
          info={cartInfo}
          coverDataUrl={coverDataUrl}
          busy={busy}
          progress={progress}
          lastRomCrc={lastRomCrc}
          lastSaveCrc={lastSaveCrc}
          onRefresh={() => void refreshCartridge()}
          onPlayNow={() => void handlePlayInApp(false)}
          onForceRedumpPlay={() => void handlePlayInApp(true)}
          onClearCachedRom={desktopBridge?.vaultDeleteFile ? () => void handleClearCachedRom() : undefined}
          onDumpRom={() => void handleDumpRom()}
          onDumpSave={() => void handleDumpSave('manual')}
          onSetCover={(file) => void handleSetCover(file)}
          onClearCover={handleClearCover}
          onChangeHardwareMode={(mode) => void handleSetHardwareMode(mode)}
        />
      )}

      <div style={{ display: activeTab === 'player' ? 'block' : 'none' }}>
        <EmbeddedPlayer
          romBytes={playerRom}
          romFileName={playerRomName}
          initialSaveBytes={playerSave}
          saveFileName={playerSaveName}
          canSyncToCart={Boolean(cart && cartInfo && cartInfo.saveSizeBytes > 0)}
          rtcBatteryDry={playerRtcBatteryDry}
          cartRtcRaw={playerCartRtcRaw}
          settings={settings}
          onUpdateSettings={updateSettings}
          onAutoBackupSave={(bytes) => void handleAutoBackupSave(bytes)}
          onSyncSaveToCart={(bytes, label) => void handleSafeWriteSave(bytes, label, true)}
          onLoadRomFromCart={() => void handlePlayInApp(false)}
          onForceRedumpRom={() => void handlePlayInApp(true)}
          onConnectReader={() => void handleConnect(isDesktop ? 'desktop' : 'webusb')}
          folderGames={folderGames}
          activeFolderGameId={activeFolderGame?.id ?? null}
          canSaveToFolder={Boolean(
            activeFolderGame?.dirHandle ||
              (activeFolderGame?.nativeDirPath && desktopBridge?.writeDirectoryFile)
          )}
          onLaunchFolderGame={(game) => void handleLaunchFolderGame(game)}
          onSaveToFolder={(bytes) => void handleSaveToLocalFolder(bytes)}
          onPickLocalFolder={() => void openPlayableLocalFolder()}
          onStop={() => {
            setPlayerRom(null);
            setPlayerRomName(null);
            setPlayerSave(null);
            setPlayerSaveName(null);
            setActiveFolderGame(null);
          }}
          onLog={addLocalLog}
          busy={busy}
        />
      </div>

      <input
        ref={fallbackFolderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        onChange={(e) => void handleFallbackFolderInput(e)}
        style={{ display: 'none' }}
      />

      {activeTab === 'saves' && (
        <SaveManager
          info={cartInfo}
          backups={backups}
          busy={busy}
          onRestoreBytes={(bytes, label) => void handleSafeWriteSave(bytes, label, false)}
          onSyncTarget={
            desktopBridge?.runSaveSync
              ? async (target, direction, alsoWriteToCart) => {
                  const verb = direction === 'push' ? 'to' : direction === 'pull' ? 'from' : 'across';
                  const dest =
                    target === 'all'
                      ? 'all targets (OpenOperator / iCloud / Mac / iPhone / Pocket SD)'
                      : target === 'icloud'
                        ? 'iCloud / RetroArch'
                        : 'Analogue Pocket SD';

                  // On push, if a cartridge with a save is connected, dump the live cartridge save
                  // into the vault first so Sync to iCloud / Sync to Pocket SD really pushes the cart!
                  if (direction === 'push' && clientRef.current && cart && cartInfo && cart.saveSize > 0) {
                    setBusy(true);
                    setProgress({ label: `Reading ${cartInfo.title} save from cartridge…`, done: 0, total: cart.saveSize });
                    try {
                      const saveResult = await clientRef.current.dumpSave(cart, { verifyCrc: true });
                      const localSaveName = `${cartInfo.safeFolderName}.local.sav`;
                      await desktopBridge.vaultWriteFile(
                        cartInfo.safeFolderName,
                        localSaveName,
                        Array.from(saveResult.bytes)
                      );
                      if (cartInfo.hasRtc && capabilities?.canReadRtc) {
                        try {
                          const liveRtc = await clientRef.current.readRtc(cart);
                          await persistRtcSidecar(cartInfo.safeFolderName, liveRtc);
                        } catch {
                          // non-fatal; save push still proceeds
                        }
                      }
                      await persistBackup(cartInfo.safeFolderName, 'manual', saveResult.bytes, saveResult.localCrc32);
                      await loadBackupsForFolder(cartInfo.safeFolderName);
                      setLastSaveCrc({
                        local: saveResult.localCrc32,
                        device: saveResult.deviceCrc32,
                        matched: saveResult.crcMatched,
                      });
                    } catch (err) {
                      const msg = err instanceof Error ? err.message : String(err);
                      setErrorBanner(msg);
                      addLocalLog('error', `Failed to read cart save before pushing ${verb} ${dest}`, msg);
                      return { ok: false, summary: `Cart read failed: ${msg}` };
                    } finally {
                      setProgress(null);
                      setBusy(false);
                    }
                  }

                  let res: { ok: boolean; summary: string };
                  if (direction === 'push' && target === 'pocket') {
                    const ooRes = await desktopBridge.runSaveSync!('icloud', 'push');
                    const pkRes = await desktopBridge.runSaveSync!('pocket', 'push');
                    res = { ok: ooRes.ok && pkRes.ok, summary: `${ooRes.summary} · ${pkRes.summary}` };
                  } else {
                    res = await desktopBridge.runSaveSync!(target, direction);
                    // When pulling from Pocket SD -> iCloud, also pull iCloud -> OpenOperator vault
                    // so the pulled save immediately shows up in the Save Manager table below.
                    if (target === 'pocket' && direction === 'pull' && res.ok) {
                      const ooRes = await desktopBridge.runSaveSync!('icloud', 'pull');
                      res = { ok: res.ok && ooRes.ok, summary: `${res.summary} · ${ooRes.summary}` };
                    }
                  }

                  if (cartInfo) {
                    await loadBackupsForFolder(cartInfo.safeFolderName);
                  }
                  addLocalLog(res.ok ? 'success' : 'warn', `Sync ${verb} ${dest}`, res.summary);

                  if (alsoWriteToCart && direction === 'pull' && res.ok && cartInfo) {
                    const localSaveName = `${cartInfo.safeFolderName}.local.sav`;
                    const localBytes = await desktopBridge.vaultReadFile(cartInfo.safeFolderName, localSaveName);
                    if (localBytes && localBytes.length > 0) {
                      await handleSafeWriteSave(
                        Uint8Array.from(localBytes),
                        `${dest} (2-in-1 pull)`,
                        false
                      );
                    }
                  }
                  return res;
                }
              : undefined
          }
        />
      )}

      {activeTab === 'play' && (
        <PlaySyncPanel
          info={cartInfo}
          session={playSession}
          folderName={folderName}
          busy={busy}
          canOpenFolder={Boolean(desktopBridge && lastPlayExportDir)}
          onOpenFolder={() => {
            if (desktopBridge && lastPlayExportDir) {
              void desktopBridge.openPath(lastPlayExportDir);
            }
          }}
          onStartPlaySync={() => void handleStartPlaySync()}
          onSyncSaveFileBack={(bytes, name) => void handleSafeWriteSave(bytes, name, true)}
        />
      )}

      {activeTab === 'camera' && (
        <CameraPanel
          saveBytes={cameraSaveBytes}
          busy={busy}
          canExtractFromCart={Boolean(cart && cartInfo && cartInfo.saveSizeBytes > 0)}
          onReadCameraSave={() => void handleReadCameraSave()}
        />
      )}

      {activeTab === 'peripherals' && (
        <PeripheralsPanel
          info={cartInfo}
          capabilities={capabilities}
          busy={busy}
          onReadRtc={() => handleReadRtc(false)}
          onReadRtcSilent={() => handleReadRtc(true)}
          onBenchmarkRtc={handleBenchmarkRtc}
          onWriteRtc={handleWriteRtc}
          onReadSaveBytes={handleReadSaveBytes}
          onPulseRumble={handlePulseRumble}
          onReadSensor={handleReadSensor}
        />
      )}

      {activeTab === 'diagnostics' && (
        <DiagnosticsPanel
          info={cartInfo}
          connected={connected}
          busy={busy}
          report={diagReport}
          liveChecks={diagLiveChecks}
          includeFullRomCrc={diagIncludeFullRom}
          onIncludeFullRomCrcChange={setDiagIncludeFullRom}
          onRunDiagnostics={() => void handleRunDiagnostics()}
        />
      )}

      {activeTab === 'flasher' && (
        <FlasherPanel
          info={cartInfo}
          busy={busy}
          onLog={addLocalLog}
          onChangeHardwareMode={(mode) => void handleSetHardwareMode(mode)}
        />
      )}

      {activeTab === 'help' && <HelpPanel />}

      <ActivityLog entries={logs} onClear={() => setLogs([])} />
    </div>
  );
}
