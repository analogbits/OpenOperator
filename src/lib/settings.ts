export interface AppSettings {
  /** Cache dumped ROMs in the local vault so repeat launches boot instantly without re-dumping. */
  cacheRomsLocally: boolean;
  /** Interval in seconds for automatic local .sav backups while playing (0 = disabled). */
  autoSaveIntervalS: 0 | 30 | 60 | 120 | 300;
  /** Automatically sync the updated .sav back to the cartridge on Stop (with sameCartridge + pre-write backup). */
  autoSyncSaveOnStop: boolean;
  /** Enable mGBA auto save state capture & restore on load. */
  autoSaveState: boolean;
  /** Automatically pause gameplay when the app window loses focus. */
  pauseOnBlur: boolean;
  /** For dead-battery carts: resume from latest local vault .sav (with Mac RTC footer) and skip flashing on Stop. */
  useLocalSaveForDeadBattery: boolean;
  /** Append/keep emulator RTC footer bytes inside .sav files (default: false for strict hardware/Pocket/emulator compatibility). */
  rtcDataInSaveFile: boolean;
  /** Perform multi-read byte-for-byte verification when dumping saves from a cartridge (default: true). */
  verifySaveRead: boolean;
  /** Read back and byte/CRC-verify cartridge save immediately after writing (default: true). */
  verifySaveWrite: boolean;
  /** Mirror the physical cartridge's dry/healthy RTC battery state inside the embedded emulator (default: true). */
  emulateRtcBatteryState: boolean;
  /** Automatically sync emulated RTC (and Gen 2 Pokégear clock) to computer/phone time on physical cartridge launch too (default: false). */
  autoSyncClockOnLaunch: boolean;
  /** Force local ROM launches (Open ROM / Choose Local Folder / Vault shelf) to sync emulated RTC & Gen 2 Pokégear to device time (default: true). */
  forceLocalDeviceRtc: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  cacheRomsLocally: true,
  autoSaveIntervalS: 60,
  autoSyncSaveOnStop: true,
  autoSaveState: false,
  pauseOnBlur: true,
  useLocalSaveForDeadBattery: false,
  rtcDataInSaveFile: false,
  verifySaveRead: true,
  verifySaveWrite: true,
  emulateRtcBatteryState: true,
  autoSyncClockOnLaunch: false,
  forceLocalDeviceRtc: true,
};

const STORAGE_KEY = 'openoperator.settings.v1';

export function loadAppSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_APP_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      cacheRomsLocally:
        typeof parsed.cacheRomsLocally === 'boolean'
          ? parsed.cacheRomsLocally
          : DEFAULT_APP_SETTINGS.cacheRomsLocally,
      autoSaveIntervalS:
        parsed.autoSaveIntervalS === 0 ||
        parsed.autoSaveIntervalS === 30 ||
        parsed.autoSaveIntervalS === 60 ||
        parsed.autoSaveIntervalS === 120 ||
        parsed.autoSaveIntervalS === 300
          ? parsed.autoSaveIntervalS
          : DEFAULT_APP_SETTINGS.autoSaveIntervalS,
      autoSyncSaveOnStop:
        typeof parsed.autoSyncSaveOnStop === 'boolean'
          ? parsed.autoSyncSaveOnStop
          : DEFAULT_APP_SETTINGS.autoSyncSaveOnStop,
      autoSaveState:
        typeof parsed.autoSaveState === 'boolean'
          ? parsed.autoSaveState
          : DEFAULT_APP_SETTINGS.autoSaveState,
      pauseOnBlur:
        typeof parsed.pauseOnBlur === 'boolean'
          ? parsed.pauseOnBlur
          : DEFAULT_APP_SETTINGS.pauseOnBlur,
      useLocalSaveForDeadBattery:
        typeof parsed.useLocalSaveForDeadBattery === 'boolean'
          ? parsed.useLocalSaveForDeadBattery
          : DEFAULT_APP_SETTINGS.useLocalSaveForDeadBattery,
      rtcDataInSaveFile:
        typeof parsed.rtcDataInSaveFile === 'boolean'
          ? parsed.rtcDataInSaveFile
          : DEFAULT_APP_SETTINGS.rtcDataInSaveFile,
      verifySaveRead:
        typeof parsed.verifySaveRead === 'boolean'
          ? parsed.verifySaveRead
          : DEFAULT_APP_SETTINGS.verifySaveRead,
      verifySaveWrite:
        typeof parsed.verifySaveWrite === 'boolean'
          ? parsed.verifySaveWrite
          : DEFAULT_APP_SETTINGS.verifySaveWrite,
      emulateRtcBatteryState:
        typeof parsed.emulateRtcBatteryState === 'boolean'
          ? parsed.emulateRtcBatteryState
          : DEFAULT_APP_SETTINGS.emulateRtcBatteryState,
      autoSyncClockOnLaunch:
        typeof parsed.autoSyncClockOnLaunch === 'boolean'
          ? parsed.autoSyncClockOnLaunch
          : DEFAULT_APP_SETTINGS.autoSyncClockOnLaunch,
      forceLocalDeviceRtc:
        typeof parsed.forceLocalDeviceRtc === 'boolean'
          ? parsed.forceLocalDeviceRtc
          : DEFAULT_APP_SETTINGS.forceLocalDeviceRtc,
    };
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

export function saveAppSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}
