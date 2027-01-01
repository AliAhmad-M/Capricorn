import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import { afterEach, describe, expect, it } from 'vitest';

import { buildProactivePrompt, buildSystemPrompt } from '../src/main/brain/prompt';
import { InteractionMemoryStore } from '../src/main/memory/interactions';

const tempDirs: string[] = [];

async function createTempMemoryPath(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capricorn-interactions-'));
  tempDirs.push(dir);
  return path.join(dir, 'interaction-memory.json');
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('InteractionMemoryStore', () => {
  it('returns null prompt context when no interactions have been recorded', async () => {
    const store = new InteractionMemoryStore(await createTempMemoryPath());
    await store.load();
    expect(store.formatPromptContext(1_000_000)).toBeNull();
  });

  it('persists totals and recent interactions across reloads', async () => {
    const filePath = await createTempMemoryPath();
    const baseTime = 1_700_000_000_000;

    const first = new InteractionMemoryStore(filePath);
    await first.load();
    await first.record('headpat', baseTime);
    await first.record('headpat', baseTime + 5_000);
    await first.record('toss', baseTime + 10_000);

    const reloaded = new InteractionMemoryStore(filePath);
    await reloaded.load();
    const snapshot = reloaded.getSnapshot();
    expect(snapshot.totals.headpat).toBe(2);
    expect(snapshot.totals.toss).toBe(1);

    const recentSummary = reloaded.formatPromptContext(baseTime + 20_000);
    expect(recentSummary).toContain('gave you 2 headpats');
    expect(recentSummary).toContain('tossed you across the screen');
    expect(recentSummary).toContain('Overall habit:');
  });

  it('expires old recent events while preserving lifetime habit summary', async () => {
    const filePath = await createTempMemoryPath();
    const baseTime = 1_700_000_000_000;

    const store = new InteractionMemoryStore(filePath);
    await store.load();
    await store.record('poke_hard', baseTime);
    await store.record('toss', baseTime + 1_000);
    await store.record('shake', baseTime + 2_000);
    await store.record('toss', baseTime + 3_000);

    // 30 minutes later: recent window expired, habit remains
    const summary = store.formatPromptContext(baseTime + 30 * 60_000);
    expect(summary).not.toBeNull();
    expect(summary).not.toContain('Recently');
    expect(summary).toContain('loves teasing and messing with you');
    expect(summary).toContain('tossing you across the screen');
  });

  it('summarizes mostly gentle interactions as affectionate', async () => {
    const filePath = await createTempMemoryPath();
    const baseTime = 1_700_000_000_000;

    const store = new InteractionMemoryStore(filePath);
    await store.load();
    await store.record('headpat', baseTime);
    await store.record('headpat', baseTime + 1_000);
    await store.record('headpat', baseTime + 2_000);

    const summary = store.formatPromptContext(baseTime + 15 * 60_000);
    expect(summary).toContain('usually gentle and affectionate');
  });
});

describe('prompt interaction awareness & memory injection', () => {
  it('tells Capri about desktop interactions and injects memory context when provided', () => {
    const prompt = buildSystemPrompt(
      { userName: 'Ali' },
      ['get_current_datetime'],
      '- Recently (just now): the user gave you a headpat.'
    );
    expect(prompt).toContain('DESKTOP INTERACTIONS');
    expect(prompt).toContain('headpats');
    expect(prompt).toContain('Konami code');
    expect(prompt).toContain('INTERACTION MEMORY');
    expect(prompt).toContain('gave you a headpat');
  });

  it('injects interaction memory into proactive prompts when provided', () => {
    const { system } = buildProactivePrompt(
      { trigger: 'random_banter', localTime: '8:30 PM' },
      { userName: 'Ali' },
      '- Overall habit: loves teasing and messing with you (pokes, tossing you across the screen).'
    );
    expect(system).toContain('interactive desktop portrait');
    expect(system).toContain('INTERACTION MEMORY');
    expect(system).toContain('tossing you across the screen');
  });
});
