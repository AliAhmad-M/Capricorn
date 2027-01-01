import * as path from 'path';

import { app } from 'electron';

export function applyLoginItemSetting(enabled: boolean): void {
  if (process.platform !== 'win32' && process.platform !== 'darwin') {
    return;
  }

  try {
    if (typeof app.setLoginItemSettings !== 'function') return;

    if (app.isPackaged) {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        path: process.execPath,
      });
    } else {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        path: process.execPath,
        args: [path.resolve(app.getAppPath())],
      });
    }
  } catch (error) {
    console.warn('[capri:autostart] Failed to update login item setting:', error);
  }
}
