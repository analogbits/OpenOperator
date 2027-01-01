const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const { pathToFileURL } = require('node:url');

const VAULT_ROOT = path.join(os.homedir(), 'Documents', 'OpenOperator');
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
};

let mainWindow = null;
let staticServer = null;
let opsdkModule = null;
let opsdkNodeModule = null;
let activeOp = null;
let activeDeviceInfo = null;
let activeSession = false;
let isDisconnecting = false;
let disconnectEmitted = false;

function isPortClosedError(err) {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err || '');
  return /serial port closed|port is not open|not connected|device not configured|enxio|eio\b|disconnected/i.test(msg);
}

function handleUnexpectedDisconnect(err) {
  const wasActive = Boolean(activeOp);
  activeOp = null;
  activeDeviceInfo = null;
  activeSession = false;
  if (wasActive && !disconnectEmitted) {
    disconnectEmitted = true;
    const reason = err instanceof Error ? err.message : String(err || 'Serial port closed');
    mainWindow?.webContents.send('op:disconnected', { reason });
  }
}

async function loadOpsdk() {
  if (!opsdkModule || !opsdkNodeModule) {
    const sdkDir = path.join(__dirname, '..', 'vendor', 'opsdk', 'dist');
    const vendorIndex = path.join(sdkDir, 'index.js');
    const vendorNode = path.join(sdkDir, 'node.js');
    if (fs.existsSync(vendorIndex) && fs.existsSync(vendorNode)) {
      opsdkModule = await import(pathToFileURL(vendorIndex).href);
      opsdkNodeModule = await import(pathToFileURL(vendorNode).href);
    } else {
      const cleanRoomBundle = pathToFileURL(path.join(__dirname, 'cleanRoomNode.mjs')).href;
      const mod = await import(cleanRoomBundle);
      opsdkModule = mod;
      opsdkNodeModule = mod;
    }
  }
  return { sdk: opsdkModule, nodeSdk: opsdkNodeModule };
}

function serializeCart(cart) {
  return {
    raw: Array.from(cart.raw),
    platform: cart.platform,
    typeByte: cart.typeByte,
    flashcart: cart.flashcart,
    counterfeit: cart.counterfeit,
    headerValid: cart.headerValid,
    checksumValid: cart.checksumValid,
    romSize: cart.romSize,
    saveSize: cart.saveSize,
    saveChipType: cart.saveChipType,
    saveChip: cart.saveChip,
    revision: cart.revision,
    region: cart.region,
    headerBytes: Array.from(cart.headerBytes),
  };
}

function deserializeCart(cart) {
  return {
    ...cart,
    raw: Uint8Array.from(cart.raw),
    headerBytes: Uint8Array.from(cart.headerBytes),
  };
}

function serializeInfo(info) {
  return {
    protocolVersion: info.protocolVersion,
    deviceId: info.deviceId,
    boardRevision: info.boardRevision,
    appVersion: [...info.appVersion],
    sysVersion: [...info.sysVersion],
    capabilities: info.capabilities,
    serial: info.serial,
    sessionIdleTimeoutS: info.sessionIdleTimeoutS,
  };
}

function timestampForFile(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-').replace('T', '_').replace('Z', '');
}

async function ensureDir(dirPath) {
  await fsp.mkdir(dirPath, { recursive: true });
}

async function saveBackupToDisk(gameFolder, reason, bytes, crc32Value) {
  const backupDir = path.join(VAULT_ROOT, gameFolder, 'backups');
  await ensureDir(backupDir);
  const crcHex = (crc32Value >>> 0).toString(16).toUpperCase().padStart(8, '0');
  const fileName = `${timestampForFile()}_${reason}_${crcHex}.sav`;
  const fullPath = path.join(backupDir, fileName);
  await fsp.writeFile(fullPath, bytes);
  return { fileName, fullPath, crcHex };
}

function startStaticServer(distDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      let relPath = decodeURIComponent(reqUrl.pathname);
      if (relPath === '/') relPath = '/index.html';
      const filePath = path.normalize(path.join(distDir, relPath));

      if (!filePath.startsWith(distDir) || !fs.existsSync(filePath)) {
        const fallback = path.join(distDir, 'index.html');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
        });
        fs.createReadStream(fallback).pipe(res);
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
        'Cache-Control': 'no-cache',
      });
      fs.createReadStream(filePath).pipe(res);
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function createWindow() {
  const isDev = process.env.OPENOPERATOR_DEV === '1';
  let startUrl = 'http://127.0.0.1:5173';

  if (!isDev) {
    const distDir = path.join(__dirname, '..', 'dist');
    const started = await startStaticServer(distDir);
    staticServer = started.server;
    startUrl = `http://127.0.0.1:${started.port}`;
  }

  mainWindow = new BrowserWindow({
    width: 1240,
    height: 860,
    minWidth: 960,
    minHeight: 680,
    title: 'OpenOperator',
    backgroundColor: '#0b0e12',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Auto-authorize Epilogue Operator USB / Serial devices for Web Serial fallback (e.g. Windows without POSIX tty)
  const OPERATOR_VID = 0x16d0;
  const OPERATOR_PIDS = new Set([0x123d, 0x123e, 0x134d]);
  const ses = mainWindow.webContents.session;
  ses.setSerialPortPermissionHandler?.((details) => {
    const vid = Number(details.port?.vendorId);
    const pid = Number(details.port?.productId);
    return vid === OPERATOR_VID && OPERATOR_PIDS.has(pid);
  });
  ses.setDevicePermissionHandler?.((details) => {
    if (details.deviceType !== 'serial' && details.deviceType !== 'usb') return false;
    const vid = Number(details.device?.vendorId);
    const pid = Number(details.device?.productId);
    return vid === OPERATOR_VID && OPERATOR_PIDS.has(pid);
  });
  ses.on('select-serial-port', (event, portList, _webContents, callback) => {
    event.preventDefault();
    const match = (portList || []).find((p) => {
      const vid = parseInt(String(p.vendorId || ''), 16) || Number(p.vendorId);
      const pid = parseInt(String(p.productId || ''), 16) || Number(p.productId);
      return vid === OPERATOR_VID && OPERATOR_PIDS.has(pid);
    });
    callback(match ? match.portId : '');
  });

  // Open explicit external lookup links in the user's default browser (app itself stays 100% offline)
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  await mainWindow.loadURL(startUrl);
}

// ------------------------------------------------------------------
// IPC Handlers: Native @epilogue/opsdk/node Hardware Bridge
// ------------------------------------------------------------------
ipcMain.handle('op:getVaultRoot', async () => {
  await ensureDir(VAULT_ROOT);
  return VAULT_ROOT;
});

ipcMain.handle('op:openVaultFolder', async () => {
  await ensureDir(VAULT_ROOT);
  await shell.openPath(VAULT_ROOT);
  return VAULT_ROOT;
});

ipcMain.handle('op:connect', async (_event, portPath) => {
  const { sdk, nodeSdk } = await loadOpsdk();
  if (activeOp) {
    await activeOp.close().catch(() => {});
    activeOp = null;
    activeDeviceInfo = null;
    activeSession = false;
  }

  const op = await nodeSdk.openNodeSerial(portPath ? { path: portPath } : {});
  await op.ping();
  const info = await op.info();
  if (info.protocolVersion !== sdk.PROTOCOL_VERSION) {
    await op.close().catch(() => {});
    throw new Error(
      `Incompatible protocol version ${info.protocolVersion} (expected ${sdk.PROTOCOL_VERSION}). Update GB Operator firmware to 10.1.0+.`
    );
  }

  activeOp = op;
  activeDeviceInfo = info;
  isDisconnecting = false;
  disconnectEmitted = false;
  return serializeInfo(info);
});

ipcMain.handle('op:disconnect', async () => {
  isDisconnecting = true;
  disconnectEmitted = true;
  if (activeOp) {
    const opToClose = activeOp;
    activeOp = null;
    activeDeviceInfo = null;
    const hadSession = activeSession;
    activeSession = false;
    if (hadSession) {
      await opToClose.sessionEnd().catch(() => {});
    }
    await opToClose.close().catch(() => {});
  }
  isDisconnecting = false;
  return true;
});

ipcMain.handle('op:ping', async () => {
  if (!activeOp || isDisconnecting) throw new Error('Not connected');
  try {
    await activeOp.ping();
    return true;
  } catch (err) {
    if (isPortClosedError(err)) handleUnexpectedDisconnect(err);
    throw err;
  }
});

ipcMain.handle('op:info', async () => {
  if (!activeOp || isDisconnecting) throw new Error('Not connected');
  try {
    const info = await activeOp.info();
    activeDeviceInfo = info;
    return serializeInfo(info);
  } catch (err) {
    if (isPortClosedError(err)) handleUnexpectedDisconnect(err);
    throw err;
  }
});

ipcMain.handle('op:cartStatus', async () => {
  if (!activeOp || isDisconnecting) throw new Error('Not connected');
  try {
    const cart = await activeOp.cartStatus();
    return serializeCart(cart);
  } catch (err) {
    if (isPortClosedError(err)) handleUnexpectedDisconnect(err);
    throw err;
  }
});

ipcMain.handle('op:sessionBegin', async () => {
  if (!activeOp) throw new Error('Not connected');
  const cart = await activeOp.sessionBegin();
  activeSession = true;
  return serializeCart(cart);
});

ipcMain.handle('op:sessionEnd', async () => {
  if (!activeOp) return true;
  activeSession = false;
  await activeOp.sessionEnd();
  return true;
});

ipcMain.handle('op:readRom', async (event, cartData, options = {}) => {
  if (!activeOp) throw new Error('Not connected');
  const cart = deserializeCart(cartData);
  const total = options.length ?? cart.romSize ?? 0;
  event.sender.send('op:progress', { op: 'readRom', done: 0, total });
  const bytes = await activeOp.readRom(cart, {
    offset: options.offset ?? 0,
    length: options.length,
    onProgress: (done, t) => {
      event.sender.send('op:progress', { op: 'readRom', done, total: t ?? total });
    },
  });
  event.sender.send('op:progress', { op: 'readRom', done: bytes.byteLength, total: bytes.byteLength });
  return Array.from(bytes);
});

ipcMain.handle('op:romCrc32', async (_event, cartData) => {
  if (!activeOp) throw new Error('Not connected');
  return activeOp.romCrc32(deserializeCart(cartData));
});

ipcMain.handle('op:readSave', async (event, cartData) => {
  if (!activeOp) throw new Error('Not connected');
  const cart = deserializeCart(cartData);
  const total = cart.saveSize ?? 0;
  event.sender.send('op:progress', { op: 'readSave', done: 0, total });
  const bytes = await activeOp.readSave(cart, {
    onProgress: (done, t) => {
      event.sender.send('op:progress', { op: 'readSave', done, total: t ?? total });
    },
  });
  event.sender.send('op:progress', { op: 'readSave', done: bytes.byteLength, total: bytes.byteLength });
  return Array.from(bytes);
});

ipcMain.handle('op:saveCrc32', async (_event, cartData) => {
  if (!activeOp) throw new Error('Not connected');
  return activeOp.saveCrc32(deserializeCart(cartData));
});

ipcMain.handle('op:writeSave', async (event, cartData, dataArray) => {
  if (!activeOp) throw new Error('Not connected');
  const bytes = Uint8Array.from(dataArray);
  const total = bytes.byteLength;
  event.sender.send('op:progress', { op: 'writeSave', done: 0, total });
  await activeOp.writeSave(deserializeCart(cartData), bytes, {
    onProgress: (done, t) => {
      event.sender.send('op:progress', { op: 'writeSave', done, total: t ?? total });
    },
  });
  event.sender.send('op:progress', { op: 'writeSave', done: total, total });
  return true;
});

ipcMain.handle('op:readRtc', async (_event, cartData) => {
  if (!activeOp) throw new Error('Not connected');
  const bytes = await activeOp.readRtc(cartData ? deserializeCart(cartData) : undefined);
  return Array.from(bytes);
});

ipcMain.handle('op:writeRtc', async (_event, cartData, rawArray) => {
  if (!activeOp) throw new Error('Not connected');
  await activeOp.writeRtc(cartData ? deserializeCart(cartData) : undefined, Uint8Array.from(rawArray));
  return true;
});

ipcMain.handle('op:cameraStart', async () => {
  if (!activeOp) throw new Error('Not connected');
  await activeOp.cameraStart();
  return true;
});

ipcMain.handle('op:cameraCapture', async (_event, settings) => {
  if (!activeOp) throw new Error('Not connected');
  const frame = await activeOp.cameraCapture(settings);
  return Array.from(frame);
});

ipcMain.handle('op:cameraStop', async () => {
  if (!activeOp) throw new Error('Not connected');
  await activeOp.cameraStop();
  return true;
});

ipcMain.handle('op:readSensor', async () => {
  if (!activeOp) throw new Error('Not connected');
  return activeOp.readSensor();
});

ipcMain.handle('op:setRumble', async (_event, on) => {
  if (!activeOp) throw new Error('Not connected');
  await activeOp.setRumble(Boolean(on));
  return true;
});

// Native Vault filesystem helpers
ipcMain.handle('vault:writeFile', async (_event, gameFolder, fileName, dataArray) => {
  const dir = path.join(VAULT_ROOT, gameFolder);
  await ensureDir(dir);
  const fullPath = path.join(dir, fileName);
  await fsp.writeFile(fullPath, Uint8Array.from(dataArray));
  return fullPath;
});

ipcMain.handle('vault:readFile', async (_event, gameFolder, fileName) => {
  const fullPath = path.join(VAULT_ROOT, gameFolder, fileName);
  if (!fs.existsSync(fullPath)) return null;
  const buf = await fsp.readFile(fullPath);
  return Array.from(buf);
});

ipcMain.handle('vault:deleteFile', async (_event, gameFolder, fileName) => {
  const fullPath = path.join(VAULT_ROOT, gameFolder, fileName);
  if (!fs.existsSync(fullPath)) return false;
  await fsp.unlink(fullPath);
  return true;
});

ipcMain.handle('vault:saveBackup', async (_event, gameFolder, reason, dataArray, crc32Value) => {
  return saveBackupToDisk(gameFolder, reason, Uint8Array.from(dataArray), crc32Value);
});

ipcMain.handle('vault:listBackups', async (_event, gameFolder) => {
  const dir = path.join(VAULT_ROOT, gameFolder, 'backups');
  if (!fs.existsSync(dir)) return [];
  const entries = await fsp.readdir(dir);
  const results = [];
  for (const name of entries.filter((f) => f.endsWith('.sav')).sort().reverse()) {
    const fullPath = path.join(dir, name);
    const stat = await fsp.stat(fullPath);
    const buf = await fsp.readFile(fullPath);
    results.push({
      id: `${gameFolder}/${name}`,
      gameFolder,
      fileName: name,
      timestampIso: stat.mtime.toISOString(),
      reason: name.includes('_pre-write_')
        ? 'pre-write'
        : name.includes('_play-sync_')
          ? 'play-sync'
          : 'manual',
      sizeBytes: stat.size,
      crc32Hex: (name.match(/_([0-9A-F]{8})\.sav$/i)?.[1] || '00000000').toUpperCase(),
      bytes: Array.from(buf),
      savedToDisk: true,
    });
  }
  return results;
});

ipcMain.handle('app:openPath', async (_event, targetPath) => {
  await shell.openPath(targetPath);
  return true;
});

// ------------------------------------------------------------------
// Native Local Folder & Vault Game Scanner (Desktop parity with Web
// "Choose Local Folder" — supports single-game folders and multi-game vaults)
// ------------------------------------------------------------------
const IGNORED_SCAN_DIRS = new Set(['backups', '_index', '_flash_tmp', '.git', 'node_modules', '.DS_Store']);

async function inspectSingleNativeDir(dirPath, subPath) {
  const entries = await fsp.readdir(dirPath, { withFileTypes: true });
  const files = [];
  const subDirs = [];
  let backupFiles = [];
  let metaTitle = null;
  let coverDataUrl = null;

  for (const entry of entries) {
    if (entry.name.startsWith('._')) continue;
    const full = path.join(dirPath, entry.name);
    if (entry.isFile()) {
      const stat = await fsp.stat(full).catch(() => null);
      if (!stat) continue;
      files.push({ name: entry.name, lastModified: stat.mtimeMs });

      const lower = entry.name.toLowerCase();
      if (lower === 'meta.json') {
        try {
          const parsed = JSON.parse(await fsp.readFile(full, 'utf8'));
          if (typeof parsed?.displayTitle === 'string' && parsed.displayTitle.trim()) {
            metaTitle = parsed.displayTitle.trim();
          }
        } catch {
          // ignore malformed meta.json
        }
      } else if (lower === 'cover.png' || lower === 'cover.jpg' || lower === 'cover.jpeg') {
        try {
          const buf = await fsp.readFile(full);
          if (buf.length > 0 && buf.length < 4 * 1024 * 1024) {
            const mime = lower.endsWith('.png') ? 'image/png' : 'image/jpeg';
            coverDataUrl = `data:${mime};base64,${buf.toString('base64')}`;
          }
        } catch {
          // ignore unreadable cover art
        }
      }
    } else if (entry.isDirectory()) {
      if (entry.name.toLowerCase() === 'backups') {
        const bEntries = await fsp.readdir(full, { withFileTypes: true }).catch(() => []);
        for (const b of bEntries) {
          if (!b.isFile() || b.name.startsWith('._')) continue;
          const bStat = await fsp.stat(path.join(full, b.name)).catch(() => null);
          if (bStat) backupFiles.push({ name: b.name, lastModified: bStat.mtimeMs });
        }
      } else if (!IGNORED_SCAN_DIRS.has(entry.name) && !entry.name.startsWith('.')) {
        subDirs.push(entry.name);
      }
    }
  }

  const resolvedVault = path.resolve(VAULT_ROOT);
  const resolvedDir = path.resolve(dirPath);
  const isInsideVault =
    resolvedDir === resolvedVault || resolvedDir.startsWith(`${resolvedVault}${path.sep}`);

  return {
    record: {
      dirPath: resolvedDir,
      folderName: path.basename(resolvedDir),
      subPath,
      isInsideVault,
      files,
      backupFiles,
      metaTitle,
      coverDataUrl,
    },
    subDirs,
  };
}

ipcMain.handle('folder:pickDirectory', async (_event, defaultPath) => {
  await ensureDir(VAULT_ROOT);
  const res = await dialog.showOpenDialog(mainWindow, {
    title: 'Open Game or Vault Folder',
    defaultPath: defaultPath && fs.existsSync(defaultPath) ? defaultPath : VAULT_ROOT,
    properties: ['openDirectory'],
  });
  if (res.canceled || !res.filePaths || res.filePaths.length === 0) return null;
  return res.filePaths[0];
});

ipcMain.handle('folder:scanDirectory', async (_event, targetDirPath) => {
  const rootPath = targetDirPath ? path.resolve(targetDirPath) : path.resolve(VAULT_ROOT);
  if (!fs.existsSync(rootPath)) return { rootPath, folderName: path.basename(rootPath), dirs: [] };
  const rootInspect = await inspectSingleNativeDir(rootPath, []);
  const dirs = [rootInspect.record];
  for (const childName of rootInspect.subDirs) {
    const childFull = path.join(rootPath, childName);
    try {
      const childInspect = await inspectSingleNativeDir(childFull, [childName]);
      dirs.push(childInspect.record);
    } catch {
      // skip unreadable child folder
    }
  }
  return {
    rootPath,
    folderName: path.basename(rootPath),
    dirs,
  };
});

function resolveSafeChildPath(dirPath, relFile) {
  const base = path.resolve(dirPath);
  const target = path.resolve(base, relFile);
  if (target !== base && !target.startsWith(`${base}${path.sep}`)) {
    throw new Error('Invalid relative path outside target folder');
  }
  return target;
}

ipcMain.handle('folder:readFile', async (_event, dirPath, relFile) => {
  const fullPath = resolveSafeChildPath(dirPath, relFile);
  if (!fs.existsSync(fullPath)) return null;
  const buf = await fsp.readFile(fullPath);
  return Array.from(buf);
});

ipcMain.handle('folder:writeFile', async (_event, dirPath, relFile, dataArray) => {
  const fullPath = resolveSafeChildPath(dirPath, relFile);
  await ensureDir(path.dirname(fullPath));
  await fsp.writeFile(fullPath, Uint8Array.from(dataArray));
  return fullPath;
});

// ------------------------------------------------------------------
// ROM Flasher helpers (documented FlashGBX CLI + Playback launcher)
// Note: @epilogue/opsdk v1 does not expose ROM_WRITE on GB Operator.
// ------------------------------------------------------------------
const { execFile, spawn } = require('node:child_process');

ipcMain.handle('flasher:status', async () => {
  const playbackPath = '/Applications/Playback.app';
  const playbackInstalled = process.platform === 'darwin' && fs.existsSync(playbackPath);

  const checkFlashGbx = () =>
    new Promise((resolve) => {
      execFile('python3', ['-m', 'FlashGBX', '--help'], { timeout: 5000 }, (err, stdout, stderr) => {
        const combined = `${stdout || ''}\n${stderr || ''}`;
        const verMatch = combined.match(/FlashGBX\s+v?[\d.]+/i);
        if (!err || verMatch) {
          resolve({ available: true, version: verMatch ? verMatch[0] : 'installed' });
          return;
        }
        resolve({ available: false, version: null });
      });
    });

  const flashgbx = await checkFlashGbx();
  return {
    flashgbxAvailable: flashgbx.available,
    flashgbxVersion: flashgbx.version,
    playbackInstalled,
  };
});

ipcMain.handle('flasher:openPlayback', async () => {
  const playbackPath = '/Applications/Playback.app';
  if (fs.existsSync(playbackPath)) {
    await shell.openPath(playbackPath);
    return true;
  }
  return false;
});

ipcMain.handle('flasher:flashInfo', async (_event, mode) => {
  const cliMode = mode === 'AGB' ? 'agb' : 'dmg';
  return new Promise((resolve, reject) => {
    const child = spawn('python3', ['-m', 'FlashGBX', '--cli', '--action', 'flash-info', '--mode', cliMode], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const push = (chunk) => {
      const text = chunk.toString('utf8');
      output += text;
      mainWindow?.webContents.send('flasher:log', text);
    };
    child.stdout.on('data', push);
    child.stderr.on('data', push);
    child.on('error', (err) => reject(new Error(`Failed to run FlashGBX: ${err.message}`)));
    child.on('close', (code) => {
      if (code === 0) resolve({ ok: true, output });
      else reject(new Error(`FlashGBX flash-info exited with code ${code}: ${output.slice(-600)}`));
    });
  });
});

ipcMain.handle('flasher:writeRom', async (_event, romFileName, romBytesArray, mode) => {
  const tempDir = path.join(VAULT_ROOT, '_flash_tmp');
  await ensureDir(tempDir);
  const romPath = path.join(tempDir, path.basename(romFileName || 'rom.gbc'));
  await fsp.writeFile(romPath, Uint8Array.from(romBytesArray));

  const cliMode = mode === 'AGB' ? 'agb' : 'dmg';
  return new Promise((resolve, reject) => {
    const child = spawn(
      'python3',
      ['-m', 'FlashGBX', '--cli', '--action', 'flash-rom', '--mode', cliMode, '--overwrite', romPath],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    let output = '';
    const push = (chunk) => {
      const text = chunk.toString('utf8');
      output += text;
      mainWindow?.webContents.send('flasher:log', text);
    };
    child.stdout.on('data', push);
    child.stderr.on('data', push);
    child.on('error', (err) => {
      reject(new Error(`Failed to launch FlashGBX: ${err.message}`));
    });
    child.on('close', (code) => {
      if (code === 0) {
        resolve({ ok: true, output });
      } else {
        reject(new Error(`FlashGBX exited with code ${code}: ${output.slice(-600)}`));
      }
    });
  });
});

// ------------------------------------------------------------------
// Optional online box art & display title lookup (main-process only,
// cached locally for offline reuse; silent fallback when offline)
// ------------------------------------------------------------------
const KNOWN_GAME_CODE_MAP = {
  BHVE: {
    displayTitle: "Harry Potter and the Philosopher's Stone",
    artName: "Harry Potter and the Sorcerer's Stone",
    exactFile:
      "Harry Potter and the Sorcerer's Stone (USA, Europe) (En,Fr,De,Es,It,Nl,Pt,Sv,No,Da,Fi).png",
  },
  BHVP: {
    displayTitle: "Harry Potter and the Philosopher's Stone",
    artName: "Harry Potter and the Sorcerer's Stone",
    exactFile:
      "Harry Potter and the Sorcerer's Stone (USA, Europe) (En,Fr,De,Es,It,Nl,Pt,Sv,No,Da,Fi).png",
  },
  BH6E: {
    displayTitle: 'Harry Potter and the Chamber of Secrets',
    artName: 'Harry Potter and the Chamber of Secrets',
  },
  BH6P: {
    displayTitle: 'Harry Potter and the Chamber of Secrets',
    artName: 'Harry Potter and the Chamber of Secrets',
  },
  AAXE: {
    displayTitle: 'Pokémon Silver',
    artName: 'Pokemon - Silver Version',
    exactFile: 'Pokemon - Silver Version (USA, Europe) (SGB Enhanced) (GB Compatible).png',
  },
  AAXP: {
    displayTitle: 'Pokémon Silver',
    artName: 'Pokemon - Silver Version',
    exactFile: 'Pokemon - Silver Version (USA, Europe) (SGB Enhanced) (GB Compatible).png',
  },
  AAUE: {
    displayTitle: 'Pokémon Gold',
    artName: 'Pokemon - Gold Version',
    exactFile: 'Pokemon - Gold Version (USA, Europe) (SGB Enhanced) (GB Compatible).png',
  },
  AAUP: {
    displayTitle: 'Pokémon Gold',
    artName: 'Pokemon - Gold Version',
    exactFile: 'Pokemon - Gold Version (USA, Europe) (SGB Enhanced) (GB Compatible).png',
  },
  BYTE: {
    displayTitle: 'Pokémon Crystal',
    artName: 'Pokemon - Crystal Version',
    exactFile: 'Pokemon - Crystal Version (USA, Europe).png',
  },
  BYTP: {
    displayTitle: 'Pokémon Crystal',
    artName: 'Pokemon - Crystal Version',
    exactFile: 'Pokemon - Crystal Version (USA, Europe).png',
  },
  BSEE: {
    displayTitle: 'Spider-Man',
    artName: 'Spider-Man',
    exactFile: 'Spider-Man (USA, Europe).png',
  },
  BSEP: {
    displayTitle: 'Spider-Man',
    artName: 'Spider-Man',
    exactFile: 'Spider-Man (USA, Europe).png',
  },
  BPEE: {
    displayTitle: 'Pokémon Emerald',
    artName: 'Pokemon - Emerald Version',
    exactFile: 'Pokemon - Emerald Version (USA, Europe).png',
  },
  AXVE: {
    displayTitle: 'Pokémon Ruby',
    artName: 'Pokemon - Ruby Version',
  },
  AXPE: {
    displayTitle: 'Pokémon Sapphire',
    artName: 'Pokemon - Sapphire Version',
  },
};

const KNOWN_TITLE_MAP = {
  POKEMON_SLV: 'Pokemon - Silver Version',
  POKEMON_GLD: 'Pokemon - Gold Version',
  PM_CRYSTAL: 'Pokemon - Crystal Version',
  POKEMON_RED: 'Pokemon - Red Version',
  POKEMON_BLU: 'Pokemon - Blue Version',
  POKEMON_YEL: 'Pokemon - Yellow Version - Special Pikachu Edition',
  'POKEMON EMER': 'Pokemon - Emerald Version',
  'POKEMON RUBY': 'Pokemon - Ruby Version',
  'POKEMON SAPP': 'Pokemon - Sapphire Version',
  'POKEMON FIRE': 'Pokemon - FireRed Version',
  'POKEMON LEAF': 'Pokemon - LeafGreen Version',
  'SPIDER-MAN!': 'Spider-Man',
  GAMEBOYCAMERA: 'Game Boy Camera',
  MARIOLAND2: 'Super Mario Land 2 - 6 Golden Coins',
  'SUPER MARIOLAND': 'Super Mario Land',
  'SUPER MARIOLAND 2': 'Super Mario Land 2 - 6 Golden Coins',
  MARIOLAND: 'Super Mario Land',
  WARIOLAND: 'Wario Land - Super Mario Land 3',
  'WARIO LAND': 'Wario Land - Super Mario Land 3',
  ZELDA: "Legend of Zelda, The - Link's Awakening",
  METROID2: 'Metroid II - Return of Samus',
  'DR.MARIO': 'Dr. Mario',
  'KIRBY DREAM LAND': "Kirby's Dream Land",
  'DONKEY KONG': 'Donkey Kong',
};

const LIBRETRO_REPOS = {
  GB: 'Nintendo_-_Game_Boy',
  GBC: 'Nintendo_-_Game_Boy_Color',
  GBA: 'Nintendo_-_Game_Boy_Advance',
};

function normalizeLookupName(rawTitle) {
  const key = (rawTitle || '').trim().toUpperCase();
  if (KNOWN_TITLE_MAP[key]) return KNOWN_TITLE_MAP[key];
  return (rawTitle || '')
    .replace(/[_!]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .map((w) => (w.length > 1 ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toUpperCase()))
    .join(' ');
}

function fetchBufferWithTimeout(url, timeoutMs = 3500) {
  return new Promise((resolve, reject) => {
    const https = require('node:https');
    const req = https.get(url, { timeout: timeoutMs }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function titleFromNoIntroFilename(fileName) {
  return String(fileName || '')
    .replace(/\.png$/i, '')
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/^Pokemon - /, 'Pokémon ')
    .replace(/ Version$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

ipcMain.handle('sync:run', async (_event, target = 'all', direction = 'both') => {
  const { execFile } = require('node:child_process');
  const dirArgs = direction === 'push' || direction === 'pull' ? ['--direction', direction] : [];
  const runPy = (scriptPath) =>
    new Promise((resolve) => {
      if (!fs.existsSync(scriptPath)) {
        resolve({ ok: false, out: '', err: `Script not found: ${scriptPath}` });
        return;
      }
      execFile('/usr/bin/python3', [scriptPath, ...dirArgs], { timeout: 60_000 }, (err, stdout, stderr) => {
        resolve({ ok: !err, out: String(stdout || '').trim(), err: String(stderr || (err && err.message) || '').trim() });
      });
    });

  const binDir = path.join(app.getPath('home'), 'Library/Application Support/RetroArch/bin');
  const parts = [];
  let ok = true;

  if (target === 'all' || target === 'icloud') {
    const ooRes = await runPy(path.join(binDir, 'sync_openoperator_saves.py'));
    ok = ok && ooRes.ok;
    const ooSum = ooRes.out.split('\n').filter((l) => l.startsWith('Summary')).join(' ');
    parts.push(ooRes.ok ? ooSum || 'iCloud sync complete' : `iCloud error: ${ooRes.err}`);
  }

  if (target === 'all' || target === 'pocket') {
    if (!fs.existsSync('/Volumes/Pocket/Saves')) {
      if (target === 'pocket') {
        return { ok: false, summary: 'Analogue Pocket SD card is not mounted (/Volumes/Pocket).' };
      }
    } else {
      const pocketRes = await runPy(path.join(binDir, 'sync_pocket_saves.py'));
      ok = ok && pocketRes.ok;
      const pSum = pocketRes.out.split('\n').filter((l) => l.startsWith('Summary')).join(' ');
      parts.push(pocketRes.ok ? pSum || 'Pocket SD sync complete' : `Pocket SD error: ${pocketRes.err}`);
    }
  }

  return {
    ok,
    summary: parts.filter(Boolean).join(' · ') || 'Sync complete',
  };
});

const KNOWN_RETAIL_CRCS = {
  AAXE: new Set(['8AD48636']),
  AAXP: new Set(['8AD48636']),
  AAUE: new Set(['6BDE3C3E']),
  AAUP: new Set(['6BDE3C3E']),
  BYTE: new Set(['3358E30A', 'EE6F5188', '4D098744']),
  BYTP: new Set(['3358E30A', 'EE6F5188']),
};

async function readExistingMetaJson(metaPath) {
  try {
    if (fs.existsSync(metaPath)) {
      const parsed = JSON.parse(await fsp.readFile(metaPath, 'utf8'));
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore malformed meta.json
  }
  return {};
}

ipcMain.handle('meta:fetchCoverArt', async (_event, gameFolder, platform, rawTitle, gameCode, options = {}) => {
  const gameDir = path.join(VAULT_ROOT, gameFolder);
  const coverPath = path.join(gameDir, 'cover.png');
  const metaPath = path.join(gameDir, 'meta.json');
  const upperCode = gameCode ? String(gameCode).toUpperCase() : '';
  const codeEntry = upperCode ? KNOWN_GAME_CODE_MAP[upperCode] : null;
  const isCustomOrHack = Boolean(options && options.isCustomOrHack);
  const romCrcHex = options && options.romCrc32Hex ? String(options.romCrc32Hex).toUpperCase() : '';
  const retailSet = upperCode ? KNOWN_RETAIL_CRCS[upperCode] : null;
  const verifiedRetail = Boolean(romCrcHex && retailSet && retailSet.has(romCrcHex));

  // For unofficial / rewritable flash carts or ROM hacks, never pull stock retail box art
  // or stock display titles unless the ROM CRC-32 matches a known retail dump.
  if (isCustomOrHack && !verifiedRetail) {
    return null;
  }

  // Return cached metadata immediately if present (100% offline)
  if (fs.existsSync(coverPath)) {
    const buf = await fsp.readFile(coverPath);
    if (buf.length > 1000) {
      let displayTitle = codeEntry?.displayTitle || null;
      if (fs.existsSync(metaPath)) {
        try {
          const meta = JSON.parse(await fsp.readFile(metaPath, 'utf8'));
          const fromSource = meta.source ? titleFromNoIntroFilename(meta.source) : null;
          displayTitle = displayTitle || fromSource || meta.displayTitle || null;
          if (displayTitle && displayTitle !== meta.displayTitle) {
            await fsp.writeFile(metaPath, JSON.stringify({ ...meta, displayTitle }, null, 2));
          }
        } catch {
          // keep displayTitle
        }
      }
      return { displayTitle, coverBytes: Array.from(buf), cached: true };
    }
  }

  const repo = LIBRETRO_REPOS[platform];
  if (!repo) return null;

  const baseName = codeEntry?.artName || normalizeLookupName(rawTitle);
  const displayTitle =
    codeEntry?.displayTitle ||
    baseName.replace(/^Pokemon - /, 'Pokémon ').replace(/ Version$/, '');

  // 1. Try exact known No-Intro filename first (instant HTTP 200)
  if (codeEntry?.exactFile) {
    const exactUrl = `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(codeEntry.exactFile)}`;
    try {
      const buf = await fetchBufferWithTimeout(exactUrl, 4000);
      if (buf && buf.length > 1000) {
        await ensureDir(gameDir);
        await fsp.writeFile(coverPath, buf);
        const existingMeta = await readExistingMetaJson(metaPath);
        await fsp.writeFile(
          metaPath,
          JSON.stringify(
            { ...existingMeta, displayTitle, source: codeEntry.exactFile, fetchedAt: new Date().toISOString() },
            null,
            2
          )
        );
        return { displayTitle, coverBytes: Array.from(buf), cached: false };
      }
    } catch {
      // fall through to suffix/index lookup
    }
  }
  const suffixes = [
    '(USA, Europe) (SGB Enhanced) (GB Compatible)',
    '(USA, Europe) (GB Compatible)',
    '(USA, Europe) (SGB Enhanced)',
    '(Europe) (En,Fr,De,Es,It)',
    '(USA, Europe) (Rev 2)',
    '(USA, Europe) (Rev 1)',
    '(USA, Europe)',
    '(Europe)',
    '(USA)',
    '(World)',
    '(USA) (Rev 1)',
    '(Europe) (Rev 1)',
  ];

  // Try direct No-Intro filename candidates first (fast)
  for (const suffix of suffixes) {
    const fileName = `${baseName} ${suffix}.png`;
    const url = `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(fileName)}`;
    try {
      const buf = await fetchBufferWithTimeout(url, 3500);
      if (buf && buf.length > 1000) {
        await ensureDir(gameDir);
        await fsp.writeFile(coverPath, buf);
        const existingMeta = await readExistingMetaJson(metaPath);
        await fsp.writeFile(
          metaPath,
          JSON.stringify(
            { ...existingMeta, displayTitle, source: fileName, fetchedAt: new Date().toISOString() },
            null,
            2
          )
        );
        return { displayTitle, coverBytes: Array.from(buf), cached: false };
      }
    } catch {
      // try next suffix
    }
  }

  // Fallback: match against cached libretro-thumbnails GitHub tree index (works for any game)
  try {
    const indexDir = path.join(VAULT_ROOT, '_index');
    await ensureDir(indexDir);
    const indexPath = path.join(indexDir, `${repo}.json`);
    let names = null;

    if (fs.existsSync(indexPath)) {
      const cached = JSON.parse(await fsp.readFile(indexPath, 'utf8'));
      // GitHub's Contents API truncates at exactly 1000 items; re-fetch full tree if truncated.
      if (Array.isArray(cached) && cached.length > 0 && cached.length !== 1000) {
        names = cached;
      }
    }
    if (!names) {
      const apiUrl = `https://api.github.com/repos/libretro-thumbnails/${repo}/git/trees/master?recursive=1`;
      const rawJson = await new Promise((resolve, reject) => {
        const https = require('node:https');
        const req = https.get(
          apiUrl,
          { headers: { 'User-Agent': 'OpenOperator' }, timeout: 10000 },
          (res) => {
            if (res.statusCode !== 200) {
              res.resume();
              reject(new Error(`HTTP ${res.statusCode}`));
              return;
            }
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
          }
        );
        req.on('timeout', () => req.destroy(new Error('timeout')));
        req.on('error', reject);
      });
      const parsed = JSON.parse(rawJson);
      if (parsed && Array.isArray(parsed.tree)) {
        names = parsed.tree
          .map((entry) => entry.path)
          .filter((p) => typeof p === 'string' && p.startsWith('Named_Boxarts/') && p.endsWith('.png'))
          .map((p) => p.slice('Named_Boxarts/'.length));
        if (names.length > 0) {
          await fsp.writeFile(indexPath, JSON.stringify(names));
        }
      }
    }

    if (Array.isArray(names)) {
      const findBestMatch = (query, list) => {
        // Split camelCase, spaces, underscores, punctuation into lowercase tokens (e.g., "PerfDark" -> ["perf","dark"])
        const rawTokens = String(query || '')
          .replace(/([a-z])([A-Z])/g, '$1 $2')
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter((t) => t.length >= 2);
        const strippedNeedle = String(query || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

        let best = null;
        let bestScore = -1;
        for (const fileName of list) {
          const clean = fileName.replace(/\.png$/i, '').replace(/\s*\([^)]*\)/g, '');
          const cleanLower = clean.toLowerCase();
          const cleanStripped = cleanLower.replace(/[^a-z0-9]+/g, '');
          const cleanTokens = cleanLower.split(/[^a-z0-9]+/).filter(Boolean);

          let score = 0;
          if (cleanStripped === strippedNeedle) score += 100;
          else if (strippedNeedle.length >= 4 && cleanStripped.includes(strippedNeedle)) score += 60;

          if (rawTokens.length > 0) {
            let matchedTokens = 0;
            for (const qt of rawTokens) {
              if (cleanTokens.some((ct) => ct === qt)) {
                matchedTokens += 1;
                score += 25;
              } else if (cleanTokens.some((ct) => ct.startsWith(qt))) {
                matchedTokens += 1;
                score += 18;
              }
            }
            if (matchedTokens === rawTokens.length) score += 40;
          }

          // Prefer USA/Europe/World releases over obscure regional dumps
          if (/\(USA, Europe\)/i.test(fileName)) score += 6;
          else if (/\(Europe\)/i.test(fileName)) score += 5;
          else if (/\(USA\)/i.test(fileName)) score += 4;
          else if (/\(World\)/i.test(fileName)) score += 3;

          // Slightly prefer shorter base title when scores tie
          score -= clean.length * 0.05;

          if (score > bestScore && score >= 45) {
            bestScore = score;
            best = fileName;
          }
        }
        return best;
      };

      const match = findBestMatch(baseName, names) || findBestMatch(rawTitle, names);
      if (match) {
        const url = `https://raw.githubusercontent.com/libretro-thumbnails/${repo}/master/Named_Boxarts/${encodeURIComponent(match)}`;
        const buf = await fetchBufferWithTimeout(url, 3500);
        if (buf && buf.length > 1000) {
          const matchedTitle = titleFromNoIntroFilename(match) || displayTitle;
          await ensureDir(gameDir);
          await fsp.writeFile(coverPath, buf);
          const existingMeta = await readExistingMetaJson(metaPath);
          await fsp.writeFile(
            metaPath,
            JSON.stringify(
              { ...existingMeta, displayTitle: matchedTitle, source: match, fetchedAt: new Date().toISOString() },
              null,
              2
            )
          );
          return { displayTitle: matchedTitle, coverBytes: Array.from(buf), cached: false };
        }
      }
    }
  } catch {
    // silently fall back when offline
  }

  // Even without cover image, return cleaned display title if improved
  if (displayTitle && displayTitle !== rawTitle) {
    return { displayTitle, coverBytes: [], cached: false };
  }
  return null;
});

app.whenReady().then(createWindow);

app.on('window-all-closed', async () => {
  if (activeOp) {
    if (activeSession) await activeOp.sessionEnd().catch(() => {});
    await activeOp.close().catch(() => {});
    activeOp = null;
  }
  if (staticServer) {
    staticServer.close();
    staticServer = null;
  }
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
