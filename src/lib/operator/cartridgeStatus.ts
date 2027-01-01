import type { ParsedCartridgeInfo } from './romHeader.ts';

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

  if (info.hardwareMode === 'official-readonly') {
    return {
      authenticityLabel: 'Official cartridge',
      authenticityTone: 'green',
      authenticityHint: 'Explicitly classified as an official OEM Nintendo mask-ROM cartridge.',
      writabilityLabel: 'Read-only cartridge',
      writabilityTone: 'slate',
      writabilityHint: 'Factory mask-ROM retail cartridge (ROM is read-only; save memory is writable).',
    };
  }

  // Custom ROMs / homebrew / ROM hacks on physical hardware (when not flagged as a fixed bootleg)
  // reside on rewritable flashcarts just like hardware-flagged flashcarts.
  const isRewritable = Boolean(info.flashcart || (info.isCustomOrHack && !info.counterfeit));
  const isUnofficial = Boolean(isRewritable || info.counterfeit || info.isCustomOrHack);
  const authenticityLabel = isUnofficial ? 'Unofficial cartridge' : 'Official cartridge';
  const authenticityTone: CartridgeDotTone = isUnofficial ? 'amber' : 'green';
  const authenticityHint =
    info.hardwareMode === 'rewritable-flashcart'
      ? 'Classified as an unofficial rewritable flashcart (e.g. BennVenn MBC3000 / InsideGadgets). Click to change hardware type.'
      : info.hardwareMode === 'unofficial-repro'
        ? 'Classified as an unofficial non-rewritable reproduction cartridge. Click to change hardware type.'
        : info.counterfeit
          ? 'Hardware signature flagged this cartridge as an unofficial reproduction / bootleg.'
          : info.flashcart
            ? 'Programmable flashcart hardware detected (custom / rewritable board).'
            : info.isCustomOrHack
              ? 'Modified header or non-retail ROM checksum detected on cartridge hardware (rewritable flashcart / custom build).'
              : 'Matches official OEM Nintendo cartridge signature and header checksum. Click if using a stealth rewritable flashcart (e.g. BennVenn MBC3000).';

  if (isRewritable) {
    return {
      authenticityLabel,
      authenticityTone,
      authenticityHint,
      writabilityLabel: 'Rewritable cartridge',
      writabilityTone: 'green',
      writabilityHint: 'Programmable NOR flash cartridge — ROM and save memory can be rewritten.',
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
