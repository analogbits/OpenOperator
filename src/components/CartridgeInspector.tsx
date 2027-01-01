import { useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  ExternalLink,
  ImagePlus,
  Play,
  RefreshCw,
  Save,
  Vibrate,
  X,
} from 'lucide-react';
import { formatBytes, formatCrc32 } from '../lib/operator';
import type { CartridgeHardwareMode, ParsedCartridgeInfo } from '../lib/operator';
import { CartridgeStatusPill } from './CartridgeStatusPill';

interface CartridgeInspectorProps {
  info: ParsedCartridgeInfo | null;
  coverDataUrl: string | null;
  busy: boolean;
  progress: { label: string; done: number; total: number } | null;
  lastRomCrc: { local: number; device: number | null; matched: boolean | null } | null;
  lastSaveCrc: { local: number; device: number | null; matched: boolean | null } | null;
  onRefresh: () => void;
  onPlayNow: () => void;
  onForceRedumpPlay?: () => void;
  onClearCachedRom?: () => void;
  onDumpRom: () => void;
  onDumpSave: () => void;
  onSetCover: (file: File) => void;
  onClearCover: () => void;
  onChangeHardwareMode?: (mode: CartridgeHardwareMode) => void;
}

export function CartridgeInspector({
  info,
  coverDataUrl,
  busy,
  progress,
  lastRomCrc,
  lastSaveCrc,
  onRefresh,
  onPlayNow,
  onForceRedumpPlay,
  onClearCachedRom,
  onDumpRom,
  onDumpSave,
  onSetCover,
  onClearCover,
  onChangeHardwareMode,
}: CartridgeInspectorProps) {
  const [showRaw, setShowRaw] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const coverInputRef = useRef<HTMLInputElement>(null);
  const shellClass =
    info?.platform === 'GBA'
      ? 'gba'
      : info?.platform === 'GBC'
        ? 'gbc'
        : 'gb';

  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title">Cartridge Deck</h2>
        <div className="row">
          <button onClick={onRefresh} disabled={busy}>
            <RefreshCw size={14} />
            Refresh
          </button>
          <button
            onClick={onDumpRom}
            disabled={busy || !info || !info.headerValid || info.romSizeBytes <= 0}
          >
            <Download size={14} />
            Dump ROM ({info?.fileExtension ?? '.rom'})
          </button>
          <button
            onClick={onDumpSave}
            disabled={busy || !info || !info.headerValid || info.saveSizeBytes <= 0}
          >
            <Save size={14} />
            Backup Save (.sav)
          </button>
        </div>
      </div>

      {!info ? (
        <div className="banner">
          <span>Insert a GB, GBC, or GBA cartridge and click Refresh to inspect its header.</span>
        </div>
      ) : (
        <>
          {!info.headerValid && (
            <div className="banner warn" style={{ marginBottom: '0.9rem' }}>
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>
                <strong>Header invalid.</strong> Reads and writes are blocked until{' '}
                <code className="mono">headerValid</code> is true. Clean the cartridge contacts
                and re-seat it.
              </span>
            </div>
          )}

          {/* Stylized Cartridge Hero Banner (click or drop an image to attach local cover art) */}
          <div className="cart-hero">
            <input
              ref={coverInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onSetCover(file);
                e.target.value = '';
              }}
            />
            <div
              onClick={() => coverInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const file = e.dataTransfer.files?.[0];
                if (file && file.type.startsWith('image/')) onSetCover(file);
              }}
              title="Click or drop a PNG/JPG image to set local cover art"
              style={{
                position: 'relative',
                cursor: 'pointer',
                borderRadius: 12,
                outline: dragOver ? '2px dashed var(--accent)' : 'none',
                outlineOffset: 4,
              }}
            >
              {coverDataUrl ? (
                <div style={{ position: 'relative' }}>
                  <img
                    src={coverDataUrl}
                    alt={`${info.title} cover art`}
                    style={{
                      width: info.platform === 'GBA' ? 112 : 96,
                      height: info.platform === 'GBA' ? 112 : 96,
                      objectFit: 'cover',
                      borderRadius: 12,
                      display: 'block',
                      border: '1px solid rgba(255,255,255,0.18)',
                      boxShadow: '0 12px 26px -10px rgba(0,0,0,0.8)',
                    }}
                  />
                  <button
                    type="button"
                    aria-label="Remove cover art"
                    onClick={(e) => {
                      e.stopPropagation();
                      onClearCover();
                    }}
                    style={{
                      position: 'absolute',
                      top: -6,
                      right: -6,
                      width: 22,
                      height: 22,
                      padding: 0,
                      borderRadius: '50%',
                      background: 'rgba(15,23,42,0.92)',
                      border: '1px solid var(--border-strong)',
                    }}
                  >
                    <X size={12} />
                  </button>
                </div>
              ) : (
                <div className={`cart-shell ${shellClass}`}>
                  <div className="cart-label">{info.platform}</div>
                  <div
                    style={{
                      position: 'absolute',
                      bottom: 5,
                      right: 6,
                      opacity: 0.72,
                      display: 'flex',
                      alignItems: 'center',
                    }}
                  >
                    <ImagePlus size={12} />
                  </div>
                </div>
              )}
            </div>

            <div style={{ flex: 1, minWidth: 220 }}>
              <div
                style={{
                  fontSize: '1.5rem',
                  fontWeight: 800,
                  letterSpacing: '-0.02em',
                  marginBottom: '0.2rem',
                }}
              >
                {info.title}
              </div>
              <div className="muted mono" style={{ marginBottom: '0.55rem', fontSize: '0.82rem' }}>
                {info.platform}
                {info.gameCode ? ` · ${info.gameCode}` : ''}
                {info.makerCode ? ` · ${info.makerCode}` : ''}
                {` · ${info.region}`}
              </div>
              <div style={{ marginBottom: '0.6rem' }}>
                <CartridgeStatusPill info={info} onChangeHardwareMode={onChangeHardwareMode} />
              </div>
              <div className="row" style={{ gap: '0.4rem' }}>
                <span className={`badge ${info.headerValid ? 'ok' : 'danger'}`}>
                  Header {info.headerValid ? 'Valid' : 'Invalid'}
                </span>
                <span className={`badge ${info.checksumValid ? 'ok' : 'warn'}`}>
                  Checksum {info.checksumValid ? 'OK' : 'Mismatch'}
                </span>
                <span className="badge mono">Rev {info.revision}</span>
                {info.hasRtc && (
                  <span className="badge ok">
                    <Clock size={12} /> RTC
                  </span>
                )}
                {info.hasRumble && (
                  <span className="badge">
                    <Vibrate size={12} /> Rumble
                  </span>
                )}
                {info.hasSolarOrSensor && <span className="badge ok">Sensor</span>}
                {info.isPocketCamera && (
                  <span className="badge ok">
                    <Camera size={12} /> Pocket Camera
                  </span>
                )}
                {info.flashcart && <span className="badge warn">Flashcart</span>}
                {info.counterfeit && <span className="badge warn">Repro / Bootleg</span>}
                {info.isCustomOrHack && (
                  <span className="badge warn mono">
                    Custom / Hack{info.romCrc32Hex ? ` · ${info.romCrc32Hex.slice(0, 8)}` : ''}
                  </span>
                )}
              </div>
            </div>

            <div className="row" style={{ gap: '0.45rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              {onClearCachedRom && (
                <button
                  onClick={onClearCachedRom}
                  disabled={busy || !info.headerValid}
                  title="Delete the cached ROM file for this cartridge from the local vault"
                >
                  <X size={14} />
                  Clear Cache
                </button>
              )}
              {onForceRedumpPlay && (
                <button
                  onClick={onForceRedumpPlay}
                  disabled={busy || !info.headerValid || info.romSizeBytes <= 0}
                  title="Bypass vault cache and re-dump fresh from the inserted cartridge"
                >
                  <RefreshCw size={14} />
                  Force Re-dump
                </button>
              )}
              <button
                className="primary"
                onClick={onPlayNow}
                disabled={busy || !info.headerValid || info.romSizeBytes <= 0}
                style={{ padding: '0.78rem 1.35rem', fontSize: '0.94rem' }}
              >
                <Play size={16} />
                Play Now
              </button>
            </div>
          </div>

          <div className="grid-4" style={{ marginBottom: progress ? '0.9rem' : 0 }}>
            <div className="stat">
              <div className="stat-label">ROM Capacity</div>
              <div className="stat-value mono">{formatBytes(info.romSizeBytes)}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Save Memory</div>
              <div className="stat-value mono">
                {info.saveSizeBytes > 0 ? formatBytes(info.saveSizeBytes) : 'None (0 B)'}
              </div>
            </div>
            <div className="stat">
              <div className="stat-label">Save Chip</div>
              <div className="stat-value">{info.saveChipName}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Region</div>
              <div className="stat-value">{info.region}</div>
            </div>
          </div>

          <div
            className="row"
            style={{
              marginTop: '0.9rem',
              justifyContent: 'space-between',
              gap: '0.5rem',
            }}
          >
            <button onClick={() => setShowRaw((s) => !s)} style={{ padding: '0.38rem 0.72rem', fontSize: '0.78rem' }}>
              {showRaw ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              Raw Cartridge Details
            </button>

            <div className="row" style={{ gap: '0.4rem' }}>
              <a
                href={`https://datomatic.no-intro.org/index.php?page=search&s=${info.platform === 'GBA' ? '23' : '46'}&q=${encodeURIComponent(info.gameCode || info.title)}`}
                target="_blank"
                rel="noreferrer"
                style={{ textDecoration: 'none' }}
              >
                <button type="button" style={{ padding: '0.36rem 0.68rem', fontSize: '0.76rem' }}>
                  <ExternalLink size={12} /> No-Intro
                </button>
              </a>
              <a
                href={`https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(`${info.title} ${info.platform}`)}`}
                target="_blank"
                rel="noreferrer"
                style={{ textDecoration: 'none' }}
              >
                <button type="button" style={{ padding: '0.36rem 0.68rem', fontSize: '0.76rem' }}>
                  <ExternalLink size={12} /> Game Info
                </button>
              </a>
            </div>
          </div>

          {showRaw && (
            <div className="grid-4" style={{ marginTop: '0.75rem' }}>
              <div className="stat">
                <div className="stat-label">Exact ROM Bytes</div>
                <div className="stat-value mono">{info.romSizeBytes.toLocaleString()} B</div>
              </div>
              <div className="stat">
                <div className="stat-label">Exact Save Bytes</div>
                <div className="stat-value mono">{info.saveSizeBytes.toLocaleString()} B</div>
              </div>
              <div className="stat">
                <div className="stat-label">Platform / Chip Byte</div>
                <div className="stat-value mono">
                  0x{info.rawPlatform.toString(16).toUpperCase().padStart(2, '0')} / 0x
                  {info.saveChipType.toString(16).toUpperCase().padStart(2, '0')}
                </div>
              </div>
              <div className="stat">
                <div className="stat-label">Flags</div>
                <div className="stat-value mono">
                  {info.flashcart ? 'Flashcart' : info.counterfeit ? 'Bootleg' : 'Official / OEM'}
                </div>
              </div>
            </div>
          )}

          {progress && (
            <div style={{ marginTop: '0.85rem' }}>
              <div
                className="row"
                style={{ justifyContent: 'space-between', marginBottom: '0.35rem', fontSize: '0.8rem' }}
              >
                <span>{progress.label}</span>
                <span className="mono muted">
                  {formatBytes(progress.done)} / {formatBytes(progress.total)} (
                  {Math.round((progress.done / Math.max(1, progress.total)) * 100)}%)
                </span>
              </div>
              <div className="progress-track">
                <div
                  className="progress-bar"
                  style={{ width: `${Math.min(100, (progress.done / Math.max(1, progress.total)) * 100)}%` }}
                />
              </div>
            </div>
          )}

          {(lastRomCrc || lastSaveCrc) && (
            <div className="grid-2" style={{ marginTop: '0.9rem' }}>
              {lastRomCrc && (
                <div className={`banner ${lastRomCrc.matched === false ? 'warn' : 'ok'}`}>
                  <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span className="mono" style={{ fontSize: '0.8rem' }}>
                    ROM CRC-32: {formatCrc32(lastRomCrc.local)}
                    {lastRomCrc.device !== null
                      ? lastRomCrc.matched
                        ? ' (verified)'
                        : ` (device: ${formatCrc32(lastRomCrc.device)})`
                      : ' (cached)'}
                  </span>
                </div>
              )}
              {lastSaveCrc && (
                <div className={`banner ${lastSaveCrc.matched === false ? 'warn' : 'ok'}`}>
                  <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span className="mono" style={{ fontSize: '0.8rem' }}>
                    Save CRC-32: {formatCrc32(lastSaveCrc.local)}
                    {lastSaveCrc.device !== null
                      ? lastSaveCrc.matched
                        ? ' (verified)'
                        : ` (device: ${formatCrc32(lastSaveCrc.device)})`
                      : ''}
                  </span>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
