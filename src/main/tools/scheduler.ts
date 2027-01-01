import { computeNextRecurringTrigger } from '../scheduler/engine';
import { getScheduleStore, type ReminderRecurrence } from '../scheduler/store';
import { guardedTool, UserError, type ToolSpec } from './types';

function formatDuration(totalSeconds: number): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = Math.floor(totalSeconds % 60);
  const parts: string[] = [];
  if (hrs > 0) parts.push(`${hrs}h`);
  if (mins > 0) parts.push(`${mins}m`);
  if (secs > 0 || parts.length === 0) parts.push(`${secs}s`);
  return parts.join(' ');
}

function formatLocalTime(epochMs: number): string {
  return new Date(epochMs).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

async function setTimer(args: Record<string, unknown>): Promise<string> {
  const rawSeconds = typeof args['seconds'] === 'number' ? args['seconds'] : 0;
  const rawMinutes = typeof args['minutes'] === 'number' ? args['minutes'] : 0;
  const rawHours = typeof args['hours'] === 'number' ? args['hours'] : 0;
  const totalSeconds = Math.round(rawHours * 3600 + rawMinutes * 60 + rawSeconds);

  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    throw new UserError('Specify a positive timer duration (hours, minutes, or seconds).');
  }
  if (totalSeconds > 7 * 24 * 3600) {
    throw new UserError('Timer duration cannot exceed 7 days.');
  }

  const label =
    typeof args['label'] === 'string' && args['label'].trim()
      ? args['label'].trim()
      : `${formatDuration(totalSeconds)} timer`;

  const triggerAt = Date.now() + totalSeconds * 1000;
  const created = await getScheduleStore().add({
    kind: 'timer',
    label,
    triggerAt,
  });

  return `Set timer "${created.label}" (${formatDuration(totalSeconds)}, ID ${created.id}) for ${formatLocalTime(triggerAt)}.`;
}

async function setReminder(args: Record<string, unknown>): Promise<string> {
  const message = typeof args['message'] === 'string' ? args['message'].trim() : '';
  if (!message) throw new UserError('A reminder message is required.');

  const recurrenceRaw =
    typeof args['recurrence'] === 'string' ? args['recurrence'].trim().toLowerCase() : 'once';
  const recurrence: ReminderRecurrence =
    recurrenceRaw === 'daily' || recurrenceRaw === 'weekdays' || recurrenceRaw === 'weekly'
      ? recurrenceRaw
      : 'once';

  const now = Date.now();
  let triggerAt: number | null = null;
  let timeOfDay = typeof args['time_of_day'] === 'string' ? args['time_of_day'].trim() : undefined;
  let dayOfWeek =
    typeof args['day_of_week'] === 'number' && args['day_of_week'] >= 0 && args['day_of_week'] <= 6
      ? Math.floor(args['day_of_week'])
      : undefined;

  if (typeof args['in_minutes'] === 'number' && args['in_minutes'] > 0) {
    triggerAt = now + Math.round(args['in_minutes'] * 60_000);
  } else if (typeof args['at_iso'] === 'string' && args['at_iso'].trim()) {
    const parsed = Date.parse(args['at_iso'].trim());
    if (!Number.isFinite(parsed)) {
      throw new UserError('Invalid ISO date/time for at_iso.');
    }
    triggerAt = parsed;
  } else if (timeOfDay) {
    const computed = computeNextRecurringTrigger(
      recurrence === 'once' ? 'daily' : recurrence,
      timeOfDay,
      now,
      dayOfWeek
    );
    if (!computed) {
      throw new UserError('time_of_day must be in 24-hour HH:MM format (e.g. "18:00" or "09:30").');
    }
    triggerAt = computed;
  }

  if (triggerAt === null) {
    throw new UserError('Provide at_iso, in_minutes, or time_of_day (HH:MM).');
  }

  if (recurrence !== 'once' && !timeOfDay) {
    const dt = new Date(triggerAt);
    timeOfDay = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
    dayOfWeek ??= dt.getDay();
  }

  const created = await getScheduleStore().add({
    kind: 'reminder',
    label: message,
    triggerAt,
    recurrence,
    ...(timeOfDay ? { timeOfDay } : {}),
    ...(dayOfWeek !== undefined ? { dayOfWeek } : {}),
  });

  const recLabel = recurrence === 'once' ? '' : ` (repeats ${recurrence})`;
  return `Reminder saved (ID ${created.id}): "${created.label}" at ${formatLocalTime(triggerAt)}${recLabel}.`;
}

async function watchSystemEvent(args: Record<string, unknown>): Promise<string> {
  const kind = typeof args['kind'] === 'string' ? args['kind'].trim().toLowerCase() : '';

  if (kind === 'process_exit') {
    const rawName = typeof args['process_name'] === 'string' ? args['process_name'].trim() : '';
    if (!rawName) throw new UserError('Provide process_name (e.g. "ffmpeg" or "render.exe").');
    const cleanName = rawName.replace(/\.exe$/i, '');
    const label =
      typeof args['label'] === 'string' && args['label'].trim()
        ? args['label'].trim()
        : `Wait for ${cleanName} to finish`;

    const created = await getScheduleStore().add({
      kind: 'process_exit',
      label,
      processName: cleanName,
      processSeenRunning: false,
    });
    return `Watching process "${cleanName}" (ID ${created.id}). I'll notify you once it finishes.`;
  }

  if (kind === 'battery_low') {
    const threshold =
      typeof args['battery_percent'] === 'number' && Number.isFinite(args['battery_percent'])
        ? Math.max(1, Math.min(99, Math.round(args['battery_percent'])))
        : 15;
    const label =
      typeof args['label'] === 'string' && args['label'].trim()
        ? args['label'].trim()
        : `Battery at ${threshold}%`;

    const created = await getScheduleStore().add({
      kind: 'battery_low',
      label,
      batteryThreshold: threshold,
    });
    return `Battery alert armed (ID ${created.id}): I'll warn you if battery hits ${threshold}% or lower.`;
  }

  throw new UserError('kind must be "process_exit" or "battery_low".');
}

function listSchedules(): Promise<string> {
  const items = getScheduleStore().list();
  if (items.length === 0)
    return Promise.resolve('You have no active timers, reminders, or watchers.');

  const lines = items.map(item => {
    if (item.kind === 'timer' || item.kind === 'reminder') {
      const when = item.triggerAt ? formatLocalTime(item.triggerAt) : 'unscheduled';
      const rec = item.recurrence && item.recurrence !== 'once' ? ` [${item.recurrence}]` : '';
      return `- [${item.id}] (${item.kind}) ${item.label} — ${when}${rec}`;
    }
    if (item.kind === 'process_exit') {
      return `- [${item.id}] (watcher) When "${item.processName}" exits — ${item.label}`;
    }
    return `- [${item.id}] (watcher) When battery <= ${item.batteryThreshold}% — ${item.label}`;
  });

  return Promise.resolve(`Active schedules (${items.length}):\n${lines.join('\n')}`);
}

async function cancelSchedule(args: Record<string, unknown>): Promise<string> {
  const query = typeof args['id_or_label'] === 'string' ? args['id_or_label'].trim() : '';
  if (!query) throw new UserError('Provide a schedule ID or label to cancel.');

  const removed = await getScheduleStore().removeMatching(query);
  if (!removed) return `No active timer, reminder, or watcher matched "${query}".`;
  return `Cancelled ${removed.kind} "${removed.label}" (ID ${removed.id}).`;
}

export const schedulerTools: ToolSpec[] = [
  {
    name: 'set_timer',
    activityLabel: 'Setting timer...',
    riskLevel: 'write',
    definition: {
      type: 'function',
      function: {
        name: 'set_timer',
        description:
          'Set a persistent countdown timer that survives restarts and triggers a notification + spoken alert when done.',
        parameters: {
          type: 'object',
          properties: {
            hours: { type: 'number', description: 'Hours component of duration.' },
            minutes: { type: 'number', description: 'Minutes component of duration.' },
            seconds: { type: 'number', description: 'Seconds component of duration.' },
            label: { type: 'string', description: 'Short label like "pasta" or "stretch break".' },
          },
          required: [],
        },
      },
    },
    execute: guardedTool(args => setTimer(args)),
  },
  {
    name: 'set_reminder',
    activityLabel: 'Saving reminder...',
    riskLevel: 'write',
    definition: {
      type: 'function',
      function: {
        name: 'set_reminder',
        description:
          'Create a persistent one-off or recurring reminder (daily, weekdays, or weekly). Provide at_iso, in_minutes, or 24-hour time_of_day (HH:MM).',
        parameters: {
          type: 'object',
          properties: {
            message: { type: 'string', description: 'What to remind the user about.' },
            in_minutes: { type: 'number', description: 'Optional relative minutes from now.' },
            at_iso: {
              type: 'string',
              description: 'Optional ISO-8601 timestamp for a specific date/time.',
            },
            time_of_day: {
              type: 'string',
              description: 'Optional 24-hour HH:MM local time (e.g. "18:00", "09:00").',
            },
            recurrence: {
              type: 'string',
              enum: ['once', 'daily', 'weekdays', 'weekly'],
              description: 'How often the reminder repeats.',
            },
            day_of_week: {
              type: 'integer',
              description: 'Optional 0 (Sunday) to 6 (Saturday) for weekly reminders.',
            },
          },
          required: ['message'],
        },
      },
    },
    execute: guardedTool(args => setReminder(args)),
  },
  {
    name: 'watch_system_event',
    activityLabel: 'Arming watcher...',
    riskLevel: 'write',
    definition: {
      type: 'function',
      function: {
        name: 'watch_system_event',
        description:
          'Set a background watcher to alert the user when a running process finishes (process_exit) or when laptop battery drops to a threshold (battery_low).',
        parameters: {
          type: 'object',
          properties: {
            kind: {
              type: 'string',
              enum: ['process_exit', 'battery_low'],
              description: 'Event type to watch.',
            },
            process_name: {
              type: 'string',
              description:
                'Process name to watch when kind is process_exit (e.g. "render.exe" or "ffmpeg").',
            },
            battery_percent: {
              type: 'number',
              description: 'Battery threshold percentage (1-99) when kind is battery_low.',
            },
            label: { type: 'string', description: 'Optional friendly description.' },
          },
          required: ['kind'],
        },
      },
    },
    execute: guardedTool(args => watchSystemEvent(args)),
  },
  {
    name: 'list_schedules',
    activityLabel: 'Checking timers & reminders...',
    riskLevel: 'read',
    definition: {
      type: 'function',
      function: {
        name: 'list_schedules',
        description: 'List all active timers, reminders, and system watchers.',
        parameters: { type: 'object', properties: {}, required: [] },
      },
    },
    execute: guardedTool(() => listSchedules()),
  },
  {
    name: 'cancel_schedule',
    activityLabel: 'Cancelling schedule...',
    riskLevel: 'write',
    definition: {
      type: 'function',
      function: {
        name: 'cancel_schedule',
        description: 'Cancel an active timer, reminder, or watcher by ID or matching label.',
        parameters: {
          type: 'object',
          properties: {
            id_or_label: {
              type: 'string',
              description: 'Schedule ID or keyword from the label.',
            },
          },
          required: ['id_or_label'],
        },
      },
    },
    execute: guardedTool(args => cancelSchedule(args)),
  },
];
