import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { randomUUID } from 'crypto';

interface QueuedCommand {
  script: string;
  timeoutMs: number;
  resolve: (output: string) => void;
  reject: (error: Error) => void;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const IDLE_RESTART_ERROR = 'PowerShell worker stopped unexpectedly.';

/**
 * Persistent background PowerShell worker for Windows.
 * Eliminates the 400–900ms cold-start cost of spawning powershell.exe per tool call
 * by keeping one hidden interactive-less PowerShell loop alive over UTF-8 stdio.
 */
export class PersistentPowerShellWorker {
  private child: ChildProcessWithoutNullStreams | null = null;
  private queue: QueuedCommand[] = [];
  private active: {
    cmd: QueuedCommand;
    marker: string;
    buffer: string;
    timer: NodeJS.Timeout;
  } | null = null;
  private disposed = false;

  private ensureChild(): ChildProcessWithoutNullStreams {
    if (process.platform !== 'win32') {
      throw new Error('PowerShell worker is only available on Windows.');
    }
    if (this.child && !this.child.killed && this.child.exitCode === null) {
      return this.child;
    }

    const initLoop = [
      '[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)',
      '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
      '$OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
      'while ($true) {',
      '  $line = [Console]::In.ReadLine()',
      '  if ($null -eq $line) { break }',
      '  if ([string]::IsNullOrWhiteSpace($line)) { continue }',
      '  try {',
      '    $req = $line | ConvertFrom-Json',
      '    $marker = [string]$req.m',
      '    $code = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([string]$req.c))',
      '    $ErrorActionPreference = "Stop"',
      '    try {',
      '      $res = & ([ScriptBlock]::Create($code)) | Out-String',
      '      $out = [PSCustomObject]@{ ok = $true; data = $res.Trim() } | ConvertTo-Json -Compress',
      '    } catch {',
      '      $out = [PSCustomObject]@{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress',
      '    }',
      '    [Console]::Out.WriteLine("$marker|$out")',
      '    [Console]::Out.Flush()',
      '  } catch {',
      '    # Ignore malformed framing lines',
      '  }',
      '}',
    ].join('\n');

    const encodedLoop = Buffer.from(initLoop, 'utf16le').toString('base64');
    const child = spawn(
      'powershell.exe',
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
        encodedLoop,
      ],
      {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      }
    );

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', (chunk: string) => {
      if (!this.active) return;
      this.active.buffer += chunk;

      const lines = this.active.buffer.split(/\r?\n/);
      this.active.buffer = lines.pop() ?? '';

      const prefix = `${this.active.marker}|`;
      for (const line of lines) {
        if (!line.startsWith(prefix)) continue;
        const jsonPart = line.slice(prefix.length);
        const current = this.active;
        this.active = null;
        clearTimeout(current.timer);

        try {
          const parsed = JSON.parse(jsonPart) as { ok?: boolean; data?: string; error?: string };
          if (parsed.ok) {
            current.cmd.resolve(parsed.data ?? '');
          } else {
            current.cmd.reject(new Error(parsed.error ?? 'PowerShell command failed.'));
          }
        } catch {
          current.cmd.reject(new Error(`PowerShell worker returned malformed frame: ${jsonPart}`));
        }
        this.pump();
        return;
      }
    });

    const handleExit = (reason: string) => {
      if (this.child === child) {
        this.child = null;
      }
      if (this.active) {
        const current = this.active;
        this.active = null;
        clearTimeout(current.timer);
        current.cmd.reject(new Error(reason));
      }
      if (this.disposed) {
        while (this.queue.length > 0) {
          this.queue.shift()!.reject(new Error(reason));
        }
      } else {
        this.pump();
      }
    };

    child.on('error', err => handleExit(`Could not start PowerShell worker: ${err.message}`));
    child.on('close', () => handleExit(IDLE_RESTART_ERROR));

    this.child = child;
    return child;
  }

  private pump(): void {
    if (this.disposed || this.active || this.queue.length === 0) return;

    const cmd = this.queue.shift()!;
    let child: ChildProcessWithoutNullStreams;
    try {
      child = this.ensureChild();
    } catch (error) {
      cmd.reject(error instanceof Error ? error : new Error(String(error)));
      this.pump();
      return;
    }

    const marker = `__CAPRI_${randomUUID().replace(/-/g, '')}__`;
    const timer = setTimeout(() => {
      if (this.active?.marker !== marker) return;
      const current = this.active;
      this.active = null;
      try {
        child.kill();
      } catch {
        // ignore
      }
      if (this.child === child) this.child = null;
      current.cmd.reject(new Error('Windows system query timed out.'));
      this.pump();
    }, cmd.timeoutMs);

    this.active = { cmd, marker, buffer: '', timer };

    const frame = JSON.stringify({
      m: marker,
      c: Buffer.from(cmd.script, 'utf8').toString('base64'),
    });

    try {
      child.stdin.write(`${frame}\n`, 'utf8');
    } catch (error) {
      clearTimeout(timer);
      this.active = null;
      cmd.reject(error instanceof Error ? error : new Error(String(error)));
      this.pump();
    }
  }

  run(script: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
    if (this.disposed) {
      return Promise.reject(new Error('PowerShell worker has been shut down.'));
    }
    if (process.platform !== 'win32') {
      return Promise.reject(new Error('Windows PowerShell tools are only available on Windows.'));
    }

    return new Promise((resolve, reject) => {
      this.queue.push({ script, timeoutMs, resolve, reject });
      this.pump();
    });
  }

  async runJson<T = unknown>(script: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
    const raw = (await this.run(script, timeoutMs)).trim();
    if (!raw) return {} as T;
    try {
      return JSON.parse(raw) as T;
    } catch {
      throw new Error(`Windows query returned invalid JSON: ${raw.slice(0, 200)}`);
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.active) {
      clearTimeout(this.active.timer);
      this.active.cmd.reject(new Error('PowerShell worker shut down.'));
      this.active = null;
    }
    while (this.queue.length > 0) {
      this.queue.shift()!.reject(new Error('PowerShell worker shut down.'));
    }
    if (this.child) {
      try {
        this.child.stdin.end();
        this.child.kill();
      } catch {
        // ignore
      }
      this.child = null;
    }
  }
}

let sharedWorker: PersistentPowerShellWorker | null = null;

export function getPowerShellWorker(): PersistentPowerShellWorker {
  sharedWorker ??= new PersistentPowerShellWorker();
  return sharedWorker;
}

export function disposePowerShellWorker(): void {
  sharedWorker?.dispose();
  sharedWorker = null;
}

export function runPowerShell(script: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
  return getPowerShellWorker().run(script, timeoutMs);
}

export function runPowerShellJson<T = unknown>(
  script: string,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<T> {
  return getPowerShellWorker().runJson<T>(script, timeoutMs);
}
