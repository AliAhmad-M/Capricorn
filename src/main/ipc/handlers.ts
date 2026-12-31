import * as fs from 'fs/promises';
import * as path from 'path';

import { app, BrowserWindow, dialog, ipcMain } from 'electron';

import {
  MAX_API_KEY_LENGTH,
  MAX_AUDIO_BYTES,
  MAX_NICKNAME_LENGTH,
  MAX_USER_NAME_LENGTH,
  WARMUP_TIMEOUT_MS,
} from '../../shared/constants';
import type {
  AppSettings,
  ConversationMessage,
  ToolUsage,
  TranscriptEntry,
} from '../../shared/types';
import * as brain from '../brain';
import { getChatHistoryStore } from '../history/store';
import { buildSecretStatus } from '../settings/secrets';
import {
  getSettingsStore,
  isConfiguredExecutable,
  isValidTimeZone,
  normalizeUserName,
  validateModelList,
} from '../settings/store';
import type { WindowManager } from '../windows/windowManager';

function sendTo(webContents: Electron.WebContents | null, channel: string, payload: unknown): void {
  if (webContents && !webContents.isDestroyed()) {
    webContents.send(channel, payload);
  }
}

export function registerIpcHandlers(windows: WindowManager): void {
  const settingsStore = getSettingsStore();

  let history: ConversationMessage[] = [];
  const transcript: TranscriptEntry[] = [];
  let warmupPromise: Promise<boolean> | null = null;
  let turnCounter = 0;
  let activeSpeech: brain.TtsStreamSession | null = null;

  function stopSpeech(): void {
    activeSpeech?.cancel();
    activeSpeech = null;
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
    onText: (delta: string) => void
  ): Promise<Awaited<ReturnType<typeof brain.ask>>> {
    const result = await brain.ask(text, [...history], settings, onToolUsage, onText);
    if (Array.isArray(result.messages)) history = result.messages;
    return result;
  }

  async function askBrain(
    text: string,
    settings: AppSettings,
    onToolUsage: (toolUsage: ToolUsage) => void,
    onText: (delta: string) => void
  ): Promise<Awaited<ReturnType<typeof brain.ask>>> {
    try {
      return await runBrain(text, settings, onToolUsage, onText);
    } catch (error) {
      if (!/No user query/i.test((error as Error).message)) throw error;
      history = [];
      return await runBrain(text, settings, onToolUsage, onText);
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

  ipcMain.handle('settings:get', () =>
    settingsStore.toRendererSettings(brain.getConfiguration(settingsStore.get()))
  );

  ipcMain.handle('settings:set-speech-enabled', async (_event, enabled: unknown) => {
    if (typeof enabled !== 'boolean') {
      throw new Error('Speech must be turned on or off.');
    }

    await settingsStore.update({ speechEnabled: enabled });
    if (!enabled) stopSpeech();
    windows.broadcast('capri:speech-enabled', enabled);
    return { speechEnabled: enabled };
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

  ipcMain.on('capri:stop-speech', stopSpeech);

  ipcMain.handle('capri:new-chat', () => {
    stopSpeech();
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

  ipcMain.handle('capri:ask', async (event, query: unknown, options?: { speak?: boolean }) => {
    const textQuery = typeof query === 'string' ? query : '';
    const settings = settingsStore.get();
    const sender = event.sender;
    const turnId = ++turnCounter;
    const speak = options?.speak === true && settings.speechEnabled;

    transcript.push({ who: 'you', text: textQuery });
    windows.broadcast('capri:sync', transcript, sender);

    stopSpeech();

    let speech: brain.TtsStreamSession | null = null;
    let speechTried = false;

    const startSpeech = () => {
      if (speechTried || !speak || !settingsStore.get().speechEnabled) return;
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
    const onText = (delta: string) => {
      streamed += delta;
      windows.broadcast('capri:text-delta', { turnId, text: streamed });
      startSpeech();
      if (speech && activeSpeech === speech) {
        speech.push(delta);
      }
    };

    let reply = '';
    try {
      const onToolUsage = (toolUsage: ToolUsage) =>
        windows.broadcast('capri:tool-usage', toolUsage);
      reply = (await askBrain(textQuery, settings, onToolUsage, onText)).text ?? '';
    } catch (error) {
      console.error('Assistant request failed:', error);
      reply = brain.getFriendlyErrorMessage(error);
    }

    if (speech && activeSpeech === speech) {
      (speech as brain.TtsStreamSession).end();
    }

    transcript.push({ who: 'capri', text: reply });
    windows.broadcast('capri:sync', transcript, sender);
    return { text: reply, turnId };
  });

  // --- Window IPC ---

  ipcMain.on('win:state', (event, state: unknown) => {
    if (typeof state === 'string') {
      windows.broadcast('capri:state', state, event.sender);
    }
  });
  ipcMain.on('win:full', () => windows.showFull());
  ipcMain.on('win:portrait', () => windows.showPortrait());
  ipcMain.on('win:settings-open', () => windows.openSettingsFromPortrait());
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
}
