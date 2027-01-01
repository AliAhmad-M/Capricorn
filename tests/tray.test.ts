import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import { app, Menu, Tray } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { applyLoginItemSetting } from '../src/main/lifecycle/autostart';
import { createTrayController } from '../src/main/lifecycle/tray';
import { createDefaultSettings, SettingsStore } from '../src/main/settings/store';

const tempDirs: string[] = [];

afterEach(async () => {
  vi.clearAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('background lifecycle settings', () => {
  it('defaults minimizeToTray to true and launchAtLogin to false and persists changes', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capricorn-lifecycle-test-'));
    tempDirs.push(dir);
    const filePath = path.join(dir, 'settings.json');

    expect(createDefaultSettings().minimizeToTray).toBe(true);
    expect(createDefaultSettings().launchAtLogin).toBe(false);

    const store = new SettingsStore({
      filePath,
      legacyFilePath: path.join(dir, 'none.json'),
      safeStorage: null,
      getHomeDirectory: () => '/mock/home',
      env: {},
    });

    await store.update({ minimizeToTray: false, launchAtLogin: true });

    const reloadedStore = new SettingsStore({
      filePath,
      legacyFilePath: path.join(dir, 'none.json'),
      safeStorage: null,
      getHomeDirectory: () => '/mock/home',
      env: {},
    });
    const loaded = await reloadedStore.load();
    expect(loaded.minimizeToTray).toBe(false);
    expect(loaded.launchAtLogin).toBe(true);
  });
});

describe('autostart helper', () => {
  it('calls Electron setLoginItemSettings with openAtLogin flag', () => {
    applyLoginItemSetting(true);
    expect(app.setLoginItemSettings).toHaveBeenCalledWith(
      expect.objectContaining({ openAtLogin: true })
    );
  });
});

describe('TrayController', () => {
  it('creates tray icon, wires menu state, and destroys cleanly', () => {
    let speechEnabled = true;
    let launchAtLogin = false;

    const controller = createTrayController({
      getState: () => ({ speechEnabled, launchAtLogin }),
      onOpenFull: vi.fn(),
      onShowPortrait: vi.fn(),
      onHideToTray: vi.fn(),
      onToggleDefault: vi.fn(),
      onToggleSpeech: vi.fn(() => Promise.resolve()),
      onToggleLaunchAtLogin: vi.fn(() => Promise.resolve()),
      onOpenSettings: vi.fn(),
      onQuit: vi.fn(),
    });

    expect(Tray).toHaveBeenCalledTimes(1);
    expect(Menu.buildFromTemplate).toHaveBeenCalledTimes(1);

    speechEnabled = false;
    launchAtLogin = true;
    controller.refreshMenu();
    expect(Menu.buildFromTemplate).toHaveBeenCalledTimes(2);

    controller.destroy();
  });
});
