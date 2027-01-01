import type {
  CloudflareWebSocket,
  DailyLimits,
  DailyUsage,
  InviteRecord,
  KVNamespaceLike,
  QuotaBucket,
  WorkerEnv,
} from './types';

export const DEFAULT_DAILY_LIMITS: DailyLimits = {
  chat: 60,
  stt: 30,
  tts: 40,
  search: 25,
};

const INVITE_PREFIX = 'invite:';
const USAGE_PREFIX = 'usage:';
const USAGE_TTL_SECONDS = 48 * 60 * 60;
const DEFAULT_MAX_COMPLETION_TOKENS = 2048;

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_STT_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';
const FISH_HTTP_TTS_URL = 'https://api.fish.audio/v1/tts';
const FISH_WS_TTS_URL = 'https://api.fish.audio/v1/tts/live';
const BRAVE_SEARCH_URL = 'https://api.search.brave.com/res/v1/web/search';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function errorResponse(code: string, message: string, status: number): Response {
  return json({ error: { code, message } }, status);
}

export function normalizeInviteCode(raw: string): string {
  return raw.trim().toUpperCase();
}

export function generateInviteCode(prefix = 'CAPRI'): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, b => CODE_ALPHABET[b % CODE_ALPHABET.length]!);
  return `${prefix}-${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}`;
}

export function utcDayKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ba.length, bb.length);
  let diff = ba.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ba[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function emptyUsage(): DailyUsage {
  return { chat: 0, stt: 0, tts: 0, search: 0 };
}

function sanitizeLimits(raw: Partial<DailyLimits> | undefined, fallback: DailyLimits): DailyLimits {
  const clamp = (val: unknown, def: number): number => {
    const num = Number(val);
    if (!Number.isFinite(num) || num < 0) return def;
    return Math.min(10_000, Math.floor(num));
  };
  return {
    chat: clamp(raw?.chat, fallback.chat),
    stt: clamp(raw?.stt, fallback.stt),
    tts: clamp(raw?.tts, fallback.tts),
    search: clamp(raw?.search, fallback.search),
  };
}

async function loadInvite(kv: KVNamespaceLike, code: string): Promise<InviteRecord | null> {
  const raw = await kv.get(`${INVITE_PREFIX}${code}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as InviteRecord;
  } catch {
    return null;
  }
}

async function loadUsage(kv: KVNamespaceLike, code: string, day: string): Promise<DailyUsage> {
  const raw = await kv.get(`${USAGE_PREFIX}${code}:${day}`);
  if (!raw) return emptyUsage();
  try {
    const parsed = JSON.parse(raw) as Partial<DailyUsage>;
    return {
      chat: Number(parsed.chat) || 0,
      stt: Number(parsed.stt) || 0,
      tts: Number(parsed.tts) || 0,
      search: Number(parsed.search) || 0,
    };
  } catch {
    return emptyUsage();
  }
}

async function saveUsage(
  kv: KVNamespaceLike,
  code: string,
  day: string,
  usage: DailyUsage
): Promise<void> {
  await kv.put(`${USAGE_PREFIX}${code}:${day}`, JSON.stringify(usage), {
    expirationTtl: USAGE_TTL_SECONDS,
  });
}

function computeRemaining(limits: DailyLimits, usage: DailyUsage): DailyUsage {
  return {
    chat: Math.max(0, limits.chat - usage.chat),
    stt: Math.max(0, limits.stt - usage.stt),
    tts: Math.max(0, limits.tts - usage.tts),
    search: Math.max(0, limits.search - usage.search),
  };
}

function extractInviteCode(request: Request): string {
  const header = request.headers.get('X-Capricorn-Invite');
  if (header && header.trim()) return normalizeInviteCode(header);

  const auth = request.headers.get('Authorization') ?? '';
  if (/^Bearer\s+/i.test(auth)) {
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    if (token && token !== 'capricorn-proxy') {
      return normalizeInviteCode(token);
    }
  }
  return '';
}

function isAdminAuthorized(request: Request, env: WorkerEnv): boolean {
  const secret = env.ADMIN_SECRET?.trim() ?? '';
  if (!secret) return false;

  const header = request.headers.get('X-Admin-Secret')?.trim() ?? '';
  if (header && constantTimeEqual(header, secret)) return true;

  const auth = request.headers.get('Authorization') ?? '';
  if (/^Bearer\s+/i.test(auth)) {
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    if (token && constantTimeEqual(token, secret)) return true;
  }

  return false;
}

function parseAllowedModels(env: WorkerEnv): Set<string> | null {
  const raw = env.ALLOWED_GROQ_MODELS?.trim() ?? '';
  if (!raw) return null;
  const list = raw
    .split(',')
    .map(m => m.trim().toLowerCase())
    .filter(Boolean);
  return list.length > 0 ? new Set(list) : null;
}

async function authorizeInvite(
  request: Request,
  env: WorkerEnv,
  now: Date
): Promise<{ invite: InviteRecord; usage: DailyUsage; day: string } | { response: Response }> {
  const code = extractInviteCode(request);
  if (!code) {
    return { response: errorResponse('INVITE_MISSING', 'Invite code is required.', 401) };
  }

  const invite = await loadInvite(env.CAPRICORN_INVITES, code);
  if (!invite) {
    return { response: errorResponse('INVITE_INVALID', 'Invalid invite code.', 401) };
  }
  if (!invite.active) {
    return { response: errorResponse('INVITE_DISABLED', 'This invite code has been disabled.', 401) };
  }
  if (invite.expiresAt && Date.parse(invite.expiresAt) <= now.getTime()) {
    return { response: errorResponse('INVITE_EXPIRED', 'This invite code has expired.', 401) };
  }

  const day = utcDayKey(now);
  const usage = await loadUsage(env.CAPRICORN_INVITES, invite.code, day);
  return { invite, usage, day };
}

async function consumeQuota(
  env: WorkerEnv,
  invite: InviteRecord,
  usage: DailyUsage,
  day: string,
  bucket: QuotaBucket
): Promise<Response | null> {
  const limit = invite.dailyLimits[bucket];
  if (usage[bucket] >= limit) {
    return errorResponse(
      'QUOTA_EXCEEDED',
      `Daily ${bucket} invite limit reached (${limit}/day). Resets at 00:00 UTC.`,
      429
    );
  }
  const next: DailyUsage = { ...usage, [bucket]: usage[bucket] + 1 };
  await saveUsage(env.CAPRICORN_INVITES, invite.code, day, next);
  return null;
}

async function handleAdmin(request: Request, env: WorkerEnv, url: URL, now: Date): Promise<Response> {
  if (!isAdminAuthorized(request, env)) {
    return errorResponse('UNAUTHORIZED', 'Admin authorization failed.', 401);
  }

  const subpath = url.pathname.replace(/^\/v1\/admin\/invites\/?/, '');
  const day = utcDayKey(now);

  // GET /v1/admin/invites -> list all invites with today's usage
  if (request.method === 'GET' && !subpath) {
    const listed = await env.CAPRICORN_INVITES.list({ prefix: INVITE_PREFIX, limit: 200 });
    const invites = [];
    for (const key of listed.keys) {
      const code = key.name.slice(INVITE_PREFIX.length);
      const record = await loadInvite(env.CAPRICORN_INVITES, code);
      if (!record) continue;
      const usage = await loadUsage(env.CAPRICORN_INVITES, record.code, day);
      invites.push({
        ...record,
        day,
        usage,
        remaining: computeRemaining(record.dailyLimits, usage),
      });
    }
    return json({ invites, day });
  }

  // POST /v1/admin/invites -> create invite
  if (request.method === 'POST' && !subpath) {
    let body: {
      label?: string;
      code?: string;
      dailyLimits?: Partial<DailyLimits>;
      expiresAt?: string | null;
      expiresInDays?: number;
    } = {};
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return errorResponse('BAD_REQUEST', 'Invalid JSON body.', 400);
    }

    const code = body.code ? normalizeInviteCode(body.code) : generateInviteCode();
    if (!/^[A-Z0-9-]{6,48}$/.test(code)) {
      return errorResponse(
        'BAD_REQUEST',
        'Invite code must be 6-48 uppercase letters, digits, or hyphens.',
        400
      );
    }

    const existing = await loadInvite(env.CAPRICORN_INVITES, code);
    if (existing) {
      return errorResponse('CONFLICT', `Invite code ${code} already exists.`, 409);
    }

    let expiresAt: string | null = null;
    if (typeof body.expiresAt === 'string' && body.expiresAt.trim()) {
      const parsed = Date.parse(body.expiresAt);
      if (Number.isNaN(parsed)) {
        return errorResponse('BAD_REQUEST', 'Invalid expiresAt ISO timestamp.', 400);
      }
      expiresAt = new Date(parsed).toISOString();
    } else if (typeof body.expiresInDays === 'number' && body.expiresInDays > 0) {
      expiresAt = new Date(now.getTime() + body.expiresInDays * 24 * 60 * 60 * 1000).toISOString();
    }

    const record: InviteRecord = {
      code,
      label: (body.label ?? 'Friend').trim().slice(0, 60) || 'Friend',
      active: true,
      createdAt: now.toISOString(),
      expiresAt,
      dailyLimits: sanitizeLimits(body.dailyLimits, DEFAULT_DAILY_LIMITS),
    };

    await env.CAPRICORN_INVITES.put(`${INVITE_PREFIX}${code}`, JSON.stringify(record));
    return json({ invite: record }, 201);
  }

  // PATCH /v1/admin/invites/:code -> update active / limits / expiry / label
  if (request.method === 'PATCH' && subpath) {
    const code = normalizeInviteCode(decodeURIComponent(subpath));
    const existing = await loadInvite(env.CAPRICORN_INVITES, code);
    if (!existing) {
      return errorResponse('NOT_FOUND', `Invite code ${code} not found.`, 404);
    }

    let body: {
      label?: string;
      active?: boolean;
      dailyLimits?: Partial<DailyLimits>;
      expiresAt?: string | null;
      expiresInDays?: number;
    } = {};
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return errorResponse('BAD_REQUEST', 'Invalid JSON body.', 400);
    }

    let expiresAt = existing.expiresAt;
    if (body.expiresAt === null) {
      expiresAt = null;
    } else if (typeof body.expiresAt === 'string' && body.expiresAt.trim()) {
      const parsed = Date.parse(body.expiresAt);
      if (Number.isNaN(parsed)) {
        return errorResponse('BAD_REQUEST', 'Invalid expiresAt timestamp.', 400);
      }
      expiresAt = new Date(parsed).toISOString();
    } else if (typeof body.expiresInDays === 'number' && body.expiresInDays > 0) {
      expiresAt = new Date(now.getTime() + body.expiresInDays * 24 * 60 * 60 * 1000).toISOString();
    }

    const updated: InviteRecord = {
      ...existing,
      label:
        typeof body.label === 'string' && body.label.trim()
          ? body.label.trim().slice(0, 60)
          : existing.label,
      active: typeof body.active === 'boolean' ? body.active : existing.active,
      expiresAt,
      dailyLimits: body.dailyLimits
        ? sanitizeLimits(body.dailyLimits, existing.dailyLimits)
        : existing.dailyLimits,
    };

    await env.CAPRICORN_INVITES.put(`${INVITE_PREFIX}${code}`, JSON.stringify(updated));
    return json({ invite: updated });
  }

  // DELETE /v1/admin/invites/:code
  if (request.method === 'DELETE' && subpath) {
    const code = normalizeInviteCode(decodeURIComponent(subpath));
    await env.CAPRICORN_INVITES.delete(`${INVITE_PREFIX}${code}`);
    return json({ deleted: true, code });
  }

  return errorResponse('NOT_FOUND', 'Unknown admin route.', 404);
}

export interface WorkerHandlerOptions {
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

function getFishApiKey(env: WorkerEnv): string {
  return (env.FISH_AUDIO_API_KEY?.trim() || env.FISH_API_KEY?.trim() || '').trim();
}

export function createWorkerHandler(options: WorkerHandlerOptions = {}) {
  const fetchFn = options.fetchImpl ?? fetch;
  const nowFn = options.now ?? (() => new Date());

  return async function handleRequest(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const now = nowFn();

    if (url.pathname === '/health') {
      return json({ ok: true, service: 'capricorn-proxy' });
    }

    if (url.pathname.startsWith('/v1/admin/invites')) {
      return handleAdmin(request, env, url, now);
    }

    // All user endpoints require a valid friend invite code
    const authResult = await authorizeInvite(request, env, now);
    if ('response' in authResult) {
      return authResult.response;
    }

    const { invite, usage, day } = authResult;

    // 1. Invite status & remaining daily quota
    if (request.method === 'GET' && url.pathname === '/v1/status') {
      return json({
        valid: true,
        label: invite.label,
        expiresAt: invite.expiresAt,
        day,
        limits: invite.dailyLimits,
        usage,
        remaining: computeRemaining(invite.dailyLimits, usage),
        services: {
          groq: Boolean(env.GROQ_API_KEY?.trim()),
          fish: Boolean(getFishApiKey(env)),
          brave: Boolean(env.BRAVE_API_KEY?.trim()),
        },
      });
    }

    // 2. Groq Chat Completions (streaming SSE or JSON)
    if (request.method === 'POST' && url.pathname === '/v1/groq/openai/v1/chat/completions') {
      if (!env.GROQ_API_KEY?.trim()) {
        return errorResponse('SERVICE_UNAVAILABLE', 'Groq is not configured on this proxy.', 503);
      }

      let payload: Record<string, unknown>;
      try {
        payload = (await request.json()) as Record<string, unknown>;
      } catch {
        return errorResponse('BAD_REQUEST', 'Invalid chat completion payload.', 400);
      }

      const allowedModels = parseAllowedModels(env);
      const model = typeof payload['model'] === 'string' ? payload['model'].trim() : '';
      if (allowedModels && (!model || !allowedModels.has(model.toLowerCase()))) {
        return errorResponse('MODEL_NOT_ALLOWED', `Model "${model}" is not enabled on this invite.`, 403);
      }

      const maxCap = Math.max(
        64,
        Number.parseInt(env.MAX_COMPLETION_TOKENS ?? '', 10) || DEFAULT_MAX_COMPLETION_TOKENS
      );
      const requestedMax = Number(payload['max_completion_tokens'] ?? payload['max_tokens']);
      if (!Number.isFinite(requestedMax) || requestedMax > maxCap) {
        payload['max_completion_tokens'] = maxCap;
        delete payload['max_tokens'];
      }

      const quotaError = await consumeQuota(env, invite, usage, day, 'chat');
      if (quotaError) return quotaError;

      const upstream = await fetchFn(GROQ_CHAT_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.GROQ_API_KEY.trim()}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const headers = new Headers();
      const ct = upstream.headers.get('content-type');
      if (ct) headers.set('content-type', ct);
      headers.set('cache-control', 'no-store');
      return new Response(upstream.body, { status: upstream.status, headers });
    }

    // 3. Groq Whisper Audio Transcriptions (multipart/form-data)
    if (request.method === 'POST' && url.pathname === '/v1/groq/openai/v1/audio/transcriptions') {
      if (!env.GROQ_API_KEY?.trim()) {
        return errorResponse('SERVICE_UNAVAILABLE', 'Groq is not configured on this proxy.', 503);
      }

      const quotaError = await consumeQuota(env, invite, usage, day, 'stt');
      if (quotaError) return quotaError;

      const forwardHeaders = new Headers();
      forwardHeaders.set('Authorization', `Bearer ${env.GROQ_API_KEY.trim()}`);
      const contentType = request.headers.get('content-type');
      if (contentType) forwardHeaders.set('Content-Type', contentType);

      const upstream = await fetchFn(GROQ_STT_URL, {
        method: 'POST',
        headers: forwardHeaders,
        body: request.body,
      });

      const headers = new Headers();
      const ct = upstream.headers.get('content-type');
      if (ct) headers.set('content-type', ct);
      return new Response(upstream.body, { status: upstream.status, headers });
    }

    // 4. Fish Audio HTTP TTS
    if (request.method === 'POST' && url.pathname === '/v1/fish/tts') {
      const fishKey = getFishApiKey(env);
      if (!fishKey) {
        return errorResponse(
          'SERVICE_UNAVAILABLE',
          'Fish Audio TTS is not configured on this proxy.',
          503
        );
      }

      const quotaError = await consumeQuota(env, invite, usage, day, 'tts');
      if (quotaError) return quotaError;

      const model = request.headers.get('model')?.trim() || 's2.1-pro-free';
      const upstream = await fetchFn(FISH_HTTP_TTS_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${fishKey}`,
          'Content-Type': 'application/json',
          model,
        },
        body: request.body,
      });

      const headers = new Headers();
      const ct = upstream.headers.get('content-type');
      if (ct) headers.set('content-type', ct);
      return new Response(upstream.body, { status: upstream.status, headers });
    }

    // 5. Fish Audio Live WebSocket TTS proxy
    if (request.method === 'GET' && url.pathname === '/v1/fish/tts/live') {
      const fishKey = getFishApiKey(env);
      if (!fishKey) {
        return errorResponse(
          'SERVICE_UNAVAILABLE',
          'Fish Audio TTS is not configured on this proxy.',
          503
        );
      }

      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return errorResponse('UPGRADE_REQUIRED', 'Expected WebSocket upgrade.', 426);
      }

      const quotaError = await consumeQuota(env, invite, usage, day, 'tts');
      if (quotaError) return quotaError;

      const model = request.headers.get('model')?.trim() || 's2.1-pro-free';
      const upstreamResp = (await fetchFn(FISH_WS_TTS_URL, {
        headers: {
          Upgrade: 'websocket',
          Authorization: `Bearer ${fishKey}`,
          model,
        },
      })) as Response & { webSocket?: CloudflareWebSocket };

      const upstreamWs = upstreamResp.webSocket;
      if (!upstreamWs) {
        return errorResponse('UPSTREAM_ERROR', 'Fish Audio did not accept WebSocket upgrade.', 502);
      }

      const WebSocketPairCtor = (
        globalThis as unknown as {
          WebSocketPair?: new () => { 0: CloudflareWebSocket; 1: CloudflareWebSocket };
        }
      ).WebSocketPair;

      if (!WebSocketPairCtor) {
        return errorResponse('UPSTREAM_ERROR', 'WebSocketPair unavailable in this runtime.', 500);
      }

      const pair = new WebSocketPairCtor();
      const clientWs = pair[0];
      const serverWs = pair[1];

      serverWs.accept?.();
      upstreamWs.accept?.();

      serverWs.addEventListener('message', event => {
        try {
          upstreamWs.send(event.data as string | ArrayBuffer);
        } catch {
          // ignore closed socket
        }
      });
      serverWs.addEventListener('close', () => {
        try {
          upstreamWs.close();
        } catch {
          // ignore
        }
      });
      upstreamWs.addEventListener('message', event => {
        try {
          serverWs.send(event.data as string | ArrayBuffer);
        } catch {
          // ignore closed socket
        }
      });
      upstreamWs.addEventListener('close', () => {
        try {
          serverWs.close();
        } catch {
          // ignore
        }
      });
      upstreamWs.addEventListener('error', () => {
        try {
          serverWs.close(1011, 'Upstream TTS error');
        } catch {
          // ignore
        }
      });

      return new Response(null, {
        status: 101,
        webSocket: clientWs,
      } as ResponseInit);
    }

    // 6. Brave Web Search proxy
    if (request.method === 'GET' && url.pathname === '/v1/brave/search') {
      if (!env.BRAVE_API_KEY?.trim()) {
        return errorResponse(
          'SERVICE_UNAVAILABLE',
          'Brave Search is not configured on this proxy.',
          503
        );
      }

      const q = (url.searchParams.get('q') ?? '').trim().slice(0, 200);
      if (!q) {
        return errorResponse('BAD_REQUEST', 'Missing query parameter q.', 400);
      }
      const count = Math.min(10, Math.max(1, Number.parseInt(url.searchParams.get('count') ?? '5', 10) || 5));

      const quotaError = await consumeQuota(env, invite, usage, day, 'search');
      if (quotaError) return quotaError;

      const braveUrl = new URL(BRAVE_SEARCH_URL);
      braveUrl.searchParams.set('q', q);
      braveUrl.searchParams.set('count', String(count));

      const upstream = await fetchFn(braveUrl.href, {
        headers: {
          Accept: 'application/json',
          'X-Subscription-Token': env.BRAVE_API_KEY.trim(),
        },
      });

      const headers = new Headers();
      const ct = upstream.headers.get('content-type');
      if (ct) headers.set('content-type', ct);
      return new Response(upstream.body, { status: upstream.status, headers });
    }

    return errorResponse('NOT_FOUND', 'Unknown proxy endpoint.', 404);
  };
}

const defaultHandler = createWorkerHandler();

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return defaultHandler(request, env);
  },
};
