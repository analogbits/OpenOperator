import type { ParsedCartridgeInfo } from '../operator/romHeader';

export interface PlaySyncSession {
  gameFolder: string;
  romFileName: string;
  saveFileName: string;
  emulatorHint: string;
  startedAtIso: string;
  romCrc32Hex: string;
  initialSaveCrc32Hex: string;
  syncedBackAtIso?: string;
}

/**
 * Suggests a local offline emulator based on platform.
 */
export function recommendedEmulator(platform: ParsedCartridgeInfo['platform']): string {
  switch (platform) {
    case 'GB':
    case 'GBC':
      return 'SameBoy or mGBA';
    case 'GBA':
      return 'mGBA';
    case 'SNES':
      return 'bsnes or Ares';
    case 'N64':
      return 'Ares or Simple64';
    default:
      return 'mGBA / RetroArch';
  }
}

/**
 * Build canonical file names so local emulators (mGBA, SameBoy, RetroArch)
 * automatically pair `<title>.rom` with `<title>.sav`.
 */
export function buildPlaySyncFileNames(info: ParsedCartridgeInfo): {
  romFileName: string;
  saveFileName: string;
} {
  return {
    romFileName: `${info.safeFolderName}${info.fileExtension}`,
    saveFileName: `${info.safeFolderName}.sav`,
  };
}
