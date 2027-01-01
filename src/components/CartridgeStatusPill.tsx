import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [popoverPos, setPopoverPos] = useState<{
    top: number;
    left: number;
    maxHeight: number;
  }>({ top: 0, left: 0, maxHeight: 420 });

  const currentMode: CartridgeHardwareMode = info.hardwareMode ?? 'auto';
  const interactive = Boolean(onChangeHardwareMode && info.headerValid);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const gap = 8;
    const desiredWidth = Math.min(370, vw - margin * 2);
    const popHeight = popoverRef.current?.offsetHeight || 340;

    let left = rect.left;
    if (left + desiredWidth > vw - margin) {
      left = Math.max(margin, vw - desiredWidth - margin);
    }
    if (left < margin) left = margin;

    const spaceBelow = vh - rect.bottom - gap - margin;
    const spaceAbove = rect.top - gap - margin;

    let top: number;
    let maxHeight: number;
    if (spaceBelow >= popHeight || spaceBelow >= spaceAbove) {
      top = rect.bottom + gap;
      maxHeight = Math.max(180, vh - top - margin);
    } else {
      maxHeight = Math.max(180, spaceAbove);
      const actualH = Math.min(popHeight, maxHeight);
      top = Math.max(margin, rect.top - gap - actualH);
    }

    setPopoverPos({ top, left, maxHeight });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const raf = requestAnimationFrame(updatePosition);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        popoverRef.current &&
        !popoverRef.current.contains(target)
      ) {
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

  if (!interactive) {
    return (
      <div
        className={`cart-status-pill ${compact ? 'compact' : ''}`}
        role="status"
        aria-label={`${status.authenticityLabel}, ${status.writabilityLabel}`}
      >
        <span className="cart-status-item" title={status.authenticityHint}>
          <span className={`cart-status-dot ${status.authenticityTone}`} aria-hidden="true" />
          <span>{status.authenticityLabel}</span>
        </span>
        <span className="cart-status-item" title={status.writabilityHint}>
          <span className={`cart-status-dot ${status.writabilityTone}`} aria-hidden="true" />
          <span>{status.writabilityLabel}</span>
        </span>
      </div>
    );
  }

  return (
    <div className="cart-status-pill-wrap">
      <button
        ref={triggerRef}
        type="button"
        className={`cart-status-pill interactive ${compact ? 'compact' : ''}`}
        aria-label={`${status.authenticityLabel}, ${status.writabilityLabel} — click to configure physical cartridge board type`}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={open ? undefined : 'Change cartridge hardware type'}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="cart-status-item">
          <span className={`cart-status-dot ${status.authenticityTone}`} aria-hidden="true" />
          <span>{status.authenticityLabel}</span>
        </span>
        <span className="cart-status-item">
          <span className={`cart-status-dot ${status.writabilityTone}`} aria-hidden="true" />
          <span>{status.writabilityLabel}</span>
        </span>
        <ChevronDown
          size={compact ? 12 : 13}
          className={`cart-status-chevron ${open ? 'open' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            className="cart-status-popover"
            role="dialog"
            aria-label="Cartridge Hardware Type"
            style={{
              top: popoverPos.top,
              left: popoverPos.left,
              maxHeight: popoverPos.maxHeight,
            }}
          >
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
          </div>,
          document.body
        )}
    </div>
  );
}
