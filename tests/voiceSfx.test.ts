import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import { afterEach, describe, expect, it } from 'vitest';

import { VoiceSfxStore } from '../src/main/audio/voiceSfxStore';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capricorn-vsfx-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('VoiceSfxStore', () => {
  it('synthesizes once, caches on disk, and replays from disk without extra API calls', async () => {
    const cacheRoot = await makeTempDir();
    const bundledDir = await makeTempDir();
    const calls: string[] = [];

    const settings = {
      speechEnabled: true,
      fishApiKey: 'test-key',
      fishVoiceId: 'capri-test-voice',
    };

    const store1 = new VoiceSfxStore({
      cacheRoot,
      bundledDir,
      synthesize: text => {
        calls.push(text);
        return Promise.resolve(Buffer.from(`MP3:${text}`));
      },
    });

    // Toss has 3 variations: first 3 calls synthesize all 3, 4th call hits cache
    const a = await store1.getClip('toss', settings);
    const b = await store1.getClip('toss', settings);
    const c = await store1.getClip('toss', settings);
    const d = await store1.getClip('toss', settings);

    expect(a?.clipKey).toBe('capri-test-voice/toss_1');
    expect(b?.clipKey).toBe('capri-test-voice/toss_2');
    expect(c?.clipKey).toBe('capri-test-voice/toss_3');
    expect(d?.clipKey).toBe('capri-test-voice/toss_1');
    expect(calls).toEqual([
      '[startled, excited] Whoa!',
      '[excited, laughing, gleeful] Weeeee!',
      '[surprised, shouting playfully] Heyyy!',
    ]);

    // New store instance loads directly from disk without calling Fish Audio again
    const store2 = new VoiceSfxStore({
      cacheRoot,
      bundledDir,
      synthesize: () => Promise.reject(new Error('Should not re-synthesize cached clip')),
    });
    const reloaded = await store2.getClip('toss', settings);
    expect(reloaded?.clipKey).toBe('capri-test-voice/toss_1');
    expect(Buffer.from(reloaded!.audio).toString('utf8')).toBe('MP3:[startled, excited] Whoa!');
  });

  it('returns null when speech is muted', async () => {
    const store = new VoiceSfxStore({
      cacheRoot: await makeTempDir(),
      bundledDir: await makeTempDir(),
      synthesize: () => Promise.reject(new Error('Should not synthesize while muted')),
    });

    expect(await store.getClip('poke', { speechEnabled: false, fishApiKey: 'test' })).toBeNull();
  });
});
