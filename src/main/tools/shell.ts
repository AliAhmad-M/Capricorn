import { spawn } from 'child_process';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import { guardedTool, UserError, type ToolConfirmFn, type ToolSpec } from './types';

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TIMEOUT_MS = 60_000;
const MAX_OUTPUT_CHARS = 8_000;

function truncateOutput(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return `${text.slice(0, MAX_OUTPUT_CHARS)}\n...[output truncated at ${MAX_OUTPUT_CHARS} chars]`;
}

async function resolveWorkingDir(rawCwd: unknown, startDirectory?: string): Promise<string> {
  const candidate =
    typeof rawCwd === 'string' && rawCwd.trim()
      ? rawCwd.trim()
      : (startDirectory?.trim() ?? '') || os.homedir();
  const resolved = path.resolve(candidate);
  const stats = await fs.stat(resolved);
  if (!stats.isDirectory()) {
    throw new UserError(`Working directory is not a folder: ${resolved}`);
  }
  return resolved;
}

async function executeShellCommand(
  args: Record<string, unknown>,
  options: {
    enabled: boolean;
    startDirectory?: string;
    confirm?: ToolConfirmFn;
    signal?: AbortSignal;
  }
): Promise<string> {
  if (!options.enabled) {
    return 'Shell command execution is disabled. The user can turn it on in Settings under Desktop & Safety.';
  }

  const command = typeof args['command'] === 'string' ? args['command'].trim() : '';
  if (!command) {
    throw new UserError('A command string is required.');
  }

  const cwd = await resolveWorkingDir(args['cwd'], options.startDirectory);
  const rawTimeoutSec = typeof args['timeout_seconds'] === 'number' ? args['timeout_seconds'] : 15;
  const timeoutMs = Math.max(
    1_000,
    Math.min(MAX_TIMEOUT_MS, Math.round(rawTimeoutSec * 1000) || DEFAULT_TIMEOUT_MS)
  );

  if (!options.confirm) {
    throw new UserError('Explicit user approval is required before running shell commands.');
  }

  const approved = await options.confirm({
    toolName: 'run_command',
    title: 'Run shell command?',
    detail: `Command: ${command}\nDirectory: ${cwd}\nTimeout: ${Math.round(timeoutMs / 1000)}s`,
    risk: 'destructive',
  });

  if (!approved) {
    return `Cancelled command: ${command}`;
  }

  return await new Promise<string>((resolve, reject) => {
    const isWin = process.platform === 'win32';
    const child = isWin
      ? spawn(
          'powershell.exe',
          [
            '-NoLogo',
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-Command',
            command,
          ],
          { cwd, windowsHide: true }
        )
      : spawn('/bin/sh', ['-c', command], { cwd });

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;

    const killChild = () => {
      try {
        child.kill();
      } catch {
        // ignore
      }
    };

    const onAbort = () => {
      aborted = true;
      killChild();
    };

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
      } else {
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      timedOut = true;
      killChild();
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (stdout.length <= MAX_OUTPUT_CHARS + 512) stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length <= MAX_OUTPUT_CHARS + 512) stderr += chunk;
    });

    child.on('error', error => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      reject(new UserError(`Could not run command: ${error.message}`));
    });

    child.on('close', code => {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);

      if (aborted) {
        resolve('Command was cancelled.');
        return;
      }

      const parts: string[] = [];
      if (timedOut) {
        parts.push(`Command timed out after ${Math.round(timeoutMs / 1000)}s.`);
      } else {
        parts.push(`Exit code: ${code ?? 'unknown'}`);
      }
      if (stdout.trim()) parts.push(`STDOUT:\n${truncateOutput(stdout.trim())}`);
      if (stderr.trim()) parts.push(`STDERR:\n${truncateOutput(stderr.trim())}`);
      if (!stdout.trim() && !stderr.trim()) parts.push('(no output)');

      resolve(parts.join('\n\n'));
    });
  });
}

export const shellTools: ToolSpec[] = [
  {
    name: 'run_command',
    activityLabel: 'Running command...',
    riskLevel: 'destructive',
    definition: {
      type: 'function',
      function: {
        name: 'run_command',
        description:
          'Run a PowerShell command on the user machine (opt-in feature, disabled by default in Settings). Always requires explicit inline user confirmation showing the exact command and directory.',
        parameters: {
          type: 'object',
          properties: {
            command: {
              type: 'string',
              description: 'Exact PowerShell command to execute.',
            },
            cwd: {
              type: 'string',
              description: 'Optional working directory path.',
            },
            timeout_seconds: {
              type: 'number',
              description: 'Optional timeout in seconds (1 to 60, default 15).',
            },
          },
          required: ['command'],
        },
      },
    },
    execute: guardedTool((args, { settings, confirm, signal }) =>
      executeShellCommand(args, {
        enabled: settings.shellCommandEnabled === true,
        ...(settings.startDirectory ? { startDirectory: settings.startDirectory } : {}),
        ...(confirm ? { confirm } : {}),
        ...(signal ? { signal } : {}),
      })
    ),
  },
];
