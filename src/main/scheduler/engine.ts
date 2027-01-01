import { Notification } from 'electron';

import { runPowerShellJson } from '../os/psWorker';
import { listRunningProcessNames } from '../proactive/signals';
import {
  getScheduleStore,
  type ReminderRecurrence,
  type ScheduleItem,
  type ScheduleStore,
} from './store';

const TIME_TICK_MS = 1_000;
const WATCHER_TICK_MS = 15_000;

export interface ScheduleAlertPayload {
  schedule: ScheduleItem;
  title: string;
  body: string;
  spokenText: string;
}

export interface SchedulerEngineDeps {
  store?: ScheduleStore;
  onAlert: (payload: ScheduleAlertPayload) => Promise<void> | void;
  now?: () => number;
  listProcesses?: () => Promise<Set<string>>;
  readBatteryPercent?: () => Promise<number | null>;
  showToast?: (title: string, body: string) => void;
}

export interface SchedulerEngine {
  start: () => Promise<void>;
  stop: () => void;
  evaluateTimeTick: () => Promise<number>;
  evaluateWatcherTick: () => Promise<number>;
}

/**
 * Compute the next epoch ms strictly after `afterMs` for a recurring reminder.
 */
export function computeNextRecurringTrigger(
  recurrence: ReminderRecurrence,
  timeOfDay: string,
  afterMs: number,
  dayOfWeek?: number
): number | null {
  if (recurrence === 'once') return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeOfDay.trim());
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;

  const candidate = new Date(afterMs);
  candidate.setSeconds(0, 0);
  candidate.setHours(hours, minutes, 0, 0);

  if (candidate.getTime() <= afterMs) {
    candidate.setDate(candidate.getDate() + 1);
  }

  if (recurrence === 'daily') {
    return candidate.getTime();
  }

  if (recurrence === 'weekdays') {
    while (candidate.getDay() === 0 || candidate.getDay() === 6) {
      candidate.setDate(candidate.getDate() + 1);
    }
    return candidate.getTime();
  }

  if (recurrence === 'weekly') {
    const targetDay =
      typeof dayOfWeek === 'number' && dayOfWeek >= 0 && dayOfWeek <= 6
        ? dayOfWeek
        : new Date(afterMs).getDay();
    for (let i = 0; i < 7; i++) {
      if (candidate.getDay() === targetDay) return candidate.getTime();
      candidate.setDate(candidate.getDate() + 1);
    }
  }

  return candidate.getTime();
}

async function defaultReadBatteryPercent(): Promise<number | null> {
  if (process.platform !== 'win32') return null;
  try {
    const res = await runPowerShellJson<{ percent?: number | null }>(
      `$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1; [PSCustomObject]@{ percent = if ($b) { [int]$b.EstimatedChargeRemaining } else { $null } } | ConvertTo-Json -Compress`,
      8_000
    );
    return typeof res.percent === 'number' ? res.percent : null;
  } catch {
    return null;
  }
}

function defaultShowToast(title: string, body: string): void {
  try {
    if (Notification.isSupported()) {
      new Notification({ title, body }).show();
    }
  } catch {
    // ignore outside Electron main
  }
}

export function createSchedulerEngine(deps: SchedulerEngineDeps): SchedulerEngine {
  const store = deps.store ?? getScheduleStore();
  const nowFn = deps.now ?? (() => Date.now());
  const listProcessesFn = deps.listProcesses ?? listRunningProcessNames;
  const readBatteryFn = deps.readBatteryPercent ?? defaultReadBatteryPercent;
  const showToastFn = deps.showToast ?? defaultShowToast;

  let started = false;
  let timeTimer: NodeJS.Timeout | null = null;
  let watcherTimer: NodeJS.Timeout | null = null;
  let timeBusy = false;
  let watcherBusy = false;

  async function fireAlert(item: ScheduleItem, title: string, body: string, spokenText: string) {
    showToastFn(title, body);
    try {
      await deps.onAlert({ schedule: item, title, body, spokenText });
    } catch (error) {
      console.error('[capri:scheduler] alert delivery failed:', error);
    }
  }

  async function evaluateTimeTick(): Promise<number> {
    if (timeBusy) return 0;
    timeBusy = true;
    let fired = 0;

    try {
      const now = nowFn();
      const items = store.list();

      for (const item of items) {
        if (item.kind !== 'timer' && item.kind !== 'reminder') continue;
        if (typeof item.triggerAt !== 'number' || item.triggerAt > now) continue;

        fired += 1;
        if (
          item.kind === 'reminder' &&
          item.recurrence &&
          item.recurrence !== 'once' &&
          item.timeOfDay
        ) {
          const next = computeNextRecurringTrigger(
            item.recurrence,
            item.timeOfDay,
            now,
            item.dayOfWeek
          );
          if (next) {
            await store.update(item.id, { triggerAt: next });
          } else {
            await store.remove(item.id);
          }
        } else {
          await store.remove(item.id);
        }

        const isTimer = item.kind === 'timer';
        const title = isTimer ? 'Capricorn Timer' : 'Capricorn Reminder';
        const body = item.label;
        const spokenText = isTimer
          ? `Time's up! Your ${item.label} timer is done! :D`
          : `Hey, reminder! ${item.label}!`;
        await fireAlert(item, title, body, spokenText);
      }
    } finally {
      timeBusy = false;
    }

    return fired;
  }

  async function evaluateWatcherTick(): Promise<number> {
    if (watcherBusy) return 0;
    watcherBusy = true;
    let fired = 0;

    try {
      const items = store.list();
      const processWatchers = items.filter(i => i.kind === 'process_exit' && i.processName);
      const batteryWatchers = items.filter(
        i => i.kind === 'battery_low' && typeof i.batteryThreshold === 'number'
      );

      if (processWatchers.length > 0) {
        const running = await listProcessesFn();
        for (const watcher of processWatchers) {
          const exeName = watcher.processName!.endsWith('.exe')
            ? watcher.processName!.toLowerCase()
            : `${watcher.processName!.toLowerCase()}.exe`;
          const isRunning = running.has(exeName) || running.has(watcher.processName!.toLowerCase());

          if (isRunning) {
            if (!watcher.processSeenRunning) {
              await store.update(watcher.id, { processSeenRunning: true });
            }
          } else if (watcher.processSeenRunning) {
            fired += 1;
            await store.remove(watcher.id);
            const title = 'Capricorn Process Alert';
            const body = `${watcher.processName} finished (${watcher.label}).`;
            const spokenText = `Hey! ${watcher.processName} just finished running! :D`;
            await fireAlert(watcher, title, body, spokenText);
          }
        }
      }

      if (batteryWatchers.length > 0) {
        const pct = await readBatteryFn();
        if (pct !== null) {
          for (const watcher of batteryWatchers) {
            if (pct <= watcher.batteryThreshold!) {
              fired += 1;
              await store.remove(watcher.id);
              const title = 'Capricorn Battery Alert';
              const body = `Battery is at ${pct}% (${watcher.label}).`;
              const spokenText = `Heads up! Your battery just hit ${pct} percent, better plug in!`;
              await fireAlert(watcher, title, body, spokenText);
            }
          }
        }
      }
    } finally {
      watcherBusy = false;
    }

    return fired;
  }

  return {
    async start() {
      if (started) return;
      started = true;
      await store.load();
      void evaluateTimeTick();
      void evaluateWatcherTick();

      timeTimer = setInterval(() => {
        void evaluateTimeTick();
      }, TIME_TICK_MS);
      timeTimer.unref();

      watcherTimer = setInterval(() => {
        void evaluateWatcherTick();
      }, WATCHER_TICK_MS);
      watcherTimer.unref();
    },

    stop() {
      started = false;
      if (timeTimer) {
        clearInterval(timeTimer);
        timeTimer = null;
      }
      if (watcherTimer) {
        clearInterval(watcherTimer);
        watcherTimer = null;
      }
    },

    evaluateTimeTick,
    evaluateWatcherTick,
  };
}
