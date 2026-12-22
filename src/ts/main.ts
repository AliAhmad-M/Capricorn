import * as dotenv from 'dotenv';
import * as path from 'path';
import * as fs from 'fs/promises';
import { pathToFileURL } from 'url';

dotenv.config({ path: path.join(__dirname, '../../.env') });

import {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  screen,
  Menu,
  globalShortcut,
  session,
} from 'electron';

import * as brain from './brain';
import { getChatHistoryStore } from './history';
import type {
  AppSettings,
  TranscriptEntry,
  ToolUsage,
  BrainConfiguration,
  ToolCall,
} from './types';

app.setAppUserModelId('com.ali.capricorn');

const PORTRAIT_SIZE = { width: 200, height: 200 };
const BUBBLE_ROOM = 110;
const PORTRAIT_WINDOW = {
  width: PORTRAIT_SIZE.width,
  height: PORTRAIT_SIZE.height + BUBBLE_ROOM,
};
const CHAT_SIZE = { width: 400, height: 500 };
const CHAT_GAP = 12;
const TOGGLE_KEY = 'CommandOrControl+Alt+C';
const WARMUP_TIMEOUT_MS = 120000;

const page = path.join(__dirname, '../html/index.html');
const appIcon = path.join(__dirname, '../../app-icon.ico');
const webPreferences = {
  preload: path.join(__dirname, 'preload.js'),
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: false,
  backgroundThrottling: false,
};

let fullWin: BrowserWindow | null = null;
let portraitWin: BrowserWindow | null = null;
let chatWin: BrowserWindow | null = null;
let settingsOpenedFromPortrait = false;

let history: Array<{ role: string; content?: string; tool_calls?: ToolCall[] }> = [];
const transcript: TranscriptEntry[] = [];

let appSettings: AppSettings = {
  timeZone: 'Asia/Karachi',
  gamePaths: [],
  softwarePaths: [],
  gameExecutableNicknames: {},
  softwareExecutableNicknames: {},
  userName: '',
  startDirectory: '',
  requireStart: false,
  startInMini: false,
  groqApiKey: '',
  groqTextModel: '',
  groqTextModels: [],
  groqVoiceModel: '',
  groqVoiceModels: [],
  braveApiKey: '',
  fishApiKey: '',
  fishVoiceId: '',
  fishTtsModels: [],
  speechEnabled: true,
};

// Deduplicate and cap model lists to 3 entries
function normalizeModelList(models: unknown): string[] {
  const entries = Array.isArray(models)
    ? models
    : typeof models === 'string'
      ? models.split(/[\r\n,]+/)
      : [];

  return [
    ...new Set(
      entries
        .filter((model): model is string => typeof model === 'string')
        .map(model => model.trim())
        .filter(Boolean)
    ),
  ].slice(0, 3);
}

function normalizeGroqSettings(settings: Record<string, unknown>): Partial<AppSettings> {
  return {
    groqApiKey: typeof settings['groqApiKey'] === 'string' ? settings['groqApiKey'].trim() : '',

    groqTextModels: normalizeModelList(
      settings['groqTextModels'] ?? settings['groqTextModel'] ?? settings['groqModel']
    ),

    groqVoiceModels: normalizeModelList(settings['groqVoiceModels'] ?? settings['groqVoiceModel']),
  };
}

function normalizeUserName(userName: unknown): string {
  return typeof userName === 'string' ? userName.trim().slice(0, 60) : '';
}

function normalizeExecutableNicknames(nicknames: unknown): Record<string, string> {
  if (!nicknames || typeof nicknames !== 'object' || Array.isArray(nicknames)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(nicknames as Record<string, unknown>)
      .filter(([executablePath, nickname]) => {
        return (
          typeof executablePath === 'string' && typeof nickname === 'string' && nickname.trim()
        );
      })
      .map(([executablePath, nickname]) => [
        executablePath,
        (nickname as string).trim().slice(0, 60),
      ])
  );
}

// Verify whether an executable matches a configured file or sits inside a configured folder
function isConfiguredExecutable(configuredPaths: string[], executablePath: string): boolean {
  const lowerExe = path.resolve(executablePath).toLowerCase();

  return configuredPaths.some(configuredPath => {
    const lowerCfg = path.resolve(configuredPath).toLowerCase();
    return lowerExe === lowerCfg || lowerExe.startsWith(lowerCfg + path.sep);
  });
}

// Build a consistent settings payload for the renderer UI
function buildRendererSettings(settings: AppSettings) {
  const { groqApiKey, braveApiKey, fishApiKey, ...safeSettings } = settings;

  return {
    ...safeSettings,
    defaultStartDirectory: app.getPath('home'),
    ...brain.getConfiguration(settings),
    braveApiKey,
    fishApiKey,
  };
}

function isValidTimeZone(timeZone: unknown): boolean {
  if (typeof timeZone !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

function settingsFile(): string {
  return app.isPackaged
    ? path.join(app.getPath('userData'), 'settings.json')
    : path.join(__dirname, '../../settings.json');
}

function legacySettingsFile(): string {
  return app.isPackaged
    ? path.join(__dirname, '../../settings.json')
    : path.join(app.getPath('userData'), 'settings.json');
}

async function writeSettings(settings: AppSettings): Promise<void> {
  const file = settingsFile();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temporaryFile = `${file}.${process.pid}.tmp`;
  await fs.writeFile(temporaryFile, `${JSON.stringify(settings, null, 2)}\n`);
  await fs.rename(temporaryFile, file);
}

async function readJsonIfExists(file: string): Promise<Record<string, unknown> | null> {
  try {
    const content = await fs.readFile(file, 'utf8');
    return JSON.parse(content) as Record<string, unknown>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function loadSettings(): Promise<void> {
  let saved = await readJsonIfExists(settingsFile());
  let migrated = false;

  if (!saved) {
    saved = await readJsonIfExists(legacySettingsFile());
    migrated = Boolean(saved);
  }

  if (!saved) return;

  const timeZone = isValidTimeZone(saved['timeZone'])
    ? (saved['timeZone'] as string)
    : appSettings.timeZone;

  appSettings = {
    ...appSettings,
    ...saved,
    timeZone,

    gamePaths: Array.isArray(saved['gamePaths'])
      ? saved['gamePaths'].filter((folder): folder is string => typeof folder === 'string')
      : [],

    softwarePaths: Array.isArray(saved['softwarePaths'])
      ? saved['softwarePaths'].filter((folder): folder is string => typeof folder === 'string')
      : [],

    gameExecutableNicknames: normalizeExecutableNicknames(saved['gameExecutableNicknames']),

    softwareExecutableNicknames: normalizeExecutableNicknames(saved['softwareExecutableNicknames']),

    userName: normalizeUserName(saved['userName']),

    startDirectory:
      typeof saved['startDirectory'] === 'string' ? saved['startDirectory'].trim() : '',

    requireStart: saved['requireStart'] === true,
    startInMini: saved['startInMini'] === true,

    speechEnabled: saved['speechEnabled'] !== false,

    braveApiKey: typeof saved['braveApiKey'] === 'string' ? saved['braveApiKey'].trim() : '',

    fishApiKey: typeof saved['fishApiKey'] === 'string' ? saved['fishApiKey'].trim() : '',

    fishVoiceId: typeof saved['fishVoiceId'] === 'string' ? saved['fishVoiceId'].trim() : '',

    fishTtsModels: normalizeModelList(saved['fishTtsModels']),

    ...normalizeGroqSettings(saved),
  };
  delete appSettings.groqModel;
  delete appSettings.groqTextModel;
  delete appSettings.groqVoiceModel;

  if (migrated) await writeSettings(appSettings);
}

function createFullWindow(show = true): void {
  fullWin = new BrowserWindow({
    width: 1040,
    height: 700,
    minWidth: 720,
    minHeight: 560,
    show,
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    title: 'Capricorn',
    icon: appIcon,
    webPreferences,
  });
  fullWin.loadFile(page, { query: { view: 'full' } });
  fullWin.on('closed', () => app.quit());
}

function createOverlay(
  view: string,
  size: { width: number; height: number },
  position: { x?: number; y?: number } = {}
): BrowserWindow {
  const win = new BrowserWindow({
    ...size,
    ...position,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    title: 'Capricorn',
    icon: appIcon,
    webPreferences,
  });
  win.loadFile(page, { query: { view } });
  return win;
}

function broadcast(channel: string, payload: unknown, except?: Electron.WebContents | null): void {
  for (const win of [fullWin, portraitWin, chatWin]) {
    if (win && !win.isDestroyed() && win.webContents !== except) {
      win.webContents.send(channel, payload);
    }
  }
}

function placeChat(portrait: { x: number; y: number; width: number; height: number }): {
  x: number;
  y: number;
} {
  const area = screen.getDisplayMatching(portrait).workArea;
  const { width: cw, height: ch } = CHAT_SIZE;

  const space: Record<'right' | 'left' | 'below' | 'above', number> = {
    right: area.x + area.width - (portrait.x + portrait.width),
    left: portrait.x - area.x,
    below: area.y + area.height - (portrait.y + portrait.height),
    above: portrait.y - area.y,
  };

  const need: Record<'right' | 'left' | 'below' | 'above', number> = {
    right: cw + CHAT_GAP,
    left: cw + CHAT_GAP,
    below: ch + CHAT_GAP,
    above: ch + CHAT_GAP,
  };

  const order = ['right', 'left', 'below', 'above'] as const;
  const side =
    order.find(s => space[s] >= need[s]) ??
    order.reduce((best, s) => (space[s] / need[s] > space[best] / need[best] ? s : best));

  const centerX = portrait.x + portrait.width / 2 - cw / 2;

  const roomDown = area.y + area.height - portrait.y;
  const roomUp = portrait.y + portrait.height - area.y;
  const sideY =
    roomDown >= ch
      ? portrait.y
      : roomUp >= ch
        ? portrait.y + portrait.height - ch
        : roomDown >= roomUp
          ? portrait.y
          : portrait.y + portrait.height - ch;

  let x: number;
  let y: number;
  if (side === 'right') {
    x = portrait.x + portrait.width + CHAT_GAP;
    y = sideY;
  } else if (side === 'left') {
    x = portrait.x - CHAT_GAP - cw;
    y = sideY;
  } else if (side === 'below') {
    x = centerX;
    y = portrait.y + portrait.height + CHAT_GAP;
  } else {
    x = centerX;
    y = portrait.y - CHAT_GAP - ch;
  }

  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max));
  return {
    x: Math.round(clamp(x, area.x, area.x + area.width - cw)),
    y: Math.round(clamp(y, area.y, area.y + area.height - ch)),
  };
}

function portraitRect(): { x: number; y: number; width: number; height: number } {
  const b = portraitWin!.getBounds();
  return { x: b.x, y: b.y + BUBBLE_ROOM, width: b.width, height: b.height - BUBBLE_ROOM };
}

function openChat(): void {
  if (!portraitWin || !chatWin || !portraitWin.isVisible()) return;
  const { x, y } = placeChat(portraitRect());
  chatWin.setBounds({ x, y, ...CHAT_SIZE });
  chatWin.webContents.send('capri:sync', transcript);
  chatWin.show();
  chatWin.focus();
  chatWin.webContents.send('capri:focus');
}

function closeChat(): void {
  if (chatWin && !chatWin.isDestroyed()) chatWin.hide();
}

function showFull(): void {
  if (!fullWin || fullWin.isDestroyed()) return;
  closeChat();
  if (portraitWin && !portraitWin.isDestroyed()) portraitWin.hide();
  if (fullWin.isMinimized()) fullWin.restore();
  fullWin.show();
  fullWin.focus();
}

function showPortrait(): void {
  if (!portraitWin || portraitWin.isDestroyed()) return;
  closeChat();
  if (fullWin && !fullWin.isDestroyed()) fullWin.hide();
  portraitWin.show();
}

function toggleView(): void {
  if (!fullWin || fullWin.isDestroyed()) return;
  if (fullWin.isVisible() && !fullWin.isMinimized()) showPortrait();
  else showFull();
}

function openSettingsFromPortrait(): void {
  if (!fullWin || fullWin.isDestroyed()) return;
  settingsOpenedFromPortrait = true;
  closeChat();
  if (fullWin.isMinimized()) fullWin.restore();
  fullWin.show();
  fullWin.focus();
  fullWin.webContents.send('capri:settings-open');
}

function closeSettings(): void {
  if (fullWin && !fullWin.isDestroyed()) {
    fullWin.webContents.send('capri:settings-close');
  }
  if (settingsOpenedFromPortrait) showPortrait();
  settingsOpenedFromPortrait = false;
}

let warmupPromise: Promise<boolean> | null = null;
function warmUp(): Promise<boolean> {
  if (!warmupPromise) {
    let timer: NodeJS.Timeout;
    const timeout = new Promise<boolean>(resolve => {
      timer = setTimeout(() => {
        console.error('warmup timed out');
        resolve(false);
      }, WARMUP_TIMEOUT_MS);
      timer.unref();
    });

    const run = Promise.resolve()
      .then(() => brain.warmup({ ...appSettings }))
      .then(() => true)
      .catch((error: Error) => {
        console.error('warmup failed:', error.message);
        return false;
      })
      .finally(() => clearTimeout(timer));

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

ipcMain.handle('capri:warmup', () => warmUp());

ipcMain.handle('settings:get', () => buildRendererSettings(appSettings));

ipcMain.handle(
  'settings:set-speech-enabled',
  async (_event: Electron.IpcMainInvokeEvent, enabled: boolean) => {
    if (typeof enabled !== 'boolean') {
      throw new Error('Speech must be turned on or off.');
    }

    const updatedSettings = { ...appSettings, speechEnabled: enabled };
    await writeSettings(updatedSettings);
    appSettings = updatedSettings;

    if (!enabled) stopSpeech();
    broadcast('capri:speech-enabled', enabled);

    return { speechEnabled: enabled };
  }
);

async function saveGroqSetting(
  setting: keyof AppSettings,
  value: unknown
): Promise<BrainConfiguration> {
  const updatedSettings = { ...appSettings, [setting]: value };
  await writeSettings(updatedSettings);
  appSettings = updatedSettings;
  warmupPromise = null;
  return brain.getConfiguration(appSettings);
}

function validateGroqModelList(models: unknown, label: string): string[] {
  if (!Array.isArray(models) || models.length > 3) {
    throw new Error(`Enter up to 3 ${label} models.`);
  }

  if (models.some(model => typeof model !== 'string' || model.length > 200)) {
    throw new Error(`${label} model IDs must be 200 characters or fewer.`);
  }

  return normalizeModelList(models);
}

ipcMain.handle(
  'settings:set-groq-api-key',
  async (_event: Electron.IpcMainInvokeEvent, apiKey: string) => {
    if (typeof apiKey !== 'string' || apiKey.length > 512) {
      throw new Error('Groq API key must be 512 characters or fewer.');
    }

    return saveGroqSetting('groqApiKey', apiKey.trim());
  }
);

ipcMain.handle(
  'settings:set-brave-api-key',
  async (_event: Electron.IpcMainInvokeEvent, apiKey: string) => {
    if (typeof apiKey !== 'string' || apiKey.length > 512) {
      throw new Error('Brave API key must be 512 characters or fewer.');
    }

    const updatedSettings = { ...appSettings, braveApiKey: apiKey.trim() };
    await writeSettings(updatedSettings);
    appSettings = updatedSettings;
    return { hasBraveApiKey: Boolean(appSettings.braveApiKey) };
  }
);

ipcMain.handle(
  'settings:set-groq-text-models',
  async (_event: Electron.IpcMainInvokeEvent, models: unknown) => {
    return saveGroqSetting('groqTextModels', validateGroqModelList(models, 'text'));
  }
);

ipcMain.handle(
  'settings:set-groq-voice-models',
  async (_event: Electron.IpcMainInvokeEvent, models: unknown) => {
    return saveGroqSetting('groqVoiceModels', validateGroqModelList(models, 'voice'));
  }
);

ipcMain.handle(
  'settings:set-fish-api-key',
  async (_event: Electron.IpcMainInvokeEvent, apiKey: string) => {
    if (typeof apiKey !== 'string' || apiKey.length > 512) {
      throw new Error('Fish Audio API key must be 512 characters or fewer.');
    }

    const updatedSettings = {
      ...appSettings,
      fishApiKey: apiKey.trim(),
    };

    await writeSettings(updatedSettings);
    appSettings = updatedSettings;

    return {
      hasFishApiKey: Boolean(appSettings.fishApiKey),
    };
  }
);

ipcMain.handle(
  'settings:set-fish-tts-models',
  async (_event: Electron.IpcMainInvokeEvent, models: unknown) => {
    const updatedSettings = {
      ...appSettings,
      fishTtsModels: validateGroqModelList(models, 'TTS'),
    };

    await writeSettings(updatedSettings);
    appSettings = updatedSettings;

    return { fishTtsModels: brain.getConfiguration(appSettings).fishTtsModels };
  }
);

ipcMain.handle(
  'settings:set-fish-voice-id',
  async (_event: Electron.IpcMainInvokeEvent, voiceId: string) => {
    if (typeof voiceId !== 'string' || voiceId.length > 256) {
      throw new Error('Fish Audio voice ID must be 256 characters or fewer.');
    }

    const updatedSettings = {
      ...appSettings,
      fishVoiceId: voiceId.trim(),
    };

    await writeSettings(updatedSettings);
    appSettings = updatedSettings;

    return {
      fishVoiceId: appSettings.fishVoiceId,
    };
  }
);

ipcMain.handle(
  'settings:set-time-zone',
  async (_event: Electron.IpcMainInvokeEvent, timeZone: string) => {
    if (!isValidTimeZone(timeZone)) {
      throw new Error('Choose a valid IANA time zone.');
    }

    const updatedSettings = { ...appSettings, timeZone };
    await writeSettings(updatedSettings);
    appSettings = updatedSettings;
    return buildRendererSettings(appSettings);
  }
);

ipcMain.handle(
  'settings:set-user-name',
  async (_event: Electron.IpcMainInvokeEvent, userName: string) => {
    if (typeof userName !== 'string' || userName.length > 60) {
      throw new Error('Name must be 60 characters or fewer.');
    }

    const updatedSettings = {
      ...appSettings,
      userName: normalizeUserName(userName),
    };
    await writeSettings(updatedSettings);
    appSettings = updatedSettings;
    return buildRendererSettings(appSettings);
  }
);

ipcMain.handle(
  'settings:set-require-start',
  async (_event: Electron.IpcMainInvokeEvent, requireStart: boolean) => {
    if (typeof requireStart !== 'boolean') {
      throw new Error('Require start must be enabled or disabled.');
    }

    const updatedSettings = { ...appSettings, requireStart };
    await writeSettings(updatedSettings);
    appSettings = updatedSettings;
    return { requireStart };
  }
);

ipcMain.handle(
  'settings:set-start-in-mini',
  async (_event: Electron.IpcMainInvokeEvent, startInMini: boolean) => {
    if (typeof startInMini !== 'boolean') {
      throw new Error('Start in mini view must be enabled or disabled.');
    }

    const updatedSettings = { ...appSettings, startInMini };
    await writeSettings(updatedSettings);
    appSettings = updatedSettings;
    return { startInMini };
  }
);

ipcMain.handle(
  'settings:set-executable-nickname',
  async (
    _event: Electron.IpcMainInvokeEvent,
    category: 'game' | 'software',
    executablePath: string,
    nickname: string
  ) => {
    const categorySettings = (
      {
        game: {
          pathsKey: 'gamePaths',
          nicknamesKey: 'gameExecutableNicknames',
        },
        software: {
          pathsKey: 'softwarePaths',
          nicknamesKey: 'softwareExecutableNicknames',
        },
      } as const
    )[category];

    if (!categorySettings) {
      throw new Error('Choose games or software for the executable nickname.');
    }
    if (
      typeof executablePath !== 'string' ||
      path.extname(executablePath).toLowerCase() !== '.exe'
    ) {
      throw new Error('Choose a configured executable.');
    }
    if (typeof nickname !== 'string' || nickname.length > 60) {
      throw new Error('Nickname must be 60 characters or fewer.');
    }

    const resolvedExecutable = await fs.realpath(executablePath);
    const executableStats = await fs.stat(resolvedExecutable);
    if (!executableStats.isFile()) {
      throw new Error('Choose a configured executable file.');
    }

    if (!isConfiguredExecutable(appSettings[categorySettings.pathsKey], resolvedExecutable)) {
      throw new Error('That executable is no longer configured.');
    }

    const nicknames = {
      ...appSettings[categorySettings.nicknamesKey],
    };
    const trimmedNickname = nickname.trim();
    if (trimmedNickname) {
      nicknames[resolvedExecutable] = trimmedNickname;
    } else {
      delete nicknames[resolvedExecutable];
    }

    const updatedSettings = {
      ...appSettings,
      [categorySettings.nicknamesKey]: nicknames,
    };
    await writeSettings(updatedSettings);
    appSettings = updatedSettings;
    return buildRendererSettings(appSettings);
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

  const updatedSettings = { ...appSettings, [settingKey]: uniquePaths };
  const nicknamesKey =
    settingKey === 'gamePaths' ? 'gameExecutableNicknames' : 'softwareExecutableNicknames';
  updatedSettings[nicknamesKey] = Object.fromEntries(
    Object.entries(appSettings[nicknamesKey]).filter(([executablePath]) =>
      isConfiguredExecutable(uniquePaths, executablePath)
    )
  );
  await writeSettings(updatedSettings);
  appSettings = updatedSettings;
  return [...appSettings[settingKey]];
}

ipcMain.handle(
  'capri-settings:set-game-paths',
  (_event: Electron.IpcMainInvokeEvent, paths: unknown) =>
    saveDirectoryPaths(paths, 'gamePaths', 'game')
);
ipcMain.handle(
  'capri-settings:set-software-paths',
  (_event: Electron.IpcMainInvokeEvent, paths: unknown) =>
    saveDirectoryPaths(paths, 'softwarePaths', 'software')
);

ipcMain.handle('capri-settings:select-start-directory', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Select Start Folder',
    defaultPath: appSettings.startDirectory || app.getPath('home'),
    properties: ['openDirectory'],
  });

  return result.canceled ? [] : result.filePaths;
});

ipcMain.handle(
  'capri-settings:set-start-directory',
  async (_event: Electron.IpcMainInvokeEvent, directory: string) => {
    if (typeof directory !== 'string' || directory.length > 1024) {
      throw new Error('Invalid start folder.');
    }

    let resolved = '';
    if (directory.trim()) {
      resolved = await fs.realpath(path.resolve(directory.trim()));
      if (!(await fs.stat(resolved)).isDirectory()) {
        throw new Error('Not a folder: ' + resolved);
      }
    }

    const updatedSettings = { ...appSettings, startDirectory: resolved };
    await writeSettings(updatedSettings);
    appSettings = updatedSettings;
    return { startDirectory: resolved };
  }
);

ipcMain.handle('capri:speak', async (_event: Electron.IpcMainInvokeEvent, text: string) => {
  try {
    const audio = await brain.textToSpeech(text, { ...appSettings });

    return Uint8Array.from(audio);
  } catch (error) {
    console.error('Fish Audio TTS failed:', error);
    throw error;
  }
});

const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
ipcMain.handle('capri:transcribe', async (_event: Electron.IpcMainInvokeEvent, audio: unknown) => {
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
      text: await brain.transcribe(buffer, { ...appSettings }, mimeType),
    };
  } catch (error) {
    console.error('Voice transcription failed:', error);
    return { text: '', error: brain.getFriendlyErrorMessage(error) };
  }
});

let turnCounter = 0;
let activeSpeech: {
  cancel: () => void;
  push: (text: string) => void;
  end: () => void;
  done: Promise<void>;
} | null = null;
function sendTo(webContents: Electron.WebContents | null, channel: string, payload: unknown): void {
  if (webContents && !webContents.isDestroyed()) webContents.send(channel, payload);
}

function stopSpeech(): void {
  activeSpeech?.cancel();
  activeSpeech = null;
}
ipcMain.on('capri:stop-speech', stopSpeech);

ipcMain.handle('capri:new-chat', () => {
  stopSpeech();
  history = [];
  transcript.length = 0;
  const sessionId = getChatHistoryStore().startNewSession();
  broadcast('capri:sync', transcript);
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

ipcMain.handle('capri:open-chat', async (_event: Electron.IpcMainInvokeEvent, sessionId: string) => {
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

  broadcast('capri:sync', transcript);

  return {
    sessionId: session.id,
    title: session.title,
    transcript: [...transcript],
  };
});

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

ipcMain.handle(
  'capri:delete-chat',
  async (event: Electron.IpcMainInvokeEvent, sessionId: string) => {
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
      broadcast('capri:sync', transcript);
    }

    return {
      deleted: deletedCount > 0,
      deletedCount,
      clearedActive: wasActive && deletedCount > 0,
      activeSessionId: store.getActiveSessionId(),
    };
  }
);

ipcMain.handle('capri:clear-chats', async (event: Electron.IpcMainInvokeEvent) => {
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
  broadcast('capri:sync', transcript);

  return {
    deleted: true,
    deletedCount,
    activeSessionId: store.getActiveSessionId(),
  };
});

ipcMain.handle('capri:search-chats', async (_event: Electron.IpcMainInvokeEvent, query: string) => {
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
  async (event: Electron.IpcMainInvokeEvent, query: string, options?: { speak?: boolean }) => {
    await warmUp();

    const sender = event.sender;
    const turnId = ++turnCounter;
    const speak = options?.speak === true && appSettings.speechEnabled;

    transcript.push({ who: 'you', text: String(query) });
    broadcast('capri:sync', transcript, sender);

    stopSpeech();

    let speech: {
      cancel: () => void;
      push: (text: string) => void;
      end: () => void;
      done: Promise<void>;
    } | null = null;
    let speechTried = false;

    const startSpeech = () => {
      if (speechTried || !speak || !appSettings.speechEnabled) return;
      speechTried = true;

      try {
        const session = brain.textToSpeechStream(
          { ...appSettings },
          {
            onAudio: (chunk: Uint8Array) => sendTo(sender, 'capri:audio-chunk', { turnId, chunk }),
            onError: (error: Error) => {
              console.error('Fish Audio stream failed:', error.message);
              sendTo(sender, 'capri:audio-error', {
                turnId,
                error: brain.getFriendlyErrorMessage(error),
              });
            },
          }
        );

        speech = session;
        activeSpeech = session;
        sendTo(sender, 'capri:audio-start', { turnId, sampleRate: brain.TTS_SAMPLE_RATE });

        session.done.then(() => {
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
      broadcast('capri:text-delta', { turnId, text: streamed });
      startSpeech();
      if (speech && activeSpeech === speech) {
        speech.push(delta);
      }
    };

    let reply = '';
    try {
      const onToolUsage = (toolUsage: ToolUsage) => broadcast('capri:tool-usage', toolUsage);
      reply = (await askBrain(String(query), { ...appSettings }, onToolUsage, onText)).text ?? '';
    } catch (error) {
      console.error('Assistant request failed:', error);
      reply = brain.getFriendlyErrorMessage(error);
    }

    if (speech && activeSpeech === speech) {
      (speech as { end: () => void }).end();
    }

    transcript.push({ who: 'capri', text: reply });
    broadcast('capri:sync', transcript, sender);
    return { text: reply, turnId };
  }
);

ipcMain.on('win:state', (event: Electron.IpcMainEvent, state: string) =>
  broadcast('capri:state', state, event.sender)
);
ipcMain.on('win:full', showFull);
ipcMain.on('win:portrait', showPortrait);
ipcMain.on('win:settings-close', closeSettings);
ipcMain.on('win:chat-toggle', () => {
  if (!chatWin || chatWin.isDestroyed()) return;
  if (chatWin.isVisible()) closeChat();
  else openChat();
});
ipcMain.on('win:chat-close', closeChat);

let dragOrigin: {
  cursor: { x: number; y: number };
  portrait: Electron.Rectangle;
  chat: Electron.Rectangle | null;
  moved: boolean;
} | null = null;
ipcMain.on('win:drag-start', () => {
  if (!portraitWin || portraitWin.isDestroyed()) return;
  dragOrigin = {
    cursor: screen.getCursorScreenPoint(),
    portrait: portraitWin.getBounds(),
    chat: chatWin && !chatWin.isDestroyed() && chatWin.isVisible() ? chatWin.getBounds() : null,
    moved: false,
  };
});
ipcMain.on('win:drag-move', () => {
  if (!dragOrigin || !portraitWin || portraitWin.isDestroyed()) return;
  dragOrigin.moved = true;
  const cursor = screen.getCursorScreenPoint();
  const dx = cursor.x - dragOrigin.cursor.x;
  const dy = cursor.y - dragOrigin.cursor.y;

  const p = dragOrigin.portrait;
  portraitWin.setBounds({ x: p.x + dx, y: p.y + dy, width: p.width, height: p.height });

  const c = dragOrigin.chat;
  if (c && chatWin && !chatWin.isDestroyed()) {
    chatWin.setBounds({ x: c.x + dx, y: c.y + dy, width: c.width, height: c.height });
  }
});
ipcMain.on('win:drag-end', () => {
  const moved = dragOrigin?.moved;
  dragOrigin = null;
  if (moved && chatWin && !chatWin.isDestroyed() && chatWin.isVisible()) {
    const { x, y } = placeChat(portraitRect());
    chatWin.setBounds({ x, y, ...CHAT_SIZE });
  }
});

ipcMain.on('win:menu', () => {
  if (!portraitWin || portraitWin.isDestroyed()) return;
  Menu.buildFromTemplate([
    { label: 'Open full view', click: showFull },
    { type: 'separator' },
    { label: 'Open settings', click: openSettingsFromPortrait },
    { type: 'separator' },
    { label: 'Quit Capricorn', click: () => app.quit() },
  ]).popup({ window: portraitWin });
});

ipcMain.on('win:ignore-mouse', (_event: Electron.IpcMainEvent, ignore: boolean) => {
  portraitWin?.setIgnoreMouseEvents(ignore === true, { forward: true });
});

app.whenReady().then(async () => {
  const appPageUrl = pathToFileURL(page).href;
  session.defaultSession.setPermissionRequestHandler(
    (webContents: Electron.WebContents, permission: string, callback: (allow: boolean) => void) => {
      const isAppPage = webContents.getURL().split('?')[0] === appPageUrl;
      const requestsAudio = permission === 'media';
      callback(isAppPage && requestsAudio);
    }
  );

  try {
    await loadSettings();
  } catch (error) {
    console.error('Failed to load settings:', (error as Error).message);
  }

  const { workArea } = screen.getPrimaryDisplay();
  portraitWin = createOverlay('portrait', PORTRAIT_WINDOW, {
    x: workArea.x + workArea.width - PORTRAIT_SIZE.width - 40,
    y: workArea.y + workArea.height - PORTRAIT_SIZE.height - BUBBLE_ROOM - 40,
  });

  chatWin = createOverlay('chat', CHAT_SIZE);
  createFullWindow(!appSettings.startInMini);
  if (appSettings.startInMini) {
    portraitWin.show();
  }
  globalShortcut.register(TOGGLE_KEY, toggleView);
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());