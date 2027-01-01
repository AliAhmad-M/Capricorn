import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

const SCHEDULES_FILENAME = 'schedules.json';

export type ScheduleKind = 'timer' | 'reminder' | 'process_exit' | 'battery_low';
export type ReminderRecurrence = 'once' | 'daily' | 'weekdays' | 'weekly';

export interface ScheduleItem {
  id: string;
  kind: ScheduleKind;
  label: string;
  createdAt: number;
  /** Epoch ms for timers and reminders */
  triggerAt?: number;
  recurrence?: ReminderRecurrence;
  /** HH:MM in local time for recurring reminders */
  timeOfDay?: string;
  /** 0 (Sun) to 6 (Sat) for weekly reminders */
  dayOfWeek?: number;
  /** Target process name (without .exe, lowercased) for process_exit watchers */
  processName?: string;
  /** Whether the watched process has been observed running at least once */
  processSeenRunning?: boolean;
  /** Battery percentage threshold (1-99) for battery_low watchers */
  batteryThreshold?: number;
}

function getElectronApp(): { getPath?: (name: string) => string } | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { app?: { getPath?: (name: string) => string } };
    return typeof electron === 'object' && electron?.app ? electron.app : null;
  } catch {
    return null;
  }
}

export function resolveDefaultSchedulesPath(): string {
  try {
    const electronApp = getElectronApp();
    if (electronApp?.getPath) {
      return path.join(electronApp.getPath('userData'), SCHEDULES_FILENAME);
    }
  } catch {
    // fallback
  }
  return path.join(os.homedir(), '.capricorn', SCHEDULES_FILENAME);
}

function isValidScheduleItem(value: unknown): value is ScheduleItem {
  if (!value || typeof value !== 'object') return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r['id'] === 'string' &&
    (r['kind'] === 'timer' ||
      r['kind'] === 'reminder' ||
      r['kind'] === 'process_exit' ||
      r['kind'] === 'battery_low') &&
    typeof r['label'] === 'string' &&
    typeof r['createdAt'] === 'number'
  );
}

export class ScheduleStore {
  private readonly filePath: string;
  private items: ScheduleItem[] = [];
  private writeChain: Promise<void> = Promise.resolve();

  constructor(filePath: string = resolveDefaultSchedulesPath()) {
    this.filePath = filePath;
  }

  getPath(): string {
    return this.filePath;
  }

  async load(): Promise<ScheduleItem[]> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        this.items = parsed.filter(isValidScheduleItem);
      } else {
        this.items = [];
      }
    } catch {
      this.items = [];
    }
    return this.list();
  }

  private persist(): Promise<void> {
    const payload = JSON.stringify(this.items, null, 2);
    this.writeChain = this.writeChain
      .then(async () => {
        await fs.mkdir(path.dirname(this.filePath), { recursive: true });
        await fs.writeFile(this.filePath, payload, 'utf8');
      })
      .catch(error => {
        console.error('[capri:scheduler] failed to save schedules:', error);
      });
    return this.writeChain;
  }

  list(): ScheduleItem[] {
    return this.items.map(item => ({ ...item }));
  }

  async add(
    item: Omit<ScheduleItem, 'id' | 'createdAt'> & { createdAt?: number }
  ): Promise<ScheduleItem> {
    const created: ScheduleItem = {
      ...item,
      id: randomUUID().slice(0, 8),
      createdAt: item.createdAt ?? Date.now(),
    };
    this.items.push(created);
    await this.persist();
    return { ...created };
  }

  async update(id: string, patch: Partial<ScheduleItem>): Promise<ScheduleItem | null> {
    const idx = this.items.findIndex(item => item.id === id);
    if (idx === -1) return null;
    this.items[idx] = { ...this.items[idx]!, ...patch, id };
    await this.persist();
    return { ...this.items[idx] };
  }

  async remove(id: string): Promise<ScheduleItem | null> {
    const idx = this.items.findIndex(item => item.id === id);
    if (idx === -1) return null;
    const [removed] = this.items.splice(idx, 1);
    await this.persist();
    return removed ? { ...removed } : null;
  }

  async removeMatching(idOrQuery: string): Promise<ScheduleItem | null> {
    const needle = idOrQuery.trim().toLowerCase();
    if (!needle) return null;
    const exact = this.items.find(item => item.id.toLowerCase() === needle);
    if (exact) return this.remove(exact.id);
    const partial = this.items.find(
      item =>
        item.label.toLowerCase().includes(needle) ||
        item.processName?.toLowerCase().includes(needle) === true
    );
    if (partial) return this.remove(partial.id);
    return null;
  }
}

let defaultStore: ScheduleStore | null = null;

export function getScheduleStore(): ScheduleStore {
  defaultStore ??= new ScheduleStore();
  return defaultStore;
}
