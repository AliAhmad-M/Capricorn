import { describe, expect, it } from 'vitest';

import {
  normalizeAppKey,
  parseEpicManifest,
  parseSteamLibraryFolders,
  parseSteamManifest,
} from '../src/main/os/appIndexer';

describe('appIndexer parsers', () => {
  it('parses Steam libraryfolders.vdf paths', () => {
    const vdf = `
"libraryfolders"
{
  "0"
  {
    "path"    "C:\\\\Program Files (x86)\\\\Steam"
  }
  "1"
  {
    "path"    "D:\\\\Games\\\\SteamLibrary"
  }
}`;
    expect(parseSteamLibraryFolders(vdf)).toEqual([
      'C:\\Program Files (x86)\\Steam',
      'D:\\Games\\SteamLibrary',
    ]);
  });

  it('parses Steam appmanifest_*.acf and ignores redistributables', () => {
    const cyberpunk = `"AppState"\n{\n  "appid" "1091500"\n  "name" "Cyberpunk 2077"\n}`;
    expect(parseSteamManifest(cyberpunk)).toEqual({
      appId: '1091500',
      name: 'Cyberpunk 2077',
    });

    const redist = `"AppState"\n{\n  "appid" "228980"\n  "name" "Steamworks Common Redistributables"\n}`;
    expect(parseSteamManifest(redist)).toBeNull();
  });

  it('parses Epic Games .item manifests and skips incomplete installs', () => {
    const valid = JSON.stringify({
      DisplayName: 'Rocket League',
      AppName: 'Sugar',
      bIsIncompleteInstall: false,
    });
    expect(parseEpicManifest(valid)).toEqual({
      name: 'Rocket League',
      category: 'game',
      source: 'epic',
      launchKind: 'uri',
      target: 'com.epicgames.launcher://apps/Sugar?action=launch&silent=true',
    });

    const incomplete = JSON.stringify({
      DisplayName: 'Fortnite',
      AppName: 'Fortnite',
      bIsIncompleteInstall: true,
    });
    expect(parseEpicManifest(incomplete)).toBeNull();
  });

  it('normalizes app keys consistently', () => {
    expect(normalizeAppKey('Cyberpunk 2077: Phantom Liberty')).toBe('cyberpunk2077phantomliberty');
  });
});
