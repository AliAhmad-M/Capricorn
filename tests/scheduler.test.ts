import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  computeNextRecurringTrigger,
  createSchedulerEngine,
  type ScheduleAlertPayload,
} from '../src/main/scheduler/engine';
import { ScheduleStore } from '../src/main/scheduler/store';

const tempDirs: string[] = [];

async function makeTempSchedulePath(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capricorn-sched-'));
  tempDirs.push(dir);
  return path.join(dir, 'schedules.json');
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('SchedulerStore & SchedulerEngine', () => {
  it('fires one-shot timers and persists removal across reloads', async () => {
    const filePath = await makeTempSchedulePath();
    let now = 1_700_000_000_000;
    const alerts: ScheduleAlertPayload[] = [];
    const toasts: Array<{ title: string; body: string }> = [];

    const store = new ScheduleStore(filePath);
    await store.load();
    await store.add({ kind: 'timer', label: 'pasta', triggerAt: now + 60_000, createdAt: now });

    const engine = createSchedulerEngine({
      store,
      now: () => now,
      onAlert: payload => {
        alerts.push(payload);
      },
      showToast: (title, body) => toasts.push({ title, body }),
    });

    expect(await engine.evaluateTimeTick()).toBe(0);
    now += 61_000;
    expect(await engine.evaluateTimeTick()).toBe(1);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.body).toBe('pasta');
    expect(toasts).toHaveLength(1);

    const reloaded = new ScheduleStore(filePath);
    await reloaded.load();
    expect(reloaded.list()).toHaveLength(0);
  });

  it('reschedules daily recurring reminders instead of deleting them', async () => {
    const filePath = await makeTempSchedulePath();
    const start = new Date(2027, 0, 4, 9, 0, 0).getTime(); // Mon 9:00 AM
    const alerts: ScheduleAlertPayload[] = [];

    const store = new ScheduleStore(filePath);
    await store.load();
    await store.add({
      kind: 'reminder',
      label: 'standup',
      triggerAt: start,
      recurrence: 'daily',
      timeOfDay: '09:00',
      createdAt: start - 10_000,
    });

    const engine = createSchedulerEngine({
      store,
      now: () => start + 1_000,
      onAlert: payload => {
        alerts.push(payload);
      },
      showToast: () => undefined,
    });

    expect(await engine.evaluateTimeTick()).toBe(1);
    expect(alerts).toHaveLength(1);
    const remaining = store.list();
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.triggerAt).toBeGreaterThan(start + 20 * 3600_000);
  });

  it('skips weekends for weekday recurring reminders', () => {
    // Friday Jan 1 2027 at 09:01 -> next weekday 09:00 is Monday Jan 4 2027
    const fridayMorning = new Date(2027, 0, 1, 9, 1, 0).getTime();
    const next = computeNextRecurringTrigger('weekdays', '09:00', fridayMorning);
    expect(next).not.toBeNull();
    const nextDate = new Date(next!);
    expect(nextDate.getDay()).toBe(1); // Monday
    expect(nextDate.getHours()).toBe(9);
    expect(nextDate.getMinutes()).toBe(0);
  });

  it('fires process_exit and battery_low watchers when conditions are met', async () => {
    const filePath = await makeTempSchedulePath();
    const alerts: ScheduleAlertPayload[] = [];
    let running = new Set(['ffmpeg.exe']);
    let battery = 50;

    const store = new ScheduleStore(filePath);
    await store.load();
    await store.add({
      kind: 'process_exit',
      label: 'video encode',
      processName: 'ffmpeg',
      processSeenRunning: false,
    });
    await store.add({
      kind: 'battery_low',
      label: 'low battery',
      batteryThreshold: 20,
    });

    const engine = createSchedulerEngine({
      store,
      listProcesses: () => Promise.resolve(running),
      readBatteryPercent: () => Promise.resolve(battery),
      onAlert: payload => {
        alerts.push(payload);
      },
      showToast: () => undefined,
    });

    // First tick observes ffmpeg running & battery fine -> 0 alerts
    expect(await engine.evaluateWatcherTick()).toBe(0);
    expect(alerts).toHaveLength(0);

    // ffmpeg finishes & battery hits 15% -> both alert!
    running = new Set();
    battery = 15;
    expect(await engine.evaluateWatcherTick()).toBe(2);
    expect(alerts).toHaveLength(2);
    expect(store.list()).toHaveLength(0);
  });
});
