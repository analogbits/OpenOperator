import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Compass,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Vibrate,
} from 'lucide-react';
import type { SensorReading } from '../lib/operator/protocol';
import {
  decodeRtc,
  detectRtcFormat,
  encodeRtcFromDate,
  evaluateRtcBenchmark,
  rtcDeltaSeconds,
} from '../lib/operator/rtc';
import type { RtcBenchmarkVerdict } from '../lib/operator/rtc';
import { parseGen2ClockInfo } from '../lib/operator/gen2Clock';
import type { Gen2ClockInfo } from '../lib/operator/gen2Clock';
import type { CapabilitySummary, ParsedCartridgeInfo } from '../lib/operator';

interface PeripheralsPanelProps {
  info: ParsedCartridgeInfo | null;
  capabilities: CapabilitySummary | null;
  busy: boolean;
  onReadRtc: () => Promise<Uint8Array | null>;
  onReadRtcSilent?: () => Promise<Uint8Array | null>;
  onBenchmarkRtc?: () => Promise<{
    startRaw: Uint8Array;
    poweredEndRaw: Uint8Array;
    poweredWallMs: number;
    unpoweredEndRaw: Uint8Array;
    unpoweredWallMs: number;
  } | null>;
  onWriteRtc: (
    raw: Uint8Array,
    options?: { allowFlashcart?: boolean; targetDate?: Date }
  ) => Promise<Uint8Array | null>;
  onReadSaveBytes?: () => Promise<Uint8Array | null>;
  onPulseRumble: (durationMs: number) => Promise<void>;
  onReadSensor: () => Promise<SensorReading | null>;
}

const SENSOR_LABELS: Record<number, string> = {
  0x01: 'MBC7 Accelerometer',
  0x02: 'GBA Tilt Sensor',
  0x03: 'GBA Gyroscope',
  0x04: 'GBA Solar Sensor (Boktai)',
};

function formatHexRows(bytes: Uint8Array): string[] {
  const rows: string[] = [];
  for (let i = 0; i < bytes.length; i += 16) {
    const addr = i.toString(16).toUpperCase().padStart(2, '0');
    const hex = Array.from(bytes.subarray(i, i + 16))
      .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
      .join(' ');
    rows.push(`${addr}:  ${hex}`);
  }
  return rows;
}

function toLocalDateTimeInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function PeripheralsPanel({
  info,
  capabilities,
  busy,
  onReadRtc,
  onReadRtcSilent,
  onBenchmarkRtc,
  onWriteRtc,
  onReadSaveBytes,
  onPulseRumble,
  onReadSensor,
}: PeripheralsPanelProps) {
  const [rtcBytes, setRtcBytes] = useState<Uint8Array | null>(null);
  const [previousRtcBackup, setPreviousRtcBackup] = useState<Uint8Array | null>(null);
  const [customDateTime, setCustomDateTime] = useState<string>(() => toLocalDateTimeInput(new Date()));
  const [rtcStatusMsg, setRtcStatusMsg] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);
  const [allowFlashcartRtc, setAllowFlashcartRtc] = useState(() =>
    Boolean(info?.hardwareMode === 'rewritable-flashcart')
  );
  const [gen2Info, setGen2Info] = useState<Gen2ClockInfo | null>(null);
  const [copiedPw, setCopiedPw] = useState(false);

  const [rumbleMs, setRumbleMs] = useState<250 | 500 | 1000>(500);
  const [sensor, setSensor] = useState<SensorReading | null>(null);
  const [polling, setPolling] = useState(false);

  const [liveWatch, setLiveWatch] = useState(false);
  const [liveRateInfo, setLiveRateInfo] = useState<{
    measuredRate: number | null;
    elapsedWallS: number;
    elapsedCartS: number;
    systemTimeStr: string;
  } | null>(null);
  const [benchmarkVerdict, setBenchmarkVerdict] = useState<RtcBenchmarkVerdict | null>(null);
  const watchBaselineRef = useRef<{ wallMs: number; raw: Uint8Array } | null>(null);

  const rtcFormat = detectRtcFormat(info?.platform ?? 'Unknown', Boolean(info?.hasRtc));
  const decodedRtc = rtcBytes ? decodeRtc(rtcBytes, rtcFormat) : null;
  const looksLikeDeadBattery = Boolean(
    decodedRtc &&
      rtcFormat !== 'unknown' &&
      (decodedRtc.halted ||
        (rtcFormat === 'mbc3' && decodedRtc.day === 0 && decodedRtc.hour === 0 && decodedRtc.minute === 0) ||
        (rtcFormat === 's3511a' && decodedRtc.year === 2000 && decodedRtc.month === 1 && decodedRtc.day === 1))
  );
  const batteryType = info?.platform === 'GBA' ? 'CR1616' : 'CR2025';
  const isPokemonGen2Rtc = Boolean(
    rtcFormat === 'mbc3' &&
      info &&
      /pokemon|slv|gld|cry|gold|silver|crystal/i.test(`${info.title} ${info.gameCode}`)
  );
  const nowWeekdayTime = new Date().toLocaleString(undefined, {
    weekday: 'long',
    hour: '2-digit',
    minute: '2-digit',
  });

  const canCart = Boolean(info && info.headerValid && capabilities);
  const isCounterfeitCart = Boolean(info?.counterfeit);
  const isFlashcart = Boolean(info?.flashcart);
  const isUnofficialBlocked = isCounterfeitCart || (isFlashcart && !allowFlashcartRtc);
  const canRtcRead = Boolean(canCart && capabilities?.canReadRtc);
  const canRtcWrite = Boolean(
    canCart && capabilities?.canWriteRtc && rtcBytes && rtcFormat !== 'unknown' && !isUnofficialBlocked
  );
  const canRumble = Boolean(canCart && capabilities?.canUseRumble);
  const canSensor = Boolean(canCart && capabilities?.canReadSensor);

  useEffect(() => {
    setPolling(false);
    setLiveWatch(false);
    setLiveRateInfo(null);
    setBenchmarkVerdict(null);
    watchBaselineRef.current = null;
    setRtcBytes(null);
    setPreviousRtcBackup(null);
    setRtcStatusMsg(null);
    setAllowFlashcartRtc(Boolean(info?.hardwareMode === 'rewritable-flashcart'));
    setGen2Info(null);
    setCopiedPw(false);
    setSensor(null);
  }, [info?.safeFolderName, info?.hardwareMode]);

  useEffect(() => {
    if (!liveWatch || !canRtcRead) return;
    let cancelled = false;
    let inFlight = false;
    const readFn = onReadRtcSilent ?? onReadRtc;

    const tick = async () => {
      if (cancelled || inFlight || busy) return;
      inFlight = true;
      try {
        const raw = await readFn();
        if (cancelled) return;
        if (!raw) {
          setLiveWatch(false);
          return;
        }
        const nowMs = Date.now();
        setRtcBytes(raw);
        if (!watchBaselineRef.current) {
          watchBaselineRef.current = { wallMs: nowMs, raw };
          setLiveRateInfo({
            measuredRate: null,
            elapsedWallS: 0,
            elapsedCartS: 0,
            systemTimeStr: new Date(nowMs).toLocaleTimeString(),
          });
        } else {
          const base = watchBaselineRef.current;
          const wallS = (nowMs - base.wallMs) / 1000;
          const dBase = decodeRtc(base.raw, rtcFormat);
          const dCur = decodeRtc(raw, rtcFormat);
          const cartS = rtcDeltaSeconds(dBase, dCur);
          if (cartS === null || cartS < -2) {
            watchBaselineRef.current = { wallMs: nowMs, raw };
            setLiveRateInfo({
              measuredRate: null,
              elapsedWallS: 0,
              elapsedCartS: 0,
              systemTimeStr: new Date(nowMs).toLocaleTimeString(),
            });
          } else {
            setLiveRateInfo({
              measuredRate: wallS >= 2.5 ? Math.max(0, cartS / wallS) : null,
              elapsedWallS: wallS,
              elapsedCartS: cartS,
              systemTimeStr: new Date(nowMs).toLocaleTimeString(),
            });
          }
        }
      } finally {
        inFlight = false;
      }
    };

    void tick();
    const id = setInterval(() => {
      void tick();
    }, 1500);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [liveWatch, canRtcRead, onReadRtcSilent, onReadRtc, busy, rtcFormat]);

  const handleRunBenchmark = async () => {
    if (!onBenchmarkRtc) return;
    setLiveWatch(false);
    setRtcStatusMsg({
      kind: 'ok',
      text: 'Testing crystal speed (4s USB power ON) then CR2025 battery retention (4s USB power OFF)…',
    });
    const res = await onBenchmarkRtc();
    if (!res) return;
    setRtcBytes(res.unpoweredEndRaw);
    const verdict = evaluateRtcBenchmark({
      format: rtcFormat,
      batteryType,
      ...res,
    });
    setBenchmarkVerdict(verdict);
    setRtcStatusMsg({
      kind: verdict.verdict === 'healthy' ? 'ok' : 'warn',
      text: verdict.headline,
    });
  };

  const handleComputeGen2Password = async () => {
    if (!onReadSaveBytes) return;
    setCopiedPw(false);
    const bytes = await onReadSaveBytes();
    if (!bytes) return;
    const parsed = parseGen2ClockInfo(bytes);
    if (!parsed) {
      setRtcStatusMsg({ kind: 'warn', text: 'Save is too small or unrecognized for Gold/Silver.' });
      return;
    }
    setGen2Info(parsed);
  };

  useEffect(() => {
    if (!polling || !canSensor) return;
    let cancelled = false;
    const id = setInterval(() => {
      void onReadSensor().then((reading) => {
        if (cancelled) return;
        if (reading) setSensor(reading);
        else setPolling(false);
      });
    }, 650);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [polling, canSensor, onReadSensor]);

  const handleReadRtc = async () => {
    setRtcStatusMsg(null);
    const raw = await onReadRtc();
    if (raw) {
      setRtcBytes(raw);
      const dec = decodeRtc(raw, rtcFormat);
      setRtcStatusMsg({
        kind: dec.valid ? 'ok' : 'warn',
        text: `Read complete: ${dec.summary}`,
      });
    }
  };

  const writeAndVerify = async (payload: Uint8Array, label: string, targetDate?: Date) => {
    if (!rtcBytes) return;
    const backup = rtcBytes.slice();
    setPreviousRtcBackup(backup);
    const verified = await onWriteRtc(payload, { allowFlashcart: allowFlashcartRtc, targetDate });
    if (!verified) {
      setRtcStatusMsg({
        kind: 'warn',
        text: `${label} failed — write was NOT auto-retried. Your previous RTC snapshot is ready to revert if needed.`,
      });
      return;
    }

    const verifiedAtMs = Date.now();
    setRtcBytes(verified);
    // Reset Live Watch speed baseline so an intentional clock sync jump isn't counted as 4× tick speed
    watchBaselineRef.current = { wallMs: verifiedAtMs, raw: verified };
    if (liveWatch) {
      setLiveRateInfo({
        measuredRate: null,
        elapsedWallS: 0,
        elapsedCartS: 0,
        systemTimeStr: new Date(verifiedAtMs).toLocaleTimeString(),
      });
    }
    const expected = decodeRtc(payload, rtcFormat);
    const actual = decodeRtc(verified, rtcFormat);
    const timeMatches =
      actual.valid &&
      actual.day === expected.day &&
      actual.hour === expected.hour &&
      Math.abs((actual.minute * 60 + actual.second) - (expected.minute * 60 + expected.second)) <= 5;
    setRtcStatusMsg({
      kind: timeMatches ? 'ok' : 'warn',
      text: timeMatches
        ? `${label} — MATCH verified on cart: ${actual.summary}`
        : `${label} — MISMATCH! Wrote ${expected.summary}, read back ${actual.summary}`,
    });
  };

  const handleSyncMacClock = async () => {
    if (!rtcBytes) return;
    try {
      const now = new Date();
      const payload = encodeRtcFromDate(now, rtcFormat, rtcBytes);
      await writeAndVerify(payload, 'Synced to Mac clock', now);
    } catch (err) {
      setRtcStatusMsg({
        kind: 'warn',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleWriteCustomClock = async () => {
    if (!rtcBytes) return;
    try {
      const parsed = new Date(customDateTime);
      if (Number.isNaN(parsed.getTime())) throw new Error('Invalid date/time selected.');
      const payload = encodeRtcFromDate(parsed, rtcFormat, rtcBytes);
      await writeAndVerify(payload, 'Custom clock written', parsed);
    } catch (err) {
      setRtcStatusMsg({
        kind: 'warn',
        text: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleRevertRtc = async () => {
    if (!previousRtcBackup) return;
    await writeAndVerify(previousRtcBackup, 'Reverted previous RTC snapshot');
    setPreviousRtcBackup(null);
  };

  const handleReadSensorOnce = async () => {
    const reading = await onReadSensor();
    if (reading) setSensor(reading);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {/* Platform-Aware Safe RTC Clock Card */}
      <section className="card">
        <div className="card-header">
          <div className="row">
            <h2 className="card-title">
              <Clock size={16} style={{ color: 'var(--accent)' }} />
              Real-Time Clock (RTC)
            </h2>
            {rtcFormat === 'mbc3' && <span className="badge ok">GBC MBC3</span>}
            {rtcFormat === 's3511a' && <span className="badge ok">GBA S-3511A</span>}
            {rtcFormat === 'unknown' && <span className="badge warn">Read-Only / No RTC</span>}
          </div>
          <div className="row">
            <button onClick={() => void handleReadRtc()} disabled={busy || !canRtcRead}>
              <RefreshCw size={14} />
              1. Read RTC
            </button>
            <button
              type="button"
              className={liveWatch ? 'primary' : undefined}
              onClick={() => {
                const next = !liveWatch;
                watchBaselineRef.current = null;
                setLiveRateInfo(null);
                setLiveWatch(next);
              }}
              disabled={busy || !canRtcRead}
              title="Continuously poll cartridge RTC every 1.5s and compare its live tick speed against your computer clock"
            >
              {liveWatch ? <Square size={13} /> : <Play size={13} />}
              {liveWatch ? 'Stop Live Watch' : 'Live Watch'}
            </button>
            {onBenchmarkRtc && (
              <button
                type="button"
                onClick={() => void handleRunBenchmark()}
                disabled={busy || !canRtcRead}
                title="Run an 8-second 2-phase hardware test: 4s with USB 5V ON (crystal test) + 4s with USB 5V OFF (coin-cell battery test)"
              >
                <Activity size={14} />
                Test Speed &amp; Battery (8s)
              </button>
            )}
            {previousRtcBackup && (
              <button onClick={() => void handleRevertRtc()} disabled={busy || !canRtcWrite}>
                <RotateCcw size={14} />
                Revert Previous
              </button>
            )}
            <button
              className="primary"
              onClick={() => void handleSyncMacClock()}
              disabled={busy || !canRtcWrite}
              title="Opt-in: backs up save first, writes system time to hardware MBC3 RTC once (never auto-retried), then verifies via read-back"
            >
              <Clock size={14} />
              Sync Hardware RTC to System Time
            </button>
          </div>
        </div>

        {(isCounterfeitCart || isFlashcart) && (
          <div
            className={`banner ${!isCounterfeitCart && allowFlashcartRtc ? 'ok' : 'warn'}`}
            style={{ marginBottom: '0.85rem', flexDirection: 'column', gap: '0.5rem' }}
          >
            <div className="row" style={{ alignItems: 'flex-start', gap: '0.5rem' }}>
              {!isCounterfeitCart && allowFlashcartRtc ? (
                <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              ) : (
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
              )}
              <span>
                {isCounterfeitCart ? (
                  <>
                    <strong>Direct hardware RTC sync disabled for reproductions/bootlegs.</strong>{' '}
                    Writing system time directly to the clock chip is blocked on unknown repros. You can
                    still inspect registers with <strong>Read RTC</strong>.
                  </>
                ) : allowFlashcartRtc ? (
                  <>
                    <strong>Rewritable flashcart RTC sync active.</strong> Direct hardware MBC3 RTC
                    sync is enabled for this rewritable cartridge (e.g. <strong>BennVenn MBC3000</strong>).
                  </>
                ) : (
                  <>
                    <strong>Flashcart detected.</strong> Direct hardware RTC writes are blocked by
                    default. Only enable the override below for flashcarts with a real MBC3 RTC chip
                    (such as <strong>BennVenn MBC3000</strong>).
                  </>
                )}
              </span>
            </div>
            {isFlashcart && !isCounterfeitCart && (
              <label
                className="row"
                style={{ cursor: 'pointer', fontSize: '0.82rem', gap: '0.45rem', paddingLeft: '1.4rem' }}
              >
                <input
                  type="checkbox"
                  checked={allowFlashcartRtc}
                  onChange={(e) => setAllowFlashcartRtc(e.target.checked)}
                />
                <span>Allow RTC sync on flashcart (BennVenn MBC3000 / real MBC3 RTC)</span>
              </label>
            )}
          </div>
        )}

        {rtcFormat === 'unknown' && (
          <div className="banner warn" style={{ marginBottom: '0.85rem' }}>
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>
              RTC writes are safely disabled for this cartridge because no recognized clock chip
              (<strong>GBC MBC3</strong> or <strong>GBA S-3511A</strong>) was detected. You can
              still inspect raw registers with <strong>Read RTC</strong>.
            </span>
          </div>
        )}

        {looksLikeDeadBattery && (
          <div className="banner warn" style={{ marginBottom: '0.85rem' }}>
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            <span>
              <strong>Possible dead or weak cartridge battery ({batteryType}).</strong> This
              cartridge&apos;s clock appears freshly reset ({decodedRtc?.summary}). If in-game time
              or saves reset after unplugging, the internal <strong>{batteryType}</strong> coin
              cell likely needs replacing. You can still play and save safely in{' '}
              <strong>Play In App (mGBA)</strong> with local vault backups.
            </span>
          </div>
        )}

        {rtcStatusMsg && (
          <div
            className={`banner ${rtcStatusMsg.kind === 'ok' ? 'ok' : 'warn'}`}
            style={{ marginBottom: '0.85rem' }}
          >
            {rtcStatusMsg.kind === 'ok' ? (
              <CheckCircle2 size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            ) : (
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 2 }} />
            )}
            <span>{rtcStatusMsg.text}</span>
          </div>
        )}

        {benchmarkVerdict && (
          <div
            className={`banner ${benchmarkVerdict.verdict === 'healthy' ? 'ok' : 'warn'}`}
            style={{ marginBottom: '0.85rem', flexDirection: 'column', alignItems: 'flex-start', gap: '0.45rem' }}
          >
            <div className="row" style={{ gap: '0.5rem' }}>
              {benchmarkVerdict.verdict === 'healthy' ? (
                <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
              ) : (
                <AlertTriangle size={15} style={{ flexShrink: 0 }} />
              )}
              <strong>{benchmarkVerdict.headline}</strong>
            </div>
            <div className="mono" style={{ fontSize: '0.8rem', opacity: 0.92 }}>
              Phase 1 (5V USB ON · Crystal): +{benchmarkVerdict.poweredCartSec}s /{' '}
              {benchmarkVerdict.poweredWallSec.toFixed(1)}s ({benchmarkVerdict.poweredRate.toFixed(2)}×) ·{' '}
              Phase 2 (USB OFF · {batteryType} Battery): +{benchmarkVerdict.unpoweredCartSec}s /{' '}
              {benchmarkVerdict.unpoweredWallSec.toFixed(1)}s ({benchmarkVerdict.unpoweredRate.toFixed(2)}×)
            </div>
            <div style={{ fontSize: '0.83rem', lineHeight: 1.5 }}>{benchmarkVerdict.explanation}</div>
          </div>
        )}

        {decodedRtc && (
          <div className="grid-2" style={{ marginBottom: '0.85rem' }}>
            <div className="stat">
              <div className="stat-label">
                Decoded Cartridge Clock ({decodedRtc.label}){liveWatch ? ' · LIVE' : ''}
              </div>
              <div className="stat-value mono" style={{ fontSize: '1.08rem' }}>
                {decodedRtc.summary}
              </div>
              {liveRateInfo && (
                <div className="muted mono" style={{ fontSize: '0.76rem', marginTop: '0.3rem' }}>
                  System: {liveRateInfo.systemTimeStr} · Cart +{liveRateInfo.elapsedCartS}s / Real{' '}
                  {liveRateInfo.elapsedWallS.toFixed(1)}s
                  {liveRateInfo.measuredRate !== null && (
                    <>
                      {' '}
                      ·{' '}
                      <strong
                        style={{
                          color:
                            liveRateInfo.measuredRate < 0.75
                              ? 'var(--warn, #fbbf24)'
                              : 'var(--accent)',
                        }}
                      >
                        {liveRateInfo.measuredRate.toFixed(2)}× speed
                      </strong>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="stat">
              <div className="stat-label">Set Custom Date / Time</div>
              <div className="row" style={{ marginTop: '0.2rem' }}>
                <input
                  type="datetime-local"
                  value={customDateTime}
                  onChange={(e) => setCustomDateTime(e.target.value)}
                  disabled={busy || !canRtcWrite}
                  style={{
                    flex: 1,
                    background: 'var(--surface-2)',
                    color: 'var(--text)',
                    border: '1px solid var(--border)',
                    borderRadius: 9,
                    padding: '0.42rem 0.6rem',
                    fontFamily: 'inherit',
                  }}
                />
                <button
                  onClick={() => void handleWriteCustomClock()}
                  disabled={busy || !canRtcWrite}
                >
                  Apply
                </button>
              </div>
            </div>
          </div>
        )}

        {isPokemonGen2Rtc && (
          <div
            className="stat"
            style={{
              marginBottom: '0.85rem',
              background: 'rgba(59, 130, 246, 0.08)',
              borderColor: 'rgba(96, 165, 250, 0.35)',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.55rem',
            }}
          >
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '0.88rem', fontWeight: 600 }}>
                Gen 2 Clock Reset Password (Gold / Silver)
              </span>
              <button
                onClick={() => void handleComputeGen2Password()}
                disabled={busy || !onReadSaveBytes || !info?.saveSizeBytes}
              >
                <RefreshCw size={13} />
                {gen2Info ? 'Recalculate from Cart' : 'Read Password from Cart'}
              </button>
            </div>
            {gen2Info && (
              <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.6rem' }}>
                <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>
                  Trainer <strong>{gen2Info.playerName}</strong> · ID{' '}
                  <span className="mono">{String(gen2Info.trainerId).padStart(5, '0')}</span> · Money{' '}
                  <span className="mono">{gen2Info.money}</span>
                  {!gen2Info.checksumValid && (
                    <span className="badge warn" style={{ marginLeft: '0.5rem' }}>
                      Checksum mismatch
                    </span>
                  )}
                </div>
                <div className="row" style={{ gap: '0.5rem' }}>
                  <span className="mono" style={{ fontSize: '1.15rem', fontWeight: 700, letterSpacing: '0.08em' }}>
                    {gen2Info.resetPassword}
                  </span>
                  <button
                    onClick={() => {
                      void navigator.clipboard?.writeText(gen2Info.resetPassword);
                      setCopiedPw(true);
                      setTimeout(() => setCopiedPw(false), 1800);
                    }}
                  >
                    {copiedPw ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            )}
            <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
              Title Screen: hold <strong>Down + Select + B</strong> → enter password → set{' '}
              <strong>{nowWeekdayTime}</strong>.
            </div>
          </div>
        )}

        {rtcBytes ? (
          <div
            className="stat mono"
            style={{ fontSize: '0.76rem', lineHeight: 1.65, whiteSpace: 'pre', overflowX: 'auto' }}
          >
            {formatHexRows(rtcBytes).join('\n')}
          </div>
        ) : (
          <div className="muted" style={{ fontSize: '0.82rem' }}>
            Step 1: Click <strong>Read RTC</strong> to capture the cartridge&apos;s current 64-byte
            clock state and safely unlock clock sync (trailing control bytes are always preserved).
          </div>
        )}
      </section>

      <div className="grid-2">
        {/* Rumble Motor Card */}
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Vibrate size={16} style={{ color: 'var(--accent)' }} />
              Rumble Motor
            </h2>
            {info?.hasRumble && <span className="badge ok">Detected</span>}
          </div>

          <div className="setting-group" style={{ marginBottom: '0.9rem' }}>
            <div className="setting-row">
              <div className="setting-meta">
                <span className="setting-label">Pulse Duration</span>
                <span className="setting-desc">Motor automatically stops in cleanup path.</span>
              </div>
              <div className="segmented">
                {([250, 500, 1000] as const).map((ms) => (
                  <button
                    key={ms}
                    className={rumbleMs === ms ? 'active' : ''}
                    onClick={() => setRumbleMs(ms)}
                  >
                    {ms === 1000 ? '1s' : `${ms}ms`}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <button
            className="primary"
            disabled={busy || !canRumble}
            onClick={() => void onPulseRumble(rumbleMs)}
            style={{ width: '100%' }}
          >
            <Vibrate size={15} />
            Test Rumble Pulse
          </button>
        </section>

        {/* Cartridge Sensor Card */}
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Compass size={16} style={{ color: 'var(--accent)' }} />
              Cartridge Sensors
            </h2>
            <div className="row">
              <button
                onClick={() => void handleReadSensorOnce()}
                disabled={busy || !canSensor}
              >
                <RefreshCw size={13} />
                Read
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={polling}
                aria-label="Live poll sensor"
                className={`switch ${polling ? 'on' : ''}`}
                disabled={!canSensor}
                onClick={() => setPolling((p) => !p)}
              >
                <span className="switch-thumb" />
              </button>
            </div>
          </div>

          {sensor ? (
            <>
              <div className="row" style={{ marginBottom: '0.7rem' }}>
                <span className="badge ok">
                  {SENSOR_LABELS[sensor.kind] ?? `Sensor 0x${sensor.kind.toString(16)}`}
                </span>
              </div>
              <div className="grid-4" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
                <div className="stat">
                  <div className="stat-label">X / Light</div>
                  <div className="stat-value mono">{sensor.x}</div>
                </div>
                <div className="stat">
                  <div className="stat-label">Y</div>
                  <div className="stat-value mono">{sensor.y}</div>
                </div>
                <div className="stat">
                  <div className="stat-label">Z</div>
                  <div className="stat-value mono">{sensor.z}</div>
                </div>
              </div>
            </>
          ) : (
            <div className="muted" style={{ fontSize: '0.82rem' }}>
              Supports Boktai solar sensor, WarioWare Twisted gyro, Yoshi Topsy-Turvy tilt, and
              Kirby MBC7 accelerometer. Click <strong>Read</strong> or toggle live polling.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
