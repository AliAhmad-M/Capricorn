import { spawn } from 'child_process';
import type * as fsSync from 'fs';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import { runPowerShellJson } from './psWorker';

const INDEX_FILENAME = 'app-index.json';
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const IGNORED_SHORTCUT_RE =
  /^(uninstall|unins|setup|install|readme|help|manual|website|documentation|license|release notes|changelog|repair|modify)/i;
const IGNORED_STEAM_NAMES_RE =
  /^(steamworks common redistributables|proton\b|steam linux runtime|steamvr|soundtrack)/i;

export type DiscoveredAppSource = 'steam' | 'epic' | 'start_menu' | 'uwp' | 'registry';
export type DiscoveredAppCategory = 'game' | 'software';
export type LaunchKind = 'exe' | 'shortcut' | 'uri' | 'uwp';

export interface DiscoveredApp {
  name: string;
  category: DiscoveredAppCategory;
  source: DiscoveredAppSource;
  launchKind: LaunchKind;
  target: string;
  workingDir?: string;
}

export interface AppIndexCache {
  updatedAt: number;
  apps: DiscoveredApp[];
}

function getElectronModule(): {
  app?: { getPath?: (name: string) => string };
  shell?: {
    openExternal?: (url: string) => Promise<void>;
    openPath?: (p: string) => Promise<string>;
  };
} | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('electron') as {
      app?: { getPath?: (name: string) => string };
      shell?: {
        openExternal?: (url: string) => Promise<void>;
        openPath?: (p: string) => Promise<string>;
      };
    };
  } catch {
    return null;
  }
}

export function resolveDefaultAppIndexPath(): string {
  try {
    const electron = getElectronModule();
    if (electron?.app?.getPath) {
      return path.join(electron.app.getPath('userData'), INDEX_FILENAME);
    }
  } catch {
    // fallback
  }
  return path.join(os.homedir(), '.capricorn', INDEX_FILENAME);
}

export function normalizeAppKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Extract Steam library folder paths from a libraryfolders.vdf file.
 */
export function parseSteamLibraryFolders(vdfContent: string): string[] {
  const folders = new Set<string>();
  const pathRegex = /"path"\s+"([^"]+)"/gi;
  let match: RegExpExecArray | null;
  while ((match = pathRegex.exec(vdfContent)) !== null) {
    const raw = match[1]?.replace(/\\\\/g, '\\').trim();
    if (raw) folders.add(raw);
  }
  return Array.from(folders);
}

/**
 * Extract appid and game name from a Steam appmanifest_*.acf file.
 */
export function parseSteamManifest(acfContent: string): { appId: string; name: string } | null {
  const appIdMatch = /"appid"\s+"(\d+)"/i.exec(acfContent);
  const nameMatch = /"name"\s+"([^"]+)"/i.exec(acfContent);
  const appId = appIdMatch?.[1]?.trim();
  const name = nameMatch?.[1]?.trim();
  if (!appId || !name || IGNORED_STEAM_NAMES_RE.test(name)) return null;
  return { appId, name };
}

/**
 * Parse an Epic Games Launcher .item manifest JSON string.
 */
export function parseEpicManifest(jsonContent: string): DiscoveredApp | null {
  try {
    const parsed = JSON.parse(jsonContent) as Record<string, unknown>;
    const displayName =
      typeof parsed['DisplayName'] === 'string' ? parsed['DisplayName'].trim() : '';
    const appName = typeof parsed['AppName'] === 'string' ? parsed['AppName'].trim() : '';
    const isIncomplete = parsed['bIsIncompleteInstall'] === true;
    if (!displayName || !appName || isIncomplete) return null;

    return {
      name: displayName,
      category: 'game',
      source: 'epic',
      launchKind: 'uri',
      target: `com.epicgames.launcher://apps/${encodeURIComponent(appName)}?action=launch&silent=true`,
    };
  } catch {
    return null;
  }
}

async function discoverSteamGames(): Promise<DiscoveredApp[]> {
  const candidates = new Set<string>([
    'C:\\Program Files (x86)\\Steam',
    'C:\\Program Files\\Steam',
  ]);

  if (process.platform === 'win32') {
    try {
      const reg = await runPowerShellJson<{ steamPath?: string }>(
        `$p = (Get-ItemProperty -Path 'HKCU:\\Software\\Valve\\Steam' -ErrorAction SilentlyContinue).SteamPath; [PSCustomObject]@{ steamPath = $p } | ConvertTo-Json -Compress`,
        6_000
      );
      if (reg.steamPath) candidates.add(reg.steamPath.replace(/\//g, '\\'));
    } catch {
      // ignore registry lookup errors
    }
  }

  const libraryRoots = new Set<string>();
  for (const root of candidates) {
    const vdfPath = path.join(root, 'steamapps', 'libraryfolders.vdf');
    try {
      const content = await fs.readFile(vdfPath, 'utf8');
      libraryRoots.add(root);
      for (const lib of parseSteamLibraryFolders(content)) {
        libraryRoots.add(lib);
      }
    } catch {
      // try direct steamapps folder
      try {
        const stats = await fs.stat(path.join(root, 'steamapps'));
        if (stats.isDirectory()) libraryRoots.add(root);
      } catch {
        // skip
      }
    }
  }

  const games: DiscoveredApp[] = [];
  const seenAppIds = new Set<string>();

  for (const root of libraryRoots) {
    const steamAppsDir = path.join(root, 'steamapps');
    let entries: string[];
    try {
      entries = await fs.readdir(steamAppsDir);
    } catch {
      continue;
    }

    for (const file of entries) {
      if (!/^appmanifest_\d+\.acf$/i.test(file)) continue;
      try {
        const content = await fs.readFile(path.join(steamAppsDir, file), 'utf8');
        const parsed = parseSteamManifest(content);
        if (!parsed || seenAppIds.has(parsed.appId)) continue;
        seenAppIds.add(parsed.appId);
        games.push({
          name: parsed.name,
          category: 'game',
          source: 'steam',
          launchKind: 'uri',
          target: `steam://rungameid/${parsed.appId}`,
        });
      } catch {
        // skip unreadable manifest
      }
    }
  }

  return games;
}

async function discoverEpicGames(): Promise<DiscoveredApp[]> {
  const programData = process.env['ProgramData'] ?? 'C:\\ProgramData';
  const manifestDir = path.join(programData, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
  let files: string[];
  try {
    files = await fs.readdir(manifestDir);
  } catch {
    return [];
  }

  const games: DiscoveredApp[] = [];
  for (const file of files) {
    if (!file.toLowerCase().endsWith('.item')) continue;
    try {
      const content = await fs.readFile(path.join(manifestDir, file), 'utf8');
      const parsed = parseEpicManifest(content);
      if (parsed) games.push(parsed);
    } catch {
      // skip
    }
  }
  return games;
}

async function discoverStartMenuShortcuts(): Promise<DiscoveredApp[]> {
  const appData = process.env['APPDATA'];
  const programData = process.env['ProgramData'];
  const roots = [
    appData ? path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs') : null,
    programData ? path.join(programData, 'Microsoft', 'Windows', 'Start Menu', 'Programs') : null,
  ].filter((p): p is string => Boolean(p));

  const apps: DiscoveredApp[] = [];

  async function walk(dir: string, depth = 0): Promise<void> {
    if (depth > 4) return;
    let entries: fsSync.Dirent[];
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(fullPath, depth + 1);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.lnk')) {
        const baseName = path.basename(entry.name, '.lnk').trim();
        if (!baseName || IGNORED_SHORTCUT_RE.test(baseName)) continue;
        apps.push({
          name: baseName,
          category: 'software',
          source: 'start_menu',
          launchKind: 'shortcut',
          target: fullPath,
        });
      }
    }
  }

  for (const root of roots) {
    await walk(root);
  }
  return apps;
}

async function discoverWindowsRegistryAndUwp(): Promise<DiscoveredApp[]> {
  if (process.platform !== 'win32') return [];

  const script = `
$uwp = @()
try {
  $uwp = @(Get-StartApps | Where-Object { $_.Name -and $_.AppID -and $_.AppID -like '*!*' } | Select-Object Name, AppID)
} catch { }
$regApps = @()
foreach ($hive in @('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths', 'HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths')) {
  if (Test-Path $hive) {
    Get-ChildItem $hive -ErrorAction SilentlyContinue | ForEach-Object {
      $exe = (Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue).'(default)'
      if ($exe) {
        $clean = $exe.Trim('"').Trim()
        if ($clean -and (Test-Path $clean)) {
          $regApps += [PSCustomObject]@{ Name = [System.IO.Path]::GetFileNameWithoutExtension($_.PSChildName); Path = $clean }
        }
      }
    }
  }
}
[PSCustomObject]@{ uwp = $uwp; regApps = $regApps } | ConvertTo-Json -Depth 4 -Compress
`;

  try {
    const data = await runPowerShellJson<{
      uwp?: Array<{ Name?: string; AppID?: string }> | { Name?: string; AppID?: string };
      regApps?: Array<{ Name?: string; Path?: string }> | { Name?: string; Path?: string };
    }>(script, 15_000);

    const apps: DiscoveredApp[] = [];
    const uwpList = !data.uwp ? [] : Array.isArray(data.uwp) ? data.uwp : [data.uwp];
    const regList = !data.regApps
      ? []
      : Array.isArray(data.regApps)
        ? data.regApps
        : [data.regApps];

    for (const item of regList) {
      const name = item.Name?.trim();
      const exePath = item.Path?.trim();
      if (!name || !exePath || IGNORED_SHORTCUT_RE.test(name)) continue;
      apps.push({
        name,
        category: 'software',
        source: 'registry',
        launchKind: 'exe',
        target: exePath,
        workingDir: path.dirname(exePath),
      });
    }

    for (const item of uwpList) {
      const name = item.Name?.trim();
      const appId = item.AppID?.trim();
      if (!name || !appId || IGNORED_SHORTCUT_RE.test(name)) continue;
      apps.push({
        name,
        category: 'software',
        source: 'uwp',
        launchKind: 'uwp',
        target: appId,
      });
    }

    return apps;
  } catch {
    return [];
  }
}

const SOURCE_PRIORITY: Record<DiscoveredAppSource, number> = {
  steam: 1,
  epic: 2,
  registry: 3,
  start_menu: 4,
  uwp: 5,
};

function deduplicateApps(raw: DiscoveredApp[]): DiscoveredApp[] {
  const byKey = new Map<string, DiscoveredApp>();
  const sorted = [...raw].sort((a, b) => SOURCE_PRIORITY[a.source] - SOURCE_PRIORITY[b.source]);

  for (const app of sorted) {
    const key = `${app.category}:${normalizeAppKey(app.name)}`;
    if (!key.endsWith(':') && !byKey.has(key)) {
      byKey.set(key, app);
    }
  }

  return Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export async function launchDiscoveredApp(app: DiscoveredApp): Promise<string> {
  if (app.launchKind === 'uri') {
    const electron = getElectronModule();
    if (electron?.shell?.openExternal) {
      await electron.shell.openExternal(app.target);
    } else {
      await new Promise<void>((resolve, reject) => {
        const child = spawn('cmd.exe', ['/c', 'start', '', app.target], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.once('error', reject);
        child.once('spawn', () => {
          child.unref();
          resolve();
        });
      });
    }
    return `Started ${app.name} (${app.source}).`;
  }

  if (app.launchKind === 'uwp') {
    await new Promise<void>((resolve, reject) => {
      const child = spawn('explorer.exe', [`shell:AppsFolder\\${app.target}`], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.once('error', reject);
      child.once('spawn', () => {
        child.unref();
        resolve();
      });
    });
    return `Started ${app.name} (Microsoft Store app).`;
  }

  if (app.launchKind === 'shortcut') {
    const electron = getElectronModule();
    if (electron?.shell?.openPath) {
      const err = await electron.shell.openPath(app.target);
      if (err) throw new Error(`Could not open ${app.name}: ${err}`);
    } else {
      await new Promise<void>((resolve, reject) => {
        const child = spawn('cmd.exe', ['/c', 'start', '', app.target], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.once('error', reject);
        child.once('spawn', () => {
          child.unref();
          resolve();
        });
      });
    }
    return `Started ${app.name}.`;
  }

  await new Promise<void>((resolve, reject) => {
    const child = spawn(app.target, [], {
      cwd: app.workingDir ?? path.dirname(app.target),
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      shell: false,
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
  return `Started ${app.name} from ${app.target}.`;
}

export class AppIndexer {
  private readonly cachePath: string;
  private apps: DiscoveredApp[] = [];
  private updatedAt = 0;
  private scanning: Promise<DiscoveredApp[]> | null = null;

  constructor(cachePath: string = resolveDefaultAppIndexPath()) {
    this.cachePath = cachePath;
  }

  async loadCache(): Promise<DiscoveredApp[]> {
    try {
      const raw = await fs.readFile(this.cachePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<AppIndexCache>;
      if (Array.isArray(parsed.apps)) {
        this.apps = parsed.apps;
        this.updatedAt = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0;
      }
    } catch {
      // Cache absent or invalid; fresh scan will populate it
    }
    return this.apps;
  }

  getCached(): DiscoveredApp[] {
    return [...this.apps];
  }

  getStats(): { total: number; games: number; software: number; updatedAt: number } {
    let games = 0;
    let software = 0;
    for (const app of this.apps) {
      if (app.category === 'game') games += 1;
      else software += 1;
    }
    return { total: this.apps.length, games, software, updatedAt: this.updatedAt };
  }

  isStale(now = Date.now()): boolean {
    return this.updatedAt === 0 || now - this.updatedAt > CACHE_TTL_MS;
  }

  async ensureReady(): Promise<DiscoveredApp[]> {
    if (this.apps.length === 0) {
      await this.loadCache();
    }
    if (this.apps.length > 0 && !this.isStale()) {
      return this.apps;
    }
    return this.rescan();
  }

  async rescan(): Promise<DiscoveredApp[]> {
    if (this.scanning) return this.scanning;

    this.scanning = (async () => {
      const [steam, epic, startMenu, regAndUwp] = await Promise.all([
        discoverSteamGames(),
        discoverEpicGames(),
        discoverStartMenuShortcuts(),
        discoverWindowsRegistryAndUwp(),
      ]);

      const merged = deduplicateApps([...steam, ...epic, ...startMenu, ...regAndUwp]);
      this.apps = merged;
      this.updatedAt = Date.now();

      try {
        await fs.mkdir(path.dirname(this.cachePath), { recursive: true });
        const payload: AppIndexCache = { updatedAt: this.updatedAt, apps: merged };
        await fs.writeFile(this.cachePath, JSON.stringify(payload, null, 2), 'utf8');
      } catch (error) {
        console.error('[capri:apps] failed to persist app index cache:', error);
      }

      return merged;
    })().finally(() => {
      this.scanning = null;
    });

    return this.scanning;
  }
}

let defaultIndexer: AppIndexer | null = null;

export function getAppIndexer(): AppIndexer {
  defaultIndexer ??= new AppIndexer();
  return defaultIndexer;
}
