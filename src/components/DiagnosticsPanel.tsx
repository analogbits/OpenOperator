import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ClipboardCopy,
  MinusCircle,
  Play,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { DiagnosticCheck, DiagnosticReport } from '../lib/operator/diagnostics';
import { buildDiagnosticOverview, formatReportAsText } from '../lib/operator/diagnostics';
import type { ParsedCartridgeInfo } from '../lib/operator';

interface DiagnosticsPanelProps {
  info: ParsedCartridgeInfo | null;
  connected: boolean;
  busy: boolean;
  report: DiagnosticReport | null;
  liveChecks: DiagnosticCheck[];
  includeFullRomCrc: boolean;
  onIncludeFullRomCrcChange: (val: boolean) => void;
  onRunDiagnostics: () => void;
}

function StatusIcon({ status }: { status: DiagnosticCheck['status'] }) {
  if (status === 'pass') return <CheckCircle2 size={16} style={{ color: '#34d399', flexShrink: 0 }} />;
  if (status === 'warn') return <AlertTriangle size={16} style={{ color: '#fbbf24', flexShrink: 0 }} />;
  if (status === 'fail') return <XCircle size={16} style={{ color: '#f87171', flexShrink: 0 }} />;
  if (status === 'running') return <Activity size={16} style={{ color: '#60a5fa', flexShrink: 0 }} />;
  return <MinusCircle size={16} style={{ color: 'var(--muted)', flexShrink: 0 }} />;
}

export function DiagnosticsPanel({
  info,
  connected,
  busy,
  report,
  liveChecks,
  includeFullRomCrc,
  onIncludeFullRomCrcChange,
  onRunDiagnostics,
}: DiagnosticsPanelProps) {
  const [copied, setCopied] = useState(false);

  const displayedChecks = liveChecks.length > 0 ? liveChecks : report?.checks ?? [];
  const passedCount = displayedChecks.filter((c) => c.status === 'pass').length;
  const warnCount = displayedChecks.filter((c) => c.status === 'warn').length;
  const failCount = displayedChecks.filter((c) => c.status === 'fail').length;
  const skipCount = displayedChecks.filter((c) => c.status === 'skip').length;
  const isBatteryOnly = Boolean(info && info.hasBattery && !info.hasRtc);
  const overview = report && info ? buildDiagnosticOverview(report.checks, info) : null;

  const canRun = Boolean(connected && !busy);

  const handleCopy = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(formatReportAsText(report));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      <section className="card">
        <div className="card-header">
          <div className="row">
            <h2 className="card-title">
              <ShieldCheck size={16} style={{ color: 'var(--accent)' }} />
              Cartridge Health &amp; Authenticity
            </h2>
            <span className="badge">Read-Only &amp; Safe</span>
          </div>
          <div className="row">
            {report && (
              <button onClick={() => void handleCopy()} disabled={busy}>
                <ClipboardCopy size={14} />
                {copied ? 'Copied!' : 'Copy Report'}
              </button>
            )}
            <button className="primary" onClick={onRunDiagnostics} disabled={!canRun}>
              <Play size={14} />
              Run Diagnostics
            </button>
          </div>
        </div>

        <div className="setting-group" style={{ marginBottom: '1rem' }}>
          <div className="setting-row">
            <div className="setting-meta">
              <span className="setting-label">Include Full ROM Dump &amp; CRC-32 Verification</span>
              <span className="setting-desc">
                Reads the entire ROM and verifies against the Operator&apos;s hardware CRC-32
                (recommended for checking authenticity &amp; bit rot; takes a few seconds longer on
                16–32 MiB GBA carts).
              </span>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={includeFullRomCrc}
              aria-label="Include Full ROM CRC-32"
              className={`switch ${includeFullRomCrc ? 'on' : ''}`}
              disabled={busy}
              onClick={() => onIncludeFullRomCrcChange(!includeFullRomCrc)}
            >
              <span className="switch-thumb" />
            </button>
          </div>
        </div>

        {!connected || !info ? (
          <div className="banner">
            <span>Connect a GB Operator and insert a GB, GBC, or GBA cartridge to run health checks.</span>
          </div>
        ) : displayedChecks.length === 0 ? (
          <div className="muted" style={{ lineHeight: 1.55 }}>
            Runs a safe, <strong>100% read-only</strong> suite on <strong>{info.title}</strong>:
            header integrity, OEM vs. reproduction/flashcart check, header complement checksum,
            double-read pin contact stability, save memory entropy &amp; CRC-32, optional full ROM
            CRC-32, and battery health (live RTC tick test or inferred SRAM retention check).
          </div>
        ) : (
          <>
            {report && (
              <div
                className={`banner ${
                  report.overall === 'healthy'
                    ? 'ok'
                    : report.overall === 'warning'
                      ? 'warn'
                      : 'error'
                }`}
                style={{ marginBottom: '1rem', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}
              >
                <div className="row">
                  <StatusIcon
                    status={
                      report.overall === 'healthy'
                        ? 'pass'
                        : report.overall === 'warning'
                          ? 'warn'
                          : 'fail'
                    }
                  />
                  <span>
                    <strong>
                      {report.overall === 'healthy'
                        ? 'Cartridge Healthy & Authentic'
                        : report.overall === 'warning'
                          ? 'Passed With Warnings'
                          : 'Issues Detected'}
                    </strong>{' '}
                    · {report.cartTitle} ({report.platform})
                  </span>
                </div>
                <div className="row mono" style={{ fontSize: '0.76rem' }}>
                  <span>{passedCount} pass</span>
                  {warnCount > 0 && <span>· {warnCount} warn</span>}
                  {failCount > 0 && <span>· {failCount} fail</span>}
                  {skipCount > 0 && <span>· {skipCount} skip</span>}
                </div>
              </div>
            )}

            {overview && (
              <div
                className="stat"
                style={{
                  marginBottom: '1rem',
                  background: failCount > 0 ? 'rgba(239, 68, 68, 0.08)' : 'rgba(245, 158, 11, 0.08)',
                  borderColor: failCount > 0 ? 'rgba(248, 113, 113, 0.35)' : 'rgba(251, 191, 36, 0.35)',
                }}
              >
                <div className="stat-label" style={{ marginBottom: '0.35rem' }}>
                  What&apos;s Wrong &amp; Recommended Next Steps
                </div>
                <div style={{ fontWeight: 650, fontSize: '0.88rem', marginBottom: '0.4rem' }}>
                  {overview.headline}
                </div>
                <ul style={{ margin: 0, paddingLeft: '1.15rem', fontSize: '0.82rem', lineHeight: 1.55, color: 'var(--text-soft)' }}>
                  {overview.points.map((pt, idx) => (
                    <li key={idx}>{pt}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="setting-group">
              {displayedChecks.map((check) => (
                <div className="setting-row" key={check.id} style={{ alignItems: 'flex-start' }}>
                  <div className="row" style={{ alignItems: 'flex-start', gap: '0.75rem', flex: 1 }}>
                    <div style={{ marginTop: 2 }}>
                      <StatusIcon status={check.status} />
                    </div>
                    <div className="setting-meta" style={{ flex: 1 }}>
                      <span className="setting-label">{check.title}</span>
                      <span className="setting-desc" style={{ color: 'var(--text-soft)' }}>
                        {check.summary}
                      </span>
                      {check.detail && (
                        <span className="setting-desc" style={{ marginTop: '0.15rem' }}>
                          {check.detail}
                        </span>
                      )}
                    </div>
                  </div>
                  <span
                    className={`badge mono ${
                      check.status === 'pass'
                        ? 'ok'
                        : check.status === 'warn'
                          ? 'warn'
                          : check.status === 'fail'
                            ? 'danger'
                            : ''
                    }`}
                  >
                    {check.status.toUpperCase()}
                  </span>
                </div>
              ))}
            </div>

            {isBatteryOnly && (
              <div className="muted" style={{ marginTop: '0.75rem', fontSize: '0.78rem' }}>
                Note: {info?.cartridgeTypeName ? `${info.cartridgeTypeName} — ` : ''}without a clock
                chip, battery health is inferred from SRAM retention rather than a live voltage/tick
                test.
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
