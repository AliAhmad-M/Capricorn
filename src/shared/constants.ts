export const DEFAULT_TIME_ZONE = 'Asia/Karachi';

export const DEFAULT_TEXT_MODELS = ['qwen/qwen3.8-27b'] as const;
export const DEFAULT_VISION_MODELS = [
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
] as const;
export const DEFAULT_VOICE_MODELS = ['whisper-large-v3-turbo'] as const;
export const DEFAULT_TTS_MODEL = 's2.1-pro-free';
export const DEFAULT_TTS_VOICE = 'fdef76c9b2e741119d817754bd8b5dd0';

export const TTS_SAMPLE_RATE = 44100;
export const MAX_MODEL_LIST_LENGTH = 3;
export const MAX_MODEL_ID_LENGTH = 200;
export const MAX_API_KEY_LENGTH = 512;
export const MAX_PROXY_URL_LENGTH = 512;
export const MAX_USER_NAME_LENGTH = 60;
export const MAX_NICKNAME_LENGTH = 60;

export const PORTRAIT_SIZE = { width: 200, height: 200 } as const;
export const BUBBLE_ROOM = 110;
export const PORTRAIT_WINDOW = {
  width: PORTRAIT_SIZE.width,
  height: PORTRAIT_SIZE.height + BUBBLE_ROOM,
} as const;
export const CHAT_SIZE = { width: 400, height: 500 } as const;
export const CHAT_GAP = 12;

export const DEFAULT_TOGGLE_SHORTCUT = 'CommandOrControl+Alt+C';
export const DEFAULT_SUMMON_MINI_SHORTCUT = 'CommandOrControl+Space';
export const TOGGLE_SHORTCUT = DEFAULT_TOGGLE_SHORTCUT;
export const WARMUP_TIMEOUT_MS = 120_000;
export const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
