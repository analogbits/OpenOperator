const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('openOperatorDesktop', {
  isDesktop: true,
  getVaultRoot: () => ipcRenderer.invoke('op:getVaultRoot'),
  openVaultFolder: () => ipcRenderer.invoke('op:openVaultFolder'),
  connect: (portPath) => ipcRenderer.invoke('op:connect', portPath),
  disconnect: () => ipcRenderer.invoke('op:disconnect'),
  ping: () => ipcRenderer.invoke('op:ping'),
  info: () => ipcRenderer.invoke('op:info'),
  cartStatus: () => ipcRenderer.invoke('op:cartStatus'),
  sessionBegin: () => ipcRenderer.invoke('op:sessionBegin'),
  sessionEnd: () => ipcRenderer.invoke('op:sessionEnd'),
  readRom: (cart, options) => ipcRenderer.invoke('op:readRom', cart, options),
  romCrc32: (cart) => ipcRenderer.invoke('op:romCrc32', cart),
  readSave: (cart) => ipcRenderer.invoke('op:readSave', cart),
  saveCrc32: (cart) => ipcRenderer.invoke('op:saveCrc32', cart),
  writeSave: (cart, dataArray) => ipcRenderer.invoke('op:writeSave', cart, dataArray),
  readRtc: (cart) => ipcRenderer.invoke('op:readRtc', cart),
  writeRtc: (cart, rawArray) => ipcRenderer.invoke('op:writeRtc', cart, rawArray),
  cameraStart: () => ipcRenderer.invoke('op:cameraStart'),
  cameraCapture: (settings) => ipcRenderer.invoke('op:cameraCapture', settings),
  cameraStop: () => ipcRenderer.invoke('op:cameraStop'),
  readSensor: () => ipcRenderer.invoke('op:readSensor'),
  setRumble: (on) => ipcRenderer.invoke('op:setRumble', on),
  vaultWriteFile: (gameFolder, fileName, dataArray) =>
    ipcRenderer.invoke('vault:writeFile', gameFolder, fileName, dataArray),
  vaultReadFile: (gameFolder, fileName) =>
    ipcRenderer.invoke('vault:readFile', gameFolder, fileName),
  vaultDeleteFile: (gameFolder, fileName) =>
    ipcRenderer.invoke('vault:deleteFile', gameFolder, fileName),
  vaultSaveBackup: (gameFolder, reason, dataArray, crc32Value) =>
    ipcRenderer.invoke('vault:saveBackup', gameFolder, reason, dataArray, crc32Value),
  vaultListBackups: (gameFolder) => ipcRenderer.invoke('vault:listBackups', gameFolder),
  openPath: (targetPath) => ipcRenderer.invoke('app:openPath', targetPath),
  pickDirectory: (defaultPath) => ipcRenderer.invoke('folder:pickDirectory', defaultPath),
  scanDirectory: (targetDirPath) => ipcRenderer.invoke('folder:scanDirectory', targetDirPath),
  readDirectoryFile: (dirPath, relFile) => ipcRenderer.invoke('folder:readFile', dirPath, relFile),
  writeDirectoryFile: (dirPath, relFile, dataArray) =>
    ipcRenderer.invoke('folder:writeFile', dirPath, relFile, dataArray),
  fetchCoverArt: (gameFolder, platform, rawTitle, gameCode, options) =>
    ipcRenderer.invoke('meta:fetchCoverArt', gameFolder, platform, rawTitle, gameCode, options),
  flasherStatus: () => ipcRenderer.invoke('flasher:status'),
  openPlayback: () => ipcRenderer.invoke('flasher:openPlayback'),
  flashInfo: (mode) => ipcRenderer.invoke('flasher:flashInfo', mode),
  flashRomWithFlashGBX: (romFileName, romBytesArray, mode) =>
    ipcRenderer.invoke('flasher:writeRom', romFileName, romBytesArray, mode),
  onFlasherLog: (cb) => {
    const listener = (_event, text) => cb(text);
    ipcRenderer.on('flasher:log', listener);
    return () => ipcRenderer.removeListener('flasher:log', listener);
  },
  onProgress: (cb) => {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('op:progress', listener);
    return () => ipcRenderer.removeListener('op:progress', listener);
  },
  onDisconnected: (cb) => {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on('op:disconnected', listener);
    return () => ipcRenderer.removeListener('op:disconnected', listener);
  },
  runSaveSync: (target = 'all', direction = 'both') => ipcRenderer.invoke('sync:run', target, direction),
});
