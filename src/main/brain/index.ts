import Groq from 'groq-sdk';
import type { ChatCompletionMessageParam } from 'groq-sdk/resources/chat/completions.js';

import {
  DEFAULT_TEXT_MODELS,
  DEFAULT_VISION_MODELS,
  TTS_SAMPLE_RATE,
} from '../../shared/constants';
import type {
  AppSettings,
  AskResult,
  BrainConfiguration,
  ConversationMessage,
  ToolCall,
  ToolResult,
  ToolUsage,
} from '../../shared/types';
import { getChatHistoryStore } from '../history/store';
import { getInteractionMemoryStore } from '../memory/interactions';
import { resolveProxyAccess } from '../settings/proxy';
import { normalizeModelList } from '../settings/store';
import { defaultToolRegistry } from '../tools/registry';
import type { ToolConfirmFn, VisionAttachment } from '../tools/types';
import { getFriendlyErrorMessage, isToolCallFailure, shouldFallbackToNextModel } from './errors';
import {
  buildProactivePrompt,
  buildSystemPrompt,
  POST_TOOL_VISUAL_ANCHOR,
  POST_TOOL_VOICE_ANCHOR,
  type ProactivePromptContext,
} from './prompt';
import { StreamCleaner, stripReasoning } from './streamCleaner';
import { getVoiceModels, transcribeAudio } from './stt';
import {
  cleanTextForSpeech,
  getTtsModels,
  textToSpeech,
  textToSpeechStream,
  type TtsStreamSession,
} from './tts';

const MAX_TOOL_ROUNDS = 8;
const MAX_TOOL_RETRIES = 3;
const MAX_HISTORY = 24;

let client: Groq | null = null;
let clientConfigKey: string | null = null;

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const err = error as { name?: string; code?: string; message?: string };
  return (
    err.name === 'AbortError' ||
    err.name === 'APIUserAbortError' ||
    err.code === 'ABORT_ERR' ||
    /request was aborted/i.test(err.message ?? '')
  );
}

function getClient(settings: Partial<AppSettings> = {}): Groq {
  const fromSettings = settings.groqApiKey?.trim() ?? '';
  const fromEnv = process.env['GROQ_API_KEY']?.trim() ?? '';
  const apiKey = fromSettings || fromEnv;

  if (apiKey) {
    const configKey = `direct:${apiKey}`;
    if (!client || clientConfigKey !== configKey) {
      client = new Groq({ apiKey });
      clientConfigKey = configKey;
    }
    return client;
  }

  const proxy = resolveProxyAccess(settings);
  if (proxy) {
    const configKey = `proxy:${proxy.proxyUrl}:${proxy.inviteCode}`;
    if (!client || clientConfigKey !== configKey) {
      client = new Groq({
        apiKey: 'capricorn-proxy',
        baseURL: `${proxy.proxyUrl}/v1/groq`,
        defaultHeaders: {
          'X-Capricorn-Invite': proxy.inviteCode,
        },
      });
      clientConfigKey = configKey;
    }
    return client;
  }

  throw new Error('Set a Groq API key or friend invite code in Settings to use Capri.');
}

export function getTextModels(settings: Partial<AppSettings> = {}): string[] {
  const configured = normalizeModelList(settings.groqTextModels, 10);
  if (configured.length) return configured;

  const legacy = normalizeModelList(settings.groqTextModel ?? settings.groqModel, 10);
  if (legacy.length) return legacy;

  const envModels = normalizeModelList(
    [
      ...normalizeModelList(process.env['GROQ_TEXT_MODELS'], 10),
      ...normalizeModelList(process.env['GROQ_TEXT_MODEL'], 10),
    ],
    10
  );

  return envModels.length ? envModels : [...DEFAULT_TEXT_MODELS];
}

export function getConfiguration(settings: Partial<AppSettings> = {}): BrainConfiguration {
  const groqTextModels = getTextModels(settings);
  const groqVoiceModels = getVoiceModels(settings);

  return {
    groqTextModel: groqTextModels[0]!,
    groqTextModels,
    groqVoiceModel: groqVoiceModels[0]!,
    groqVoiceModels,
    fishTtsModels: getTtsModels(settings),
  };
}

export function trimHistory<T extends { role: string; tool_calls?: unknown }>(
  conversation: readonly T[]
): T[] {
  const history = conversation.slice(-MAX_HISTORY);
  const firstUser = history.findIndex(message => message.role === 'user');
  if (firstUser === -1) {
    // Keep plain proactive assistant openers when the user hasn't replied yet
    return history.filter(message => message.role === 'assistant' && !message.tool_calls);
  }
  if (
    conversation.length <= MAX_HISTORY &&
    firstUser > 0 &&
    history
      .slice(0, firstUser)
      .every(message => message.role === 'assistant' && !message.tool_calls)
  ) {
    return history;
  }
  return history.slice(firstUser);
}

async function streamCompletion(
  settings: Partial<AppSettings>,
  model: string,
  messages: ChatCompletionMessageParam[],
  onText: (delta: string) => void,
  signal?: AbortSignal,
  includeTools = true
): Promise<{ role: 'assistant'; content: string; tool_calls?: ToolCall[] }> {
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
    const stream = await getClient(settings).chat.completions.create(
      {
        model,
        messages,
        ...(includeTools ? { tools: defaultToolRegistry.getDefinitions() } : {}),
        temperature: 0.75,
        max_completion_tokens: 1536,
        stream: true,
      },
      signal ? { signal } : undefined
    );

    for await (const chunk of stream) {
      if (signal?.aborted) {
        const abortErr = new Error('Request was aborted.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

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
          type: 'function',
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

async function createCompletion(
  settings: Partial<AppSettings>,
  messages: ChatCompletionMessageParam[],
  onText: (delta: string) => void = () => undefined,
  signal?: AbortSignal,
  options: { models?: string[]; includeTools?: boolean } = {}
): Promise<{ role: 'assistant'; content: string; tool_calls?: ToolCall[] }> {
  const models = options.models?.length ? options.models : getTextModels(settings);
  const includeTools = options.includeTools !== false;
  let lastError: Error | null = null;

  for (let modelIndex = 0; modelIndex < models.length; modelIndex++) {
    const model = models[modelIndex]!;

    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) {
        const abortErr = new Error('Request was aborted.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      try {
        return await streamCompletion(settings, model, messages, onText, signal, includeTools);
      } catch (error) {
        if (isAbortError(error) || signal?.aborted) {
          throw error;
        }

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

export async function transcribe(
  audio: Buffer,
  settings: Partial<AppSettings> = {},
  mimeType = 'audio/webm'
): Promise<string> {
  return transcribeAudio(getClient(settings), audio, settings, mimeType);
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

export interface AskOptions {
  signal?: AbortSignal;
  confirm?: ToolConfirmFn;
  visionAttachment?: VisionAttachment;
  onVisionCapture?: (attachment: VisionAttachment) => void;
}

export async function generateProactiveLine(
  context: ProactivePromptContext,
  recentConversation: readonly ConversationMessage[] = [],
  settings: Partial<AppSettings> = {},
  signal?: AbortSignal
): Promise<string> {
  const models = getTextModels(settings);
  const interactionContext = getInteractionMemoryStore().formatPromptContext();
  const { system, user } = buildProactivePrompt(context, settings, interactionContext);
  const recent = recentConversation
    .filter(
      (m): m is { role: 'user' | 'assistant'; content: string } =>
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.content === 'string' &&
        Boolean(m.content.trim())
    )
    .slice(-4);

  const messages: ChatCompletionMessageParam[] = [
    { role: 'system', content: system },
    ...recent.map(m => ({ role: m.role, content: m.content })),
    { role: 'user', content: user },
  ];

  let lastError: Error | null = null;
  for (const model of models) {
    if (signal?.aborted) {
      const abortErr = new Error('Request was aborted.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    try {
      const completion = await getClient(settings).chat.completions.create(
        {
          model,
          messages,
          temperature: 0.85,
          max_completion_tokens: 320,
          stream: false,
        },
        signal ? { signal } : undefined
      );

      const raw = completion.choices?.[0]?.message?.content ?? '';
      const cleaned = stripReasoning(raw)
        .replace(/\s*[—–]\s*/g, ', ')
        .replace(/\s+/g, ' ')
        .replace(/^["'“”]+|["'“”]+$/g, '')
        .trim();

      if (cleaned) return cleaned;
    } catch (error) {
      if (isAbortError(error) || signal?.aborted) throw error;
      lastError = error as Error;
      if (!shouldFallbackToNextModel(error)) throw error;
    }
  }

  throw lastError ?? new Error('Could not generate proactive line.');
}

export async function ask(
  query: string,
  conversation: ConversationMessage[] = [],
  settings: Partial<AppSettings> = {},
  onToolUsage: (toolUsage: ToolUsage) => void = () => undefined,
  onText: (delta: string) => void = () => undefined,
  options: AskOptions = {}
): Promise<AskResult> {
  const { signal, confirm, onVisionCapture } = options;
  const userTimestamp = new Date().toISOString();
  const interactionContext = getInteractionMemoryStore().formatPromptContext();
  const messages: ConversationMessage[] = [
    { role: 'system', content: buildSystemPrompt(settings, undefined, interactionContext) },
    ...trimHistory(conversation),
    { role: 'user', content: query },
  ];

  let pendingVision: VisionAttachment | null = options.visionAttachment ?? null;
  if (pendingVision) {
    onVisionCapture?.(pendingVision);
  }

  let round = 0;

  while (round < MAX_TOOL_ROUNDS) {
    if (signal?.aborted) {
      return {
        text: '',
        messages: messages.slice(1).filter(entry => entry.role !== 'system'),
        cancelled: true,
      };
    }

    let requestMessages: ChatCompletionMessageParam[] = messages as ChatCompletionMessageParam[];
    let completionOptions: { models?: string[]; includeTools?: boolean } = {};

    if (pendingVision) {
      const attachment = pendingVision;
      pendingVision = null;
      requestMessages = [
        ...requestMessages,
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: `Here is the captured image (${attachment.label}). Use it to answer: ${query}`,
            },
            {
              type: 'image_url',
              image_url: { url: attachment.dataUrl },
            },
          ],
        },
      ];
      completionOptions = {
        models: [...DEFAULT_VISION_MODELS, ...getTextModels(settings)],
        includeTools: false,
      };
    }

    const msg = await createCompletion(
      settings,
      requestMessages,
      onText,
      signal,
      completionOptions
    );

    msg.content = stripReasoning(msg.content.replace(/\s*[—–]\s*/g, ', '));
    messages.push(msg);

    if (!msg.tool_calls || msg.tool_calls.length === 0) {
      const replyText = msg.content;
      await persistChatTurn(query, replyText, userTimestamp);
      return {
        text: replyText,
        messages: messages.slice(1).filter(entry => entry.role !== 'system'),
      };
    }

    for (const call of msg.tool_calls) {
      if (signal?.aborted) {
        return {
          text: '',
          messages: messages.slice(1).filter(entry => entry.role !== 'system'),
          cancelled: true,
        };
      }

      const activity: ToolUsage = {
        id: call.id,
        toolName: call.function.name,
        label: defaultToolRegistry.getActivityLabel(call.function.name),
        active: true,
      };
      onToolUsage(activity);

      let result: ToolResult = { ok: false, error: 'Cancelled' };
      try {
        result = await defaultToolRegistry.executeCall(call, settings, {
          ...(signal ? { signal } : {}),
          ...(confirm ? { confirm } : {}),
          onVisionCapture: attachment => {
            pendingVision = attachment;
            onVisionCapture?.(attachment);
          },
        });
      } finally {
        onToolUsage({ ...activity, active: false, ok: result.ok });
      }

      if (signal?.aborted) {
        return {
          text: '',
          messages: messages.slice(1).filter(entry => entry.role !== 'system'),
          cancelled: true,
        };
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

    const existingAnchorIndex = messages.findIndex(
      (entry, index) => index > 0 && entry.role === 'system'
    );
    if (existingAnchorIndex !== -1) {
      messages.splice(existingAnchorIndex, 1);
    }
    messages.push({
      role: 'system',
      content: settings.speechEnabled === false ? POST_TOOL_VISUAL_ANCHOR : POST_TOOL_VOICE_ANCHOR,
    });

    round++;
  }

  const fallbackText = 'Hit a snag there. Come on, try that again!';
  await persistChatTurn(query, fallbackText, userTimestamp);
  return {
    text: fallbackText,
    messages: messages.slice(1).filter(entry => entry.role !== 'system'),
  };
}

export {
  buildSystemPrompt,
  cleanTextForSpeech,
  getFriendlyErrorMessage,
  isToolCallFailure,
  shouldFallbackToNextModel,
  StreamCleaner,
  stripReasoning,
  textToSpeech,
  textToSpeechStream,
  TTS_SAMPLE_RATE,
  type TtsStreamSession,
};
