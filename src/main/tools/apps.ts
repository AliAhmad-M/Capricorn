import { spawn } from 'child_process';
import type * as fsSync from 'fs';
import * as fs from 'fs/promises';
import * as path from 'path';

import type { ExecutableEntry } from '../../shared/types';
import { createSubstringMatcher } from '../history/stringMatch';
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

async function listGames(
  gamePaths: string[],
  gameExecutableNicknames: Record<string, string>
): Promise<string> {
  const executables = await discoverExecutables(gamePaths, gameExecutableNicknames);

  if (gamePaths.length === 0) {
    return 'No game folders or executables configured. Add paths in Settings.';
  }

  if (executables.length === 0) {
    return 'No executable files found in the configured game paths.';
  }

  executables.sort((a, b) => a.name.localeCompare(b.name));

  return [
    `Found ${executables.length} executable files that may launch games:`,
    ...executables.map(
      (entry, index) => `${index + 1}. ${formatExecutableName(entry)} — ${entry.path}`
    ),
  ].join('\n');
}

async function launchGame(
  game: unknown,
  gamePaths: string[],
  gameExecutableNicknames: Record<string, string>
): Promise<string> {
  if (typeof game !== 'string' || !game.trim()) {
    throw new Error('A game name is required.');
  }

  if (gamePaths.length === 0) {
    return 'No game folders or executables configured. Add paths in Settings.';
  }

  const executables = await discoverExecutables(gamePaths, gameExecutableNicknames);
  const matches = await findExecutables(executables, game, entry => ({
    exact: entry.relativeFolder.split(path.sep),
    partial: entry.relativeFolder,
  }));
  return startExecutable(matches, game);
}

async function listSoftware(
  softwarePaths: string[],
  softwareExecutableNicknames: Record<string, string>
): Promise<string> {
  const executables = await discoverExecutables(softwarePaths, softwareExecutableNicknames);

  if (softwarePaths.length === 0) {
    return 'No software folders or executables configured. Add paths in Settings.';
  }

  if (executables.length === 0) {
    return 'No executable files found in the configured software paths.';
  }

  executables.sort(
    (a, b) => a.rootFolder.localeCompare(b.rootFolder) || a.name.localeCompare(b.name)
  );

  return [
    `Found ${executables.length} executable files in configured software folders:`,
    ...executables.map(
      (entry, index) =>
        `${index + 1}. ${entry.rootFolder}: ${formatExecutableName(entry)} — ${entry.path}`
    ),
  ].join('\n');
}

async function launchSoftware(
  software: unknown,
  softwarePaths: string[],
  softwareExecutableNicknames: Record<string, string>
): Promise<string> {
  if (typeof software !== 'string' || !software.trim()) {
    throw new Error('A software name is required.');
  }

  if (softwarePaths.length === 0) {
    return 'No software folders or executables configured. Add paths in Settings.';
  }

  const executables = await discoverExecutables(softwarePaths, softwareExecutableNicknames);
  const matches = await findExecutables(executables, software, entry => ({
    exact: [entry.rootFolder, ...entry.relativeFolder.split(path.sep)],
    partial: `${entry.rootFolder}${entry.relativeFolder}`,
  }));
  return startExecutable(matches, software);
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
          'Launch a software application by name using executables inside configured software folders or directly configured executables. ' +
          'Matches executable names and custom nicknames. If multiple executables match, ask the user to clarify.',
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
];
