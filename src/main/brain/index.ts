import Groq from 'groq-sdk';
import type { ChatCompletionMessageParam } from 'groq-sdk/resources/chat/completions.js';

import { DEFAULT_TEXT_MODELS, TTS_SAMPLE_RATE } from '../../shared/constants';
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
import { normalizeModelList } from '../settings/store';
import { defaultToolRegistry } from '../tools/registry';
import { getFriendlyErrorMessage, isToolCallFailure, shouldFallbackToNextModel } from './errors';
import { buildSystemPrompt, POST_TOOL_VOICE_ANCHOR } from './prompt';
import { StreamCleaner, stripReasoning } from './streamCleaner';
import { getVoiceModels, transcribeAudio } from './stt';
import { getTtsModels, textToSpeech, textToSpeechStream, type TtsStreamSession } from './tts';

const MAX_TOOL_ROUNDS = 8;
const MAX_TOOL_RETRIES = 3;
const MAX_HISTORY = 10;

let client: Groq | null = null;
let clientApiKey: string | null = null;

function getClient(settings: Partial<AppSettings> = {}): Groq {
  const fromSettings = settings.groqApiKey?.trim() ?? '';
  const fromEnv = process.env['GROQ_API_KEY']?.trim() ?? '';
  const apiKey = fromSettings || fromEnv;

  if (!apiKey) {
    throw new Error('Set a Groq API key in Settings or the project .env file to use Capri.');
  }

  if (!client || clientApiKey !== apiKey) {
    client = new Groq({ apiKey });
    clientApiKey = apiKey;
  }

  return client;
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

export function trimHistory<T extends { role: string }>(conversation: readonly T[]): T[] {
  const history = conversation.slice(-MAX_HISTORY);
  const firstUser = history.findIndex(message => message.role === 'user');
  return firstUser === -1 ? [] : history.slice(firstUser);
}

async function streamCompletion(
  settings: Partial<AppSettings>,
  model: string,
  messages: ConversationMessage[],
  onText: (delta: string) => void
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
    const stream = await getClient(settings).chat.completions.create({
      model,
      messages: messages as ChatCompletionMessageParam[],
      tools: defaultToolRegistry.getDefinitions(),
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
  messages: ConversationMessage[],
  onText: (delta: string) => void = () => undefined
): Promise<{ role: 'assistant'; content: string; tool_calls?: ToolCall[] }> {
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

export async function ask(
  query: string,
  conversation: ConversationMessage[] = [],
  settings: Partial<AppSettings> = {},
  onToolUsage: (toolUsage: ToolUsage) => void = () => undefined,
  onText: (delta: string) => void = () => undefined
): Promise<AskResult> {
  const userTimestamp = new Date().toISOString();
  const messages: ConversationMessage[] = [
    { role: 'system', content: buildSystemPrompt(settings) },
    ...trimHistory(conversation),
    { role: 'user', content: query },
  ];

  let round = 0;

  while (round < MAX_TOOL_ROUNDS) {
    const msg = await createCompletion(settings, messages, onText);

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
      const activity: ToolUsage = {
        id: call.id,
        label: defaultToolRegistry.getActivityLabel(call.function.name),
        active: true,
      };
      onToolUsage(activity);

      let result: ToolResult;
      try {
        result = await defaultToolRegistry.executeCall(call, settings);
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

export {
  buildSystemPrompt,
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
