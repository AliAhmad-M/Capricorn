import { spawn } from 'child_process';
import type * as fsSync from 'fs';
import * as fs from 'fs/promises';
import * as path from 'path';

import type { ExecutableEntry } from '../../shared/types';
import { createSubstringMatcher } from '../history/stringMatch';
import {
  getAppIndexer,
  launchDiscoveredApp,
  normalizeAppKey,
  type DiscoveredApp,
} from '../os/appIndexer';
import type { ToolSpec } from './types';

const MAX_SCAN_DEPTH = 15;

const IGNORED_DIRECTORIES = new Set([
  '$recycle.bin',
  'system volume information',
  'redist',
  'redistributables',
  'prerequisites',
  'support',
  'easyanticheat',
  'battleye',
  'crashreports',
  'logs',
  '.git',
  'node_modules',
]);

const IGNORED_EXECUTABLES = /^(unins.*|uninstall.*|setup|installer|vc_redist.*|dxsetup).*\.exe$/i;

function normalizeText(str: unknown): string {
  return String(str)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

async function discoverExecutables(
  rootPaths: string[] = [],
  executableNicknames: Record<string, string> = {}
): Promise<ExecutableEntry[]> {
  const executables: ExecutableEntry[] = [];
  const visitedDirectories = new Set<string>();
  const visitedFiles = new Set<string>();

  function addExecutable(
    executablePath: string,
    rootDirectory: string,
    relativeFolder: string
  ): void {
    const fileKey = executablePath.toLowerCase();
    if (visitedFiles.has(fileKey)) return;
    visitedFiles.add(fileKey);

    executables.push({
      name: path.basename(executablePath, path.extname(executablePath)),
      nickname: executableNicknames[executablePath] ?? '',
      path: executablePath,
      directory: path.dirname(executablePath),
      rootFolder: path.basename(rootDirectory),
      relativeFolder,
    });
  }

  async function scanDirectory(directory: string, rootDirectory: string, depth = 0): Promise<void> {
    if (depth > MAX_SCAN_DEPTH) return;

    let resolved: string;
    try {
      resolved = await fs.realpath(directory);
      const stats = await fs.stat(resolved);
      if (!stats.isDirectory()) return;
    } catch {
      return;
    }

    const directoryKey = resolved.toLowerCase();
    if (visitedDirectories.has(directoryKey)) return;
    visitedDirectories.add(directoryKey);

    let entries: fsSync.Dirent[];
    try {
      entries = await fs.readdir(resolved, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.name.startsWith('$')) continue;

      const fullPath = path.join(resolved, entry.name);

      if (entry.isDirectory()) {
        if (IGNORED_DIRECTORIES.has(entry.name.toLowerCase())) continue;
        await scanDirectory(fullPath, rootDirectory, depth + 1);
        continue;
      }

      if (
        !entry.isFile() ||
        path.extname(entry.name).toLowerCase() !== '.exe' ||
        IGNORED_EXECUTABLES.test(entry.name)
      ) {
        continue;
      }

      const dirName = path.dirname(fullPath);
      addExecutable(fullPath, rootDirectory, path.relative(rootDirectory, dirName));
    }
  }

  for (const configuredPath of rootPaths) {
    if (typeof configuredPath !== 'string' || !configuredPath.trim()) continue;
    try {
      const resolvedPath = await fs.realpath(configuredPath.trim());
      const stats = await fs.stat(resolvedPath);

      if (stats.isDirectory()) {
        await scanDirectory(resolvedPath, resolvedPath);
      } else if (
        stats.isFile() &&
        path.extname(resolvedPath).toLowerCase() === '.exe' &&
        !IGNORED_EXECUTABLES.test(path.basename(resolvedPath))
      ) {
        const executableName = path.basename(resolvedPath, path.extname(resolvedPath));
        addExecutable(resolvedPath, path.join(path.dirname(resolvedPath), executableName), '');
      }
    } catch {
      // Skip invalid or inaccessible configured paths.
    }
  }

  return executables;
}

async function findExecutables(
  executables: ExecutableEntry[],
  requestedName: string,
  getFolderNames: (entry: ExecutableEntry) => { exact: string[]; partial: string }
): Promise<ExecutableEntry[]> {
  const search = normalizeText(requestedName);
  if (!search) return [];

  const matchesSubstring = await createSubstringMatcher(search, { caseSensitive: true });

  let matches = executables.filter(entry => normalizeText(entry.nickname) === search);

  if (matches.length === 0) {
    matches = executables.filter(entry => matchesSubstring(normalizeText(entry.nickname)));
  }

  if (matches.length === 0) {
    matches = executables.filter(entry => normalizeText(entry.name) === search);
  }

  if (matches.length === 0) {
    matches = executables.filter(entry => matchesSubstring(normalizeText(entry.name)));
  }

  if (matches.length === 0) {
    matches = executables.filter(entry =>
      getFolderNames(entry).exact.some(folder => normalizeText(folder) === search)
    );
  }

  if (matches.length === 0) {
    matches = executables.filter(entry =>
      matchesSubstring(normalizeText(getFolderNames(entry).partial))
    );
  }

  return matches;
}

function formatExecutableName(entry: ExecutableEntry): string {
  return entry.nickname ? `${entry.nickname} (${entry.name})` : entry.name;
}

async function startExecutable(matches: ExecutableEntry[], requestedName: string): Promise<string> {
  if (matches.length === 0) {
    return `No executable matching "${requestedName}" was found.`;
  }

  if (matches.length > 1) {
    return [
      'Multiple executables matched. Ask the user to choose one:',
      ...matches.slice(0, 20).map(entry => `${entry.name} — ${entry.path}`),
    ].join('\n');
  }

  const selected = matches[0]!;

  await new Promise<void>((resolve, reject) => {
    const child = spawn(selected.path, [], {
      cwd: selected.directory,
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

  return `Started ${selected.name} from ${selected.path}.`;
}

async function findDiscoveredMatches(
  apps: DiscoveredApp[],
  requestedName: string
): Promise<DiscoveredApp[]> {
  const search = normalizeAppKey(requestedName);
  if (!search) return [];

  const exact = apps.filter(app => normalizeAppKey(app.name) === search);
  if (exact.length > 0) return exact;

  const matchesSubstring = await createSubstringMatcher(search, { caseSensitive: true });
  return apps.filter(app => matchesSubstring(normalizeAppKey(app.name)));
}

async function listGames(
  gamePaths: string[],
  gameExecutableNicknames: Record<string, string>
): Promise<string> {
  const [manual, discoveredAll] = await Promise.all([
    discoverExecutables(gamePaths, gameExecutableNicknames),
    getAppIndexer().ensureReady(),
  ]);
  const autoGames = discoveredAll.filter(app => app.category === 'game');

  if (manual.length === 0 && autoGames.length === 0) {
    return 'No installed games found automatically or in configured game folders.';
  }

  manual.sort((a, b) => a.name.localeCompare(b.name));
  const lines: string[] = [];

  if (manual.length > 0) {
    lines.push(`Configured games (${manual.length}):`);
    for (const [index, entry] of manual.entries()) {
      lines.push(`${index + 1}. ${formatExecutableName(entry)} — ${entry.path}`);
    }
  }

  if (autoGames.length > 0) {
    lines.push(`Auto-discovered games (${autoGames.length}):`);
    for (const [index, app] of autoGames.slice(0, 60).entries()) {
      lines.push(`${index + 1}. ${app.name} [${app.source}]`);
    }
  }

  return lines.join('\n');
}

async function launchGame(
  game: unknown,
  gamePaths: string[],
  gameExecutableNicknames: Record<string, string>
): Promise<string> {
  if (typeof game !== 'string' || !game.trim()) {
    throw new Error('A game name is required.');
  }

  // Prefer explicit configured paths & nicknames first
  if (gamePaths.length > 0) {
    const executables = await discoverExecutables(gamePaths, gameExecutableNicknames);
    const manualMatches = await findExecutables(executables, game, entry => ({
      exact: entry.relativeFolder.split(path.sep),
      partial: entry.relativeFolder,
    }));
    if (manualMatches.length > 0) {
      return startExecutable(manualMatches, game);
    }
  }

  // Fall back to zero-config auto-discovered Steam / Epic games (and Start Menu if needed)
  const discovered = await getAppIndexer().ensureReady();
  const autoGames = discovered.filter(app => app.category === 'game');
  let autoMatches = await findDiscoveredMatches(autoGames, game);
  if (autoMatches.length === 0) {
    autoMatches = await findDiscoveredMatches(discovered, game);
  }

  if (autoMatches.length === 0) {
    return `No game matching "${game}" was found in Steam, Epic, Start Menu, or configured folders.`;
  }
  if (autoMatches.length > 1) {
    return [
      'Multiple games matched. Ask the user to choose one:',
      ...autoMatches.slice(0, 15).map(app => `${app.name} (${app.source})`),
    ].join('\n');
  }

  return launchDiscoveredApp(autoMatches[0]!);
}

async function listSoftware(
  softwarePaths: string[],
  softwareExecutableNicknames: Record<string, string>
): Promise<string> {
  const [manual, discoveredAll] = await Promise.all([
    discoverExecutables(softwarePaths, softwareExecutableNicknames),
    getAppIndexer().ensureReady(),
  ]);
  const autoApps = discoveredAll.filter(app => app.category === 'software');

  if (manual.length === 0 && autoApps.length === 0) {
    return 'No installed software found automatically or in configured folders.';
  }

  manual.sort((a, b) => a.rootFolder.localeCompare(b.rootFolder) || a.name.localeCompare(b.name));
  const lines: string[] = [];

  if (manual.length > 0) {
    lines.push(`Configured software (${manual.length}):`);
    for (const [index, entry] of manual.entries()) {
      lines.push(
        `${index + 1}. ${entry.rootFolder}: ${formatExecutableName(entry)} — ${entry.path}`
      );
    }
  }

  if (autoApps.length > 0) {
    lines.push(`Auto-discovered apps (${autoApps.length}, showing up to 60):`);
    for (const [index, app] of autoApps.slice(0, 60).entries()) {
      lines.push(`${index + 1}. ${app.name} [${app.source}]`);
    }
  }

  return lines.join('\n');
}

async function launchSoftware(
  software: unknown,
  softwarePaths: string[],
  softwareExecutableNicknames: Record<string, string>
): Promise<string> {
  if (typeof software !== 'string' || !software.trim()) {
    throw new Error('A software name is required.');
  }

  // Prefer explicit configured paths & nicknames first
  if (softwarePaths.length > 0) {
    const executables = await discoverExecutables(softwarePaths, softwareExecutableNicknames);
    const manualMatches = await findExecutables(executables, software, entry => ({
      exact: [entry.rootFolder, ...entry.relativeFolder.split(path.sep)],
      partial: `${entry.rootFolder}${entry.relativeFolder}`,
    }));
    if (manualMatches.length > 0) {
      return startExecutable(manualMatches, software);
    }
  }

  // Fall back to zero-config auto-discovered Start Menu, Registry, and Microsoft Store apps
  const discovered = await getAppIndexer().ensureReady();
  const autoApps = discovered.filter(app => app.category === 'software');
  let autoMatches = await findDiscoveredMatches(autoApps, software);
  if (autoMatches.length === 0) {
    autoMatches = await findDiscoveredMatches(discovered, software);
  }

  if (autoMatches.length === 0) {
    return `No app matching "${software}" was found in Start Menu, Store apps, Registry, or configured folders.`;
  }
  if (autoMatches.length > 1) {
    return [
      'Multiple apps matched. Ask the user to choose one:',
      ...autoMatches.slice(0, 15).map(app => `${app.name} (${app.source})`),
    ].join('\n');
  }

  return launchDiscoveredApp(autoMatches[0]!);
}

export const appTools: ToolSpec[] = [
  {
    name: 'list_games',
    activityLabel: 'Finding games...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'list_games',
        description:
          'List executable files that may launch games across configured game folders and directly configured executables. ' +
          'Searches recursively. Results may include non-game executables.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
    execute: (_args, { settings }) =>
      listGames(
        Array.isArray(settings.gamePaths) ? settings.gamePaths : [],
        settings.gameExecutableNicknames ?? {}
      ),
  },
  {
    name: 'launch_game',
    activityLabel: 'Launching game...',
    riskLevel: 'launch',
    definition: {
      type: 'function',
      function: {
        name: 'launch_game',
        description:
          'Launch a game by name using an executable found in configured game folders or directly configured executables. ' +
          'Matches against executable names, custom nicknames, and game folder names. ' +
          'If multiple executables match, ask the user to clarify.',
        parameters: {
          type: 'object',
          properties: {
            game: {
              type: 'string',
              description: 'Name of the game to launch, or something similar to the name or folder',
            },
          },
          required: ['game'],
        },
      },
    },
    execute: (args, { settings }) =>
      launchGame(
        args['game'],
        Array.isArray(settings.gamePaths) ? settings.gamePaths : [],
        settings.gameExecutableNicknames ?? {}
      ),
  },
  {
    name: 'list_software',
    activityLabel: 'Finding software...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'list_software',
        description:
          'List executable files found inside configured software folders and directly configured executables. ' +
          'Use this to check whether a software app is available to launch.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
    execute: (_args, { settings }) =>
      listSoftware(
        Array.isArray(settings.softwarePaths) ? settings.softwarePaths : [],
        settings.softwareExecutableNicknames ?? {}
      ),
  },
  {
    name: 'launch_software',
    activityLabel: 'Launching software...',
    riskLevel: 'launch',
    definition: {
      type: 'function',
      function: {
        name: 'launch_software',
        description:
          'Launch an installed software application by name using configured folders/nicknames or auto-discovered Start Menu, Registry, and Microsoft Store apps. ' +
          'If multiple apps match, ask the user to clarify.',
        parameters: {
          type: 'object',
          properties: {
            software: {
              type: 'string',
              description: 'Name of the software to launch.',
            },
          },
          required: ['software'],
        },
      },
    },
    execute: (args, { settings }) =>
      launchSoftware(
        args['software'],
        Array.isArray(settings.softwarePaths) ? settings.softwarePaths : [],
        settings.softwareExecutableNicknames ?? {}
      ),
  },
  {
    name: 'rescan_installed_apps',
    activityLabel: 'Scanning installed apps...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'rescan_installed_apps',
        description:
          'Rescan Windows Start Menu, Registry, Microsoft Store, Steam, and Epic Games to refresh the installed apps and games index.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
    execute: async () => {
      await getAppIndexer().rescan();
      const stats = getAppIndexer().getStats();
      return `Rescanned installed apps: found ${stats.games} games and ${stats.software} apps (${stats.total} total).`;
    },
  },
];
