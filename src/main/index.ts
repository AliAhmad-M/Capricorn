import * as dotenv from 'dotenv';
import * as path from 'path';

dotenv.config({ path: path.join(__dirname, '../../.env') });

import { app, session } from 'electron';

import { registerIpcHandlers, type IpcController } from './ipc/handlers';
import { applyLoginItemSetting } from './lifecycle/autostart';
import { createShortcutManager } from './lifecycle/shortcuts';
import { createTrayController, type TrayController } from './lifecycle/tray';
import { getInteractionMemoryStore } from './memory/interactions';
import { getAppIndexer } from './os/appIndexer';
import { disposePowerShellWorker } from './os/psWorker';
import { createProactiveEngine, type ProactiveEngine } from './proactive/engine';
import { createSchedulerEngine, type SchedulerEngine } from './scheduler/engine';
import { getSettingsStore } from './settings/store';
import { createWindowManager } from './windows/windowManager';

app.setAppUserModelId('com.ali.capricorn');

// Portable builds unpack into %TEMP%, where Windows AppContainer lacks DLL read/execute ACLs
if (process.platform === 'win32' && process.env['PORTABLE_EXECUTABLE_DIR']) {
  app.commandLine.appendSwitch('no-sandbox');
}

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
}

const settingsStore = getSettingsStore();
const interactionMemory = getInteractionMemoryStore();
let trayController: TrayController | null = null;
let ipcController: IpcController | null = null;
let proactiveEngine: ProactiveEngine | null = null;
let schedulerEngine: SchedulerEngine | null = null;

const windows = createWindowManager({
  shouldMinimizeToTray: () => settingsStore.get().minimizeToTray,
  onVisibilityChanged: hiddenToTray => shortcuts.setSummonActive(hiddenToTray),
  onInteraction: kind => {
    void interactionMemory.record(kind);
  },
  onQuitRequested: () => {
    windows.setQuitting(true);
    app.quit();
  },
});

const shortcuts = createShortcutManager({
  onToggleView: () => windows.toggleView(),
  onSummonMini: () => windows.summonMiniFromTray(ipcController?.getTranscript() ?? []),
});

if (hasSingleInstanceLock) {
  ipcController = registerIpcHandlers(windows, {
    onTrayStateChanged: () => trayController?.refreshMenu(),
    onUserActivity: () => proactiveEngine?.notifyUserChat(),
    onProactiveTest: async () => {
      if (!proactiveEngine) return { ok: false, error: 'Proactive banter is still starting up.' };
      const res = await proactiveEngine.fireTrigger('random_banter', { bypassCooldown: true });
      return res.fired
        ? { ok: true, ...(res.text ? { text: res.text } : {}) }
        : { ok: false, error: 'Capri is busy right now.' };
    },
    getShortcutStatus: () => shortcuts.getStatus(),
    onShortcutsChanged: next => shortcuts.apply(next),
  });

  app.on('second-instance', () => {
    windows.restoreFromTray();
  });

  app.on('before-quit', () => {
    windows.setQuitting(true);
  });

  void app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
      const isAppPage = webContents.getURL().split('?')[0] === windows.rendererUrl;
      const requestsAudio = permission === 'media';
      callback(isAppPage && requestsAudio);
    });

    try {
      await settingsStore.load();
    } catch (error) {
      console.error('Failed to load settings:', (error as Error).message);
    }

    try {
      await interactionMemory.load();
    } catch (error) {
      console.error('Failed to load interaction memory:', (error as Error).message);
    }

    const currentSettings = settingsStore.get();
    applyLoginItemSetting(currentSettings.launchAtLogin);
    windows.createWindows(currentSettings.startInMini);

    trayController = createTrayController({
      getState: () => {
        const s = settingsStore.get();
        return {
          speechEnabled: s.speechEnabled,
          launchAtLogin: s.launchAtLogin,
        };
      },
      onOpenFull: () => windows.showFull(),
      onShowPortrait: () => windows.showPortrait(),
      onHideToTray: () => windows.hideToTray(),
      onToggleDefault: () => windows.restoreFromTray(),
      onToggleSpeech: async enabled => {
        await settingsStore.update({ speechEnabled: enabled });
        windows.broadcast('capri:speech-enabled', enabled);
        trayController?.refreshMenu();
      },
      onToggleLaunchAtLogin: async enabled => {
        await settingsStore.update({ launchAtLogin: enabled });
        applyLoginItemSetting(enabled);
        trayController?.refreshMenu();
      },
      onOpenSettings: () => windows.openSettingsFromTray(),
      onQuit: () => {
        windows.setQuitting(true);
        app.quit();
      },
    });

    shortcuts.apply({
      toggleViewShortcut: currentSettings.toggleViewShortcut,
      summonMiniShortcut: currentSettings.summonMiniShortcut,
    });
    shortcuts.setSummonActive(windows.isHiddenToTray());

    proactiveEngine = createProactiveEngine({
      getSettings: () => settingsStore.get(),
      getRecentConversation: () => ipcController?.getHistory() ?? [],
      isBusy: () => ipcController?.isBusyOrConfirming() ?? false,
      onDeliver: payload => ipcController?.deliverProactiveMessage(payload),
    });
    proactiveEngine.start();

    schedulerEngine = createSchedulerEngine({
      onAlert: payload => ipcController?.deliverScheduledAlert(payload),
    });
    void schedulerEngine.start();

    // Non-blocking background warm-up of installed apps/games cache
    void getAppIndexer()
      .ensureReady()
      .catch(error => {
        console.error('Background app index scan failed:', (error as Error).message);
      });
  });

  app.on('will-quit', () => {
    proactiveEngine?.stop();
    proactiveEngine = null;
    schedulerEngine?.stop();
    schedulerEngine = null;
    disposePowerShellWorker();
    shortcuts.unregisterAll();
    trayController?.destroy();
    trayController = null;
  });

  app.on('window-all-closed', () => {
    if (!settingsStore.get().minimizeToTray) {
      app.quit();
    }
  });
}
