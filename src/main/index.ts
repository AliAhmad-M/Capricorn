import * as dotenv from 'dotenv';
import * as path from 'path';

dotenv.config({ path: path.join(__dirname, '../../.env') });

import { app, globalShortcut, session } from 'electron';

import { TOGGLE_SHORTCUT } from '../shared/constants';
import { registerIpcHandlers } from './ipc/handlers';
import { getSettingsStore } from './settings/store';
import { createWindowManager } from './windows/windowManager';

app.setAppUserModelId('com.ali.capricorn');

const windows = createWindowManager();
registerIpcHandlers(windows);

void app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const isAppPage = webContents.getURL().split('?')[0] === windows.rendererUrl;
    const requestsAudio = permission === 'media';
    callback(isAppPage && requestsAudio);
  });

  const settingsStore = getSettingsStore();
  try {
    await settingsStore.load();
  } catch (error) {
    console.error('Failed to load settings:', (error as Error).message);
  }

  windows.createWindows(settingsStore.get().startInMini);
  globalShortcut.register(TOGGLE_SHORTCUT, () => windows.toggleView());
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());
