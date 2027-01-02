import { useRef, useState } from 'react';
import { Cloud, Download, HardDrive, History, RefreshCw, ShieldAlert, Upload } from 'lucide-react';
import { formatBytes, triggerBrowserDownload } from '../lib/operator';
import type { ParsedCartridgeInfo, SaveBackupRecord } from '../lib/operator';

interface SaveManagerProps {
  info: ParsedCartridgeInfo | null;
  backups: SaveBackupRecord[];
  busy: boolean;
  onRestoreBytes: (bytes: Uint8Array, sourceLabel: string) => void;
  onSyncTarget?: (
    target: 'all' | 'icloud' | 'pocket',
    direction: 'both' | 'push' | 'pull',
    alsoWriteToCart?: boolean
  ) => Promise<{ ok: boolean; summary: string } | null>;
}

export function SaveManager({ info, backups, busy, onRestoreBytes, onSyncTarget }: SaveManagerProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingFile, setPendingFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncMsg, setSyncMsg] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);
  const [syncing, setSyncing] = useState<string | null>(null);
  const [alsoWriteToCart, setAlsoWriteToCart] = useState(false);

  const handleSync = async (
    target: 'all' | 'icloud' | 'pocket',
    direction: 'both' | 'push' | 'pull'
  ) => {
    if (!onSyncTarget) return;
    setSyncing(`${target}:${direction}`);
    setSyncMsg(null);
    try {
      const writeCart = direction === 'pull' && alsoWriteToCart && canWrite;
      const res = await onSyncTarget(target, direction, writeCart);
      if (res) {
        setSyncMsg({ kind: res.ok ? 'ok' : 'warn', text: res.summary });
      }
    } finally {
      setSyncing(null);
    }
  };

  const canWrite = Boolean(info && info.headerValid && info.saveSizeBytes > 0 && !busy);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const extra = info && info.saveSizeBytes > 0 ? bytes.byteLength - info.saveSizeBytes : 0;
    if (info && info.saveSizeBytes > 0 && extra !== 0 && extra !== 48 && extra !== 44 && extra !== 16) {
      setError(
        `Size mismatch: "${file.name}" is ${formatBytes(bytes.byteLength)} (${bytes.byteLength} B), but this cartridge expects ${formatBytes(info.saveSizeBytes)} (${info.saveSizeBytes} B).`
      );
      setPendingFile(null);
      return;
    }
    setPendingFile({ name: file.name, bytes });
  };

  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title">
          <History size={16} />
          Save Management &amp; Versioned Backups
        </h2>
        <div className="row" style={{ gap: '0.5rem' }}>
          <input
            ref={fileInputRef}
            type="file"
            accept=".sav,.srm,.fla,.eep"
            onChange={handleFileChange}
            disabled={!canWrite}
          />
          <button
            className="primary"
            disabled={!canWrite || !pendingFile}
            onClick={() => {
              if (!pendingFile) return;
              onRestoreBytes(pendingFile.bytes, pendingFile.name);
              setPendingFile(null);
              if (fileInputRef.current) fileInputRef.current.value = '';
            }}
          >
            <Upload size={14} />
            Write Save to Cart
          </button>
        </div>
      </div>

      {onSyncTarget && (
        <div className="row" style={{ flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.85rem' }}>
          <button
            className="primary"
            onClick={() => void handleSync('all', 'both')}
            disabled={busy || syncing !== null}
            title="Smart bidirectional sync across OpenOperator, iCloud Drive (manifest.server), Mac RetroArch, connected iPhone USB-C, and Analogue Pocket SD — validates checksums and keeps the longest Pokémon Gen 2 play time"
          >
            <RefreshCw size={14} />
            {syncing === 'all:both' ? 'Syncing Saves…' : 'Sync Saves'}
          </button>
          <button
            onClick={() => void handleSync('icloud', 'push')}
            disabled={busy || syncing !== null}
            title="Push OpenOperator vault saves → iCloud Drive / RetroArch"
          >
            <Cloud size={14} />
            {syncing === 'icloud:push' ? 'Pushing…' : 'Sync to iCloud'}
          </button>
          <button
            onClick={() => void handleSync('icloud', 'pull')}
            disabled={busy || syncing !== null}
            title="Pull iCloud Drive / RetroArch saves → OpenOperator vault"
          >
            <Cloud size={14} />
            {syncing === 'icloud:pull' ? 'Pulling…' : 'Sync from iCloud'}
          </button>
          <button
            onClick={() => void handleSync('pocket', 'push')}
            disabled={busy || syncing !== null}
            title="Push iCloud Drive saves → Analogue Pocket SD card"
          >
            <HardDrive size={14} />
            {syncing === 'pocket:push' ? 'Pushing…' : 'Sync to Pocket SD'}
          </button>
          <button
            onClick={() => void handleSync('pocket', 'pull')}
            disabled={busy || syncing !== null}
            title="Pull Analogue Pocket SD saves → iCloud Drive"
          >
            <HardDrive size={14} />
            {syncing === 'pocket:pull' ? 'Pulling…' : 'Sync from Pocket SD'}
          </button>
          <label
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.4rem',
              fontSize: '0.82rem',
              color: 'var(--text-muted)',
              marginLeft: '0.35rem',
              cursor: canWrite ? 'pointer' : 'not-allowed',
              userSelect: 'none',
            }}
            title="When pulling from iCloud or Pocket SD, immediately write the pulled save onto the inserted cartridge (with pre-write backup & CRC verify)"
          >
            <input
              type="checkbox"
              checked={alsoWriteToCart}
              onChange={(e) => setAlsoWriteToCart(e.target.checked)}
              disabled={!canWrite}
            />
            Also write to cart on pull
          </label>
        </div>
      )}

      {syncMsg && (
        <div className={`banner ${syncMsg.kind === 'ok' ? 'ok' : 'warn'}`} style={{ marginBottom: '0.85rem' }}>
          <span>{syncMsg.text}</span>
        </div>
      )}

      <div className="banner warn" style={{ marginBottom: '0.85rem' }}>
        <ShieldAlert size={16} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>
          Before every write, OpenOperator re-verifies{' '}
          <code className="mono">sameCartridge()</code> inside a session and stores a timestamped
          pre-write backup of the existing cartridge save. Save writes are{' '}
          <strong>never auto-retried</strong>.
        </span>
      </div>

      {error && (
        <div className="banner error" style={{ marginBottom: '0.85rem' }}>
          <span>{error}</span>
        </div>
      )}

      {pendingFile && (
        <div className="banner ok" style={{ marginBottom: '0.85rem' }}>
          <span>
            Ready to write <strong>{pendingFile.name}</strong> ({formatBytes(pendingFile.bytes.byteLength)})
            to <strong>{info?.title}</strong>. A pre-write backup will be saved automatically first.
          </span>
        </div>
      )}

      {backups.length === 0 ? (
        <div className="muted">
          No versioned backups recorded for this cartridge yet. Backups appear here after every
          manual backup, Play &amp; Sync export, or pre-write safety capture.
        </div>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Reason</th>
              <th>Size</th>
              <th>CRC-32</th>
              <th>Storage</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {backups.map((b) => (
              <tr key={b.id}>
                <td className="mono">{new Date(b.timestampIso).toLocaleString()}</td>
                <td>
                  <span className={`badge ${b.reason === 'pre-write' ? 'warn' : ''}`}>
                    {b.reason}
                  </span>
                </td>
                <td className="mono">{formatBytes(b.sizeBytes)}</td>
                <td className="mono">{b.crc32Hex}</td>
                <td>
                  <span className={`badge ${b.savedToDisk ? 'ok' : ''}`}>
                    {b.savedToDisk ? 'Folder + Vault' : 'Local Vault'}
                  </span>
                </td>
                <td>
                  <div className="row" style={{ gap: '0.35rem' }}>
                    <button
                      onClick={() => triggerBrowserDownload(b.fileName, b.bytes)}
                      title="Download backup .sav"
                    >
                      <Download size={13} />
                    </button>
                    <button
                      disabled={!canWrite}
                      onClick={() => onRestoreBytes(b.bytes, b.fileName)}
                      title="Restore this backup to the inserted cartridge"
                    >
                      Restore
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
