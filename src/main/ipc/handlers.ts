import * as fs from 'fs/promises';
import * as path from 'path';

import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';

import {
  DEFAULT_SUMMON_MINI_SHORTCUT,
  DEFAULT_TOGGLE_SHORTCUT,
  MAX_API_KEY_LENGTH,
  MAX_AUDIO_BYTES,
  MAX_NICKNAME_LENGTH,
  MAX_PROXY_URL_LENGTH,
  MAX_USER_NAME_LENGTH,
  WARMUP_TIMEOUT_MS,
} from '../../shared/constants';
import type {
  AppSettings,
  ConversationMessage,
  ProactiveEvent,
  ProactiveTrigger,
  ShortcutRegistrationStatus,
  ToolUsage,
  TranscriptEntry,
} from '../../shared/types';
import { getVoiceSfxStore, isVoiceSfxKind } from '../audio/voiceSfxStore';
import * as brain from '../brain';
import { getChatHistoryStore } from '../history/store';
import { applyLoginItemSetting } from '../lifecycle/autostart';
import { normalizeAccelerator } from '../lifecycle/shortcuts';
import { getInteractionMemoryStore, isInteractionKind } from '../memory/interactions';
import { getAppIndexer } from '../os/appIndexer';
import type { ScheduleAlertPayload } from '../scheduler/engine';
import { checkInviteStatus, normalizeProxyUrl, resolveEffectiveProxyUrl } from '../settings/proxy';
import { buildSecretStatus } from '../settings/secrets';
import {
  getSettingsStore,
  isConfiguredExecutable,
  isValidTimeZone,
  normalizeProactiveFrequency,
  normalizeProactiveSource,
  normalizeUserGender,
  normalizeUserName,
  validateModelList,
} from '../settings/store';
import { captureDesktopSnapshot } from '../tools/screen';
import type { VisionAttachment } from '../tools/types';
import { createConfirmationBroker } from '../tools/confirmations';
import type { WindowManager } from '../windows/windowManager';

function sendTo(webContents: Electron.WebContents | null, channel: string, payload: unknown): void {
  if (webContents && !webContents.isDestroyed()) {
    webContents.send(channel, payload);
  }
}

export interface IpcHandlerOptions {
  onTrayStateChanged?: () => void;
  onUserActivity?: () => void;
  onProactiveTest?: () => Promise<{ ok: boolean; text?: string; error?: string }>;
  getShortcutStatus?: () => ShortcutRegistrationStatus;
  onShortcutsChanged?: (shortcuts: {
    toggleViewShortcut: string;
    summonMiniShortcut: string;
  }) => ShortcutRegistrationStatus;
}

export interface IpcController {
  getTranscript: () => TranscriptEntry[];
  getHistory: () => ConversationMessage[];
  isBusyOrConfirming: () => boolean;
  deliverProactiveMessage: (payload: {
    text: string;
    trigger: ProactiveTrigger;
    source: 'llm' | 'local';
  }) => Promise<void>;
  deliverScheduledAlert: (payload: ScheduleAlertPayload) => Promise<void>;
}

export function registerIpcHandlers(
  windows: WindowManager,
  options: IpcHandlerOptions = {}
): IpcController {
  const settingsStore = getSettingsStore();

  let history: ConversationMessage[] = [];
  const transcript: TranscriptEntry[] = [];
  let warmupPromise: Promise<boolean> | null = null;
  let turnCounter = 0;
  let activeSpeech: brain.TtsStreamSession | null = null;
  let activeTurnController: AbortController | null = null;

  const confirmations = createConfirmationBroker({
    onRequest: request => windows.broadcast('capri:confirm-request', request),
    onResolved: id => windows.broadcast('capri:confirm-resolved', { id }),
  });

  function stopSpeech(): void {
    activeSpeech?.cancel();
    activeSpeech = null;
  }

  function cancelActiveTurn(): void {
    if (activeTurnController) {
      activeTurnController.abort();
      activeTurnController = null;
    }
    confirmations.rejectAllPending();
    stopSpeech();
  }

  function resetWarmup(): void {
    warmupPromise = null;
  }

  function warmUp(): Promise<boolean> {
    if (!warmupPromise) {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<boolean>(resolve => {
        timer = setTimeout(() => {
          console.error('warmup timed out');
          resolve(false);
        }, WARMUP_TIMEOUT_MS);
        timer.unref();
      });

      const run = Promise.resolve()
        .then(() => brain.warmup(settingsStore.get()))
        .then(() => true)
        .catch((error: Error) => {
          console.error('warmup failed:', error.message);
          return false;
        })
        .finally(() => {
          if (timer) clearTimeout(timer);
        });

      warmupPromise = Promise.race([run, timeout]);
    }
    return warmupPromise;
  }

  async function runBrain(
    text: string,
    settings: AppSettings,
    onToolUsage: (toolUsage: ToolUsage) => void,
    onText: (delta: string) => void,
    signal: AbortSignal,
    visionAttachment?: VisionAttachment,
    onVisionCapture?: (attachment: VisionAttachment) => void
  ): Promise<Awaited<ReturnType<typeof brain.ask>>> {
    const result = await brain.ask(text, [...history], settings, onToolUsage, onText, {
      signal,
      confirm: params => confirmations.request(params, signal),
      ...(visionAttachment ? { visionAttachment } : {}),
      ...(onVisionCapture ? { onVisionCapture } : {}),
    });
    if (Array.isArray(result.messages) && !result.cancelled) {
      history = result.messages;
    }
    return result;
  }

  async function askBrain(
    text: string,
    settings: AppSettings,
    onToolUsage: (toolUsage: ToolUsage) => void,
    onText: (delta: string) => void,
    signal: AbortSignal,
    visionAttachment?: VisionAttachment,
    onVisionCapture?: (attachment: VisionAttachment) => void
  ): Promise<Awaited<ReturnType<typeof brain.ask>>> {
    try {
      return await runBrain(
        text,
        settings,
        onToolUsage,
        onText,
        signal,
        visionAttachment,
        onVisionCapture
      );
    } catch (error) {
      if (brain.isAbortError(error) || signal.aborted) {
        return { text: '', messages: [...history], cancelled: true };
      }
      if (!/No user query/i.test((error as Error).message)) throw error;
      history = [];
      return await runBrain(
        text,
        settings,
        onToolUsage,
        onText,
        signal,
        visionAttachment,
        onVisionCapture
      );
    }
  }

  async function confirmChatDelete(
    sender: Electron.WebContents,
    message: string,
    detail: string
  ): Promise<boolean> {
    const options: Electron.MessageBoxOptions = {
      type: 'warning',
      buttons: ['Delete', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Capricorn',
      message,
      detail,
    };
    const parentWindow = BrowserWindow.fromWebContents(sender);
    const { response } = parentWindow
      ? await dialog.showMessageBox(parentWindow, options)
      : await dialog.showMessageBox(options);
    return response === 0;
  }

  async function saveDirectoryPaths(
    paths: unknown,
    settingKey: 'gamePaths' | 'softwarePaths',
    description: string
  ): Promise<string[]> {
    if (!Array.isArray(paths)) {
      throw new Error(`Invalid ${description} folder paths.`);
    }

    const validPaths: string[] = [];

    for (const folder of paths) {
      if (typeof folder !== 'string' || !folder.trim()) continue;

      const resolved = await fs.realpath(path.resolve(folder.trim()));
      const stats = await fs.stat(resolved);

      if (
        !stats.isDirectory() &&
        !(stats.isFile() && path.extname(resolved).toLowerCase() === '.exe')
      ) {
        throw new Error(`Not a ${description} folder or executable: ${resolved}`);
      }

      validPaths.push(resolved);
    }

    const uniquePaths = [
      ...new Map(validPaths.map(folder => [folder.toLowerCase(), folder])).values(),
    ];

    const current = settingsStore.get();
    const nicknamesKey =
      settingKey === 'gamePaths' ? 'gameExecutableNicknames' : 'softwareExecutableNicknames';
    const filteredNicknames = Object.fromEntries(
      Object.entries(current[nicknamesKey]).filter(([executablePath]) =>
        isConfiguredExecutable(uniquePaths, executablePath)
      )
    );

    const updated = await settingsStore.update({
      [settingKey]: uniquePaths,
      [nicknamesKey]: filteredNicknames,
    });
    return [...updated[settingKey]];
  }

  // --- Settings IPC ---

  const getShortcutStatus = (): ShortcutRegistrationStatus =>
    options.getShortcutStatus?.() ?? {
      toggleViewRegistered: true,
      summonMiniRegistered: true,
    };

  ipcMain.handle('settings:get', () =>
    settingsStore.toRendererSettings(
      brain.getConfiguration(settingsStore.get()),
      getShortcutStatus()
    )
  );

  ipcMain.handle('settings:set-speech-enabled', async (_event, enabled: unknown) => {
    if (typeof enabled !== 'boolean') {
      throw new Error('Speech must be turned on or off.');
    }

    await settingsStore.update({ speechEnabled: enabled });
    if (!enabled) stopSpeech();
    windows.broadcast('capri:speech-enabled', enabled);
    options.onTrayStateChanged?.();
    return { speechEnabled: enabled };
  });

  ipcMain.handle('settings:set-ui-sounds-enabled', async (_event, enabled: unknown) => {
    if (typeof enabled !== 'boolean') {
      throw new Error('UI sound effects must be turned on or off.');
    }

    await settingsStore.update({ uiSoundsEnabled: enabled });
    windows.broadcast('capri:ui-sounds-enabled', enabled);
    return { uiSoundsEnabled: enabled };
  });

  ipcMain.handle('settings:set-shell-command-enabled', async (_event, enabled: unknown) => {
    if (typeof enabled !== 'boolean') {
      throw new Error('Shell command execution must be turned on or off.');
    }

    await settingsStore.update({ shellCommandEnabled: enabled });
    return { shellCommandEnabled: enabled };
  });

  ipcMain.handle('settings:rescan-installed-apps', async () => {
    await getAppIndexer().rescan();
    return getAppIndexer().getStats();
  });

  ipcMain.handle('settings:get-app-index-stats', async () => {
    const indexer = getAppIndexer();
    if (indexer.getStats().total === 0) {
      await indexer.loadCache();
    }
    return indexer.getStats();
  });

  ipcMain.handle('settings:set-proactive', async (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') {
      throw new Error('Invalid proactive settings.');
    }

    const input = raw as {
      proactiveEnabled?: unknown;
      proactiveFrequency?: unknown;
      proactiveSource?: unknown;
    };
    const current = settingsStore.get();
    const patch: Partial<AppSettings> = {};

    if (input.proactiveEnabled !== undefined) {
      if (typeof input.proactiveEnabled !== 'boolean') {
        throw new Error('Proactive banter must be turned on or off.');
      }
      patch.proactiveEnabled = input.proactiveEnabled;
    }
    if (input.proactiveFrequency !== undefined) {
      patch.proactiveFrequency = normalizeProactiveFrequency(input.proactiveFrequency);
    }
    if (input.proactiveSource !== undefined) {
      patch.proactiveSource = normalizeProactiveSource(input.proactiveSource);
    }

    const updated = Object.keys(patch).length > 0 ? await settingsStore.update(patch) : current;

    return {
      proactiveEnabled: updated.proactiveEnabled,
      proactiveFrequency: updated.proactiveFrequency,
      proactiveSource: updated.proactiveSource,
    };
  });

  ipcMain.handle('settings:set-groq-api-key', async (_event, apiKey: unknown) => {
    if (typeof apiKey !== 'string' || apiKey.length > MAX_API_KEY_LENGTH) {
      throw new Error(`Groq API key must be ${MAX_API_KEY_LENGTH} characters or fewer.`);
    }

    const updated = await settingsStore.update({ groqApiKey: apiKey.trim() });
    resetWarmup();
    const groqApiKeyStatus = buildSecretStatus('groqApiKey', updated.groqApiKey);
    return {
      ...brain.getConfiguration(updated),
      hasGroqApiKey: groqApiKeyStatus.configured,
      groqApiKeyStatus,
    };
  });

  ipcMain.handle('settings:set-brave-api-key', async (_event, apiKey: unknown) => {
    if (typeof apiKey !== 'string' || apiKey.length > MAX_API_KEY_LENGTH) {
      throw new Error(`Brave API key must be ${MAX_API_KEY_LENGTH} characters or fewer.`);
    }

    const updated = await settingsStore.update({ braveApiKey: apiKey.trim() });
    const braveApiKeyStatus = buildSecretStatus('braveApiKey', updated.braveApiKey);
    return {
      hasBraveApiKey: braveApiKeyStatus.configured,
      braveApiKeyStatus,
    };
  });

  ipcMain.handle('settings:set-groq-text-models', async (_event, models: unknown) => {
    const updated = await settingsStore.update({
      groqTextModels: validateModelList(models, 'text'),
    });
    resetWarmup();
    return brain.getConfiguration(updated);
  });

  ipcMain.handle('settings:set-groq-voice-models', async (_event, models: unknown) => {
    const updated = await settingsStore.update({
      groqVoiceModels: validateModelList(models, 'voice'),
    });
    resetWarmup();
    return brain.getConfiguration(updated);
  });

  ipcMain.handle('settings:set-fish-api-key', async (_event, apiKey: unknown) => {
    if (typeof apiKey !== 'string' || apiKey.length > MAX_API_KEY_LENGTH) {
      throw new Error(`Fish Audio API key must be ${MAX_API_KEY_LENGTH} characters or fewer.`);
    }

    const updated = await settingsStore.update({ fishApiKey: apiKey.trim() });
    const fishApiKeyStatus = buildSecretStatus('fishApiKey', updated.fishApiKey);
    return {
      hasFishApiKey: fishApiKeyStatus.configured,
      fishApiKeyStatus,
    };
  });

  ipcMain.handle('settings:set-proxy-access', async (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') {
      throw new Error('Invalid invite settings.');
    }

    const input = raw as { proxyUrl?: unknown; inviteCode?: unknown };
    const patch: Partial<AppSettings> = {};

    if (input.proxyUrl !== undefined) {
      if (typeof input.proxyUrl !== 'string' || input.proxyUrl.length > MAX_PROXY_URL_LENGTH) {
        throw new Error(`Proxy URL must be ${MAX_PROXY_URL_LENGTH} characters or fewer.`);
      }
      patch.proxyUrl = normalizeProxyUrl(input.proxyUrl);
    }

    if (input.inviteCode !== undefined) {
      if (typeof input.inviteCode !== 'string' || input.inviteCode.length > MAX_API_KEY_LENGTH) {
        throw new Error(`Invite code must be ${MAX_API_KEY_LENGTH} characters or fewer.`);
      }
      patch.inviteCode = input.inviteCode.trim().toUpperCase();
    }

    const updated =
      Object.keys(patch).length > 0 ? await settingsStore.update(patch) : settingsStore.get();
    resetWarmup();

    const inviteCodeStatus = buildSecretStatus('inviteCode', updated.inviteCode);
    const groqApiKeyStatus = buildSecretStatus('groqApiKey', updated.groqApiKey);
    const effectiveProxyUrl = resolveEffectiveProxyUrl(updated);
    const hasInviteCode = inviteCodeStatus.configured;
    const hasBrainAccess =
      groqApiKeyStatus.configured || (hasInviteCode && Boolean(effectiveProxyUrl));

    const quota = hasInviteCode && effectiveProxyUrl ? await checkInviteStatus(updated) : undefined;

    return {
      proxyUrl: updated.proxyUrl,
      effectiveProxyUrl,
      hasInviteCode,
      hasBrainAccess,
      inviteCodeStatus,
      ...(quota ? { quota } : {}),
    };
  });

  ipcMain.handle('settings:check-invite-status', async () =>
    checkInviteStatus(settingsStore.get())
  );

  ipcMain.handle('settings:set-fish-tts-models', async (_event, models: unknown) => {
    const updated = await settingsStore.update({
      fishTtsModels: validateModelList(models, 'TTS'),
    });
    return { fishTtsModels: brain.getConfiguration(updated).fishTtsModels };
  });

  ipcMain.handle('settings:set-fish-voice-id', async (_event, voiceId: unknown) => {
    if (typeof voiceId !== 'string' || voiceId.length > 256) {
      throw new Error('Fish Audio voice ID must be 256 characters or fewer.');
    }

    const updated = await settingsStore.update({ fishVoiceId: voiceId.trim() });
    return { fishVoiceId: updated.fishVoiceId };
  });

  ipcMain.handle('settings:set-time-zone', async (_event, timeZone: unknown) => {
    if (!isValidTimeZone(timeZone)) {
      throw new Error('Choose a valid IANA time zone.');
    }

    const updated = await settingsStore.update({ timeZone: timeZone as string });
    return settingsStore.toRendererSettings(brain.getConfiguration(updated));
  });

  ipcMain.handle('settings:set-user-name', async (_event, userName: unknown) => {
    if (typeof userName !== 'string' || userName.length > MAX_USER_NAME_LENGTH) {
      throw new Error(`Name must be ${MAX_USER_NAME_LENGTH} characters or fewer.`);
    }

    const updated = await settingsStore.update({ userName: normalizeUserName(userName) });
    return settingsStore.toRendererSettings(brain.getConfiguration(updated));
  });

  ipcMain.handle('settings:set-user-gender', async (_event, userGender: unknown) => {
    if (userGender !== 'male' && userGender !== 'female' && userGender !== 'unspecified') {
      throw new Error('Choose male, female, or prefer not to say.');
    }

    const updated = await settingsStore.update({ userGender: normalizeUserGender(userGender) });
    return settingsStore.toRendererSettings(brain.getConfiguration(updated));
  });

  ipcMain.handle('settings:set-require-start', async (_event, requireStart: unknown) => {
    if (typeof requireStart !== 'boolean') {
      throw new Error('Require start must be enabled or disabled.');
    }

    await settingsStore.update({ requireStart });
    return { requireStart };
  });

  ipcMain.handle('settings:set-start-in-mini', async (_event, startInMini: unknown) => {
    if (typeof startInMini !== 'boolean') {
      throw new Error('Start in mini view must be enabled or disabled.');
    }

    await settingsStore.update({ startInMini });
    return { startInMini };
  });

  ipcMain.handle('settings:set-minimize-to-tray', async (_event, minimizeToTray: unknown) => {
    if (typeof minimizeToTray !== 'boolean') {
      throw new Error('Minimize to tray must be enabled or disabled.');
    }

    await settingsStore.update({ minimizeToTray });
    return { minimizeToTray };
  });

  ipcMain.handle('settings:set-launch-at-login', async (_event, launchAtLogin: unknown) => {
    if (typeof launchAtLogin !== 'boolean') {
      throw new Error('Launch at login must be enabled or disabled.');
    }

    await settingsStore.update({ launchAtLogin });
    applyLoginItemSetting(launchAtLogin);
    options.onTrayStateChanged?.();
    return { launchAtLogin };
  });

  ipcMain.handle('settings:set-shortcuts', async (_event, raw: unknown) => {
    if (!raw || typeof raw !== 'object') {
      throw new Error('Invalid shortcut settings.');
    }

    const input = raw as { toggleViewShortcut?: unknown; summonMiniShortcut?: unknown };
    const current = settingsStore.get();

    const toggleViewShortcut =
      input.toggleViewShortcut !== undefined
        ? normalizeAccelerator(input.toggleViewShortcut, DEFAULT_TOGGLE_SHORTCUT)
        : current.toggleViewShortcut;
    const summonMiniShortcut =
      input.summonMiniShortcut !== undefined
        ? normalizeAccelerator(input.summonMiniShortcut, DEFAULT_SUMMON_MINI_SHORTCUT)
        : current.summonMiniShortcut;

    if (toggleViewShortcut.toLowerCase() === summonMiniShortcut.toLowerCase()) {
      throw new Error('Toggle View and Summon Mini View shortcuts cannot be the same.');
    }

    const updated = await settingsStore.update({ toggleViewShortcut, summonMiniShortcut });
    const shortcutStatus =
      options.onShortcutsChanged?.({
        toggleViewShortcut: updated.toggleViewShortcut,
        summonMiniShortcut: updated.summonMiniShortcut,
      }) ?? getShortcutStatus();

    return {
      toggleViewShortcut: updated.toggleViewShortcut,
      summonMiniShortcut: updated.summonMiniShortcut,
      shortcutStatus,
    };
  });

  ipcMain.handle(
    'settings:set-executable-nickname',
    async (_event, category: unknown, executablePath: unknown, nickname: unknown) => {
      const categoryMap = {
        game: { pathsKey: 'gamePaths', nicknamesKey: 'gameExecutableNicknames' },
        software: { pathsKey: 'softwarePaths', nicknamesKey: 'softwareExecutableNicknames' },
      } as const;

      if (category !== 'game' && category !== 'software') {
        throw new Error('Choose games or software for the executable nickname.');
      }
      if (
        typeof executablePath !== 'string' ||
        path.extname(executablePath).toLowerCase() !== '.exe'
      ) {
        throw new Error('Choose a configured executable.');
      }
      if (typeof nickname !== 'string' || nickname.length > MAX_NICKNAME_LENGTH) {
        throw new Error(`Nickname must be ${MAX_NICKNAME_LENGTH} characters or fewer.`);
      }

      const categorySettings = categoryMap[category];
      const resolvedExecutable = await fs.realpath(executablePath);
      const executableStats = await fs.stat(resolvedExecutable);
      if (!executableStats.isFile()) {
        throw new Error('Choose a configured executable file.');
      }

      const current = settingsStore.get();
      if (!isConfiguredExecutable(current[categorySettings.pathsKey], resolvedExecutable)) {
        throw new Error('That executable is no longer configured.');
      }

      const nicknames = { ...current[categorySettings.nicknamesKey] };
      const trimmedNickname = nickname.trim();
      if (trimmedNickname) {
        nicknames[resolvedExecutable] = trimmedNickname;
      } else {
        delete nicknames[resolvedExecutable];
      }

      const updated = await settingsStore.update({
        [categorySettings.nicknamesKey]: nicknames,
      });
      return settingsStore.toRendererSettings(brain.getConfiguration(updated));
    }
  );

  ipcMain.handle('capri-settings:select-game-paths', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Select Game Library Folders',
      properties: ['openDirectory', 'multiSelections'],
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('capri-settings:select-software-paths', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Select Software Folders',
      properties: ['openDirectory', 'multiSelections'],
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('capri-settings:select-executables', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Select Executables',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Applications', extensions: ['exe'] }],
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('capri-settings:set-game-paths', (_event, paths: unknown) =>
    saveDirectoryPaths(paths, 'gamePaths', 'game')
  );

  ipcMain.handle('capri-settings:set-software-paths', (_event, paths: unknown) =>
    saveDirectoryPaths(paths, 'softwarePaths', 'software')
  );

  ipcMain.handle('capri-settings:select-start-directory', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Select Start Folder',
      defaultPath: settingsStore.get().startDirectory || app.getPath('home'),
      properties: ['openDirectory'],
    });
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('capri-settings:set-start-directory', async (_event, directory: unknown) => {
    if (typeof directory !== 'string' || directory.length > 1024) {
      throw new Error('Invalid start folder.');
    }

    let resolved = '';
    if (directory.trim()) {
      resolved = await fs.realpath(path.resolve(directory.trim()));
      if (!(await fs.stat(resolved)).isDirectory()) {
        throw new Error(`Not a folder: ${resolved}`);
      }
    }

    await settingsStore.update({ startDirectory: resolved });
    return { startDirectory: resolved };
  });

  // --- Assistant & Voice IPC ---

  ipcMain.handle('capri:warmup', () => warmUp());

  ipcMain.handle('capri:proactive-test', async () => {
    if (!options.onProactiveTest) {
      return { ok: false, error: 'Proactive banter is not running.' };
    }
    return options.onProactiveTest();
  });

  ipcMain.handle('capri:speak', async (_event, text: unknown) => {
    if (typeof text !== 'string') {
      throw new Error('Text must be a string.');
    }
    try {
      const audio = await brain.textToSpeech(text, settingsStore.get());
      return Uint8Array.from(audio);
    } catch (error) {
      console.error('Fish Audio TTS failed:', error);
      throw error;
    }
  });

  ipcMain.handle('capri:transcribe', async (_event, audio: unknown) => {
    try {
      if (!audio || typeof audio !== 'object') {
        throw new Error('Invalid audio recording.');
      }

      const { audio: data, mimeType } = audio as {
        audio: ArrayBuffer | ArrayBufferView;
        mimeType: string;
      };
      if (!(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) {
        throw new Error('Invalid audio recording data.');
      }
      if (typeof mimeType !== 'string') {
        throw new Error('Invalid audio recording format.');
      }

      const buffer = Buffer.from(data as ArrayBuffer);
      if (buffer.length === 0) return { text: '' };
      if (buffer.length > MAX_AUDIO_BYTES) throw new Error('Recording is too large.');
      return {
        text: await brain.transcribe(buffer, settingsStore.get(), mimeType),
      };
    } catch (error) {
      console.error('Voice transcription failed:', error);
      return { text: '', error: brain.getFriendlyErrorMessage(error) };
    }
  });

  ipcMain.handle('capri:voice-sfx', async (_event, kind: unknown) => {
    if (!isVoiceSfxKind(kind)) return null;
    if (activeSpeech !== null) return null;
    return getVoiceSfxStore().getClip(kind, settingsStore.get());
  });

  ipcMain.on('capri:stop-speech', stopSpeech);
  ipcMain.on('capri:cancel', cancelActiveTurn);

  ipcMain.on('capri:confirm-response', (_event, payload: unknown) => {
    if (!payload || typeof payload !== 'object') return;
    const { id, decision } = payload as { id?: unknown; decision?: unknown };
    if (typeof id !== 'string') return;
    if (decision !== 'allow' && decision !== 'allow-session' && decision !== 'deny') return;
    confirmations.respond(id, decision);
  });

  ipcMain.handle('capri:open-external', async (_event, rawUrl: unknown) => {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
      return { ok: false, error: 'Invalid URL.' };
    }
    try {
      const parsed = new URL(rawUrl.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, error: 'Only HTTP and HTTPS links can be opened.' };
      }
      await shell.openExternal(parsed.href);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  });

  ipcMain.handle('capri:open-local-path', async (_event, rawPath: unknown) => {
    if (typeof rawPath !== 'string' || !rawPath.trim()) {
      return { ok: false, error: 'Invalid file path.' };
    }
    try {
      const failure = await shell.openPath(rawPath.trim());
      if (failure) return { ok: false, error: failure };
      return { ok: true };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  });

  ipcMain.handle('capri:new-chat', () => {
    cancelActiveTurn();
    confirmations.clearSessionAllowances();
    history = [];
    transcript.length = 0;
    const sessionId = getChatHistoryStore().startNewSession();
    windows.broadcast('capri:sync', transcript);
    return { sessionId };
  });

  ipcMain.handle('capri:list-chats', async () => {
    const store = getChatHistoryStore();
    const sessions = await store.listSessions({ reload: true });
    return {
      activeSessionId: store.getActiveSessionId(),
      sessions,
    };
  });

  ipcMain.handle('capri:open-chat', async (_event, sessionId: unknown) => {
    if (typeof sessionId !== 'string' || !sessionId.trim()) {
      throw new Error('A valid chat session ID is required.');
    }

    const store = getChatHistoryStore();
    const session = await store.getSession(sessionId, { reload: true });
    if (!session) {
      throw new Error('Chat session not found.');
    }

    stopSpeech();
    store.setActiveSessionId(session.id);

    history = session.messages.map(entry => ({
      role: entry.role,
      content: entry.text,
    }));

    transcript.length = 0;
    for (const entry of session.messages) {
      transcript.push({
        who: entry.role === 'user' ? 'you' : 'capri',
        text: entry.text,
      });
    }

    windows.broadcast('capri:sync', transcript);

    return {
      sessionId: session.id,
      title: session.title,
      transcript: [...transcript],
    };
  });

  ipcMain.handle('capri:delete-chat', async (event, sessionId: unknown) => {
    if (typeof sessionId !== 'string' || !sessionId.trim()) {
      throw new Error('A valid chat session ID is required.');
    }

    const store = getChatHistoryStore();
    const session = await store.getSession(sessionId, { reload: true });
    if (!session) {
      return {
        deleted: false,
        deletedCount: 0,
        clearedActive: false,
        activeSessionId: store.getActiveSessionId(),
      };
    }

    const confirmed = await confirmChatDelete(
      event.sender,
      'Delete this chat log?',
      `"${session.title}" (${session.messages.length} ${session.messages.length === 1 ? 'message' : 'messages'}) will be permanently removed.`
    );

    if (!confirmed) {
      return {
        deleted: false,
        deletedCount: 0,
        clearedActive: false,
        activeSessionId: store.getActiveSessionId(),
      };
    }

    const wasActive = store.getActiveSessionId() === session.id;
    const { deletedCount } = await store.deleteSession(session.id);

    if (wasActive && deletedCount > 0) {
      stopSpeech();
      history = [];
      transcript.length = 0;
      windows.broadcast('capri:sync', transcript);
    }

    return {
      deleted: deletedCount > 0,
      deletedCount,
      clearedActive: wasActive && deletedCount > 0,
      activeSessionId: store.getActiveSessionId(),
    };
  });

  ipcMain.handle('capri:clear-chats', async event => {
    const store = getChatHistoryStore();
    const sessions = await store.listSessions({ reload: true });
    if (sessions.length === 0) {
      return {
        deleted: false,
        deletedCount: 0,
        activeSessionId: store.getActiveSessionId(),
      };
    }

    const confirmed = await confirmChatDelete(
      event.sender,
      'Delete all chat logs?',
      `All ${sessions.length} saved ${sessions.length === 1 ? 'chat' : 'chats'} will be permanently removed.`
    );

    if (!confirmed) {
      return {
        deleted: false,
        deletedCount: 0,
        activeSessionId: store.getActiveSessionId(),
      };
    }

    stopSpeech();
    const { deletedCount } = await store.clearAll();
    history = [];
    transcript.length = 0;
    windows.broadcast('capri:sync', transcript);

    return {
      deleted: true,
      deletedCount,
      activeSessionId: store.getActiveSessionId(),
    };
  });

  ipcMain.handle('capri:search-chats', async (_event, query: unknown) => {
    if (typeof query !== 'string' || !query.trim()) {
      return {
        query: '',
        caseSensitive: false,
        totalMatches: 0,
        matches: [],
      };
    }

    if (query.includes('\0')) {
      throw new Error('Search query cannot contain null bytes.');
    }

    return getChatHistoryStore().search(query.trim(), { limit: 20, reload: true });
  });

  ipcMain.handle(
    'capri:ask',
    async (event, query: unknown, askOptions?: { speak?: boolean; attachScreen?: boolean }) => {
      // Barge-in: cancel any in-flight generation or speech from a previous turn
      cancelActiveTurn();
      options.onUserActivity?.();

      const textQuery = typeof query === 'string' ? query : '';
      const settings = settingsStore.get();
      const sender = event.sender;
      const turnId = ++turnCounter;
      const speak = askOptions?.speak === true && settings.speechEnabled;
      const attachScreen = askOptions?.attachScreen === true;

      const controller = new AbortController();
      activeTurnController = controller;

      transcript.push({ who: 'you', text: textQuery });
      windows.broadcast('capri:sync', transcript, sender);

      let speech: brain.TtsStreamSession | null = null;
      let speechTried = false;

      const startSpeech = () => {
        if (
          controller.signal.aborted ||
          speechTried ||
          !speak ||
          !settingsStore.get().speechEnabled
        )
          return;
        speechTried = true;

        try {
          const session = brain.textToSpeechStream(settingsStore.get(), {
            onAudio: chunk => sendTo(sender, 'capri:audio-chunk', { turnId, chunk }),
            onError: error => {
              console.error('Fish Audio stream failed:', error.message);
              sendTo(sender, 'capri:audio-error', {
                turnId,
                error: brain.getFriendlyErrorMessage(error),
              });
            },
          });

          speech = session;
          activeSpeech = session;
          sendTo(sender, 'capri:audio-start', { turnId, sampleRate: brain.TTS_SAMPLE_RATE });

          void session.done.then(() => {
            if (activeSpeech === session) activeSpeech = null;
            sendTo(sender, 'capri:audio-end', { turnId });
          });
        } catch (error) {
          console.error('Could not start speech:', (error as Error).message);
          sendTo(sender, 'capri:audio-error', {
            turnId,
            error: brain.getFriendlyErrorMessage(error),
          });
        }
      };

      let streamed = '';
      let speechPending = '';
      const flushSpeechChunk = (rawChunk: string) => {
        const speakable = brain.cleanTextForSpeech(rawChunk);
        if (speakable.trim()) {
          startSpeech();
          if (speech && activeSpeech === speech) {
            speech.push(speakable);
          }
        }
      };

      const onText = (delta: string) => {
        if (controller.signal.aborted) return;
        streamed += delta;
        windows.broadcast('capri:text-delta', { turnId, text: streamed });
        // Buffer the trailing incomplete token so split ASCII emoticons (e.g. ":" + "D") clean cleanly
        speechPending += delta;
        const splitIdx = speechPending.search(/\s[^\s]*$/);
        if (splitIdx !== -1) {
          const ready = speechPending.slice(0, splitIdx + 1);
          speechPending = speechPending.slice(splitIdx + 1);
          flushSpeechChunk(ready);
        }
      };

      let reply = '';
      let cancelled = false;
      try {
        const onToolUsage = (toolUsage: ToolUsage) =>
          windows.broadcast('capri:tool-usage', toolUsage);
        const onVisionCapture = (attachment: VisionAttachment) =>
          windows.broadcast('capri:screen-capture', { label: attachment.label });
        let initialVision: VisionAttachment | undefined;
        if (attachScreen) {
          try {
            initialVision = await captureDesktopSnapshot({ target: 'screen' });
          } catch (captureError) {
            console.error('[capri:vision] screen capture failed:', captureError);
          }
        }
        const result = await askBrain(
          textQuery,
          settings,
          onToolUsage,
          onText,
          controller.signal,
          initialVision,
          onVisionCapture
        );
        cancelled = result.cancelled === true || controller.signal.aborted;
        reply = result.text ?? '';
      } catch (error) {
        if (brain.isAbortError(error) || controller.signal.aborted) {
          cancelled = true;
        } else {
          console.error('Assistant request failed:', error);
          reply = brain.getFriendlyErrorMessage(error);
        }
      } finally {
        if (activeTurnController === controller) {
          activeTurnController = null;
        }
      }

      if (cancelled) {
        stopSpeech();
        const partial = streamed.trim();
        if (partial) {
          transcript.push({ who: 'capri', text: partial });
        }
        windows.broadcast('capri:sync', transcript, sender);
        return { text: partial, turnId, cancelled: true };
      }

      if (speechPending) {
        flushSpeechChunk(speechPending);
        speechPending = '';
      }

      if (speech && activeSpeech === speech) {
        (speech as brain.TtsStreamSession).end();
      }

      transcript.push({ who: 'capri', text: reply });
      windows.broadcast('capri:sync', transcript, sender);
      return { text: reply, turnId };
    }
  );

  // --- Window IPC ---

  ipcMain.on('win:state', (event, state: unknown) => {
    if (typeof state === 'string') {
      windows.broadcast('capri:state', state, event.sender);
    }
  });
  ipcMain.on('win:overdrive', event => {
    windows.broadcast('capri:overdrive', undefined, event.sender);
  });
  ipcMain.on('win:interaction', (_event, kind: unknown) => {
    if (isInteractionKind(kind)) {
      void getInteractionMemoryStore().record(kind);
    }
  });
  ipcMain.on('win:full', () => windows.showFull());
  ipcMain.on('win:portrait', () => windows.showPortrait());
  ipcMain.on('win:settings-open', () => windows.openSettingsFromPortrait());
  ipcMain.on('win:settings-ready', () => windows.onSettingsReady());
  ipcMain.on('win:settings-close', () => windows.closeSettings());
  ipcMain.on('win:chat-toggle', () => windows.toggleChat(transcript));
  ipcMain.on('win:chat-close', () => windows.closeChat());
  ipcMain.on('win:drag-start', () => windows.dragStart());
  ipcMain.on('win:drag-move', () => windows.dragMove());
  ipcMain.on('win:drag-end', () => windows.dragEnd());
  ipcMain.on('win:menu', () => windows.showContextMenu());
  ipcMain.on('win:ignore-mouse', (_event, ignore: unknown) =>
    windows.setIgnoreMouse(ignore === true)
  );

  async function deliverProactiveMessage(payload: {
    text: string;
    trigger: ProactiveTrigger;
    source: 'llm' | 'local';
  }): Promise<void> {
    const clean = payload.text.trim();
    if (!clean) return;
    if (activeTurnController !== null || confirmations.hasPending()) return;

    const turnId = ++turnCounter;
    history.push({ role: 'assistant', content: clean });
    transcript.push({ who: 'capri', text: clean });

    try {
      await getChatHistoryStore().append('assistant', clean);
    } catch (error) {
      console.error('[capri:proactive] failed to persist proactive message:', error);
    }

    windows.broadcast('capri:sync', transcript);

    const event: ProactiveEvent = {
      turnId,
      text: clean,
      trigger: payload.trigger,
      source: payload.source,
      showBubble: !windows.isChatOpen(),
    };
    windows.broadcast('capri:proactive', event);

    const currentSettings = settingsStore.get();
    const audioTarget = windows.getPrimaryAudioTarget();
    const speakable = brain.cleanTextForSpeech(clean);

    if (currentSettings.speechEnabled && audioTarget && speakable.trim()) {
      stopSpeech();
      try {
        const session = brain.textToSpeechStream(currentSettings, {
          onAudio: chunk => sendTo(audioTarget, 'capri:audio-chunk', { turnId, chunk }),
          onError: error => {
            console.error('Proactive Fish Audio stream failed:', error.message);
            sendTo(audioTarget, 'capri:audio-error', {
              turnId,
              error: brain.getFriendlyErrorMessage(error),
            });
          },
        });
        activeSpeech = session;
        sendTo(audioTarget, 'capri:audio-start', { turnId, sampleRate: brain.TTS_SAMPLE_RATE });
        session.push(speakable);
        session.end();
        void session.done.then(() => {
          if (activeSpeech === session) activeSpeech = null;
          sendTo(audioTarget, 'capri:audio-end', { turnId });
        });
      } catch (error) {
        console.error('Could not start proactive speech:', (error as Error).message);
      }
    }
  }

  async function deliverScheduledAlert(payload: ScheduleAlertPayload): Promise<void> {
    const clean = payload.spokenText.trim() || payload.body.trim();
    if (!clean) return;

    const turnId = ++turnCounter;
    history.push({ role: 'assistant', content: clean });
    transcript.push({ who: 'capri', text: clean });

    try {
      await getChatHistoryStore().append('assistant', clean);
    } catch (error) {
      console.error('[capri:scheduler] failed to persist scheduled alert:', error);
    }

    windows.broadcast('capri:sync', transcript);

    const event: ProactiveEvent = {
      turnId,
      text: clean,
      trigger: 'random_banter',
      source: 'local',
      showBubble: true,
    };
    windows.broadcast('capri:proactive', event);

    const currentSettings = settingsStore.get();
    const audioTarget = windows.getPrimaryAudioTarget();
    const speakable = brain.cleanTextForSpeech(clean);

    if (
      currentSettings.speechEnabled &&
      audioTarget &&
      speakable.trim() &&
      activeTurnController === null
    ) {
      stopSpeech();
      try {
        const session = brain.textToSpeechStream(currentSettings, {
          onAudio: chunk => sendTo(audioTarget, 'capri:audio-chunk', { turnId, chunk }),
          onError: error => {
            console.error('Scheduled alert Fish Audio stream failed:', error.message);
          },
        });
        activeSpeech = session;
        sendTo(audioTarget, 'capri:audio-start', { turnId, sampleRate: brain.TTS_SAMPLE_RATE });
        session.push(speakable);
        session.end();
        void session.done.then(() => {
          if (activeSpeech === session) activeSpeech = null;
          sendTo(audioTarget, 'capri:audio-end', { turnId });
        });
      } catch (error) {
        console.error('Could not start scheduled alert speech:', (error as Error).message);
      }
    }
  }

  return {
    getTranscript: () => [...transcript],
    getHistory: () => [...history],
    isBusyOrConfirming: () => activeTurnController !== null || confirmations.hasPending(),
    deliverProactiveMessage,
    deliverScheduledAlert,
  };
}
