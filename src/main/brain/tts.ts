import { decode, encode } from '@msgpack/msgpack';
import WebSocket from 'ws';

import { DEFAULT_TTS_MODEL, DEFAULT_TTS_VOICE, TTS_SAMPLE_RATE } from '../../shared/constants';
import type { AppSettings } from '../../shared/types';
import { normalizeModelList } from '../settings/store';

const FISH_WS_URL = 'wss://api.fish.audio/v1/tts/live';

export interface TtsStreamSession {
  push: (text: string) => void;
  end: () => void;
  cancel: () => void;
  done: Promise<void>;
}

export function getTtsModels(settings: Partial<AppSettings> = {}): string[] {
  const configured = normalizeModelList(settings.fishTtsModels, 10);
  if (configured.length) return configured;

  const legacy = normalizeModelList(settings.fishModel, 10);
  if (legacy.length) return legacy;

  const envModels = normalizeModelList(
    [
      ...normalizeModelList(process.env['FISH_AUDIO_TTS_MODELS'], 10),
      ...normalizeModelList(process.env['FISH_AUDIO_TTS_MODEL'], 10),
    ],
    10
  );

  return envModels.length ? envModels : [DEFAULT_TTS_MODEL];
}

export async function textToSpeech(
  text: string,
  settings: Partial<AppSettings> = {}
): Promise<Buffer> {
  const apiKey =
    (settings.fishApiKey?.trim() ?? '') || (process.env['FISH_AUDIO_API_KEY']?.trim() ?? '');
  const voiceId =
    (settings.fishVoiceId?.trim() ?? '') ||
    (process.env['FISH_AUDIO_VOICE_ID']?.trim() ?? '') ||
    DEFAULT_TTS_VOICE;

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

export function textToSpeechStream(
  settings: Partial<AppSettings> = {},
  {
    onAudio = () => undefined,
    onError = () => undefined,
  }: { onAudio?: (audio: Uint8Array) => void; onError?: (error: Error) => void } = {}
): TtsStreamSession {
  const apiKey =
    (settings.fishApiKey?.trim() ?? '') || (process.env['FISH_AUDIO_API_KEY']?.trim() ?? '');
  const voiceId =
    (settings.fishVoiceId?.trim() ?? '') ||
    (process.env['FISH_AUDIO_VOICE_ID']?.trim() ?? '') ||
    DEFAULT_TTS_VOICE;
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
  let resolveDone: () => void = () => undefined;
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
        fail(new Error(`Fish Audio error: ${frame.error ?? 'Unknown error'}`));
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
