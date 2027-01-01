import type { SecretKeyName, SecretStatus } from '../../shared/types';

export interface SafeStorageBackend {
  isEncryptionAvailable: () => boolean;
  encryptString: (plainText: string) => Buffer;
  decryptString: (encrypted: Buffer) => string;
}

export const SECRET_KEYS: readonly SecretKeyName[] = [
  'groqApiKey',
  'braveApiKey',
  'fishApiKey',
  'inviteCode',
];

const ENV_VAR_BY_SECRET: Record<SecretKeyName, string> = {
  groqApiKey: 'GROQ_API_KEY',
  braveApiKey: 'BRAVE_API_KEY',
  fishApiKey: 'FISH_AUDIO_API_KEY',
  inviteCode: 'CAPRICORN_INVITE_CODE',
};

function getDefaultSafeStorage(): SafeStorageBackend | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { safeStorage?: SafeStorageBackend };
    return electron?.safeStorage ?? null;
  } catch {
    return null;
  }
}

export function maskSecretHint(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  const prefix = trimmed.slice(0, 4);
  const suffix = trimmed.slice(-4);
  return `${prefix}••••${suffix}`;
}

export function encryptSecret(
  plainText: string,
  backend: SafeStorageBackend | null = getDefaultSafeStorage()
): { encrypted: string } | { plaintext: string } {
  const trimmed = plainText.trim();
  if (!trimmed) return { plaintext: '' };

  if (backend?.isEncryptionAvailable()) {
    const buffer = backend.encryptString(trimmed);
    return { encrypted: buffer.toString('base64') };
  }

  return { plaintext: trimmed };
}

export function decryptSecret(
  encoded: string,
  backend: SafeStorageBackend | null = getDefaultSafeStorage()
): string {
  if (!encoded) return '';
  if (!backend?.isEncryptionAvailable()) {
    return '';
  }

  try {
    return backend.decryptString(Buffer.from(encoded, 'base64')).trim();
  } catch (error) {
    console.warn('[capri:secrets] Failed to decrypt stored secret:', error);
    return '';
  }
}

export function buildSecretStatus(
  key: SecretKeyName,
  settingsValue: string,
  env: Record<string, string | undefined> = process.env
): SecretStatus {
  const fromSettings = settingsValue.trim();
  if (fromSettings) {
    return {
      configured: true,
      source: 'settings',
      hint: maskSecretHint(fromSettings),
    };
  }

  const fromEnv = env[ENV_VAR_BY_SECRET[key]]?.trim() ?? '';
  if (fromEnv) {
    return {
      configured: true,
      source: 'env',
      hint: maskSecretHint(fromEnv),
    };
  }

  return {
    configured: false,
    source: 'none',
    hint: '',
  };
}
