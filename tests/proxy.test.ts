import { describe, expect, it, vi } from 'vitest';

import type { KVNamespaceLike, WorkerEnv } from '../proxy/src/types';
import { createWorkerHandler, constantTimeEqual, generateInviteCode } from '../proxy/src/worker';
import { getFriendlyErrorMessage, shouldFallbackToNextModel } from '../src/main/brain/errors';
import {
  checkInviteStatus,
  normalizeProxyUrl,
  resolveProxyAccess,
  toWebSocketUrl,
} from '../src/main/settings/proxy';

function createMemoryKV(): KVNamespaceLike {
  const map = new Map<string, string>();
  return {
    get(key: string) {
      return Promise.resolve(map.get(key) ?? null);
    },
    put(key: string, value: string) {
      map.set(key, value);
      return Promise.resolve();
    },
    delete(key: string) {
      map.delete(key);
      return Promise.resolve();
    },
    list(options?: { prefix?: string; limit?: number }) {
      const prefix = options?.prefix ?? '';
      const keys = [...map.keys()]
        .filter(name => name.startsWith(prefix))
        .slice(0, options?.limit ?? 200)
        .map(name => ({ name }));
      return Promise.resolve({ keys, list_complete: true });
    },
  };
}

function makeEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    CAPRICORN_INVITES: createMemoryKV(),
    GROQ_API_KEY: 'gsk_server_secret',
    FISH_AUDIO_API_KEY: 'fish_server_secret',
    BRAVE_API_KEY: 'brave_server_secret',
    ADMIN_SECRET: 'super-admin-secret-123',
    ...overrides,
  };
}

describe('Capricorn proxy client helpers', () => {
  it('validates and normalizes proxy URLs safely', () => {
    expect(normalizeProxyUrl('https://capricorn-proxy.example.workers.dev/')).toBe(
      'https://capricorn-proxy.example.workers.dev'
    );
    expect(normalizeProxyUrl('http://localhost:8787/')).toBe('http://localhost:8787');
    expect(() => normalizeProxyUrl('http://insecure.example.com')).toThrow(/https:\/\//i);
    expect(toWebSocketUrl('https://capricorn-proxy.example.workers.dev')).toBe(
      'wss://capricorn-proxy.example.workers.dev'
    );
  });

  it('resolves proxy access and normalizes invite codes to uppercase', () => {
    expect(
      resolveProxyAccess({
        proxyUrl: 'https://proxy.example.dev/',
        inviteCode: ' capri-ab12-cd34 ',
      })
    ).toEqual({
      proxyUrl: 'https://proxy.example.dev',
      inviteCode: 'CAPRI-AB12-CD34',
    });

    expect(
      resolveProxyAccess({ proxyUrl: 'https://proxy.example.dev', inviteCode: '' })
    ).toBeNull();
  });

  it('maps proxy invite and quota errors cleanly without model fallback', () => {
    const quotaErr = { status: 429, message: 'QUOTA_EXCEEDED: Daily chat invite limit reached' };
    expect(shouldFallbackToNextModel(quotaErr)).toBe(false);
    expect(getFriendlyErrorMessage(quotaErr)).toContain('invite limit');

    const disabledErr = {
      status: 401,
      message: 'INVITE_DISABLED: This invite code has been disabled',
    };
    expect(shouldFallbackToNextModel(disabledErr)).toBe(false);
    expect(getFriendlyErrorMessage(disabledErr)).toContain('disabled');
  });
});

describe('Cloudflare Worker friend-invite proxy', () => {
  it('supports admin invite lifecycle, daily quota enforcement, and upstream secret injection', async () => {
    const env = makeEnv({ ALLOWED_GROQ_MODELS: 'qwen/qwen3.8-27b' });
    const upstreamCalls: Array<{ url: string; auth: string | null; body: string | undefined }> = [];

    const mockFetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const headers = new Headers(init?.headers);
      upstreamCalls.push({
        url,
        auth: headers.get('Authorization') ?? headers.get('X-Subscription-Token'),
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true, choices: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    }) as unknown as typeof fetch;

    const now = new Date('2027-01-01T10:00:00Z');
    const handle = createWorkerHandler({ fetchImpl: mockFetch, now: () => now });

    // Unauthorized admin call fails
    const badAdmin = await handle(
      new Request('https://proxy.test/v1/admin/invites', { method: 'GET' }),
      env
    );
    expect(badAdmin.status).toBe(401);

    // Create friend invite with 2 chats/day limit
    const createRes = await handle(
      new Request('https://proxy.test/v1/admin/invites', {
        method: 'POST',
        headers: {
          'X-Admin-Secret': env.ADMIN_SECRET,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          label: 'Hamza',
          code: 'CAPRI-TEST-0001',
          dailyLimits: { chat: 2, stt: 1, tts: 1, search: 1 },
          expiresInDays: 7,
        }),
      }),
      env
    );
    expect(createRes.status).toBe(201);

    // Check status via client helper checkInviteStatus
    const status = await checkInviteStatus(
      { proxyUrl: 'https://proxy.test', inviteCode: 'capri-test-0001' },
      (input, init) => handle(new Request(input, init), env)
    );
    expect(status.valid).toBe(true);
    expect(status.label).toBe('Hamza');
    expect(status.remaining?.chat).toBe(2);

    // Disallowed model rejected without spending quota
    const blockedModel = await handle(
      new Request('https://proxy.test/v1/groq/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'X-Capricorn-Invite': 'CAPRI-TEST-0001',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model: 'expensive-model', messages: [] }),
      }),
      env
    );
    expect(blockedModel.status).toBe(403);

    // Allowed chat completions succeed twice and inject server GROQ_API_KEY
    for (let i = 0; i < 2; i++) {
      const chatRes = await handle(
        new Request('https://proxy.test/v1/groq/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'X-Capricorn-Invite': 'CAPRI-TEST-0001',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: 'qwen/qwen3.8-27b',
            messages: [{ role: 'user', content: 'hi' }],
          }),
        }),
        env
      );
      expect(chatRes.status).toBe(200);
    }

    expect(upstreamCalls[0]?.auth).toBe('Bearer gsk_server_secret');

    // 3rd chat hits daily quota (429)
    const overQuota = await handle(
      new Request('https://proxy.test/v1/groq/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'X-Capricorn-Invite': 'CAPRI-TEST-0001',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model: 'qwen/qwen3.8-27b', messages: [] }),
      }),
      env
    );
    expect(overQuota.status).toBe(429);

    // Disable invite via admin PATCH -> immediately blocks further calls
    const disableRes = await handle(
      new Request('https://proxy.test/v1/admin/invites/CAPRI-TEST-0001', {
        method: 'PATCH',
        headers: {
          'X-Admin-Secret': env.ADMIN_SECRET,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ active: false }),
      }),
      env
    );
    expect(disableRes.status).toBe(200);

    const afterDisable = await handle(
      new Request('https://proxy.test/v1/status', {
        headers: { 'X-Capricorn-Invite': 'CAPRI-TEST-0001' },
      }),
      env
    );
    expect(afterDisable.status).toBe(401);
  });

  it('generates formatted invite codes and performs constant-time comparison', () => {
    const code = generateInviteCode();
    expect(code).toMatch(/^CAPRI-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(constantTimeEqual('abc123', 'abc123')).toBe(true);
    expect(constantTimeEqual('abc123', 'abc124')).toBe(false);
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
  });
});
