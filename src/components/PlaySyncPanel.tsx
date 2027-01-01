import { useRef } from 'react';
import { FolderOpen, Gamepad2, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import { recommendedEmulator } from '../lib/playSync/playSync';
import type { ParsedCartridgeInfo } from '../lib/operator';
import type { PlaySyncSession } from '../lib/playSync/playSync';

interface PlaySyncPanelProps {
  info: ParsedCartridgeInfo | null;
  session: PlaySyncSession | null;
  folderName: string | null;
  busy: boolean;
  canOpenFolder: boolean;
  onOpenFolder: () => void;
  onStartPlaySync: () => void;
  onSyncSaveFileBack: (bytes: Uint8Array, fileName: string) => void;
}

export function PlaySyncPanel({
  info,
  session,
  folderName,
  busy,
  canOpenFolder,
  onOpenFolder,
  onStartPlaySync,
  onSyncSaveFileBack,
}: PlaySyncPanelProps) {
  const fileRef = useRef<HTMLInputElement>(null);

  const handleSelectUpdatedSave = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    onSyncSaveFileBack(bytes, file.name);
    if (fileRef.current) fileRef.current.value = '';
  };

  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title">
          <Gamepad2 size={16} />
          Play &amp; Sync (Local Emulator Workflow)
        </h2>
        <button
          className="primary"
          disabled={busy || !info || !info.headerValid}
          onClick={onStartPlaySync}
        >
          <Play size={14} />
          Full Backup &amp; Export
        </button>
      </div>

      <p className="muted" style={{ marginTop: 0 }}>
        Dumps a matching ROM and <code className="mono">.sav</code> pair into{' '}
        <strong>{folderName ? `${folderName}/${info?.safeFolderName ?? '<game>'}` : 'your downloads / chosen folder'}</strong>{' '}
        so you can play in <strong>{recommendedEmulator(info?.platform ?? 'Unknown')}</strong> and
        sync progress safely back to the exact same cartridge.
      </p>

      <div className="grid-2">
        <div className="stat">
          <div className="stat-label">1. Export &amp; Play Locally</div>
          <div className="muted" style={{ marginTop: '0.35rem' }}>
            {session ? (
              <>
                Exported <code className="mono">{session.romFileName}</code> &amp;{' '}
                <code className="mono">{session.saveFileName}</code> at{' '}
                {new Date(session.startedAtIso).toLocaleTimeString()}. Open the ROM in{' '}
                <strong>{session.emulatorHint}</strong> — the save file loads automatically.
                {canOpenFolder && (
                  <div style={{ marginTop: '0.6rem' }}>
                    <button onClick={onOpenFolder}>
                      <FolderOpen size={14} />
                      Open Export Folder
                    </button>
                  </div>
                )}
              </>
            ) : (
              'Click "Full Backup & Export" to dump the cartridge with CRC-32 verification and create a pre-play backup.'
            )}
          </div>
        </div>

        <div className="stat">
          <div className="stat-label">2. Sync Updated Save Back</div>
          <div className="muted" style={{ marginTop: '0.35rem', marginBottom: '0.55rem' }}>
            When you exit your emulator, select the updated <code className="mono">.sav</code> file.
            OpenOperator checks <code className="mono">sameCartridge()</code> and creates a
            pre-write backup before flashing.
          </div>
          <div className="row">
            <input
              ref={fileRef}
              type="file"
              accept=".sav,.srm"
              onChange={handleSelectUpdatedSave}
              disabled={busy || !info || !info.headerValid || info.saveSizeBytes <= 0}
            />
            {session?.syncedBackAtIso && (
              <span className="badge ok">
                <ShieldCheck size={12} /> Synced {new Date(session.syncedBackAtIso).toLocaleTimeString()}
              </span>
            )}
          </div>
        </div>
      </div>

      {session && (
        <div className="row muted" style={{ marginTop: '0.75rem', fontSize: '0.78rem' }}>
          <RefreshCw size={12} />
          <span className="mono">
            ROM CRC {session.romCrc32Hex} · Initial Save CRC {session.initialSaveCrc32Hex}
          </span>
        </div>
      )}
    </section>
  );
}
