import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  buildSecretStatus,
  decryptSecret,
  encryptSecret,
  maskSecretHint,
  type SafeStorageBackend,
} from '../src/main/settings/secrets';
import { SettingsStore } from '../src/main/settings/store';

const tempDirs: string[] = [];

async function makeTempFile(name: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capricorn-settings-test-'));
  tempDirs.push(dir);
  return path.join(dir, name);
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

const mockSafeStorage: SafeStorageBackend = {
  isEncryptionAvailable: () => true,
  encryptString: plain => Buffer.from(`dpapi:${plain}`, 'utf8'),
  decryptString: buf => buf.toString('utf8').replace(/^dpapi:/, ''),
};

describe('secrets helpers', () => {
  it('masks secret hints without exposing the middle', () => {
    expect(maskSecretHint('gsk_1234567890abcdef')).toBe('gsk_••••cdef');
    expect(maskSecretHint('short')).toBe('••••••••');
    expect(maskSecretHint('')).toBe('');
  });

  it('encrypts and decrypts via safeStorage backend', () => {
    const result = encryptSecret('my-secret-key', mockSafeStorage);
    expect('encrypted' in result).toBe(true);
    if ('encrypted' in result) {
      expect(decryptSecret(result.encrypted, mockSafeStorage)).toBe('my-secret-key');
    }
  });

  it('prefers settings source over env and reports none when unset', () => {
    expect(
      buildSecretStatus('groqApiKey', 'gsk_settings_1234', { GROQ_API_KEY: 'gsk_env_5678' })
    ).toEqual({
      configured: true,
      source: 'settings',
      hint: 'gsk_••••1234',
    });
    expect(buildSecretStatus('groqApiKey', '', { GROQ_API_KEY: 'gsk_env_5678' })).toEqual({
      configured: true,
      source: 'env',
      hint: 'gsk_••••5678',
    });
    expect(buildSecretStatus('groqApiKey', '', {})).toEqual({
      configured: false,
      source: 'none',
      hint: '',
    });
  });
});

describe('SettingsStore encryption & migration', () => {
  it('migrates legacy plaintext API keys to encryptedSecrets on load and strips plaintext', async () => {
    const filePath = await makeTempFile('settings.json');
    await fs.writeFile(
      filePath,
      JSON.stringify({
        userName: 'V',
        groqApiKey: 'gsk_legacy_plaintext_key_9999',
        timeZone: 'UTC',
      }),
      'utf8'
    );

    const store = new SettingsStore({
      filePath,
      legacyFilePath: path.join(path.dirname(filePath), 'nonexistent.json'),
      safeStorage: mockSafeStorage,
      getHomeDirectory: () => '/mock/home',
      env: {},
    });

    const loaded = await store.load();
    expect(loaded.groqApiKey).toBe('gsk_legacy_plaintext_key_9999');
    expect(loaded.userName).toBe('V');

    // Verify disk file has encryptedSecrets and no plaintext groqApiKey
    const persistedRaw = JSON.parse(await fs.readFile(filePath, 'utf8')) as Record<string, unknown>;
    expect(persistedRaw['groqApiKey']).toBeUndefined();
    expect(persistedRaw['encryptedSecrets']).toBeDefined();

    // Verify renderer payload never exposes plaintext secret
    const rendererPayload = store.toRendererSettings({
      groqTextModel: 'qwen/qwen3.8-27b',
      groqTextModels: ['qwen/qwen3.8-27b'],
      groqVoiceModel: 'whisper-large-v3-turbo',
      groqVoiceModels: ['whisper-large-v3-turbo'],
      fishTtsModels: ['s2.1-pro-free'],
    });
    expect('groqApiKey' in rendererPayload).toBe(false);
    expect(rendererPayload.hasGroqApiKey).toBe(true);
    expect(rendererPayload.groqApiKeyStatus).toEqual({
      configured: true,
      source: 'settings',
      hint: 'gsk_••••9999',
    });
  });
});
