import type { ParsedCartridgeInfo } from '../lib/operator';

export type CartridgeDotTone = 'green' | 'amber' | 'red' | 'slate';

export interface CartridgeClassification {
  authenticityLabel: string;
  authenticityTone: CartridgeDotTone;
  authenticityHint: string;
  writabilityLabel: string;
  writabilityTone: CartridgeDotTone;
  writabilityHint: string;
}

export function classifyCartridgeStatus(info: ParsedCartridgeInfo): CartridgeClassification {
  if (!info.headerValid) {
    return {
      authenticityLabel: 'Unrecognized cartridge',
      authenticityTone: 'red',
      authenticityHint: 'No valid Nintendo cartridge header detected — clean the pins and re-seat.',
      writabilityLabel: 'No valid header',
      writabilityTone: 'slate',
      writabilityHint: 'Cartridge bus could not read a valid ROM header.',
    };
  }

  const isUnofficial = Boolean(info.flashcart || info.counterfeit || info.isCustomOrHack);
  const authenticityLabel = isUnofficial ? 'Unofficial cartridge' : 'Official cartridge';
  const authenticityTone: CartridgeDotTone = isUnofficial ? 'amber' : 'green';
  const authenticityHint = info.counterfeit
    ? 'Hardware signature flagged this cartridge as an unofficial reproduction / bootleg.'
    : info.flashcart
      ? 'Programmable flashcart hardware detected (custom / rewritable board).'
      : info.isCustomOrHack
        ? 'Modified header or non-retail ROM checksum detected (custom build / ROM hack).'
        : 'Matches official OEM Nintendo cartridge signature and header checksum.';

  if (info.flashcart) {
    return {
      authenticityLabel,
      authenticityTone,
      authenticityHint,
      writabilityLabel: 'Rewritable cartridge',
      writabilityTone: 'green',
      writabilityHint: 'Programmable NOR flash detected — ROM and save memory can be rewritten.',
    };
  }

  if (info.counterfeit) {
    return {
      authenticityLabel,
      authenticityTone,
      authenticityHint,
      writabilityLabel: 'Non-rewritable cartridge',
      writabilityTone: 'amber',
      writabilityHint: 'Unofficial reproduction without a supported rewritable flashcart signature.',
    };
  }

  return {
    authenticityLabel,
    authenticityTone,
    authenticityHint,
    writabilityLabel: 'Read-only cartridge',
    writabilityTone: 'slate',
    writabilityHint: 'Factory mask-ROM retail cartridge (ROM is read-only; save memory is writable).',
  };
}

interface CartridgeStatusPillProps {
  info: ParsedCartridgeInfo;
  compact?: boolean;
}

export function CartridgeStatusPill({ info, compact = false }: CartridgeStatusPillProps) {
  const status = classifyCartridgeStatus(info);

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
