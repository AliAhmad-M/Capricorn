import * as fs from 'fs';
import * as path from 'path';

import type { AppSettings, InviteQuotaStatus } from '../../shared/types';

export interface ResolvedProxyAccess {
  proxyUrl: string;
  inviteCode: string;
}

let cachedBakedProxyUrl: string | null | undefined;

export function normalizeProxyUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Proxy URL must be a valid https:// URL.');
  }

  const isLocal =
    parsed.hostname === 'localhost' ||
    parsed.hostname === '127.0.0.1' ||
    parsed.hostname === '[::1]';

  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new Error('Proxy URL must use https:// (http:// is allowed only for localhost).');
  }

  return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
}

export function getBakedDefaultProxyUrl(): string {
  if (cachedBakedProxyUrl !== undefined) {
    return cachedBakedProxyUrl ?? '';
  }
  try {
    const bakedPath = path.join(__dirname, '../../shared/proxyDefault.json');
    const raw = fs.readFileSync(bakedPath, 'utf8');
    const parsed = JSON.parse(raw) as { proxyUrl?: unknown };
    cachedBakedProxyUrl =
      typeof parsed.proxyUrl === 'string' && parsed.proxyUrl.trim()
        ? normalizeProxyUrl(parsed.proxyUrl)
        : '';
  } catch {
    cachedBakedProxyUrl = '';
  }
  return cachedBakedProxyUrl;
}

export function getDefaultProxyUrl(env: Record<string, string | undefined> = process.env): string {
  const fromEnv = env['CAPRICORN_PROXY_URL']?.trim() ?? '';
  if (fromEnv) {
    try {
      return normalizeProxyUrl(fromEnv);
    } catch {
      return '';
    }
  }
  return getBakedDefaultProxyUrl();
}

export function resolveEffectiveProxyUrl(
  settings: Partial<AppSettings> = {},
  env: Record<string, string | undefined> = process.env
): string {
  const fromSettings = settings.proxyUrl?.trim() ?? '';
  if (fromSettings) {
    try {
      return normalizeProxyUrl(fromSettings);
    } catch {
      return '';
    }
  }
  return getDefaultProxyUrl(env);
}

export function resolveInviteCode(
  settings: Partial<AppSettings> = {},
  env: Record<string, string | undefined> = process.env
): string {
  const fromSettings = settings.inviteCode?.trim() ?? '';
  if (fromSettings) return fromSettings.toUpperCase();
  const fromEnv = env['CAPRICORN_INVITE_CODE']?.trim() ?? '';
  return fromEnv ? fromEnv.toUpperCase() : '';
}

export function resolveProxyAccess(
  settings: Partial<AppSettings> = {},
  env: Record<string, string | undefined> = process.env
): ResolvedProxyAccess | null {
  const proxyUrl = resolveEffectiveProxyUrl(settings, env);
  const inviteCode = resolveInviteCode(settings, env);
  if (!proxyUrl || !inviteCode) return null;
  return { proxyUrl, inviteCode };
}

export function toWebSocketUrl(httpUrl: string): string {
  if (httpUrl.startsWith('https://')) return `wss://${httpUrl.slice('https://'.length)}`;
  if (httpUrl.startsWith('http://')) return `ws://${httpUrl.slice('http://'.length)}`;
  return httpUrl;
}

export async function checkInviteStatus(
  settings: Partial<AppSettings> = {},
  fetchImpl: typeof fetch = fetch
): Promise<InviteQuotaStatus> {
  const access = resolveProxyAccess(settings);
  if (!access) {
    return {
      valid: false,
      code: 'INVITE_MISSING',
      error: 'Enter both a proxy URL and an invite code first.',
    };
  }

  try {
    const res = await fetchImpl(`${access.proxyUrl}/v1/status`, {
      method: 'GET',
      headers: {
        'X-Capricorn-Invite': access.inviteCode,
      },
      signal: AbortSignal.timeout(10_000),
    });

    const data = (await res.json().catch(() => ({}))) as Omit<InviteQuotaStatus, 'error'> & {
      error?: { code?: string; message?: string } | string;
    };

    if (!res.ok) {
      const errObj = typeof data.error === 'object' && data.error ? data.error : null;
      return {
        valid: false,
        code: errObj?.code ?? `HTTP_${res.status}`,
        error:
          errObj?.message ??
          (typeof data.error === 'string'
            ? data.error
            : `Invite check failed (HTTP ${res.status}).`),
      };
    }

    const { error: _ignoredError, ...rest } = data;
    return {
      ...rest,
      valid: data.valid === true,
    };
  } catch (error) {
    return {
      valid: false,
      code: 'NETWORK_ERROR',
      error: (error as Error).message || 'Could not reach the Capricorn proxy.',
    };
  }
}
