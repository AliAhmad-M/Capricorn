import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import { afterEach, describe, expect, it } from 'vitest';

import { ChatHistoryStore, searchHistoryMessages } from '../src/main/history/store';

const tempDirs: string[] = [];

async function makeTempHistoryPath(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capricorn-history-test-'));
  tempDirs.push(dir);
  return path.join(dir, 'chat-history.jsonl');
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('ChatHistoryStore', () => {
  it('persists turns, lists sessions, searches, and deletes cleanly', async () => {
    const filePath = await makeTempHistoryPath();
    const store = new ChatHistoryStore(filePath, 'session-1');

    await store.appendTurn('Launch Cyberpunk 2077', 'Booting it up, choom.');
    store.startNewSession('session-2');
    await store.appendTurn('Check my CPU usage', 'Sitting cool at 12 percent.');

    const sessions = await store.listSessions({ reload: true });
    expect(sessions).toHaveLength(2);
    expect(sessions.map(s => s.id).sort()).toEqual(['session-1', 'session-2']);

    const search = await store.search('cyberpunk', { reload: true });
    expect(search.totalMatches).toBe(1);
    expect(search.matches[0]?.sessionId).toBe('session-1');

    const deleted = await store.deleteSession('session-1');
    expect(deleted.deletedCount).toBe(2);

    const remaining = await store.listSessions({ reload: true });
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.id).toBe('session-2');

    const cleared = await store.clearAll();
    expect(cleared.deletedCount).toBe(2);
    expect(await store.listSessions({ reload: true })).toHaveLength(0);
  });

  it('produces UTF-8 safe snippets without corrupting emoji surrogate pairs', async () => {
    const longPrefix = '🚀'.repeat(120);
    const messages = [
      {
        id: '1',
        timestamp: '2026-01-01T00:00:00.000Z',
        role: 'user' as const,
        text: `${longPrefix} target keyword ${longPrefix}`,
        sessionId: 's1',
      },
    ];

    const result = await searchHistoryMessages(messages, 'target keyword');
    expect(result.totalMatches).toBe(1);
    expect(result.matches[0]?.snippet).toContain('target keyword');
    // Ensure no unpaired UTF-16 surrogates in snippet
    expect(result.matches[0]?.snippet).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(result.matches[0]?.snippet).not.toMatch(/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
  });
});
