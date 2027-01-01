import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Check } from 'lucide-react';
import type { CartridgeHardwareMode, ParsedCartridgeInfo } from '../lib/operator';
import { classifyCartridgeStatus } from '../lib/operator/cartridgeStatus';
import type { CartridgeClassification, CartridgeDotTone } from '../lib/operator/cartridgeStatus';

export { classifyCartridgeStatus };
export type { CartridgeClassification, CartridgeDotTone };

const HARDWARE_MODE_OPTIONS: ReadonlyArray<{
  mode: CartridgeHardwareMode;
  title: string;
  subtitle: string;
  dots: [CartridgeDotTone, CartridgeDotTone];
}> = [
  {
    mode: 'auto',
    title: 'Auto-detect (@epilogue/opsdk)',
    subtitle: 'Use live GB Operator passive hardware signature & ROM header',
    dots: ['green', 'slate'],
  },
  {
    mode: 'rewritable-flashcart',
    title: 'Unofficial · Rewritable cartridge',
    subtitle: 'Stealth flashcarts with OEM-accurate mappers (BennVenn MBC3000, InsideGadgets, GBxCart)',
    dots: ['amber', 'green'],
  },
  {
    mode: 'unofficial-repro',
    title: 'Unofficial · Non-rewritable cartridge',
    subtitle: 'Fixed reproduction / bootleg cartridge without rewritable flash support',
    dots: ['amber', 'amber'],
  },
  {
    mode: 'official-readonly',
    title: 'Official · Read-only cartridge',
    subtitle: 'Factory Nintendo mask-ROM retail cartridge',
    dots: ['green', 'slate'],
  },
];

interface CartridgeStatusPillProps {
  info: ParsedCartridgeInfo;
  compact?: boolean;
  onChangeHardwareMode?: (mode: CartridgeHardwareMode) => void;
}

export function CartridgeStatusPill({
  info,
  compact = false,
  onChangeHardwareMode,
}: CartridgeStatusPillProps) {
  const status = classifyCartridgeStatus(info);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const currentMode: CartridgeHardwareMode = info.hardwareMode ?? 'auto';
  const interactive = Boolean(onChangeHardwareMode && info.headerValid);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const pillContent = (
    <>
      <span className="cart-status-item" title={status.authenticityHint}>
        <span className={`cart-status-dot ${status.authenticityTone}`} aria-hidden="true" />
        <span>{status.authenticityLabel}</span>
      </span>
      <span className="cart-status-item" title={status.writabilityHint}>
        <span className={`cart-status-dot ${status.writabilityTone}`} aria-hidden="true" />
        <span>{status.writabilityLabel}</span>
      </span>
      {interactive && (
        <ChevronDown
          size={compact ? 12 : 13}
          className={`cart-status-chevron ${open ? 'open' : ''}`}
          aria-hidden="true"
        />
      )}
    </>
  );

  if (!interactive) {
    return (
      <div
        className={`cart-status-pill ${compact ? 'compact' : ''}`}
        role="status"
        aria-label={`${status.authenticityLabel}, ${status.writabilityLabel}`}
      >
        {pillContent}
      </div>
    );
  }

  return (
    <div ref={wrapRef} className="cart-status-pill-wrap">
      <button
        type="button"
        className={`cart-status-pill interactive ${compact ? 'compact' : ''}`}
        aria-label={`${status.authenticityLabel}, ${status.writabilityLabel} — click to configure physical cartridge board type`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Click to set physical cartridge hardware type (e.g. BennVenn MBC3000 rewritable flashcart vs OEM retail)"
        onClick={() => setOpen((v) => !v)}
      >
        {pillContent}
      </button>

      {open && (
        <div className="cart-status-popover" role="dialog" aria-label="Cartridge Hardware Type">
          <div className="cart-status-popover-title">Cartridge Hardware Type</div>
          <div className="cart-status-popover-desc">
            Stealth flashcarts like <strong>BennVenn MBC3000</strong> emulate OEM Nintendo MBC3 on
            passive <code className="mono">@epilogue/opsdk</code> reads. Saved automatically for{' '}
            <code className="mono">{info.safeFolderName}</code>.
          </div>
          <div className="cart-status-options">
            {HARDWARE_MODE_OPTIONS.map((opt) => {
              const selected = currentMode === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  className={`cart-status-option ${selected ? 'selected' : ''}`}
                  onClick={() => {
                    onChangeHardwareMode?.(opt.mode);
                    setOpen(false);
                  }}
                >
                  <span className="cart-status-option-dots" aria-hidden="true">
                    <span className={`cart-status-dot ${opt.dots[0]}`} />
                    <span className={`cart-status-dot ${opt.dots[1]}`} />
                  </span>
                  <span className="cart-status-option-text">
                    <span className="cart-status-option-label">{opt.title}</span>
                    <span className="cart-status-option-sub">{opt.subtitle}</span>
                  </span>
                  {selected && <Check size={14} className="cart-status-option-check" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
