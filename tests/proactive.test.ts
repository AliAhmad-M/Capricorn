import { describe, expect, it, vi } from 'vitest';

import { buildProactivePrompt } from '../src/main/brain/prompt';
import { createProactiveEngine, FREQUENCY_PROFILES } from '../src/main/proactive/engine';
import { getLocalLinePool, LocalLinePicker } from '../src/main/proactive/lines';
import {
  buildTrackedExecutables,
  computeCpuPercent,
  getLocalClock,
  parseTasklistCsv,
  readRamPercent,
} from '../src/main/proactive/signals';
import { createDefaultSettings } from '../src/main/settings/store';
import type { AppSettings, ProactiveTrigger } from '../src/shared/types';

function makeSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    ...createDefaultSettings(),
    groqApiKey: 'gsk_test_key',
    proactiveEnabled: true,
    proactiveFrequency: 'normal',
    proactiveSource: 'mix',
    ...overrides,
  };
}

describe('proactive local lines & prompt', () => {
  it('interpolates user name and detail and avoids immediate repeats', () => {
    const picker = new LocalLinePicker(5);
    const seen = new Set<string>();
    for (let i = 0; i < 4; i++) {
      const line = picker.pick('game_launched', { userName: 'Ali', detail: 'Cyberpunk' }, () => 0);
      expect(line).toContain('Cyberpunk');
      expect(seen.has(line)).toBe(false);
      seen.add(line);
    }
    expect(getLocalLinePool('bored_idle').length).toBeGreaterThanOrEqual(5);
  });

  it('builds a concise proactive prompt with trigger and user profile', () => {
    const { system, user } = buildProactivePrompt(
      { trigger: 'bored_idle', localTime: '11:30 PM', detail: 'Quiet for 20 min' },
      { userName: 'Ali' }
    );
    expect(system).toContain('Capri');
    expect(system).toContain('Ali');
    expect(user).toContain('11:30 PM');
    expect(user).toContain('Quiet for 20 min');
  });
});

describe('proactive signal helpers', () => {
  it('computes CPU and RAM percentages cleanly', () => {
    expect(computeCpuPercent({ idle: 100, total: 200 }, { idle: 110, total: 300 })).toBe(90);
    expect(readRamPercent(1000, 100)).toBe(90);
    expect(readRamPercent(0, 0)).toBe(0);
  });

  it('parses Windows tasklist CSV and matches configured games and software', () => {
    const csv = [
      '"Cyberpunk2077.exe","4120","Console","1","4,200,000 K"',
      '"Code.exe","1024","Console","1","350,000 K"',
    ].join('\r\n');
    const running = parseTasklistCsv(csv);
    expect(running.has('cyberpunk2077.exe')).toBe(true);
    expect(running.has('code.exe')).toBe(true);

    const targets = buildTrackedExecutables({
      gamePaths: ['D:\\Games\\Cyberpunk2077.exe'],
      gameExecutableNicknames: { 'D:\\Games\\Cyberpunk2077.exe': 'Cyberpunk 2077' },
      softwarePaths: ['C:\\Apps\\Code.exe'],
    });
    expect(targets).toEqual(
      expect.arrayContaining([
        { exeNameLower: 'cyberpunk2077.exe', displayName: 'Cyberpunk 2077', category: 'game' },
        { exeNameLower: 'code.exe', displayName: 'Code', category: 'app' },
      ])
    );
  });

  it('extracts local clock parts for an IANA timezone', () => {
    const clock = getLocalClock('UTC', new Date('2026-06-15T02:15:00Z'));
    expect(clock.hour).toBe(2);
    expect(clock.minute).toBe(15);
    expect(clock.dayKey).toBe('2026-06-15');
  });
});

describe('proactive engine orchestration', () => {
  it('suppresses triggers when disabled, busy, or within cooldown', async () => {
    let now = 1_000_000;
    let busy = false;
    let enabled = false;
    const delivered: Array<{ text: string; trigger: ProactiveTrigger; source: string }> = [];

    const engine = createProactiveEngine({
      getSettings: () => makeSettings({ proactiveEnabled: enabled, proactiveSource: 'local' }),
      getRecentConversation: () => [],
      isBusy: () => busy,
      onDeliver: payload => {
        delivered.push(payload);
      },
      now: () => now,
      attachPowerMonitor: false,
    });

    // Disabled -> does not fire
    expect((await engine.fireTrigger('bored_idle')).fired).toBe(false);

    // Enabled but busy -> does not fire
    enabled = true;
    busy = true;
    expect((await engine.fireTrigger('bored_idle')).fired).toBe(false);

    // Enabled and idle -> fires
    busy = false;
    const first = await engine.fireTrigger('bored_idle');
    expect(first.fired).toBe(true);
    expect(first.source).toBe('local');
    expect(delivered).toHaveLength(1);

    // Within global cooldown -> blocked
    now += 60_000;
    expect((await engine.fireTrigger('random_banter')).fired).toBe(false);

    // Past global cooldown -> fires again
    now += FREQUENCY_PROFILES.normal.minGlobalCooldownMs + 1000;
    expect((await engine.fireTrigger('random_banter')).fired).toBe(true);
    expect(delivered).toHaveLength(2);
  });

  it('mixes LLM and local lines and falls back to local if LLM fails', async () => {
    let roll = 0.1; // < 0.55 => chooses LLM
    const generateLine = vi
      .fn()
      .mockResolvedValueOnce('Missed me already, buddy?')
      .mockRejectedValueOnce(new Error('network down'));

    const delivered: Array<{ text: string; source: 'llm' | 'local' }> = [];
    const engine = createProactiveEngine({
      getSettings: () => makeSettings({ proactiveSource: 'mix' }),
      getRecentConversation: () => [],
      isBusy: () => false,
      onDeliver: payload => {
        delivered.push({ text: payload.text, source: payload.source });
      },
      generateLine,
      random: () => roll,
      attachPowerMonitor: false,
    });

    const r1 = await engine.fireTrigger('random_banter', { bypassCooldown: true });
    expect(r1).toEqual({ fired: true, text: 'Missed me already, buddy?', source: 'llm' });

    // LLM fails -> seamless local fallback
    const r2 = await engine.fireTrigger('bored_idle', { bypassCooldown: true });
    expect(r2.fired).toBe(true);
    expect(r2.source).toBe('local');
    expect(r2.text?.length).toBeGreaterThan(0);

    // High roll (>= 0.55) -> picks local directly without calling LLM
    roll = 0.9;
    const r3 = await engine.fireTrigger('unlock', { bypassCooldown: true });
    expect(r3.fired).toBe(true);
    expect(r3.source).toBe('local');
    expect(generateLine).toHaveBeenCalledTimes(2);
  });

  it('fires idle_return, game_launched, high_cpu, and bored_idle from evaluateTick', async () => {
    let now = new Date('2026-06-15T14:00:00Z').getTime();
    let idleSec = 0;
    let cpuTick = 0;
    const cpuSnapshots = [
      { idle: 1000, total: 2000 },
      { idle: 1010, total: 2100 }, // 90%
      { idle: 1020, total: 2200 }, // 90% (2nd consecutive -> triggers high_cpu)
      { idle: 1900, total: 3100 }, // low
    ];
    let processes = new Set<string>(['explorer.exe']);
    const delivered: Array<{ trigger: ProactiveTrigger; text: string }> = [];

    const engine = createProactiveEngine({
      getSettings: () =>
        makeSettings({
          timeZone: 'UTC',
          proactiveFrequency: 'chatty',
          proactiveSource: 'local',
          gamePaths: ['D:\\Games\\Cyberpunk2077.exe'],
          gameExecutableNicknames: { 'D:\\Games\\Cyberpunk2077.exe': 'Cyberpunk 2077' },
        }),
      getRecentConversation: () => [],
      isBusy: () => false,
      onDeliver: payload => {
        delivered.push({ trigger: payload.trigger, text: payload.text });
      },
      getSystemIdleTime: () => idleSec,
      readCpu: () => cpuSnapshots[Math.min(cpuTick++, cpuSnapshots.length - 1)]!,
      readRam: () => 50,
      listProcesses: () => Promise.resolve(new Set(processes)),
      now: () => now,
      random: () => 0.5,
      attachPowerMonitor: false,
    });

    // Seed initial process list & baseline CPU
    expect(await engine.evaluateTick()).toBe(false);

    // Launch Cyberpunk -> game_launched
    processes = new Set(['explorer.exe', 'cyberpunk2077.exe']);
    expect(await engine.evaluateTick()).toBe(true);
    expect(delivered[0]?.trigger).toBe('game_launched');
    expect(delivered[0]?.text).toContain('Cyberpunk 2077');

    // Step away for 6 minutes, then come back -> idle_return
    now += FREQUENCY_PROFILES.chatty.minGlobalCooldownMs + 60_000;
    idleSec = 360;
    expect(await engine.evaluateTick()).toBe(false); // AFK -> suppressed
    idleSec = 2;
    expect(await engine.evaluateTick()).toBe(true);
    expect(delivered[1]?.trigger).toBe('idle_return');

    // Sustained high CPU (needs 2 consecutive high readings after cooldown)
    now += FREQUENCY_PROFILES.chatty.minGlobalCooldownMs + 60_000;
    engine.notifyUserChat();
    cpuTick = 0; // reset to 90% sequence
    await engine.evaluateTick(); // sets prevCpu
    await engine.evaluateTick(); // 1st 90%
    expect(await engine.evaluateTick()).toBe(true); // 2nd 90% -> high_cpu
    expect(delivered[2]?.trigger).toBe('high_cpu');

    // Quiet stretch past boredAfterMs -> bored_idle
    now += FREQUENCY_PROFILES.chatty.boredAfterMs + 60_000;
    expect(await engine.evaluateTick()).toBe(true);
    expect(delivered[3]?.trigger).toBe('bored_idle');
  });
});
