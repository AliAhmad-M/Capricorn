import Groq from 'groq-sdk';

import { DEFAULT_VOICE_MODELS } from '../../shared/constants';
import type { AppSettings } from '../../shared/types';
import { normalizeModelList } from '../settings/store';
import { shouldFallbackToNextModel } from './errors';

export function getVoiceModels(settings: Partial<AppSettings> = {}): string[] {
  const configured = normalizeModelList(settings.groqVoiceModels, 10);
  if (configured.length) return configured;

  const legacy = normalizeModelList(settings.groqVoiceModel, 10);
  if (legacy.length) return legacy;

  const envModels = normalizeModelList(
    [
      ...normalizeModelList(process.env['GROQ_VOICE_MODELS'], 10),
      ...normalizeModelList(process.env['GROQ_VOICE_MODEL'], 10),
    ],
    10
  );

  return envModels.length ? envModels : [...DEFAULT_VOICE_MODELS];
}

export async function transcribeAudio(
  client: Groq,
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

      const result = await client.audio.transcriptions.create({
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
