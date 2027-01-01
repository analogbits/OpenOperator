import assert from 'node:assert/strict';
import test from 'node:test';
import {
  matchGamesInDirectory,
  saveBackToLocalFolderGame,
  scanNativeDesktopDirectory,
  splitEmulatorSaveAndRtc,
} from '../localFolderGames.ts';

test('matchGamesInDirectory pairs POKEMON_SLV [AAXE].gbc with newest .local.sav and .local.rtc', async () => {
  const romData = new Uint8Array([1, 2, 3, 4]);
  const oldSav = new Uint8Array(32768).fill(0x11);
  const newerLocalSav = new Uint8Array(32768).fill(0x22);
  const localRtc = new Uint8Array(48).fill(0x33);

  const games = matchGamesInDirectory({
    folderName: 'POKEMON_SLV [AAXE]',
    subPath: [],
    dirHandle: null,
    metaTitle: 'Pokémon Silver',
    files: [
      {
        name: 'POKEMON_SLV [AAXE].gbc',
        lastModified: 1000,
        getBytes: async () => romData,
        getText: async () => '',
      },
      {
        name: 'POKEMON_SLV [AAXE].sav',
        lastModified: 2000,
        getBytes: async () => oldSav,
        getText: async () => '',
      },
      {
        name: 'POKEMON_SLV [AAXE].local.sav',
        lastModified: 3000,
        getBytes: async () => newerLocalSav,
        getText: async () => '',
      },
      {
        name: 'POKEMON_SLV [AAXE].local.rtc',
        lastModified: 3000,
        getBytes: async () => localRtc,
        getText: async () => '',
      },
    ],
  });

  assert.equal(games.length, 1);
  const g = games[0];
  assert.equal(g.displayTitle, 'Pokémon Silver');
  assert.equal(g.platform, 'GBC');
  assert.equal(g.saveFileName, 'POKEMON_SLV [AAXE].local.sav');
  assert.deepEqual(g.allSaveFileNames, ['POKEMON_SLV [AAXE].local.sav', 'POKEMON_SLV [AAXE].sav']);
  assert.equal(g.rtcFileName, 'POKEMON_SLV [AAXE].local.rtc');

  const loaded = await g.loadFiles();
  assert.deepEqual(loaded.romBytes, romData);
  assert.deepEqual(loaded.saveBytes, newerLocalSav);
  assert.deepEqual(loaded.rtcBytes, localRtc);
});

test('splitEmulatorSaveAndRtc separates 32 KiB SRAM from 48 B mGBA RTC footer', () => {
  const combined = new Uint8Array(32768 + 48);
  combined.fill(0x5a, 0, 32768);
  combined.fill(0xa5, 32768);

  const split = splitEmulatorSaveAndRtc(combined, false);
  assert.equal(split.saveBytes.byteLength, 32768);
  assert.ok(split.saveBytes.every((b) => b === 0x5a));
  assert.ok(split.rtc48Bytes !== null && split.rtc48Bytes.byteLength === 48);
  assert.ok(split.rtc48Bytes!.every((b) => b === 0xa5));
});

test('scanNativeDesktopDirectory and saveBackToLocalFolderGame work via native Electron bridge', async () => {
  const disk = new Map<string, Uint8Array>();
  disk.set('/vault/POKEMON_SLV [AAXE]/POKEMON_SLV [AAXE].gbc', new Uint8Array([0x00, 0xc3, 0x50, 0x01]));
  disk.set('/vault/POKEMON_SLV [AAXE]/POKEMON_SLV [AAXE].local.sav', new Uint8Array(32768).fill(0x11));
  disk.set('/vault/POKEMON_SLV [AAXE]/POKEMON_SLV [AAXE].sav', new Uint8Array(32768).fill(0x11));
  disk.set('/vault/POKEMON_SLV [AAXE]/POKEMON_SLV [AAXE].local.rtc', new Uint8Array(48).fill(0x22));

  const { games } = await scanNativeDesktopDirectory(
    {
      scanDirectory: async () => ({
        rootPath: '/vault',
        folderName: 'OpenOperator',
        dirs: [
          {
            dirPath: '/vault/POKEMON_SLV [AAXE]',
            folderName: 'POKEMON_SLV [AAXE]',
            subPath: ['POKEMON_SLV [AAXE]'],
            isInsideVault: true,
            metaTitle: 'Pokémon Silver',
            coverDataUrl: null,
            files: [
              { name: 'POKEMON_SLV [AAXE].gbc', lastModified: 1000 },
              { name: 'POKEMON_SLV [AAXE].local.sav', lastModified: 3000 },
              { name: 'POKEMON_SLV [AAXE].sav', lastModified: 2000 },
              { name: 'POKEMON_SLV [AAXE].local.rtc', lastModified: 3000 },
            ],
            backupFiles: [],
          },
        ],
      }),
      readDirectoryFile: async (dirPath, relFile) => {
        const bytes = disk.get(`${dirPath}/${relFile}`);
        return bytes ? Array.from(bytes) : null;
      },
    },
    '/vault'
  );

  assert.equal(games.length, 1);
  assert.equal(games[0].nativeDirPath, '/vault/POKEMON_SLV [AAXE]');
  assert.equal(games[0].isInsideVault, true);

  const combinedUpdated = new Uint8Array(32768 + 48);
  combinedUpdated.fill(0x77, 0, 32768);
  combinedUpdated.fill(0x88, 32768);

  const saved = await saveBackToLocalFolderGame({
    game: games[0],
    liveEmulatorSaveBytes: combinedUpdated,
    keepRtcInSave: false,
    reason: 'play-sync',
    writeNativeFile: async (dirPath, relFile, bytes) => {
      disk.set(`${dirPath}/${relFile}`, bytes.slice());
    },
  });

  assert.deepEqual(saved.writtenSaveFiles, ['POKEMON_SLV [AAXE].local.sav', 'POKEMON_SLV [AAXE].sav']);
  assert.equal(saved.writtenRtcFile, 'POKEMON_SLV [AAXE].local.rtc');
  assert.equal(disk.get('/vault/POKEMON_SLV [AAXE]/POKEMON_SLV [AAXE].local.sav')?.byteLength, 32768);
  assert.equal(disk.get('/vault/POKEMON_SLV [AAXE]/POKEMON_SLV [AAXE].local.sav')?.[0], 0x77);
  assert.equal(disk.get('/vault/POKEMON_SLV [AAXE]/POKEMON_SLV [AAXE].local.rtc')?.byteLength, 48);
  assert.equal(disk.get('/vault/POKEMON_SLV [AAXE]/POKEMON_SLV [AAXE].local.rtc')?.[0], 0x88);
  assert.ok(saved.backupRecord !== null);
});
