import * as path from 'path';

import { Menu, nativeImage, Tray } from 'electron';

export interface TrayState {
  speechEnabled: boolean;
  launchAtLogin: boolean;
}

export interface TrayCallbacks {
  getState: () => TrayState;
  onOpenFull: () => void;
  onShowPortrait: () => void;
  onQuickAsk?: () => void;
  onHideToTray: () => void;
  onToggleDefault: () => void;
  onToggleSpeech: (enabled: boolean) => Promise<void>;
  onToggleLaunchAtLogin: (enabled: boolean) => Promise<void>;
  onOpenSettings: () => void;
  onQuit: () => void;
}

export interface TrayController {
  refreshMenu: () => void;
  destroy: () => void;
}

export function createTrayController(callbacks: TrayCallbacks): TrayController {
  const iconPath = path.join(__dirname, '../../../app-icon.ico');
  const icon = nativeImage.createFromPath(iconPath);
  const tray = new Tray(icon.isEmpty() ? iconPath : icon);
  tray.setToolTip('Capricorn');

  const refreshMenu = () => {
    const state = callbacks.getState();
    const menu = Menu.buildFromTemplate([
      { label: 'Open Capricorn', click: callbacks.onOpenFull },
      ...(callbacks.onQuickAsk ? [{ label: 'Quick Ask', click: callbacks.onQuickAsk }] : []),
      { label: 'Mini Portrait', click: callbacks.onShowPortrait },
      { label: 'Hide to Tray', click: callbacks.onHideToTray },
      { type: 'separator' },
      {
        label: 'Speak Replies',
        type: 'checkbox',
        checked: state.speechEnabled,
        click: item => {
          void callbacks.onToggleSpeech(item.checked);
        },
      },
      {
        label: 'Launch on Windows Startup',
        type: 'checkbox',
        checked: state.launchAtLogin,
        click: item => {
          void callbacks.onToggleLaunchAtLogin(item.checked);
        },
      },
      { type: 'separator' },
      { label: 'Settings...', click: callbacks.onOpenSettings },
      { type: 'separator' },
      { label: 'Quit Capricorn', click: callbacks.onQuit },
    ]);
    tray.setContextMenu(menu);
  };

  tray.on('click', () => callbacks.onToggleDefault());
  tray.on('double-click', () => callbacks.onOpenFull());

  refreshMenu();

  return {
    refreshMenu,
    destroy() {
      if (!tray.isDestroyed()) {
        tray.destroy();
      }
    },
  };
}
