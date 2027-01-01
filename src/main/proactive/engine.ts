import { powerMonitor } from 'electron';

import type {
  AppSettings,
  ConversationMessage,
  ProactiveFrequency,
  ProactiveSource,
  ProactiveTrigger,
} from '../../shared/types';
import { generateProactiveLine } from '../brain';
import { resolveProxyAccess } from '../settings/proxy';
import { LocalLinePicker } from './lines';
import {
  buildTrackedExecutables,
  computeCpuPercent,
  getLocalClock,
  listRunningProcessNames,
  readCpuSnapshot,
  readRamPercent,
  type CpuSnapshot,
} from './signals';

export interface FrequencyProfile {
  minGlobalCooldownMs: number;
  boredAfterMs: number;
  randomMinMs: number;
  randomMaxMs: number;
  longSessionMs: number;
}

export const FREQUENCY_PROFILES: Record<ProactiveFrequency, FrequencyProfile> = {
  rare: {
    minGlobalCooldownMs: 25 * 60_000,
    boredAfterMs: 45 * 60_000,
    randomMinMs: 40 * 60_000,
    randomMaxMs: 75 * 60_000,
    longSessionMs: 120 * 60_000,
  },
  normal: {
    minGlobalCooldownMs: 10 * 60_000,
    boredAfterMs: 20 * 60_000,
    randomMinMs: 18 * 60_000,
    randomMaxMs: 36 * 60_000,
    longSessionMs: 90 * 60_000,
  },
  chatty: {
    minGlobalCooldownMs: 4 * 60_000,
    boredAfterMs: 8 * 60_000,
    randomMinMs: 7 * 60_000,
    randomMaxMs: 15 * 60_000,
    longSessionMs: 60 * 60_000,
  },
};

const TICK_INTERVAL_MS = 30_000;
const BOOT_GREETING_DELAY_MS = 25_000;
const IDLE_AWAY_THRESHOLD_SEC = 180;
const IDLE_RETURN_THRESHOLD_SEC = 300;
const CPU_HIGH_THRESHOLD = 85;
const RAM_HIGH_THRESHOLD = 88;
const PER_TRIGGER_COOLDOWN_MS = 25 * 60_000;
const LLM_MIX_PROBABILITY = 0.55;

export interface ProactiveEngineDeps {
  getSettings: () => AppSettings;
  getRecentConversation: () => readonly ConversationMessage[];
  isBusy: () => boolean;
  onDeliver: (payload: {
    text: string;
    trigger: ProactiveTrigger;
    source: 'llm' | 'local';
  }) => Promise<void> | void;
  generateLine?: typeof generateProactiveLine;
  getSystemIdleTime?: () => number;
  readCpu?: () => CpuSnapshot;
  readRam?: () => number;
  listProcesses?: () => Promise<Set<string>>;
  now?: () => number;
  random?: () => number;
  attachPowerMonitor?: boolean;
}

export interface ProactiveEngine {
  start: () => void;
  stop: () => void;
  notifyUserChat: () => void;
  evaluateTick: () => Promise<boolean>;
  fireTrigger: (
    trigger: ProactiveTrigger,
    options?: { detail?: string; bypassCooldown?: boolean }
  ) => Promise<{ fired: boolean; text?: string; source?: 'llm' | 'local' }>;
}

export function createProactiveEngine(deps: ProactiveEngineDeps): ProactiveEngine {
  const nowFn = deps.now ?? (() => Date.now());
  const randomFn = deps.random ?? (() => Math.random());
  const generateFn = deps.generateLine ?? generateProactiveLine;
  const readCpuFn = deps.readCpu ?? (() => readCpuSnapshot());
  const readRamFn = deps.readRam ?? (() => readRamPercent());
  const listProcessesFn = deps.listProcesses ?? listRunningProcessNames;
  const getIdleSecFn =
    deps.getSystemIdleTime ??
    (() => {
      try {
        return powerMonitor.getSystemIdleTime();
      } catch {
        return 0;
      }
    });

  const linePicker = new LocalLinePicker(20);

  let started = false;
  let inFlight = false;
  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let bootTimer: ReturnType<typeof setTimeout> | null = null;
  let lastProactiveAt = 0;
  let lastChatAt = nowFn();
  let sessionActiveStartAt = nowFn();
  let nextRandomAt = 0;
  let lastIdleSec = 0;
  let wasAway = false;
  let consecutiveHighCpu = 0;
  let prevCpu: CpuSnapshot | null = null;
  let knownRunning = new Set<string>();
  let seededProcesses = false;
  let lateNightDayKey = '';
  let morningDayKey = '';
  const triggerLastFired = new Map<ProactiveTrigger, number>();

  const powerListeners: Array<{ event: string; fn: () => void }> = [];

  function profileFor(settings: AppSettings): FrequencyProfile {
    return FREQUENCY_PROFILES[settings.proactiveFrequency] ?? FREQUENCY_PROFILES.normal;
  }

  function scheduleNextRandom(settings: AppSettings): void {
    const profile = profileFor(settings);
    const span = Math.max(60_000, profile.randomMaxMs - profile.randomMinMs);
    nextRandomAt = nowFn() + profile.randomMinMs + Math.round(randomFn() * span);
  }

  function hasGroqKey(settings: AppSettings): boolean {
    return (
      Boolean(settings.groqApiKey?.trim()) ||
      Boolean(process.env['GROQ_API_KEY']?.trim()) ||
      Boolean(resolveProxyAccess(settings))
    );
  }

  function chooseSource(settings: AppSettings): 'llm' | 'local' {
    const pref: ProactiveSource = settings.proactiveSource ?? 'mix';
    if (pref === 'local' || !hasGroqKey(settings)) return 'local';
    if (pref === 'llm') return 'llm';
    return randomFn() < LLM_MIX_PROBABILITY ? 'llm' : 'local';
  }

  function canFire(trigger: ProactiveTrigger, settings: AppSettings, bypass: boolean): boolean {
    if (!bypass && !settings.proactiveEnabled) return false;
    if (inFlight || deps.isBusy()) return false;
    if (bypass) return true;

    const now = nowFn();
    const profile = profileFor(settings);
    if (lastProactiveAt > 0 && now - lastProactiveAt < profile.minGlobalCooldownMs) {
      return false;
    }

    const lastForTrigger = triggerLastFired.get(trigger) ?? 0;
    if (lastForTrigger > 0 && now - lastForTrigger < PER_TRIGGER_COOLDOWN_MS) {
      return false;
    }

    return true;
  }

  async function fireTrigger(
    trigger: ProactiveTrigger,
    options: { detail?: string; bypassCooldown?: boolean } = {}
  ): Promise<{ fired: boolean; text?: string; source?: 'llm' | 'local' }> {
    const settings = deps.getSettings();
    const bypass = options.bypassCooldown === true;
    if (!canFire(trigger, settings, bypass)) {
      return { fired: false };
    }

    inFlight = true;
    try {
      const clock = getLocalClock(settings.timeZone, new Date(nowFn()));
      const preferredSource = chooseSource(settings);
      let source: 'llm' | 'local' = preferredSource;
      let text = '';

      if (preferredSource === 'llm') {
        try {
          text = await generateFn(
            {
              trigger,
              localTime: clock.formattedTime,
              ...(options.detail ? { detail: options.detail } : {}),
            },
            deps.getRecentConversation(),
            settings
          );
        } catch (error) {
          console.warn(
            `[capri:proactive] LLM line failed (${(error as Error).message}), using local fallback.`
          );
          text = '';
        }
      }

      if (!text.trim()) {
        source = 'local';
        text = linePicker.pick(
          trigger,
          {
            userName: settings.userName,
            ...(options.detail ? { detail: options.detail } : {}),
          },
          randomFn
        );
      }

      // Re-check busy in case user started typing while LLM was generating
      if (!bypass && deps.isBusy()) {
        return { fired: false };
      }

      const firedAt = nowFn();
      lastProactiveAt = firedAt;
      triggerLastFired.set(trigger, firedAt);
      scheduleNextRandom(settings);

      await deps.onDeliver({ text, trigger, source });
      return { fired: true, text, source };
    } finally {
      inFlight = false;
    }
  }

  async function evaluateTick(): Promise<boolean> {
    const settings = deps.getSettings();
    if (!settings.proactiveEnabled || inFlight || deps.isBusy()) {
      return false;
    }

    const now = nowFn();
    const profile = profileFor(settings);
    const idleSec = Math.max(0, getIdleSecFn());
    const clock = getLocalClock(settings.timeZone, new Date(now));

    // Track away -> active transitions
    if (idleSec >= IDLE_RETURN_THRESHOLD_SEC) {
      wasAway = true;
      sessionActiveStartAt = now;
    } else if (wasAway && idleSec < 20) {
      wasAway = false;
      sessionActiveStartAt = now;
      lastIdleSec = idleSec;
      const res = await fireTrigger('idle_return');
      return res.fired;
    }

    // Track continuous session reset if briefly stepped away (>= 5 min)
    if (idleSec < lastIdleSec && lastIdleSec >= IDLE_RETURN_THRESHOLD_SEC) {
      sessionActiveStartAt = now;
    }
    lastIdleSec = idleSec;

    // Don't talk into an empty room while the user is AFK
    if (idleSec >= IDLE_AWAY_THRESHOLD_SEC) {
      return false;
    }

    // 1. Check newly launched configured games / apps
    const tracked = buildTrackedExecutables(settings);
    if (tracked.length > 0) {
      const running = await listProcessesFn();
      if (!seededProcesses) {
        knownRunning = running;
        seededProcesses = true;
      } else {
        for (const target of tracked) {
          if (running.has(target.exeNameLower) && !knownRunning.has(target.exeNameLower)) {
            knownRunning = running;
            const trigger: ProactiveTrigger =
              target.category === 'game' ? 'game_launched' : 'app_launched';
            const res = await fireTrigger(trigger, { detail: target.displayName });
            if (res.fired) return true;
          }
        }
        knownRunning = running;
      }
    }

    // 2. Check sustained CPU / high RAM
    const currCpu = readCpuFn();
    if (prevCpu) {
      const cpuPct = computeCpuPercent(prevCpu, currCpu);
      if (cpuPct >= CPU_HIGH_THRESHOLD) {
        consecutiveHighCpu += 1;
        if (consecutiveHighCpu >= 2) {
          consecutiveHighCpu = 0;
          prevCpu = currCpu;
          const res = await fireTrigger('high_cpu', { detail: `${cpuPct}% CPU` });
          if (res.fired) return true;
        }
      } else {
        consecutiveHighCpu = 0;
      }
    }
    prevCpu = currCpu;

    const ramPct = readRamPercentOrMock(readRamFn);
    if (ramPct >= RAM_HIGH_THRESHOLD) {
      const res = await fireTrigger('high_ram', { detail: `${ramPct}% RAM` });
      if (res.fired) return true;
    }

    // 3. Late-night nudge (00:00 - 04:30, once per night)
    if (
      (clock.hour < 4 || (clock.hour === 4 && clock.minute <= 30)) &&
      lateNightDayKey !== clock.dayKey
    ) {
      const res = await fireTrigger('late_night');
      if (res.fired) {
        lateNightDayKey = clock.dayKey;
        return true;
      }
    }

    // 4. Morning greeting (05:30 - 10:30, once per day)
    if (
      ((clock.hour === 5 && clock.minute >= 30) || (clock.hour >= 6 && clock.hour <= 10)) &&
      morningDayKey !== clock.dayKey
    ) {
      const res = await fireTrigger('morning_greeting');
      if (res.fired) {
        morningDayKey = clock.dayKey;
        return true;
      }
    }

    // 5. Long continuous screen session
    if (now - sessionActiveStartAt >= profile.longSessionMs) {
      const res = await fireTrigger('long_session');
      if (res.fired) {
        sessionActiveStartAt = now;
        return true;
      }
    }

    // 6. Bored / quiet stretch since last chat
    if (now - lastChatAt >= profile.boredAfterMs) {
      const res = await fireTrigger('bored_idle');
      if (res.fired) {
        lastChatAt = now;
        return true;
      }
    }

    // 7. Ambient random banter
    if (nextRandomAt > 0 && now >= nextRandomAt) {
      const res = await fireTrigger('random_banter');
      if (res.fired) return true;
    }

    return false;
  }

  function readRamPercentOrMock(fn: () => number): number {
    try {
      return fn();
    } catch {
      return 0;
    }
  }

  function registerPowerEvent(
    event: 'unlock-screen' | 'resume' | 'on-ac' | 'on-battery',
    trigger: ProactiveTrigger
  ): void {
    const fn = () => {
      if (!started) return;
      if (trigger === 'unlock' || trigger === 'resume') {
        wasAway = false;
        sessionActiveStartAt = nowFn();
      }
      setTimeout(() => {
        if (!started) return;
        void fireTrigger(trigger);
      }, 2500).unref();
    };

    try {
      (powerMonitor as unknown as NodeJS.EventEmitter).on(event, fn);
      powerListeners.push({ event, fn });
    } catch {
      // powerMonitor unavailable outside Electron main
    }
  }

  return {
    start() {
      if (started) return;
      started = true;
      const now = nowFn();
      lastChatAt = now;
      sessionActiveStartAt = now;
      prevCpu = readCpuFn();
      scheduleNextRandom(deps.getSettings());

      if (deps.attachPowerMonitor !== false) {
        registerPowerEvent('unlock-screen', 'unlock');
        registerPowerEvent('resume', 'resume');
        registerPowerEvent('on-ac', 'power_ac');
        registerPowerEvent('on-battery', 'power_battery');
      }

      bootTimer = setTimeout(() => {
        if (!started) return;
        const settings = deps.getSettings();
        if (!settings.proactiveEnabled) return;
        // Only greet if user hasn't already started chatting since boot
        if (lastChatAt === now) {
          void fireTrigger('boot_greeting');
        }
      }, BOOT_GREETING_DELAY_MS);
      bootTimer.unref();

      tickTimer = setInterval(() => {
        void evaluateTick();
      }, TICK_INTERVAL_MS);
      tickTimer.unref();
    },

    stop() {
      started = false;
      if (tickTimer) {
        clearInterval(tickTimer);
        tickTimer = null;
      }
      if (bootTimer) {
        clearTimeout(bootTimer);
        bootTimer = null;
      }
      for (const { event, fn } of powerListeners) {
        try {
          (powerMonitor as unknown as NodeJS.EventEmitter).removeListener(event, fn);
        } catch {
          // ignore
        }
      }
      powerListeners.length = 0;
    },

    notifyUserChat() {
      const now = nowFn();
      lastChatAt = now;
      scheduleNextRandom(deps.getSettings());
    },

    evaluateTick,
    fireTrigger,
  };
}
