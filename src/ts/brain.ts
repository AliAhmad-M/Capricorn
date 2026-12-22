import { encode, decode } from '@msgpack/msgpack';
import Groq from 'groq-sdk';
import type { ChatCompletionMessageParam } from 'groq-sdk/resources/chat/completions.js';
import WebSocket from 'ws';

import { getChatHistoryStore } from './history';
import { CAPRI_SYSTEM_PROMPT } from './prompt';
import { toolDefinitions, executeToolCall } from './tools';
import type { AppSettings, ToolCall, ToolResult, BrainConfiguration, ToolUsage } from './types';

const DEFAULT_TEXT_MODELS = ['qwen/qwen3.8-27b'];
const DEFAULT_VOICE_MODELS = ['whisper-large-v3-turbo'];
const DEFAULT_TTS_MODEL = 's2.1-pro-free';
const DEFAULT_TTS_VOICE = 'fdef76c9b2e741119d817754bd8b5dd0';

const FISH_WS_URL = 'wss://api.fish.audio/v1/tts/live';
export const TTS_SAMPLE_RATE = 44100;

const MAX_TOOL_ROUNDS = 8;
const MAX_TOOL_RETRIES = 3;
const MAX_HISTORY = 10;

const THINK_OPEN = '<think>';
const THINK_CLOSE = '</think>';

const POST_TOOL_VOICE_ANCHOR =
  'Respond as Capri in 1 short casual spoken sentence (5 to 15 words). Plain text only: no lists, markdown, raw paths, or assistant filler.';

const TOOL_ACTIVITY_LABELS: Record<string, string> = {
  fetch_url: 'Reading webpage...',
  web_search: 'Searching the web...',
  get_current_datetime: 'Checking the date and time...',
  list_games: 'Finding games...',
  launch_game: 'Launching game...',
  list_software: 'Finding software...',
  launch_software: 'Launching software...',
  get_system_usage: 'Checking system usage...',
  list_resource_processes: 'Finding resource-heavy processes...',
  check_network_connectivity: 'Checking network connectivity...',
  get_current_directory: 'Checking the current folder...',
  change_directory: 'Changing folder...',
  list_directory: 'Looking through the folder...',
  find_files: 'Searching for files...',
  read_text_file: 'Reading file...',
  write_text_file: 'Writing file...',
  create_directory: 'Creating folder...',
  copy_item: 'Copying...',
  move_item: 'Moving...',
  delete_item: 'Deleting...',
  open_path: 'Opening...',
  search_chat_history: 'Searching chat history...',
};

const TOOL_NAMES = toolDefinitions.map(tool => tool.function.name);

let client: Groq | null = null;
let clientApiKey: string | null = null;

// Lazily create or refresh the Groq SDK client when the API key changes
function getClient(settings: Partial<AppSettings> = {}): Groq {
  const apiKey = settings.groqApiKey?.trim() || process.env['GROQ_API_KEY']?.trim();

  if (!apiKey) {
    throw new Error('Set a Groq API key in Settings or the project .env file to use Capri.');
  }

  if (!client || clientApiKey !== apiKey) {
    client = new Groq({ apiKey });
    clientApiKey = apiKey;
  }

  return client;
}

// Deduplicate and trim a list or delimited string of model IDs
function normalizeModelList(models: unknown): string[] {
  const entries = Array.isArray(models)
    ? models
    : typeof models === 'string'
      ? models.split(/[\r\n,]+/)
      : [];

  return [
    ...new Set(
      entries
        .filter((model): model is string => typeof model === 'string')
        .map(model => model.trim())
        .filter(Boolean)
    ),
  ];
}

// Resolve ordered Groq text models from settings or environment
function getTextModels(settings: Partial<AppSettings> = {}): string[] {
  const configured = normalizeModelList(settings.groqTextModels);
  if (configured.length) return configured;

  const legacy = normalizeModelList(settings.groqTextModel ?? settings.groqModel);
  if (legacy.length) return legacy;

  const envModels = normalizeModelList([
    ...normalizeModelList(process.env['GROQ_TEXT_MODELS']),
    ...normalizeModelList(process.env['GROQ_TEXT_MODEL']),
  ]);

  return envModels.length ? envModels : [...DEFAULT_TEXT_MODELS];
}

// Resolve ordered Groq speech-to-text models from settings or environment
function getVoiceModels(settings: Partial<AppSettings> = {}): string[] {
  const configured = normalizeModelList(settings.groqVoiceModels);
  if (configured.length) return configured;

  const legacy = normalizeModelList(settings.groqVoiceModel);
  if (legacy.length) return legacy;

  const envModels = normalizeModelList([
    ...normalizeModelList(process.env['GROQ_VOICE_MODELS']),
    ...normalizeModelList(process.env['GROQ_VOICE_MODEL']),
  ]);

  return envModels.length ? envModels : [...DEFAULT_VOICE_MODELS];
}

// Resolve ordered Fish Audio TTS models from settings or environment
function getTtsModels(settings: Partial<AppSettings> = {}): string[] {
  const configured = normalizeModelList(settings.fishTtsModels);
  if (configured.length) return configured;

  const legacy = normalizeModelList(settings.fishModel);
  if (legacy.length) return legacy;

  const envModels = normalizeModelList([
    ...normalizeModelList(process.env['FISH_AUDIO_TTS_MODELS']),
    ...normalizeModelList(process.env['FISH_AUDIO_TTS_MODEL']),
  ]);

  return envModels.length ? envModels : [DEFAULT_TTS_MODEL];
}

// Convert low-level API and network errors into in-character Capri messages
function getFriendlyErrorMessage(error: unknown): string {
  const message =
    typeof error === 'string' ? error : ((error as { message?: string })?.message ?? '');
  const status = Number(
    (error as { status?: number; statusCode?: number })?.status ??
      (error as { status?: number; statusCode?: number })?.statusCode
  );
  const errorCode = [
    (error as { code?: string })?.code,
    (error as { cause?: { code?: string } })?.cause?.code,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  const errorName =
    `${(error as { name?: string })?.name ?? ''} ${(error as { cause?: { name?: string } })?.cause?.name ?? ''}`.toLowerCase();
  const details = `${message} ${errorCode} ${errorName}`.toLowerCase();

  if (/set a groq api key|missing groq api key/.test(details)) {
    return "Uh oh, it looks like you haven't set up your Groq API key yet. Add it in Settings and we'll be back in business.";
  }
  if (status === 401 || /authenticationerror|invalid api key|incorrect api key/.test(details)) {
    return "That Groq API key doesn't seem to be valid. Check it in Settings, choom.";
  }
  if (status === 403 || /permissiondeniederror|insufficient permissions/.test(details)) {
    return "Groq won't let me use that model with this API key. Check your key and model settings.";
  }
  if (status === 404 || /notfounderror|model.*not found/.test(details)) {
    return "I couldn't find that model or page. Check the model name or the address and try again.";
  }
  if (status === 429 || /ratelimiterror|rate limit|quota exceeded/.test(details)) {
    return "Groq's a little swamped or your usage limit kicked in. Give it a moment, then try again.";
  }
  if (status >= 500 || /internalservererror|service unavailable/.test(details)) {
    return 'The service is having a rough moment. Give it a bit and try again, choom.';
  }
  if (errorName.includes('timeout') || /timed out|timeout|etimedout/.test(details)) {
    return 'That took too long and timed out. Check your connection and give it another go.';
  }
  if (
    /enotfound|eai_again|econnreset|econnrefused|networkerror|failed to fetch|fetch failed/.test(
      details
    )
  ) {
    return "I can't reach the service right now. Check your internet connection and try again.";
  }
  if (details.includes('unsupported voice recording format')) {
    return "This recording format won't play nice with transcription. Try recording again.";
  }
  if (status === 400 || status === 422) {
    return "Groq couldn't process that request. Check the model settings and try again.";
  }

  return 'Ugh, something went sideways on my end. Give it another shot, choom.';
}

// Return active model configuration for the settings UI
export function getConfiguration(settings: Partial<AppSettings> = {}): BrainConfiguration {
  const groqTextModels = getTextModels(settings);
  const groqVoiceModels = getVoiceModels(settings);

  return {
    groqApiKey: settings.groqApiKey?.trim() || process.env['GROQ_API_KEY']?.trim() || '',
    groqTextModel: groqTextModels[0]!,
    groqTextModels,
    groqVoiceModel: groqVoiceModels[0]!,
    groqVoiceModels,
    fishTtsModels: getTtsModels(settings),
  };
}

// Assemble the system prompt with available tool names and user profile
export function buildSystemPrompt(settings: Partial<AppSettings> = {}): string {
  const userName = typeof settings.userName === 'string' ? settings.userName.trim() : '';

  let prompt =
    `${CAPRI_SYSTEM_PROMPT}\n` +
    'TOOL NAMES (use exactly these, nothing else)\n' +
    TOOL_NAMES.map(name => `- ${name}`).join('\n');

  if (userName) {
    prompt += `\nUSER PROFILE\n- Preferred name: ${userName}`;
  }

  return prompt;
}

// Measure trailing characters that match a prefix of the target tag
function partialTagLength(text: string, tag: string): number {
  const max = Math.min(text.length, tag.length - 1);
  for (let length = max; length > 0; length--) {
    if (tag.startsWith(text.slice(-length))) return length;
  }
  return 0;
}

// Filter <think> reasoning blocks and normalize punctuation during streaming
export class StreamCleaner {
  buffer = '';
  inThink = false;
  started = false;

  push(chunk: string): string {
    this.buffer += chunk;
    let out = '';

    while (this.buffer) {
      if (this.inThink) {
        const end = this.buffer.indexOf(THINK_CLOSE);
        if (end === -1) {
          const keep = partialTagLength(this.buffer, THINK_CLOSE);
          this.buffer = this.buffer.slice(this.buffer.length - keep);
          break;
        }
        this.buffer = this.buffer.slice(end + THINK_CLOSE.length);
        this.inThink = false;
        continue;
      }

      const start = this.buffer.indexOf(THINK_OPEN);
      if (start !== -1) {
        out += this.clean(this.buffer.slice(0, start));
        this.buffer = this.buffer.slice(start + THINK_OPEN.length);
        this.inThink = true;
        continue;
      }

      let safe = this.buffer.length - partialTagLength(this.buffer, THINK_OPEN);
      while (safe > 0 && this.buffer[safe - 1] && /[\s—–]/.test(this.buffer[safe - 1]!)) safe--;
      out += this.clean(this.buffer.slice(0, safe));
      this.buffer = this.buffer.slice(safe);
      break;
    }

    return out;
  }

  flush(): string {
    const rest = this.inThink ? '' : this.buffer;
    this.buffer = '';
    return this.clean(rest).trimEnd();
  }

  clean(text: string): string {
    let result = text.replace(/\s*[—–]\s*/g, ', ');
    if (!this.started) {
      result = result.trimStart();
      if (result) this.started = true;
    }
    return result;
  }
}

// Remove any <think>...</think> reasoning sections from completed text
function stripReasoning(text: unknown): unknown {
  if (typeof text !== 'string') return text;
  const end = text.lastIndexOf(THINK_CLOSE);
  const answer = end === -1 ? text : text.slice(end + THINK_CLOSE.length);
  return answer.replace(/<think>[\s\S]*$/i, '').trim();
}

// Keep the most recent conversation turns starting on a user message
export function trimHistory(conversation: Array<{ role: string }>): Array<{ role: string }> {
  const history = conversation.slice(-MAX_HISTORY);
  const firstUser = history.findIndex(message => message.role === 'user');
  return firstUser === -1 ? [] : history.slice(firstUser);
}

// Check if Groq rejected malformed tool arguments
function isToolCallFailure(error: unknown): boolean {
  return (
    (error as { status?: number })?.status === 400 &&
    /tool_use_failed|tool call validation failed/i.test(
      (error as { message?: string })?.message ?? ''
    )
  );
}

// Decide whether to try the next configured fallback model
function shouldFallbackToNextModel(error: unknown): boolean {
  if (
    (error as { code?: string })?.code === 'MODEL_OUTPUT_LIMIT' ||
    (error as { code?: string })?.code === 'MODEL_EMPTY_RESPONSE' ||
    isToolCallFailure(error)
  ) {
    return true;
  }

  const status = Number(
    (error as { status?: number; statusCode?: number })?.status ??
      (error as { status?: number; statusCode?: number })?.statusCode
  );
  const details = [
    (error as { message?: string })?.message,
    (error as { code?: string })?.code,
    (error as { cause?: { code?: string } })?.cause?.code,
    (error as { name?: string })?.name,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (status === 401 || /authenticationerror|invalid api key|incorrect api key/.test(details)) {
    return false;
  }

  if ([403, 404, 408, 409, 413, 429].includes(status) || status >= 500) {
    return true;
  }

  return /model.{0,50}(not found|unavailable|unsupported|decommissioned)|unsupported.{0,30}model|permission.{0,30}model|rate.?limit|quota|overload|capacity|(?:token|context).{0,40}(?:limit|maximum|exceed|too large|capacity|length)|(?:limit|maximum|exceed).{0,40}(?:token|context)|request.{0,20}too large|econnreset|econnrefused|enotfound|eai_again|etimedout|failed to fetch|fetch failed/.test(
    details
  );
}

// Stream a single completion round from Groq and assemble any tool calls
async function streamCompletion(
  settings: Partial<AppSettings>,
  model: string,
  messages: Array<{ role: string; content?: string; tool_calls?: ToolCall[] }>,
  onText: (delta: string) => void
): Promise<{ role: string; content: string; tool_calls?: ToolCall[] }> {
  const cleaner = new StreamCleaner();
  const toolCalls: ToolCall[] = [];
  let content = '';
  let finishReason: string | null = null;
  let received = false;
  let emitted = false;

  const emit = (text: string) => {
    if (!text) return;
    emitted = true;
    onText(text);
  };

  try {
    const stream = await getClient(settings).chat.completions.create({
      model,
      messages: messages as ChatCompletionMessageParam[],
      tools: toolDefinitions,
      temperature: 0.4,
      stream: true,
    });

    for await (const chunk of stream) {
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      received = true;

      const delta = choice.delta ?? {};

      if (typeof delta.content === 'string' && delta.content) {
        content += delta.content;
        emit(cleaner.push(delta.content));
      }

      for (const part of delta.tool_calls ?? []) {
        const index = part.index ?? 0;
        const call = (toolCalls[index] ??= {
          id: '',
          type: 'function' as const,
          function: { name: '', arguments: '' },
        });
        if (part.id) call.id = part.id;
        if (part.function?.name) call.function.name += part.function.name;
        if (part.function?.arguments) call.function.arguments += part.function.arguments;
      }

      if (choice.finish_reason) finishReason = choice.finish_reason;
    }

    emit(cleaner.flush());

    if (!received) {
      const error = new Error(`Model "${model}" returned an empty response.`);
      (error as { code?: string }).code = 'MODEL_EMPTY_RESPONSE';
      throw error;
    }

    const calls = toolCalls.filter(Boolean);
    console.log(
      '[capri:round]',
      JSON.stringify({
        model,
        content,
        tools: calls.map(call => call.function.name),
        finishReason,
      })
    );
    if (finishReason === 'length' && (calls.length || !emitted)) {
      const error = new Error(`Model "${model}" reached its output token limit.`);
      (error as { code?: string }).code = 'MODEL_OUTPUT_LIMIT';
      throw error;
    }

    const message: { role: 'assistant'; content: string; tool_calls?: ToolCall[] } = {
      role: 'assistant',
      content,
    };
    if (calls.length) message.tool_calls = calls;
    return message;
  } catch (error) {
    (error as { partialEmitted?: boolean }).partialEmitted = emitted;
    throw error;
  }
}

// Run completion with tool-call retries and ordered model fallback
async function createCompletion(
  settings: Partial<AppSettings>,
  messages: Array<{ role: string; content?: string; tool_calls?: ToolCall[] }>,
  onText: (delta: string) => void = () => {
    // noop
  }
): Promise<{ role: string; content: string; tool_calls?: ToolCall[] }> {
  const models = getTextModels(settings);
  let lastError: Error | null = null;

  for (let modelIndex = 0; modelIndex < models.length; modelIndex++) {
    const model = models[modelIndex]!;

    for (let attempt = 0; ; attempt++) {
      try {
        return await streamCompletion(settings, model, messages, onText);
      } catch (error) {
        const canRetry = !(error as { partialEmitted?: boolean }).partialEmitted;

        if (canRetry && isToolCallFailure(error) && attempt < MAX_TOOL_RETRIES) {
          console.warn(
            `[capri:retry] bad tool call on ${model} (${attempt + 1}/${MAX_TOOL_RETRIES})`
          );
          continue;
        }

        if (canRetry && modelIndex < models.length - 1 && shouldFallbackToNextModel(error)) {
          console.warn(
            `[capri:fallback] ${model} failed: ${(error as Error).message}. Trying ${models[modelIndex + 1]}.`
          );
          lastError = error as Error;
          break;
        }

        throw error;
      }
    }
  }

  throw lastError ?? new Error('No text models are configured.');
}

// Prime the primary Groq text model and system prompt on startup
export async function warmup(settings: Partial<AppSettings> = {}): Promise<void> {
  const model = getTextModels(settings)[0]!;

  await getClient(settings).chat.completions.create({
    model,
    messages: [
      { role: 'system', content: buildSystemPrompt(settings) },
      { role: 'user', content: 'ping' },
    ],
    max_tokens: 1,
  });
}

// Synthesize complete MP3 audio from Fish Audio REST API
export async function textToSpeech(
  text: string,
  settings: Partial<AppSettings> = {}
): Promise<Buffer> {
  const apiKey = settings.fishApiKey?.trim() || process.env['FISH_AUDIO_API_KEY']?.trim();

  const voiceId =
    settings.fishVoiceId?.trim() || process.env['FISH_AUDIO_VOICE_ID']?.trim() || DEFAULT_TTS_VOICE;

  if (!apiKey) {
    throw new Error('Set a Fish Audio API key in Settings or .env.');
  }

  if (!voiceId) {
    throw new Error('Set a Fish Audio voice ID in Settings or .env.');
  }

  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('No text provided for speech synthesis.');
  }

  const models = getTtsModels(settings);
  let lastError: Error | null = null;

  for (let index = 0; index < models.length; index++) {
    const model = models[index]!;

    try {
      const response = await fetch('https://api.fish.audio/v1/tts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          model,
        },
        body: JSON.stringify({
          text: text.trim(),
          reference_id: voiceId,
          format: 'mp3',
        }),
      });

      if (!response.ok) {
        throw new Error(`Fish Audio error: ${response.status} - ${await response.text()}`);
      }

      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error as Error;

      if (index < models.length - 1) {
        console.warn(
          `[capri:fallback] TTS model ${model} failed: ${(error as Error).message}. Trying ${models[index + 1]}.`
        );
      }
    }
  }

  throw lastError ?? new Error('All TTS models failed.');
}

// Stream live PCM audio chunks over WebSocket as text tokens arrive
export function textToSpeechStream(
  settings: Partial<AppSettings> = {},
  {
    onAudio = () => {
      // noop
    },
    onError = () => {
      // noop
    },
  }: { onAudio?: (audio: Uint8Array) => void; onError?: (error: Error) => void } = {}
): { push: (text: string) => void; end: () => void; cancel: () => void; done: Promise<void> } {
  const apiKey = settings.fishApiKey?.trim() || process.env['FISH_AUDIO_API_KEY']?.trim();
  const voiceId =
    settings.fishVoiceId?.trim() || process.env['FISH_AUDIO_VOICE_ID']?.trim() || DEFAULT_TTS_VOICE;
  const models = getTtsModels(settings);

  if (!apiKey) {
    throw new Error('Set a Fish Audio API key in Settings or .env.');
  }

  const textChunks: string[] = [];
  let stopRequested = false;
  let audioReceived = false;
  let finished = false;
  let current: {
    socket: WebSocket;
    isOpen: boolean;
    pending: Uint8Array[];
    failed: boolean;
    gotFinish: boolean;
  } | null = null;
  let resolveDone: () => void;
  const done = new Promise<void>(resolve => {
    resolveDone = resolve;
  });

  const finish = () => {
    finished = true;
    resolveDone();
  };

  const send = (attempt: typeof current, frame: object) => {
    const data = encode(frame);
    if (attempt?.isOpen) attempt.socket.send(data);
    else attempt?.pending.push(data);
  };

  const connect = (index: number) => {
    const model = models[index]!;
    const socket = new WebSocket(FISH_WS_URL, {
      headers: { Authorization: `Bearer ${apiKey}`, model },
    });
    const attempt = {
      socket,
      isOpen: false,
      pending: [] as Uint8Array[],
      failed: false,
      gotFinish: false,
    };
    current = attempt;

    const fail = (error: Error) => {
      if (finished || attempt.failed || current !== attempt) return;
      attempt.failed = true;
      socket.terminate();

      if (!audioReceived && index < models.length - 1) {
        console.warn(
          `[capri:fallback] TTS model ${model} failed: ${error.message}. Trying ${models[index + 1]}.`
        );
        connect(index + 1);
        return;
      }

      onError(error);
      finish();
    };

    socket.on('open', () => {
      attempt.isOpen = true;
      for (const data of attempt.pending.splice(0)) socket.send(data);
    });

    socket.on('message', (raw: WebSocket.RawData) => {
      if (current !== attempt || attempt.failed) return;

      let frame: { event: string; audio?: number[]; error?: string };
      try {
        frame = decode(raw as ArrayBuffer | ArrayBufferView | ArrayBufferLike) as typeof frame;
      } catch {
        return;
      }

      if (frame.event === 'audio') {
        if (frame.audio?.length) {
          audioReceived = true;
          onAudio(new Uint8Array(frame.audio));
        }
      } else if (frame.event === 'error') {
        fail(new Error(`Fish Audio error: ${frame.error}`));
      } else if (frame.event === 'finish') {
        attempt.gotFinish = true;
        socket.close();
      }
    });

    socket.on('error', fail);

    socket.on('close', () => {
      if (current !== attempt || attempt.failed || finished) return;

      if (attempt.gotFinish || audioReceived) finish();
      else fail(new Error('Fish Audio closed the connection before sending audio.'));
    });

    send(attempt, {
      event: 'start',
      request: {
        text: '',
        format: 'pcm',
        sample_rate: TTS_SAMPLE_RATE,
        latency: 'balanced',
        reference_id: voiceId,
      },
    });

    for (const text of textChunks) send(attempt, { event: 'text', text });
    if (stopRequested) send(attempt, { event: 'stop' });
  };

  connect(0);

  return {
    push(text: string) {
      if (!text || finished) return;
      textChunks.push(text);
      send(current, { event: 'text', text });
    },
    end() {
      if (finished) return;
      stopRequested = true;
      send(current, { event: 'stop' });
    },
    cancel() {
      finished = true;
      current?.socket.terminate();
      resolveDone();
    },
    done,
  };
}

// Transcribe recorded microphone audio via Groq Whisper
export async function transcribe(
  audio: Buffer,
  settings: Partial<AppSettings> = {},
  mimeType = 'audio/webm'
): Promise<string> {
  const mediaType = (mimeType.split(';', 1)[0] ?? '').trim().toLowerCase();

  const extensions: Record<string, string> = {
    'audio/webm': 'webm',
    'audio/ogg': 'ogg',
    'audio/mp4': 'mp4',
  };

  const extension = extensions[mediaType];

  if (!extension) {
    throw new Error(`Unsupported voice recording format: ${mediaType || 'unknown'}.`);
  }

  const models = getVoiceModels(settings);

  for (let index = 0; index < models.length; index++) {
    const model = models[index]!;

    try {
      const file = await Groq.toFile(audio, `voice.${extension}`, { type: mediaType });

      const result = await getClient(settings).audio.transcriptions.create({
        file,
        model,
        language: 'en',
        temperature: 0,
      });

      return (result.text || '').trim();
    } catch (error) {
      if (index < models.length - 1 && shouldFallbackToNextModel(error)) {
        console.warn(
          `[capri:fallback] Voice model ${model} failed: ${(error as Error).message}. Trying ${models[index + 1]}.`
        );

        continue;
      }

      throw error;
    }
  }

  throw new Error('All configured voice models failed.');
}

async function persistChatTurn(
  userText: string,
  assistantText: string,
  userTimestamp: string
): Promise<void> {
  try {
    await getChatHistoryStore().appendTurn(userText, assistantText, { userTimestamp });
  } catch (error) {
    console.error('[capri:history] failed to persist chat turn:', error);
  }
}

// Run the multi-round tool-calling loop and return Capri's final spoken reply
export async function ask(
  query: string,
  conversation: Array<{ role: string; content?: string; tool_calls?: ToolCall[] }> = [],
  settings: Partial<AppSettings> = {},
  onToolUsage: (toolUsage: ToolUsage) => void = () => {
    // noop
  },
  onText: (delta: string) => void = () => {
    // noop
  }
): Promise<{
  text: string;
  messages: Array<{ role: string; content?: string; tool_calls?: ToolCall[] }>;
}> {
  const userTimestamp = new Date().toISOString();
  const messages: Array<{
    role: string;
    content?: string;
    tool_calls?: ToolCall[];
    tool_call_id?: string;
  }> = [
    { role: 'system', content: buildSystemPrompt(settings) },
    ...trimHistory(conversation),
    { role: 'user', content: query },
  ];

  let round = 0;

  while (round < MAX_TOOL_ROUNDS) {
    const msg = await createCompletion(settings, messages, onText);

    msg.content = msg.content.replace(/\s*[—–]\s*/g, ', ');
    msg.content = stripReasoning(msg.content) as string;
    messages.push(msg);

    if (!msg.tool_calls || msg.tool_calls.length === 0) {
      const replyText = msg.content ?? '';
      await persistChatTurn(query, replyText, userTimestamp);
      return {
        text: replyText,
        messages: messages.slice(1).filter(entry => entry.role !== 'system'),
      };
    }

    for (const call of msg.tool_calls) {
      const activity: ToolUsage = {
        id: call.id,
        label: TOOL_ACTIVITY_LABELS[call.function.name] ?? 'Working...',
        active: true,
      };
      onToolUsage(activity);

      let result: ToolResult;
      try {
        result = await executeToolCall(call, settings);
      } finally {
        onToolUsage({ ...activity, active: false });
      }

      if (!result.ok) {
        console.error(`[capri:tool] ${call.function.name} failed:`, result.error);
      }
      const content = result.ok ? result.result : getFriendlyErrorMessage(result.error);

      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: typeof content === 'string' ? content : JSON.stringify(content),
      });
    }

    // Keep a single depth-0 voice anchor after raw tool output enters context
    const existingAnchorIndex = messages.findIndex(
      (entry, index) => index > 0 && entry.role === 'system'
    );
    if (existingAnchorIndex !== -1) {
      messages.splice(existingAnchorIndex, 1);
    }
    messages.push({
      role: 'system',
      content: POST_TOOL_VOICE_ANCHOR,
    });

    round++;
  }

  const fallbackText = 'Got stuck, choom. Try again.';
  await persistChatTurn(query, fallbackText, userTimestamp);
  return {
    text: fallbackText,
    messages: messages.slice(1).filter(entry => entry.role !== 'system'),
  };
}

export { getFriendlyErrorMessage };