import assert from 'node:assert/strict';
import test from 'node:test';
import { matchGamesInDirectory, splitEmulatorSaveAndRtc } from '../localFolderGames.ts';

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
