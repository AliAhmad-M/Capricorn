import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import {
  DEFAULT_SUMMON_MINI_SHORTCUT,
  DEFAULT_TIME_ZONE,
  DEFAULT_TOGGLE_SHORTCUT,
  MAX_MODEL_ID_LENGTH,
  MAX_MODEL_LIST_LENGTH,
  MAX_NICKNAME_LENGTH,
  MAX_USER_NAME_LENGTH,
} from '../../shared/constants';
import type {
  AppSettings,
  BrainConfiguration,
  ProactiveFrequency,
  ProactiveSource,
  RendererSettings,
  SecretKeyName,
  ShortcutRegistrationStatus,
  UserGender,
} from '../../shared/types';
import { getDefaultProxyUrl, resolveEffectiveProxyUrl } from './proxy';
import {
  buildSecretStatus,
  decryptSecret,
  encryptSecret,
  SECRET_KEYS,
  type SafeStorageBackend,
} from './secrets';

interface PersistedSettings extends Omit<AppSettings, SecretKeyName> {
  encryptedSecrets?: Partial<Record<SecretKeyName, string>>;
  groqApiKey?: string;
  braveApiKey?: string;
  fishApiKey?: string;
  inviteCode?: string;
}

export function createDefaultSettings(): AppSettings {
  return {
    timeZone: DEFAULT_TIME_ZONE,
    gamePaths: [],
    softwarePaths: [],
    gameExecutableNicknames: {},
    softwareExecutableNicknames: {},
    userName: '',
    userGender: 'unspecified',
    startDirectory: '',
    requireStart: false,
    startInMini: false,
    minimizeToTray: true,
    launchAtLogin: false,
    toggleViewShortcut: DEFAULT_TOGGLE_SHORTCUT,
    summonMiniShortcut: DEFAULT_SUMMON_MINI_SHORTCUT,
    groqApiKey: '',
    groqTextModels: [],
    groqVoiceModels: [],
    braveApiKey: '',
    fishApiKey: '',
    fishVoiceId: '',
    fishTtsModels: [],
    proxyUrl: '',
    inviteCode: '',
    speechEnabled: true,
    uiSoundsEnabled: true,
    proactiveEnabled: true,
    proactiveFrequency: 'normal',
    proactiveSource: 'mix',
    shellCommandEnabled: false,
  };
}

export function normalizeProactiveFrequency(value: unknown): ProactiveFrequency {
  return value === 'rare' || value === 'normal' || value === 'chatty' ? value : 'normal';
}

export function normalizeProactiveSource(value: unknown): ProactiveSource {
  return value === 'mix' || value === 'llm' || value === 'local' ? value : 'mix';
}

export function normalizeModelList(models: unknown, max = MAX_MODEL_LIST_LENGTH): string[] {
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
  ].slice(0, max);
}

export function validateModelList(models: unknown, label: string): string[] {
  if (!Array.isArray(models) || models.length > MAX_MODEL_LIST_LENGTH) {
    throw new Error(`Enter up to ${MAX_MODEL_LIST_LENGTH} ${label} models.`);
  }

  if (models.some(model => typeof model !== 'string' || model.length > MAX_MODEL_ID_LENGTH)) {
    throw new Error(`${label} model IDs must be ${MAX_MODEL_ID_LENGTH} characters or fewer.`);
  }

  return normalizeModelList(models);
}

export function normalizeUserName(userName: unknown): string {
  return typeof userName === 'string' ? userName.trim().slice(0, MAX_USER_NAME_LENGTH) : '';
}

export function normalizeUserGender(value: unknown): UserGender {
  return value === 'male' || value === 'female' ? value : 'unspecified';
}

export function normalizeExecutableNicknames(nicknames: unknown): Record<string, string> {
  if (!nicknames || typeof nicknames !== 'object' || Array.isArray(nicknames)) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(nicknames as Record<string, unknown>)
      .filter(
        ([executablePath, nickname]): boolean =>
          typeof executablePath === 'string' &&
          typeof nickname === 'string' &&
          Boolean(nickname.trim())
      )
      .map(([executablePath, nickname]) => [
        executablePath,
        (nickname as string).trim().slice(0, MAX_NICKNAME_LENGTH),
      ])
  );
}

export function isConfiguredExecutable(configuredPaths: string[], executablePath: string): boolean {
  const lowerExe = path.resolve(executablePath).toLowerCase();

  return configuredPaths.some(configuredPath => {
    const lowerCfg = path.resolve(configuredPath).toLowerCase();
    return lowerExe === lowerCfg || lowerExe.startsWith(lowerCfg + path.sep);
  });
}

export function isValidTimeZone(timeZone: unknown): boolean {
  if (typeof timeZone !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

function getElectronApp(): {
  isPackaged?: boolean;
  getPath?: (name: string) => string;
} | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as {
      app?: { isPackaged?: boolean; getPath?: (name: string) => string };
    };
    return electron?.app ?? null;
  } catch {
    return null;
  }
}

function resolveDefaultSettingsFile(): string {
  const electronApp = getElectronApp();
  if (electronApp?.isPackaged && electronApp.getPath) {
    return path.join(electronApp.getPath('userData'), 'settings.json');
  }
  return path.join(__dirname, '../../../settings.json');
}

function resolveLegacySettingsFile(): string {
  const electronApp = getElectronApp();
  if (electronApp?.isPackaged) {
    return path.join(__dirname, '../../../settings.json');
  }
  if (electronApp?.getPath) {
    return path.join(electronApp.getPath('userData'), 'settings.json');
  }
  return path.join(os.homedir(), '.capricorn', 'settings.json');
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

export interface SettingsStoreOptions {
  filePath?: string;
  legacyFilePath?: string;
  safeStorage?: SafeStorageBackend | null;
  getHomeDirectory?: () => string;
  env?: Record<string, string | undefined>;
}

export class SettingsStore {
  private settings: AppSettings = createDefaultSettings();
  private readonly customFilePath: string | null;
  private readonly customLegacyPath: string | null;
  private readonly safeStorage: SafeStorageBackend | null | undefined;
  private readonly getHomeDirectory: () => string;
  private readonly env: Record<string, string | undefined>;

  constructor(options: SettingsStoreOptions = {}) {
    this.customFilePath = options.filePath ?? null;
    this.customLegacyPath = options.legacyFilePath ?? null;
    this.safeStorage = options.safeStorage;
    this.getHomeDirectory =
      options.getHomeDirectory ??
      (() => {
        const electronApp = getElectronApp();
        return electronApp?.getPath ? electronApp.getPath('home') : os.homedir();
      });
    this.env = options.env ?? process.env;
  }

  getFilePath(): string {
    return this.customFilePath ?? resolveDefaultSettingsFile();
  }

  private getLegacyFilePath(): string {
    return this.customLegacyPath ?? resolveLegacySettingsFile();
  }

  get(): AppSettings {
    return { ...this.settings };
  }

  private serializeForDisk(settings: AppSettings): PersistedSettings {
    const { groqApiKey, braveApiKey, fishApiKey, inviteCode, ...rest } = settings;
    const rawSecrets: Record<SecretKeyName, string> = {
      groqApiKey,
      braveApiKey,
      fishApiKey,
      inviteCode,
    };

    const persisted: PersistedSettings = { ...rest };
    delete persisted.groqModel;
    delete persisted.groqTextModel;
    delete persisted.groqVoiceModel;
    delete persisted.fishModel;

    const encryptedSecrets: Partial<Record<SecretKeyName, string>> = {};

    for (const key of SECRET_KEYS) {
      const value = rawSecrets[key].trim();
      if (!value) continue;

      const result = encryptSecret(value, this.safeStorage);
      if ('encrypted' in result) {
        encryptedSecrets[key] = result.encrypted;
      } else {
        persisted[key] = result.plaintext;
      }
    }

    if (Object.keys(encryptedSecrets).length > 0) {
      persisted.encryptedSecrets = encryptedSecrets;
    }

    return persisted;
  }

  async save(nextSettings: AppSettings): Promise<void> {
    const file = this.getFilePath();
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temporaryFile = `${file}.${process.pid}.tmp`;
    const serialized = this.serializeForDisk(nextSettings);
    await fs.writeFile(temporaryFile, `${JSON.stringify(serialized, null, 2)}\n`, 'utf8');
    await fs.rename(temporaryFile, file);
    this.settings = { ...nextSettings };
  }

  async update(patch: Partial<AppSettings>): Promise<AppSettings> {
    const updated: AppSettings = { ...this.settings, ...patch };
    await this.save(updated);
    return this.get();
  }

  async load(): Promise<AppSettings> {
    let saved = await readJsonIfExists(this.getFilePath());
    let shouldRewrite = false;

    if (!saved) {
      saved = await readJsonIfExists(this.getLegacyFilePath());
      shouldRewrite = Boolean(saved);
    }

    if (!saved) {
      return this.get();
    }

    const defaults = createDefaultSettings();
    const encryptedBucket =
      saved['encryptedSecrets'] && typeof saved['encryptedSecrets'] === 'object'
        ? (saved['encryptedSecrets'] as Record<string, unknown>)
        : {};

    const resolvedSecrets: Record<SecretKeyName, string> = {
      groqApiKey: '',
      braveApiKey: '',
      fishApiKey: '',
      inviteCode: '',
    };

    for (const key of SECRET_KEYS) {
      const encryptedVal = encryptedBucket[key];
      const legacyPlainVal = saved[key];

      if (typeof encryptedVal === 'string' && encryptedVal.trim()) {
        resolvedSecrets[key] = decryptSecret(encryptedVal, this.safeStorage);
      } else if (typeof legacyPlainVal === 'string' && legacyPlainVal.trim()) {
        resolvedSecrets[key] = legacyPlainVal.trim();
        // Trigger migration to encrypted storage on disk when safeStorage is available
        if ('encrypted' in encryptSecret(resolvedSecrets[key], this.safeStorage)) {
          shouldRewrite = true;
        }
      }
    }

    const timeZone = isValidTimeZone(saved['timeZone'])
      ? (saved['timeZone'] as string)
      : defaults.timeZone;

    const loaded: AppSettings = {
      ...defaults,
      timeZone,
      gamePaths: Array.isArray(saved['gamePaths'])
        ? saved['gamePaths'].filter((folder): folder is string => typeof folder === 'string')
        : [],
      softwarePaths: Array.isArray(saved['softwarePaths'])
        ? saved['softwarePaths'].filter((folder): folder is string => typeof folder === 'string')
        : [],
      gameExecutableNicknames: normalizeExecutableNicknames(saved['gameExecutableNicknames']),
      softwareExecutableNicknames: normalizeExecutableNicknames(
        saved['softwareExecutableNicknames']
      ),
      userName: normalizeUserName(saved['userName']),
      userGender: normalizeUserGender(saved['userGender']),
      startDirectory:
        typeof saved['startDirectory'] === 'string' ? saved['startDirectory'].trim() : '',
      requireStart: saved['requireStart'] === true,
      startInMini: saved['startInMini'] === true,
      minimizeToTray: saved['minimizeToTray'] !== false,
      launchAtLogin: saved['launchAtLogin'] === true,
      toggleViewShortcut:
        typeof saved['toggleViewShortcut'] === 'string' && saved['toggleViewShortcut'].trim()
          ? saved['toggleViewShortcut'].trim()
          : DEFAULT_TOGGLE_SHORTCUT,
      summonMiniShortcut:
        typeof saved['summonMiniShortcut'] === 'string' && saved['summonMiniShortcut'].trim()
          ? saved['summonMiniShortcut'].trim()
          : DEFAULT_SUMMON_MINI_SHORTCUT,
      speechEnabled: saved['speechEnabled'] !== false,
      uiSoundsEnabled: saved['uiSoundsEnabled'] !== false,
      proactiveEnabled: saved['proactiveEnabled'] !== false,
      proactiveFrequency: normalizeProactiveFrequency(saved['proactiveFrequency']),
      proactiveSource: normalizeProactiveSource(saved['proactiveSource']),
      shellCommandEnabled: saved['shellCommandEnabled'] === true,
      groqApiKey: resolvedSecrets.groqApiKey,
      braveApiKey: resolvedSecrets.braveApiKey,
      fishApiKey: resolvedSecrets.fishApiKey,
      inviteCode: resolvedSecrets.inviteCode,
      proxyUrl: typeof saved['proxyUrl'] === 'string' ? saved['proxyUrl'].trim() : '',
      fishVoiceId: typeof saved['fishVoiceId'] === 'string' ? saved['fishVoiceId'].trim() : '',
      fishTtsModels: normalizeModelList(saved['fishTtsModels']),
      groqTextModels: normalizeModelList(
        saved['groqTextModels'] ?? saved['groqTextModel'] ?? saved['groqModel']
      ),
      groqVoiceModels: normalizeModelList(saved['groqVoiceModels'] ?? saved['groqVoiceModel']),
    };

    this.settings = loaded;

    if (shouldRewrite) {
      await this.save(loaded);
    }

    return this.get();
  }

  toRendererSettings(
    brainConfig: BrainConfiguration,
    shortcutStatus: ShortcutRegistrationStatus = {
      toggleViewRegistered: true,
      summonMiniRegistered: true,
    }
  ): RendererSettings {
    const {
      groqApiKey,
      braveApiKey,
      fishApiKey,
      inviteCode,
      groqModel: _groqModel,
      fishModel: _fishModel,
      ...safe
    } = this.settings;

    const groqApiKeyStatus = buildSecretStatus('groqApiKey', groqApiKey, this.env);
    const braveApiKeyStatus = buildSecretStatus('braveApiKey', braveApiKey, this.env);
    const fishApiKeyStatus = buildSecretStatus('fishApiKey', fishApiKey, this.env);
    const inviteCodeStatus = buildSecretStatus('inviteCode', inviteCode, this.env);
    const defaultProxyUrl = getDefaultProxyUrl(this.env);
    const effectiveProxyUrl = resolveEffectiveProxyUrl(this.settings, this.env);
    const hasInviteCode = inviteCodeStatus.configured;
    const hasBrainAccess =
      groqApiKeyStatus.configured || (hasInviteCode && Boolean(effectiveProxyUrl));

    return {
      ...safe,
      defaultStartDirectory: this.getHomeDirectory(),
      defaultProxyUrl,
      effectiveProxyUrl,
      ...brainConfig,
      hasGroqApiKey: groqApiKeyStatus.configured,
      hasBraveApiKey: braveApiKeyStatus.configured,
      hasFishApiKey: fishApiKeyStatus.configured,
      hasInviteCode,
      hasBrainAccess,
      groqApiKeyStatus,
      braveApiKeyStatus,
      fishApiKeyStatus,
      inviteCodeStatus,
      shortcutStatus,
    };
  }
}

let defaultSettingsStore = new SettingsStore();

export function getSettingsStore(): SettingsStore {
  return defaultSettingsStore;
}

export function setSettingsStore(store: SettingsStore): void {
  defaultSettingsStore = store;
}
