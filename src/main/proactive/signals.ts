import { execFile } from 'child_process';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';

import type { AppSettings } from '../../shared/types';

const execFileAsync = promisify(execFile);

export interface CpuSnapshot {
  idle: number;
  total: number;
}

export function readCpuSnapshot(cpus: readonly os.CpuInfo[] = os.cpus()): CpuSnapshot {
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

export function computeCpuPercent(prev: CpuSnapshot, curr: CpuSnapshot): number {
  const totalDelta = curr.total - prev.total;
  const idleDelta = curr.idle - prev.idle;
  if (totalDelta <= 0) return 0;
  const usage = ((totalDelta - idleDelta) / totalDelta) * 100;
  return Math.max(0, Math.min(100, Math.round(usage)));
}

export function readRamPercent(totalMem = os.totalmem(), freeMem = os.freemem()): number {
  if (totalMem <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round(((totalMem - freeMem) / totalMem) * 100)));
}

export interface LocalClockInfo {
  hour: number;
  minute: number;
  dayKey: string;
  formattedTime: string;
}

export function getLocalClock(timeZone: string, now: Date = new Date()): LocalClockInfo {
  const safeTz = timeZone || 'UTC';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);

    const get = (type: string) => parts.find(p => p.type === type)?.value ?? '00';
    const rawHour = Number.parseInt(get('hour'), 10);
    const hour = Number.isNaN(rawHour) ? now.getHours() : rawHour % 24;
    const rawMin = Number.parseInt(get('minute'), 10);
    const minute = Number.isNaN(rawMin) ? now.getMinutes() : rawMin;
    const dayKey = `${get('year')}-${get('month')}-${get('day')}`;
    const formattedTime = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(now);

    return { hour, minute, dayKey, formattedTime };
  } catch {
    const hour = now.getHours();
    const minute = now.getMinutes();
    const dayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
      now.getDate()
    ).padStart(2, '0')}`;
    const formattedTime = `${hour}:${String(minute).padStart(2, '0')}`;
    return { hour, minute, dayKey, formattedTime };
  }
}

export interface TrackedExecutableTarget {
  exeNameLower: string;
  displayName: string;
  category: 'game' | 'app';
}

function prettyExeName(exePath: string): string {
  const base = path.basename(exePath, path.extname(exePath));
  return base.replace(/[_-]+/g, ' ').trim() || base;
}

export function buildTrackedExecutables(settings: Partial<AppSettings>): TrackedExecutableTarget[] {
  const targets = new Map<string, TrackedExecutableTarget>();

  const register = (
    exePath: string,
    category: 'game' | 'app',
    nicknames: Record<string, string> | undefined
  ) => {
    if (path.extname(exePath).toLowerCase() !== '.exe') return;
    const exeNameLower = path.basename(exePath).toLowerCase();
    if (!exeNameLower) return;

    const directNick = nicknames?.[exePath]?.trim();
    const matchedNick = Object.entries(nicknames ?? {})
      .find(([k]) => k.toLowerCase() === exePath.toLowerCase())?.[1]
      ?.trim();
    const nick =
      directNick && directNick.length > 0
        ? directNick
        : matchedNick && matchedNick.length > 0
          ? matchedNick
          : '';

    targets.set(exeNameLower, {
      exeNameLower,
      displayName: nick.length > 0 ? nick : prettyExeName(exePath),
      category,
    });
  };

  for (const p of settings.gamePaths ?? []) {
    register(p, 'game', settings.gameExecutableNicknames);
  }
  for (const [exePath, nickname] of Object.entries(settings.gameExecutableNicknames ?? {})) {
    if (nickname.trim()) register(exePath, 'game', settings.gameExecutableNicknames);
  }

  for (const p of settings.softwarePaths ?? []) {
    register(p, 'app', settings.softwareExecutableNicknames);
  }
  for (const [exePath, nickname] of Object.entries(settings.softwareExecutableNicknames ?? {})) {
    if (nickname.trim()) register(exePath, 'app', settings.softwareExecutableNicknames);
  }

  return [...targets.values()];
}

export function parseTasklistCsv(output: string): Set<string> {
  const running = new Set<string>();
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('"')) continue;
    const endQuote = line.indexOf('"', 1);
    if (endQuote <= 1) continue;
    const imageName = line.slice(1, endQuote).trim().toLowerCase();
    if (imageName.endsWith('.exe')) {
      running.add(imageName);
    }
  }
  return running;
}

export async function listRunningProcessNames(): Promise<Set<string>> {
  if (process.platform !== 'win32') return new Set();
  try {
    const { stdout } = await execFileAsync('tasklist', ['/fo', 'csv', '/nh'], {
      timeout: 4000,
      windowsHide: true,
      maxBuffer: 2 * 1024 * 1024,
    });
    return parseTasklistCsv(stdout);
  } catch {
    return new Set();
  }
}
