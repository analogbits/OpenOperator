import { Cpu, ExternalLink, FolderOpen, PlugZap, ShieldCheck, Unplug, Usb } from 'lucide-react';
import type {
  CapabilitySummary,
  CartridgeHardwareMode,
  MockPreset,
  ParsedCartridgeInfo,
} from '../lib/operator';
import { CartridgeStatusPill } from './CartridgeStatusPill';

interface ConnectionBarProps {
  isDesktop: boolean;
  connected: boolean;
  transportLabel: string | null;
  capabilities: CapabilitySummary | null;
  cartInfo: ParsedCartridgeInfo | null;
  folderName: string | null;
  busy: boolean;
  mockPreset: MockPreset;
  onMockPresetChange: (preset: MockPreset) => void;
  onConnectDesktop: () => void;
  onConnectWebUSB: () => void;
  onConnectWebSerial: () => void;
  onConnectMock: () => void;
  onDisconnect: () => void;
  onPickFolder: () => void;
  onOpenVaultInOs?: () => void;
  onChangeHardwareMode?: (mode: CartridgeHardwareMode) => void;
}

export function ConnectionBar({
  isDesktop,
  connected,
  transportLabel,
  capabilities,
  cartInfo,
  folderName,
  busy,
  mockPreset,
  onMockPresetChange,
  onConnectDesktop,
  onConnectWebUSB,
  onConnectWebSerial,
  onConnectMock,
  onDisconnect,
  onPickFolder,
  onOpenVaultInOs,
  onChangeHardwareMode,
}: ConnectionBarProps) {
  return (
    <header className="card">
      <div className="card-header" style={{ marginBottom: connected ? '0.85rem' : 0 }}>
        <div className="row" style={{ gap: '0.75rem' }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 10,
              background: 'var(--accent-dim)',
              border: '1px solid rgba(52,211,153,0.4)',
              display: 'grid',
              placeItems: 'center',
              color: 'var(--accent)',
            }}
          >
            <Cpu size={20} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.15rem', letterSpacing: '-0.01em' }}>
              OpenOperator{' '}
              {isDesktop && (
                <span className="badge ok" style={{ fontSize: '0.68rem', verticalAlign: 'middle' }}>
                  Desktop
                </span>
              )}
            </h1>
            <div className="muted" style={{ fontSize: '0.78rem' }}>
              Offline-first GB Operator + embedded mGBA ·{' '}
              <span className="mono">@epilogue/opsdk</span> transport · Zero telemetry
            </div>
          </div>
        </div>

        <div className="row">
          <button
            onClick={onPickFolder}
            disabled={busy}
            title={
              isDesktop
                ? 'Choose a game folder or vault folder to load its ROM + .sav + .rtc into mGBA'
                : 'Choose local folder for ROMs & versioned backups'
            }
          >
            <FolderOpen size={15} />
            {folderName ? folderName : 'Choose Local Folder'}
          </button>
          {isDesktop && onOpenVaultInOs && (
            <button
              onClick={onOpenVaultInOs}
              disabled={busy}
              title="Reveal ~/Documents/OpenOperator vault folder in Finder / File Explorer"
            >
              <ExternalLink size={15} />
              Vault
            </button>
          )}

          {!connected ? (
            <>
              {isDesktop ? (
                <button className="primary" onClick={onConnectDesktop} disabled={busy}>
                  <Usb size={15} />
                  Connect Operator
                </button>
              ) : (
                <>
                  {(typeof navigator === 'undefined' || 'usb' in navigator) && (
                    <button
                      className="primary"
                      onClick={onConnectWebUSB}
                      disabled={busy}
                      title="Recommended: direct high-speed WebUSB bulk transfer (Desktop & Android USB-C)"
                    >
                      <Usb size={15} />
                      Connect (WebUSB)
                    </button>
                  )}
                  {(typeof navigator === 'undefined' || 'serial' in navigator) && (
                    <button
                      onClick={onConnectWebSerial}
                      disabled={busy}
                      title="Web Serial CDC fallback (4 KiB burst-paced to prevent macOS TTY buffer drops)"
                    >
                      <PlugZap size={15} />
                      Web Serial
                    </button>
                  )}
                </>
              )}
              <select
                value={mockPreset}
                onChange={(e) => onMockPresetChange(e.target.value as MockPreset)}
                aria-label="Simulated cartridge preset"
                disabled={busy}
              >
                <option value="pokemon-crystal">Sim: Pokémon Crystal (GBC)</option>
                <option value="flashcart-rewritable">Sim: Rewritable Flashcart (GBC)</option>
                <option value="gba-emerald">Sim: Pokémon Emerald (GBA)</option>
                <option value="pocket-camera">Sim: Pocket Camera (GB)</option>
              </select>
              <button onClick={onConnectMock} disabled={busy}>
                Simulate
              </button>
            </>
          ) : (
            <button className="danger" onClick={onDisconnect} disabled={busy}>
              <Unplug size={15} />
              Disconnect
            </button>
          )}
        </div>
      </div>

      {connected && capabilities && (
        <div className="row" style={{ gap: '0.5rem' }}>
          <span className="badge ok">
            <ShieldCheck size={13} />
            {capabilities.deviceName} ({transportLabel})
          </span>
          <span className="badge mono">FW {capabilities.firmwareVersion}</span>
          <span className="badge mono">Protocol v{capabilities.protocolVersion}</span>
          <span className="badge mono">Idle {capabilities.sessionIdleTimeoutS}s</span>
          <span className="badge mono">SN {capabilities.serial}</span>
          {capabilities.canUseCamera && (
            <span
              className={`badge ${cartInfo?.isPocketCamera ? 'ok' : ''}`}
              style={!cartInfo?.isPocketCamera && cartInfo ? { opacity: 0.45 } : undefined}
              title={
                cartInfo?.isPocketCamera
                  ? 'Pocket Camera detected and supported'
                  : 'Supported by Operator (not used by current cartridge)'
              }
            >
              Camera
            </span>
          )}
          {capabilities.canReadRtc && (
            <span
              className={`badge ${cartInfo?.hasRtc ? 'ok' : ''}`}
              style={!cartInfo?.hasRtc && cartInfo ? { opacity: 0.45 } : undefined}
              title={
                cartInfo?.hasRtc
                  ? 'RTC detected on current cartridge'
                  : 'Supported by Operator (not used by current cartridge)'
              }
            >
              RTC
            </span>
          )}
          {capabilities.canUseRumble && (
            <span
              className={`badge ${cartInfo?.hasRumble ? 'ok' : ''}`}
              style={!cartInfo?.hasRumble && cartInfo ? { opacity: 0.45 } : undefined}
              title={
                cartInfo?.hasRumble
                  ? 'Rumble motor detected on current cartridge'
                  : 'Supported by Operator (not used by current cartridge)'
              }
            >
              Rumble
            </span>
          )}
          {capabilities.canReadSensor && cartInfo?.hasSolarOrSensor && (
            <span className="badge ok" title="Sensor detected on current cartridge">
              Sensor
            </span>
          )}
          {cartInfo && (
            <CartridgeStatusPill
              info={cartInfo}
              compact
              onChangeHardwareMode={onChangeHardwareMode}
            />
          )}
          {cartInfo?.hasBattery && (
            <span className="badge ok" title="Cartridge has a coin-cell battery for save/RTC retention">
              Battery
            </span>
          )}
        </div>
      )}
    </header>
  );
}
