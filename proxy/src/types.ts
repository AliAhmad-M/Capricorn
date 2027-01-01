export interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options?: {
    prefix?: string;
    limit?: number;
    cursor?: string;
  }): Promise<{
    keys: Array<{ name: string }>;
    list_complete: boolean;
    cursor?: string;
  }>;
}

export interface WorkerEnv {
  CAPRICORN_INVITES: KVNamespaceLike;
  GROQ_API_KEY: string;
  FISH_AUDIO_API_KEY?: string;
  FISH_API_KEY?: string;
  BRAVE_API_KEY?: string;
  ADMIN_SECRET: string;
  /** Optional comma-separated allowlist of Groq text/voice models */
  ALLOWED_GROQ_MODELS?: string;
  /** Optional hard cap on max_completion_tokens forwarded to Groq (default 2048) */
  MAX_COMPLETION_TOKENS?: string;
}

export type QuotaBucket = 'chat' | 'stt' | 'tts' | 'search';

export interface DailyLimits {
  chat: number;
  stt: number;
  tts: number;
  search: number;
}

export interface DailyUsage {
  chat: number;
  stt: number;
  tts: number;
  search: number;
}

export interface InviteRecord {
  code: string;
  label: string;
  active: boolean;
  createdAt: string;
  expiresAt: string | null;
  dailyLimits: DailyLimits;
}

export interface CloudflareWebSocket extends WebSocket {
  accept?: () => void;
}
