import { runPowerShellJson } from '../os/psWorker';
import { guardedTool, UserError, type ToolConfirmFn, type ToolSpec } from './types';

function escapePsSingle(value: string): string {
  return value.replace(/'/g, "''");
}

/**
 * CoreAudio COM interop compiled once inside the persistent PowerShell worker.
 * Gives instant get/set master volume and mute without external binaries.
 */
const AUDIO_HELPER_INIT = `
if (-not ([System.Management.Automation.PSTypeName]'CapriAudio').Type) {
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
  int f(); int g(); int h(); int i();
  int SetMasterVolumeLevelScalar(float fLevel, Guid pguidEventContext);
  int j();
  int GetMasterVolumeLevelScalar(out float pfLevel);
  int k(); int l(); int m(); int n();
  int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, Guid pguidEventContext);
  int GetMute(out bool pbMute);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
  int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
  int f();
  int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumeratorComObject { }

public static class CapriAudio {
  private static IAudioEndpointVolume GetVol() {
    var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumeratorComObject());
    IMMDevice device;
    Marshal.ThrowExceptionForHR(enumerator.GetDefaultAudioEndpoint(0, 1, out device));
    Guid iid = typeof(IAudioEndpointVolume).GUID;
    object obj;
    Marshal.ThrowExceptionForHR(device.Activate(ref iid, 23, IntPtr.Zero, out obj));
    return (IAudioEndpointVolume)obj;
  }

  public static int GetVolume() {
    float level;
    Marshal.ThrowExceptionForHR(GetVol().GetMasterVolumeLevelScalar(out level));
    return (int)Math.Round(level * 100.0);
  }

  public static bool GetMute() {
    bool muted;
    Marshal.ThrowExceptionForHR(GetVol().GetMute(out muted));
    return muted;
  }

  public static void SetVolume(int percent) {
    float scalar = Math.Max(0f, Math.Min(1f, percent / 100f));
    Marshal.ThrowExceptionForHR(GetVol().SetMasterVolumeLevelScalar(scalar, Guid.Empty));
  }

  public static void SetMute(bool muted) {
    Marshal.ThrowExceptionForHR(GetVol().SetMute(muted, Guid.Empty));
  }

  [DllImport("user32.dll")]
  private static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

  public static void SendMediaKey(byte vk) {
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 2, UIntPtr.Zero);
  }
}
"@
}
`;

const WINDOW_HELPER_INIT = `
if (-not ([System.Management.Automation.PSTypeName]'CapriWindow').Type) {
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public class CapriWinInfo {
  public long Handle;
  public int Pid;
  public string ProcessName;
  public string Title;
  public bool IsMinimized;
  public bool IsMaximized;
}

public static class CapriWindow {
  private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] private static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] private static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
  [DllImport("user32.dll")] private static extern bool SystemParametersInfo(uint uiAction, uint uiParam, out RECT pvParam, uint fWinIni);
  [DllImport("user32.dll")] private static extern bool LockWorkStation();

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

  public static List<CapriWinInfo> List() {
    var list = new List<CapriWinInfo>();
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      int len = GetWindowTextLength(hWnd);
      if (len <= 0) return true;
      var sb = new StringBuilder(len + 1);
      GetWindowText(hWnd, sb, sb.Capacity);
      string title = sb.ToString().Trim();
      if (string.IsNullOrEmpty(title)) return true;
      uint pid;
      GetWindowThreadProcessId(hWnd, out pid);
      string procName = "";
      try { procName = Process.GetProcessById((int)pid).ProcessName; } catch { }
      list.Add(new CapriWinInfo {
        Handle = hWnd.ToInt64(),
        Pid = (int)pid,
        ProcessName = procName,
        Title = title,
        IsMinimized = IsIconic(hWnd),
        IsMaximized = IsZoomed(hWnd)
      });
      return true;
    }, IntPtr.Zero);
    return list;
  }

  public static void Focus(long handle) {
    IntPtr h = new IntPtr(handle);
    if (IsIconic(h)) ShowWindow(h, 9);
    SetForegroundWindow(h);
  }

  public static void Minimize(long handle) { ShowWindow(new IntPtr(handle), 6); }
  public static void Maximize(long handle) { ShowWindow(new IntPtr(handle), 3); }
  public static void Restore(long handle) { ShowWindow(new IntPtr(handle), 9); }
  public static void Close(long handle) { PostMessage(new IntPtr(handle), 0x0010, IntPtr.Zero, IntPtr.Zero); }

  public static void Snap(long handle, bool left) {
    IntPtr h = new IntPtr(handle);
    RECT work;
    SystemParametersInfo(0x0030, 0, out work, 0);
    ShowWindow(h, 9);
    int w = (work.Right - work.Left) / 2;
    int hgt = work.Bottom - work.Top;
    int x = left ? work.Left : work.Left + w;
    MoveWindow(h, x, work.Top, w, hgt, true);
    SetForegroundWindow(h);
  }

  public static void Lock() { LockWorkStation(); }
}
"@
}
`;

const MEDIA_VK: Record<string, number> = {
  play_pause: 0xb3,
  next: 0xb0,
  previous: 0xb1,
  stop: 0xb2,
};

async function getAudioStatus(): Promise<string> {
  const script = `${AUDIO_HELPER_INIT}
[PSCustomObject]@{ volumePercent = [CapriAudio]::GetVolume(); muted = [CapriAudio]::GetMute() } | ConvertTo-Json -Compress`;
  const result = await runPowerShellJson<{ volumePercent: number; muted: boolean }>(script);
  return JSON.stringify(result);
}

async function setSystemVolume(args: Record<string, unknown>): Promise<string> {
  const volume = args['volume'];
  const muted = args['muted'];
  const delta = args['delta'];

  if (volume === undefined && muted === undefined && delta === undefined) {
    throw new UserError('Provide a volume (0-100), delta (e.g. +10 or -10), or muted flag.');
  }

  const lines = [AUDIO_HELPER_INIT];
  if (typeof volume === 'number' && Number.isFinite(volume)) {
    const clamped = Math.max(0, Math.min(100, Math.round(volume)));
    lines.push(`[CapriAudio]::SetVolume(${clamped})`);
  } else if (typeof delta === 'number' && Number.isFinite(delta)) {
    const step = Math.round(delta);
    lines.push(`$cur = [CapriAudio]::GetVolume(); [CapriAudio]::SetVolume($cur + (${step}))`);
  }

  if (typeof muted === 'boolean') {
    lines.push(`[CapriAudio]::SetMute($${muted ? 'true' : 'false'})`);
  }

  lines.push(
    '[PSCustomObject]@{ volumePercent = [CapriAudio]::GetVolume(); muted = [CapriAudio]::GetMute() } | ConvertTo-Json -Compress'
  );

  const result = await runPowerShellJson<{ volumePercent: number; muted: boolean }>(
    lines.join('\n')
  );
  return JSON.stringify(result);
}

async function controlMedia(args: Record<string, unknown>): Promise<string> {
  const action = typeof args['action'] === 'string' ? args['action'].trim().toLowerCase() : '';
  const vk = MEDIA_VK[action];
  if (!vk) {
    throw new UserError('Action must be one of: play_pause, next, previous, stop.');
  }

  const script = `${AUDIO_HELPER_INIT}
[CapriAudio]::SendMediaKey(${vk})
[PSCustomObject]@{ ok = $true; action = '${escapePsSingle(action)}' } | ConvertTo-Json -Compress`;
  const result = await runPowerShellJson(script);
  return JSON.stringify(result);
}

async function getNowPlaying(): Promise<string> {
  const script = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function AwaitOp($op, $resultType) {
  $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($op))
  $task.Wait(4000) | Out-Null
  return $task.Result
}
[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime] | Out-Null
$mgr = AwaitOp ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$session = if ($mgr) { $mgr.GetCurrentSession() } else { $null }
if (-not $session) {
  [PSCustomObject]@{ playing = $false; message = 'No active media session.' } | ConvertTo-Json -Compress
} else {
  $props = AwaitOp ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
  $info = $session.GetPlaybackInfo()
  [PSCustomObject]@{
    playing = ($info.PlaybackStatus.ToString() -eq 'Playing')
    status = $info.PlaybackStatus.ToString()
    title = $props.Title
    artist = $props.Artist
    album = $props.AlbumTitle
    sourceApp = $session.SourceAppUserModelId
  } | ConvertTo-Json -Compress
}
`;
  const result = await runPowerShellJson(script, 10_000);
  return JSON.stringify(result);
}

interface OpenWindowEntry {
  Handle: number;
  Pid: number;
  ProcessName: string;
  Title: string;
  IsMinimized: boolean;
  IsMaximized: boolean;
}

async function listOpenWindows(): Promise<string> {
  const script = `${WINDOW_HELPER_INIT}
@([CapriWindow]::List() | Where-Object { $_.ProcessName -ne 'TextInputHost' } | Select-Object -First 40) | ConvertTo-Json -Compress`;
  const raw = await runPowerShellJson<OpenWindowEntry | OpenWindowEntry[]>(script);
  const windows = Array.isArray(raw) ? raw : raw && 'Handle' in raw ? [raw] : [];
  if (windows.length === 0) return 'No open windows found.';

  return JSON.stringify(
    windows.map(w => ({
      title: w.Title,
      process: w.ProcessName,
      pid: w.Pid,
      state: w.IsMinimized ? 'minimized' : w.IsMaximized ? 'maximized' : 'normal',
    }))
  );
}

async function controlWindow(
  args: Record<string, unknown>,
  confirm?: ToolConfirmFn
): Promise<string> {
  const target = typeof args['target'] === 'string' ? args['target'].trim() : '';
  const action = typeof args['action'] === 'string' ? args['action'].trim().toLowerCase() : '';

  if (!target) throw new UserError('Specify a window title or app/process name.');
  const allowedActions = [
    'focus',
    'minimize',
    'maximize',
    'restore',
    'snap_left',
    'snap_right',
    'close',
    'force_close',
  ];
  if (!allowedActions.includes(action)) {
    throw new UserError(`Action must be one of: ${allowedActions.join(', ')}.`);
  }

  const listScript = `${WINDOW_HELPER_INIT}
@([CapriWindow]::List()) | ConvertTo-Json -Compress`;
  const raw = await runPowerShellJson<OpenWindowEntry | OpenWindowEntry[]>(listScript);
  const windows = Array.isArray(raw) ? raw : raw && 'Handle' in raw ? [raw] : [];
  const needle = target.toLowerCase();

  const matches = windows.filter(
    w =>
      w.ProcessName.toLowerCase() === needle ||
      w.Title.toLowerCase().includes(needle) ||
      w.ProcessName.toLowerCase().includes(needle)
  );

  if (matches.length === 0) {
    return `No open window matching "${target}" was found.`;
  }

  const chosen =
    matches.find(w => w.ProcessName.toLowerCase() === needle) ??
    matches.find(w => w.Title.toLowerCase() === needle) ??
    matches[0]!;

  if (action === 'force_close') {
    if (!confirm) {
      throw new UserError('Confirmation is required to force-close an application.');
    }
    const approved = await confirm({
      toolName: 'control_window',
      title: `Force close ${chosen.ProcessName}?`,
      detail: `Process: ${chosen.ProcessName} (PID ${chosen.Pid})\nWindow: ${chosen.Title}\nUnsaved work may be lost.`,
      risk: 'destructive',
    });
    if (!approved) return `Cancelled force-closing ${chosen.ProcessName}.`;

    await runPowerShellJson(
      `Stop-Process -Id ${chosen.Pid} -Force; [PSCustomObject]@{ ok = $true } | ConvertTo-Json -Compress`
    );
    return `Force-closed ${chosen.ProcessName} (${chosen.Title}).`;
  }

  let invoke = '';
  switch (action) {
    case 'focus':
      invoke = `[CapriWindow]::Focus(${chosen.Handle})`;
      break;
    case 'minimize':
      invoke = `[CapriWindow]::Minimize(${chosen.Handle})`;
      break;
    case 'maximize':
      invoke = `[CapriWindow]::Maximize(${chosen.Handle})`;
      break;
    case 'restore':
      invoke = `[CapriWindow]::Restore(${chosen.Handle})`;
      break;
    case 'snap_left':
      invoke = `[CapriWindow]::Snap(${chosen.Handle}, $true)`;
      break;
    case 'snap_right':
      invoke = `[CapriWindow]::Snap(${chosen.Handle}, $false)`;
      break;
    case 'close':
      invoke = `[CapriWindow]::Close(${chosen.Handle})`;
      break;
  }

  await runPowerShellJson(
    `${WINDOW_HELPER_INIT}\n${invoke}\n[PSCustomObject]@{ ok = $true } | ConvertTo-Json -Compress`
  );
  return `Performed "${action}" on "${chosen.Title}" (${chosen.ProcessName}).`;
}

async function systemPower(
  args: Record<string, unknown>,
  confirm?: ToolConfirmFn
): Promise<string> {
  const action = typeof args['action'] === 'string' ? args['action'].trim().toLowerCase() : '';
  if (!['lock', 'sleep', 'restart', 'shutdown'].includes(action)) {
    throw new UserError('Action must be one of: lock, sleep, restart, shutdown.');
  }

  if (action === 'lock') {
    await runPowerShellJson(
      `${WINDOW_HELPER_INIT}\n[CapriWindow]::Lock()\n[PSCustomObject]@{ ok = $true } | ConvertTo-Json -Compress`
    );
    return 'Locked the PC.';
  }

  if (!confirm) {
    throw new UserError(`Confirmation is required before ${action}.`);
  }
  const labels: Record<string, string> = {
    sleep: 'Put this PC to sleep?',
    restart: 'Restart this PC now?',
    shutdown: 'Shut down this PC now?',
  };
  const approved = await confirm({
    toolName: 'system_power',
    title: labels[action]!,
    detail: `Action: ${action}. Save any open work before approving.`,
    risk: 'destructive',
  });
  if (!approved) return `Cancelled ${action}.`;

  if (action === 'sleep') {
    await runPowerShellJson(
      `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::Suspend, $false, $false) | Out-Null; [PSCustomObject]@{ ok = $true } | ConvertTo-Json -Compress`
    );
    return 'Putting the PC to sleep.';
  }

  if (action === 'restart') {
    await runPowerShellJson(
      `Start-Process shutdown.exe -ArgumentList '/r /t 2' -WindowStyle Hidden; [PSCustomObject]@{ ok = $true } | ConvertTo-Json -Compress`
    );
    return 'Restarting the PC in 2 seconds.';
  }

  await runPowerShellJson(
    `Start-Process shutdown.exe -ArgumentList '/s /t 2' -WindowStyle Hidden; [PSCustomObject]@{ ok = $true } | ConvertTo-Json -Compress`
  );
  return 'Shutting down the PC in 2 seconds.';
}

async function screenBrightness(args: Record<string, unknown>): Promise<string> {
  const level = args['level'];
  if (level === undefined || level === null) {
    const script = `
$b = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightness -ErrorAction Stop | Select-Object -First 1
[PSCustomObject]@{ brightnessPercent = [int]$b.CurrentBrightness } | ConvertTo-Json -Compress`;
    const res = await runPowerShellJson<{ brightnessPercent: number }>(script);
    return JSON.stringify(res);
  }

  if (typeof level !== 'number' || !Number.isFinite(level)) {
    throw new UserError('Brightness level must be a number from 0 to 100.');
  }
  const clamped = Math.max(0, Math.min(100, Math.round(level)));
  const script = `
$m = Get-CimInstance -Namespace root/WMI -ClassName WmiMonitorBrightnessMethods -ErrorAction Stop | Select-Object -First 1
Invoke-CimMethod -InputObject $m -MethodName WmiSetBrightness -Arguments @{ Timeout = [uint32]1; Brightness = [byte]${clamped} } | Out-Null
[PSCustomObject]@{ brightnessPercent = ${clamped} } | ConvertTo-Json -Compress`;
  const res = await runPowerShellJson<{ brightnessPercent: number }>(script);
  return JSON.stringify(res);
}

export const osControlTools: ToolSpec[] = [
  {
    name: 'get_audio_status',
    activityLabel: 'Checking volume...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'get_audio_status',
        description: 'Get the current Windows master system volume percentage and mute state.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
    execute: guardedTool(() => getAudioStatus()),
  },
  {
    name: 'set_system_volume',
    activityLabel: 'Adjusting volume...',
    riskLevel: 'write',
    definition: {
      type: 'function',
      function: {
        name: 'set_system_volume',
        description:
          'Set Windows system volume (0 to 100), adjust it relatively with delta (e.g. 10 or -15), or mute/unmute system audio.',
        parameters: {
          type: 'object',
          properties: {
            volume: { type: 'number', description: 'Target volume percentage from 0 to 100.' },
            delta: { type: 'number', description: 'Relative volume change, e.g. 10 or -15.' },
            muted: { type: 'boolean', description: 'True to mute system audio, false to unmute.' },
          },
          required: [],
        },
      },
    },
    execute: guardedTool(args => setSystemVolume(args)),
  },
  {
    name: 'control_media',
    activityLabel: 'Controlling media...',
    riskLevel: 'write',
    definition: {
      type: 'function',
      function: {
        name: 'control_media',
        description:
          'Control active system media playback (play/pause, next track, previous track, or stop).',
        parameters: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: ['play_pause', 'next', 'previous', 'stop'],
              description: 'Media transport command to send.',
            },
          },
          required: ['action'],
        },
      },
    },
    execute: guardedTool(args => controlMedia(args)),
  },
  {
    name: 'get_now_playing',
    activityLabel: 'Checking now playing...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'get_now_playing',
        description:
          'Read the currently playing media track title, artist, and status from Windows.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
    execute: guardedTool(() => getNowPlaying()),
  },
  {
    name: 'list_open_windows',
    activityLabel: 'Listing open windows...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'list_open_windows',
        description:
          'List currently open visible desktop windows with their title, process name, and state.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
    execute: guardedTool(() => listOpenWindows()),
  },
  {
    name: 'control_window',
    activityLabel: 'Managing window...',
    riskLevel: 'write',
    definition: {
      type: 'function',
      function: {
        name: 'control_window',
        description:
          'Focus, minimize, maximize, restore, snap left/right, gracefully close, or force-close an open window by title or process name. Force-closing always prompts for confirmation.',
        parameters: {
          type: 'object',
          properties: {
            target: {
              type: 'string',
              description: 'Window title substring or process name (e.g. "Spotify", "chrome").',
            },
            action: {
              type: 'string',
              enum: [
                'focus',
                'minimize',
                'maximize',
                'restore',
                'snap_left',
                'snap_right',
                'close',
                'force_close',
              ],
              description: 'Window action to perform.',
            },
          },
          required: ['target', 'action'],
        },
      },
    },
    execute: guardedTool((args, { confirm }) => controlWindow(args, confirm)),
  },
  {
    name: 'system_power',
    activityLabel: 'Updating power state...',
    riskLevel: 'destructive',
    definition: {
      type: 'function',
      function: {
        name: 'system_power',
        description:
          'Lock the PC, put it to sleep, restart, or shut down. Sleep, restart, and shutdown always require user confirmation.',
        parameters: {
          type: 'object',
          properties: {
            action: {
              type: 'string',
              enum: ['lock', 'sleep', 'restart', 'shutdown'],
              description: 'Power action to perform.',
            },
          },
          required: ['action'],
        },
      },
    },
    execute: guardedTool((args, { confirm }) => systemPower(args, confirm)),
  },
  {
    name: 'screen_brightness',
    activityLabel: 'Checking display brightness...',
    riskLevel: 'write',
    definition: {
      type: 'function',
      function: {
        name: 'screen_brightness',
        description:
          'Get or set the built-in display brightness (0 to 100) on supported laptops/monitors. Omit level to read current brightness.',
        parameters: {
          type: 'object',
          properties: {
            level: {
              type: 'number',
              description: 'Optional target brightness from 0 to 100.',
            },
          },
          required: [],
        },
      },
    },
    execute: guardedTool(args => screenBrightness(args)),
  },
];
