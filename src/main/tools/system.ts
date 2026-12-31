import { spawn } from 'child_process';
import * as os from 'os';

import type { ToolSpec } from './types';

const SYSTEM_USAGE_CACHE_MS = 2500;

interface WindowsSystemUsageData {
  gpuAdapters?:
    Array<{ Name: string; DriverVersion?: string }> | { Name: string; DriverVersion?: string };
  gpuEngines?:
    | Array<{ Name: string; UtilizationPercentage: number }>
    | { Name: string; UtilizationPercentage: number };
  gpuCounterError?: string | null;
  disks?:
    | Array<{ DeviceID: string; VolumeName: string; Size: number; FreeSpace: number }>
    | { DeviceID: string; VolumeName: string; Size: number; FreeSpace: number };
  batteries?:
    | Array<{ Name: string; EstimatedChargeRemaining: number; BatteryStatus: number }>
    | { Name: string; EstimatedChargeRemaining: number; BatteryStatus: number };
}

function toArray<T>(value: T | T[] | undefined): T[] {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function sampleCpuUsage(): { idle: number; total: number } {
  return os.cpus().reduce(
    (total, cpu) => {
      const times = cpu.times;
      total.idle += times.idle;
      total.total += times.user + times.nice + times.sys + times.idle + times.irq;
      return total;
    },
    { idle: 0, total: 0 }
  );
}

async function getCpuUsage(): Promise<number> {
  const before = sampleCpuUsage();
  await new Promise(resolve => setTimeout(resolve, 250));
  const after = sampleCpuUsage();
  const total = after.total - before.total;
  const idle = after.idle - before.idle;

  if (total <= 0) {
    throw new Error('CPU usage could not be sampled.');
  }

  return Math.round(((total - idle) / total) * 1000) / 10;
}

function runPowerShell(script: string, timeoutMs = 15_000): Promise<unknown> {
  if (process.platform !== 'win32') {
    throw new Error('System monitoring through PowerShell is only available on Windows.');
  }

  return new Promise((resolve, reject) => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true }
    );
    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (error: Error) => {
      clearTimeout(timer);
      reject(new Error(`Could not start PowerShell: ${error.message}`));
    });
    child.on('close', (code: number | null) => {
      clearTimeout(timer);

      if (timedOut) {
        reject(new Error('System monitoring timed out while querying Windows.'));
        return;
      }
      if (code !== 0) {
        reject(
          new Error(
            `Windows system query failed: ${stderr.trim() || `PowerShell exited with code ${code}.`}`
          )
        );
        return;
      }

      try {
        resolve(JSON.parse(stdout.trim()));
      } catch {
        reject(
          new Error(`Windows system query returned invalid data: ${stderr.trim() || stdout.trim()}`)
        );
      }
    });
  });
}

const BATTERY_STATUS_LABELS: Record<number, string> = {
  0: 'Unknown',
  1: 'Discharging',
  2: 'Connected to AC',
  3: 'Fully charged',
  4: 'Low',
  5: 'Critical',
  6: 'Charging',
  7: 'Charging (high)',
  8: 'Charging (low)',
  9: 'Charging (critical)',
  10: 'Undefined',
  11: 'Partially charged',
};

async function sampleSystemUsage(): Promise<string> {
  const script = [
    '$ErrorActionPreference = "Stop"',
    '$gpuAdapters = @(Get-CimInstance Win32_VideoController | Select-Object Name, DriverVersion)',
    '$gpuCounterError = $null',
    'try {',
    '  $gpuEngines = @(Get-CimInstance -Namespace root/cimv2 -ClassName Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine -ErrorAction Stop | Where-Object { $_.UtilizationPercentage -gt 0 } | Sort-Object UtilizationPercentage -Descending | Select-Object -First 12 Name, UtilizationPercentage)',
    '} catch {',
    '  $gpuEngines = @()',
    '  $gpuCounterError = $_.Exception.Message',
    '}',
    '$disks = @(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID, VolumeName, Size, FreeSpace)',
    '$batteries = @(Get-CimInstance Win32_Battery | Select-Object Name, EstimatedChargeRemaining, BatteryStatus)',
    '[PSCustomObject]@{ gpuAdapters = $gpuAdapters; gpuEngines = $gpuEngines; gpuCounterError = $gpuCounterError; disks = $disks; batteries = $batteries } | ConvertTo-Json -Depth 5 -Compress',
  ].join('; ');

  const [cpuPercent, rawWindowsData] = await Promise.all([getCpuUsage(), runPowerShell(script)]);
  const windowsData = rawWindowsData as WindowsSystemUsageData;
  const totalMemory = os.totalmem();
  const freeMemory = os.freemem();

  const gpuAdapters = toArray(windowsData.gpuAdapters);
  const gpuEngines = toArray(windowsData.gpuEngines);
  const disks = toArray(windowsData.disks);
  const batteries = toArray(windowsData.batteries);

  return JSON.stringify(
    {
      cpu: { usagePercent: cpuPercent, logicalProcessors: os.cpus().length },
      memory: {
        totalGB: Math.round((totalMemory / 1024 ** 3) * 10) / 10,
        usedGB: Math.round(((totalMemory - freeMemory) / 1024 ** 3) * 10) / 10,
        usagePercent: Math.round(((totalMemory - freeMemory) / totalMemory) * 1000) / 10,
      },
      gpu: {
        adapters: gpuAdapters,
        activeEngines: gpuEngines.map(engine => {
          const name = engine.Name ?? '';
          const processId = /(?:^|_)pid_(\d+)(?:_|$)/.exec(name);
          const engineType = /(?:^|_)engtype_(.+)$/.exec(name);

          return {
            processId: processId ? Number(processId[1]) : undefined,
            engineType: engineType ? engineType[1] : name,
            utilizationPercent: engine.UtilizationPercentage,
          };
        }),
        utilizationNote: windowsData.gpuCounterError
          ? `GPU utilization counters unavailable: ${windowsData.gpuCounterError}`
          : 'GPU usage is reported per engine. Percentages may total over 100%; processId identifies the owning process when available.',
      },
      disks: disks.map(disk => ({
        drive: disk.DeviceID,
        label: disk.VolumeName,
        totalGB: Math.round((disk.Size / 1024 ** 3) * 10) / 10,
        freeGB: Math.round((disk.FreeSpace / 1024 ** 3) * 10) / 10,
        usagePercent: Math.round(((disk.Size - disk.FreeSpace) / disk.Size) * 1000) / 10,
      })),
      batteries: batteries.map(battery => ({
        name: battery.Name,
        chargePercent: battery.EstimatedChargeRemaining,
        statusCode: battery.BatteryStatus,
        status: BATTERY_STATUS_LABELS[battery.BatteryStatus] ?? 'Unknown',
      })),
      batteryNote: batteries.length === 0 ? 'No battery detected.' : undefined,
    },
    null,
    2
  );
}

let cachedSystemUsage: { expiresAt: number; payload: string } | null = null;
let pendingSystemUsage: Promise<string> | null = null;

async function getSystemUsage(): Promise<string> {
  if (cachedSystemUsage && Date.now() < cachedSystemUsage.expiresAt) {
    return cachedSystemUsage.payload;
  }

  pendingSystemUsage ??= sampleSystemUsage()
    .then(payload => {
      cachedSystemUsage = {
        expiresAt: Date.now() + SYSTEM_USAGE_CACHE_MS,
        payload,
      };
      return payload;
    })
    .finally(() => {
      pendingSystemUsage = null;
    });

  return pendingSystemUsage;
}

async function listResourceProcesses(limitArg: unknown): Promise<string> {
  const boundedLimit =
    typeof limitArg === 'number' && Number.isInteger(limitArg)
      ? Math.min(20, Math.max(1, limitArg))
      : 10;

  const script = [
    '$ErrorActionPreference = "Stop"',
    `$limit = ${boundedLimit}`,
    '$processorCount = [Environment]::ProcessorCount',
    '$before = @{}',
    'Get-Process | ForEach-Object { if ($null -ne $_.CPU) { $before[$_.Id] = [double]$_.CPU } }',
    '$timer = [Diagnostics.Stopwatch]::StartNew()',
    'Start-Sleep -Milliseconds 1000',
    '$timer.Stop()',
    '$elapsedSeconds = [Math]::Max($timer.Elapsed.TotalSeconds, 0.001)',
    '$all = @(Get-Process | ForEach-Object {',
    '  $cpuPercent = 0.0',
    '  if ($before.ContainsKey($_.Id) -and $null -ne $_.CPU) { $cpuPercent = [Math]::Max(0, (([double]$_.CPU - $before[$_.Id]) / $elapsedSeconds / $processorCount) * 100) }',
    '  [PSCustomObject]@{ name = $_.ProcessName; pid = $_.Id; cpuPercent = [Math]::Round($cpuPercent, 1); memoryMB = [Math]::Round($_.WorkingSet64 / 1MB, 1) }',
    '})',
    '[PSCustomObject]@{ processCount = $all.Count; sampleSeconds = [Math]::Round($elapsedSeconds, 2); topCpu = @($all | Sort-Object cpuPercent -Descending | Select-Object -First $limit); topMemory = @($all | Sort-Object memoryMB -Descending | Select-Object -First $limit) } | ConvertTo-Json -Depth 5 -Compress',
  ].join('; ');

  return JSON.stringify(await runPowerShell(script, 20_000), null, 2);
}

async function checkNetworkConnectivity(): Promise<string> {
  const interfaces = Object.entries(os.networkInterfaces()).flatMap(([name, addresses]) =>
    (addresses ?? [])
      .filter(address => !address.internal)
      .map(address => ({ name, address: address.address, family: address.family }))
  );
  const startedAt = Date.now();

  try {
    const response = await fetch('https://www.google.com/generate_204', {
      method: 'HEAD',
      signal: AbortSignal.timeout(5000),
    });
    return JSON.stringify(
      {
        internetConnected: response.ok,
        statusCode: response.status,
        latencyMs: Date.now() - startedAt,
        interfaces,
      },
      null,
      2
    );
  } catch (error) {
    console.error('Network connectivity check failed:', error);
    return JSON.stringify(
      {
        internetConnected: false,
        error:
          (error as { name?: string }).name === 'TimeoutError'
            ? 'Timed out while checking internet access.'
            : 'Could not reach the connectivity check service.',
        interfaces,
      },
      null,
      2
    );
  }
}

export const systemTools: ToolSpec[] = [
  {
    name: 'get_system_usage',
    activityLabel: 'Checking system usage...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'get_system_usage',
        description:
          'Check current CPU, RAM, GPU, disk, and battery usage. ' +
          'Report unavailable metrics clearly instead of guessing.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
    execute: () => getSystemUsage(),
  },
  {
    name: 'list_resource_processes',
    activityLabel: 'Finding resource-heavy processes...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'list_resource_processes',
        description:
          'Find running processes using the most CPU or memory. ' +
          'CPU usage is measured over a short sample; memory is the current working set.',
        parameters: {
          type: 'object',
          properties: {
            limit: {
              type: 'integer',
              description: 'Maximum number of processes in each list, from 1 to 20.',
            },
          },
          required: [],
        },
      },
    },
    execute: args => listResourceProcesses(args['limit']),
  },
  {
    name: 'check_network_connectivity',
    activityLabel: 'Checking network connectivity...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'check_network_connectivity',
        description:
          'Check whether the computer can reach the internet and list active network interfaces.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
    execute: () => checkNetworkConnectivity(),
  },
];
