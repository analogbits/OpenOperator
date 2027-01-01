import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  HardDriveUpload,
  Info,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { crc32 } from '../lib/operator/protocol';
import { formatBytes, formatCrc32, getDesktopBridge } from '../lib/operator';
import type { CartridgeHardwareMode, ParsedCartridgeInfo } from '../lib/operator';
import { verifyHeaderComplementChecksum } from '../lib/operator/diagnostics';
import { CartridgeStatusPill } from './CartridgeStatusPill';

interface RomAnalysis {
  fileName: string;
  bytes: Uint8Array;
  platform: 'GB' | 'GBC' | 'GBA' | 'Unknown';
  title: string;
  gameCode: string;
  mbcByte?: number;
  mbcLabel: string;
  needsRtc: boolean;
  needsMbc5: boolean;
  checksumValid: boolean | null;
  isPowerOfTwo: boolean;
  crc32Hex: string;
  mbc3000Fit: 'slot-ok' | 'single-only' | 'too-large' | 'n/a';
}

const MBC_LABELS: Record<number, { name: string; rtc?: boolean; mbc5?: boolean }> = {
  0x00: { name: 'ROM ONLY' },
  0x01: { name: 'MBC1' },
  0x02: { name: 'MBC1+RAM' },
  0x03: { name: 'MBC1+RAM+BATTERY' },
  0x05: { name: 'MBC2' },
  0x06: { name: 'MBC2+BATTERY' },
  0x0f: { name: 'MBC3+TIMER+BATTERY', rtc: true },
  0x10: { name: 'MBC3+TIMER+RAM+BATTERY', rtc: true },
  0x11: { name: 'MBC3' },
  0x12: { name: 'MBC3+RAM' },
  0x13: { name: 'MBC3+RAM+BATTERY' },
  0x19: { name: 'MBC5', mbc5: true },
  0x1a: { name: 'MBC5+RAM', mbc5: true },
  0x1b: { name: 'MBC5+RAM+BATTERY', mbc5: true },
  0x1c: { name: 'MBC5+RUMBLE', mbc5: true },
  0x1d: { name: 'MBC5+RUMBLE+RAM', mbc5: true },
  0x1e: { name: 'MBC5+RUMBLE+RAM+BATTERY', mbc5: true },
  0x22: { name: 'MBC7+SENSOR+RUMBLE+RAM+BATTERY', mbc5: true },
};

function decodeAscii(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0) break;
    if (b >= 0x20 && b <= 0x7e) out += String.fromCharCode(b);
  }
  return out.trim();
}

function analyzeRomFile(fileName: string, bytes: Uint8Array): RomAnalysis {
  const lower = fileName.toLowerCase();
  let platform: RomAnalysis['platform'] = 'Unknown';
  if (lower.endsWith('.gba')) platform = 'GBA';
  else if (lower.endsWith('.gbc')) platform = 'GBC';
  else if (lower.endsWith('.gb')) platform = 'GB';

  let title = fileName.replace(/\.(gb|gbc|gba)$/i, '');
  let gameCode = '';
  let mbcByte: number | undefined;
  let mbcLabel = platform === 'GBA' ? 'GBA ROM' : 'Unknown';
  let needsRtc = false;
  let needsMbc5 = false;

  if ((platform === 'GB' || platform === 'GBC') && bytes.length >= 0x150) {
    const cgbFlag = bytes[0x143];
    if (cgbFlag === 0x80 || cgbFlag === 0xc0) platform = 'GBC';
    const titleEnd = cgbFlag === 0x80 || cgbFlag === 0xc0 ? 0x13f : 0x143;
    const t = decodeAscii(bytes.subarray(0x134, titleEnd));
    if (t) title = t;
    if (cgbFlag === 0x80 || cgbFlag === 0xc0) {
      gameCode = decodeAscii(bytes.subarray(0x13f, 0x143));
    }
    mbcByte = bytes[0x147];
    const m = MBC_LABELS[mbcByte];
    if (m) {
      mbcLabel = `${m.name} (0x${mbcByte.toString(16).toUpperCase().padStart(2, '0')})`;
      needsRtc = Boolean(m.rtc);
      needsMbc5 = Boolean(m.mbc5);
    } else {
      mbcLabel = `0x${mbcByte.toString(16).toUpperCase().padStart(2, '0')}`;
    }
  } else if (platform === 'GBA' && bytes.length >= 0xc0) {
    const t = decodeAscii(bytes.subarray(0xa0, 0xac));
    if (t) title = t;
    gameCode = decodeAscii(bytes.subarray(0xac, 0xb0));
    needsRtc = /^(AXV|AXP|BPE|U3I|U32|U33|BMX)/.test(gameCode);
  }

  const checksum = verifyHeaderComplementChecksum(platform, bytes);
  const size = bytes.byteLength;
  const isPowerOfTwo = size > 0 && (size & (size - 1)) === 0;

  let mbc3000Fit: RomAnalysis['mbc3000Fit'] = 'n/a';
  if (platform === 'GB' || platform === 'GBC') {
    if (size <= 4 * 1024 * 1024) mbc3000Fit = 'slot-ok';
    else if (size <= 8 * 1024 * 1024) mbc3000Fit = 'single-only';
    else mbc3000Fit = 'too-large';
  }

  return {
    fileName,
    bytes,
    platform,
    title,
    gameCode,
    mbcByte,
    mbcLabel,
    needsRtc,
    needsMbc5,
    checksumValid: checksum ? checksum.valid : null,
    isPowerOfTwo,
    crc32Hex: formatCrc32(crc32(bytes)),
    mbc3000Fit,
  };
}

interface FlasherPanelProps {
  info?: ParsedCartridgeInfo | null;
  busy: boolean;
  onLog: (level: 'info' | 'warn' | 'error' | 'success', message: string, detail?: string) => void;
  onChangeHardwareMode?: (mode: CartridgeHardwareMode) => void;
}

export function FlasherPanel({
  info = null,
  busy,
  onLog,
  onChangeHardwareMode,
}: FlasherPanelProps) {
  const desktopBridge = getDesktopBridge();
  const fileRef = useRef<HTMLInputElement>(null);

  const [flashgbxAvailable, setFlashgbxAvailable] = useState(false);
  const [flashgbxVersion, setFlashgbxVersion] = useState<string | null>(null);
  const [playbackInstalled, setPlaybackInstalled] = useState(false);
  const [checking, setChecking] = useState(false);

  const [rom, setRom] = useState<RomAnalysis | null>(null);
  const [flashing, setFlashing] = useState(false);
  const [consoleLog, setConsoleLog] = useState('');
  const [resultMsg, setResultMsg] = useState<{ kind: 'ok' | 'warn' | 'error'; text: string } | null>(null);

  const refreshStatus = async () => {
    if (!desktopBridge) return;
    setChecking(true);
    try {
      const s = await desktopBridge.flasherStatus();
      setFlashgbxAvailable(s.flashgbxAvailable);
      setFlashgbxVersion(s.flashgbxVersion);
      setPlaybackInstalled(s.playbackInstalled);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void refreshStatus();
    if (!desktopBridge) return;
    return desktopBridge.onFlasherLog((text) => {
      setConsoleLog((prev) => (prev + text).slice(-8000));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setResultMsg(null);
    const bytes = new Uint8Array(await file.arrayBuffer());
    setRom(analyzeRomFile(file.name, bytes));
    e.target.value = '';
  };

  const handleDetectFlashcart = async () => {
    if (!desktopBridge) return;
    setResultMsg(null);
    setConsoleLog('');
    setFlashing(true);
    try {
      const mode = rom?.platform === 'GBA' ? 'AGB' : 'DMG';
      await desktopBridge.flashInfo(mode);
      setResultMsg({ kind: 'ok', text: 'Flashcart detected via FlashGBX.' });
    } catch (err) {
      setResultMsg({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setFlashing(false);
    }
  };

  const handleFlashWithFlashGBX = async () => {
    if (!desktopBridge || !rom) return;
    setResultMsg(null);
    setConsoleLog('');
    setFlashing(true);
    onLog('warn', `Starting FlashGBX ROM write: ${rom.fileName} (do NOT unplug USB!)`);
    try {
      const mode = rom.platform === 'GBA' ? 'AGB' : 'DMG';
      const res = await desktopBridge.flashRomWithFlashGBX(rom.fileName, Array.from(rom.bytes), mode);
      setResultMsg({
        kind: 'ok',
        text: `FlashGBX completed successfully for ${rom.fileName}.`,
      });
      onLog('success', `Flashed ${rom.fileName} via FlashGBX`, res.output.slice(-160));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setResultMsg({ kind: 'error', text: msg });
      onLog('error', 'FlashGBX ROM write failed (not auto-retried)', msg);
    } finally {
      setFlashing(false);
    }
  };

  const handleOpenPlayback = async () => {
    if (!desktopBridge) return;
    const ok = await desktopBridge.openPlayback();
    if (ok) onLog('info', 'Opened Epilogue Playback for GB Operator ROM flashing');
    else setResultMsg({ kind: 'warn', text: 'Epilogue Playback was not found at /Applications/Playback.app.' });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <section className="card">
        <div className="card-header">
          <div className="row">
            <h2 className="card-title">
              <HardDriveUpload size={16} style={{ color: 'var(--accent)' }} />
              ROM Flasher &amp; Pre-Flight Check
            </h2>
            <span className={`badge ${flashgbxAvailable ? 'ok' : ''}`}>
              {flashgbxAvailable ? `FlashGBX ${flashgbxVersion ?? ''}` : 'FlashGBX Not Installed'}
            </span>
            {info && (
              <CartridgeStatusPill
                info={info}
                compact
                onChangeHardwareMode={onChangeHardwareMode}
              />
            )}
          </div>
          <div className="row">
            <button onClick={() => void refreshStatus()} disabled={checking || flashing}>
              <RefreshCw size={14} />
              Check Tools
            </button>
            {playbackInstalled && (
              <button onClick={() => void handleOpenPlayback()} disabled={flashing}>
                <ExternalLink size={14} />
                Open Playback
              </button>
            )}
          </div>
        </div>

        <div className="banner warn" style={{ marginBottom: '1rem' }}>
          <Info size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>
            <strong>GB Operator note:</strong> Epilogue&apos;s public <code className="mono">@epilogue/opsdk</code>{' '}
            does not expose a <code className="mono">ROM_WRITE</code> command. To flash ROMs with
            your <strong>GB Operator</strong>, use <strong>Open Playback</strong>. To flash directly
            inside OpenOperator with 100% open-source tooling, install{' '}
            <code className="mono">FlashGBX</code> (for <strong>GBxCart RW / Joey Jr</strong>).
          </span>
        </div>

        {/* File Picker */}
        <div className="setting-group" style={{ marginBottom: '1rem' }}>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">Select ROM to Validate &amp; Flash</span>
              <span className="setting-desc">
                Validates header checksum, MBC mapper, CRC-32, and BennVenn MBC3000 V4 fit before
                writing.
              </span>
            </div>
            <div>
              <input
                ref={fileRef}
                type="file"
                accept=".gb,.gbc,.gba"
                onChange={handleFileChange}
                style={{ display: 'none' }}
              />
              <button
                className="primary"
                disabled={busy || flashing}
                onClick={() => fileRef.current?.click()}
              >
                <Upload size={14} />
                Choose ROM File
              </button>
            </div>
          </div>
        </div>

        {resultMsg && (
          <div
            className={`banner ${resultMsg.kind === 'ok' ? 'ok' : resultMsg.kind === 'warn' ? 'warn' : 'error'}`}
            style={{ marginBottom: '1rem' }}
          >
            {resultMsg.kind === 'ok' ? (
              <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            ) : (
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            )}
            <span>{resultMsg.text}</span>
          </div>
        )}

        {rom && (
          <>
            <div className="grid-4" style={{ marginBottom: '0.9rem' }}>
              <div className="stat">
                <div className="stat-label">ROM Title</div>
                <div className="stat-value">{rom.title}</div>
              </div>
              <div className="stat">
                <div className="stat-label">Platform / Mapper</div>
                <div className="stat-value">{rom.platform} · {rom.mbcLabel}</div>
              </div>
              <div className="stat">
                <div className="stat-label">Size</div>
                <div className="stat-value mono">
                  {formatBytes(rom.bytes.byteLength)}
                  {!rom.isPowerOfTwo && ' (non-PoT)'}
                </div>
              </div>
              <div className="stat">
                <div className="stat-label">CRC-32</div>
                <div className="stat-value mono">{rom.crc32Hex}</div>
              </div>
            </div>

            <div className="row" style={{ gap: '0.45rem', marginBottom: '1rem' }}>
              <span className={`badge ${rom.checksumValid ? 'ok' : 'warn'}`}>
                Header Checksum {rom.checksumValid ? 'Valid' : 'Mismatch'}
              </span>
              {rom.gameCode && <span className="badge mono">Code {rom.gameCode}</span>}
              {rom.needsRtc && <span className="badge ok">Requires RTC</span>}
              {rom.needsMbc5 && <span className="badge warn">DIP Switch: MBC5 Mode</span>}
              {!rom.needsMbc5 && (rom.platform === 'GB' || rom.platform === 'GBC') && (
                <span className="badge ok">DIP Switch: MBC3 Mode</span>
              )}
              {rom.mbc3000Fit === 'slot-ok' && (
                <span className="badge ok">MBC3000 V4: Fits 1 of 2 slots (≤4 MiB)</span>
              )}
              {rom.mbc3000Fit === 'single-only' && (
                <span className="badge warn">MBC3000 V4: Full 8 MiB (single ROM)</span>
              )}
              {rom.mbc3000Fit === 'too-large' && (
                <span className="badge danger">MBC3000 V4: Exceeds 8 MiB</span>
              )}
            </div>

            <div className="row" style={{ justifyContent: 'space-between', marginBottom: consoleLog ? '0.9rem' : 0 }}>
              <div className="row">
                <button
                  onClick={() => void handleDetectFlashcart()}
                  disabled={!flashgbxAvailable || busy || flashing}
                >
                  <RefreshCw size={14} />
                  Detect Flashcart
                </button>
                <button
                  className="primary"
                  disabled={!flashgbxAvailable || busy || flashing || rom.mbc3000Fit === 'too-large'}
                  onClick={() => void handleFlashWithFlashGBX()}
                  title={
                    flashgbxAvailable
                      ? 'Flash ROM via documented open-source FlashGBX CLI'
                      : 'Install FlashGBX (`pip3 install FlashGBX`) to enable direct flashing'
                  }
                >
                  <HardDriveUpload size={14} />
                  {flashing ? 'Flashing via FlashGBX…' : 'Flash ROM with FlashGBX'}
                </button>
              </div>

              {!flashgbxAvailable && (
                <span className="muted mono" style={{ fontSize: '0.75rem' }}>
                  Install: pip3 install FlashGBX
                </span>
              )}
            </div>

            {consoleLog && (
              <div
                className="stat mono"
                style={{
                  fontSize: '0.74rem',
                  lineHeight: 1.5,
                  whiteSpace: 'pre-wrap',
                  maxHeight: 220,
                  overflowY: 'auto',
                }}
              >
                {consoleLog}
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
