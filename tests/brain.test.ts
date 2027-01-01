import { describe, expect, it } from 'vitest';

import {
  getFriendlyErrorMessage,
  isToolCallFailure,
  shouldFallbackToNextModel,
} from '../src/main/brain/errors';
import { buildSystemPrompt, getTextModels, trimHistory } from '../src/main/brain';

describe('brain error classification', () => {
  it('detects Groq tool call validation failures', () => {
    expect(isToolCallFailure({ status: 400, message: 'tool_use_failed: bad args' })).toBe(true);
    expect(isToolCallFailure({ status: 500, message: 'tool_use_failed' })).toBe(false);
  });

  it('does not fall back on 401 auth errors', () => {
    expect(shouldFallbackToNextModel({ status: 401, message: 'Invalid API key' })).toBe(false);
  });

  it('falls back on rate limit, 5xx, empty response, and output limit', () => {
    expect(shouldFallbackToNextModel({ status: 429, message: 'Rate limit' })).toBe(true);
    expect(shouldFallbackToNextModel({ status: 503, message: 'Unavailable' })).toBe(true);
    expect(shouldFallbackToNextModel({ code: 'MODEL_EMPTY_RESPONSE' })).toBe(true);
    expect(shouldFallbackToNextModel({ code: 'MODEL_OUTPUT_LIMIT' })).toBe(true);
  });

  it('maps low-level errors to in-character Capri messages', () => {
    expect(getFriendlyErrorMessage({ status: 401 })).toContain('API key');
    expect(getFriendlyErrorMessage({ status: 429 })).toContain('swamped');
    expect(getFriendlyErrorMessage(new Error('Set a Groq API key'))).toContain('Settings');
  });
});

describe('brain history and prompt helpers', () => {
  it('trims history to last 24 messages starting on a user turn', () => {
    const messages = Array.from({ length: 30 }, (_, idx) => ({
      role: idx % 2 === 0 ? 'assistant' : 'user',
      content: `msg-${idx}`,
    }));
    const trimmed = trimHistory(messages);
    expect(trimmed.length).toBeLessThanOrEqual(24);
    expect(trimmed[0]?.role).toBe('user');
  });

  it('preserves leading proactive assistant openers before the user replies', () => {
    const opener = [{ role: 'assistant', content: 'Missed me already?' }];
    expect(trimHistory(opener)).toEqual(opener);

    const shortChat = [
      { role: 'assistant', content: 'Missed me already?' },
      { role: 'user', content: 'Who said I missed you?' },
      { role: 'assistant', content: 'Oh please.' },
    ];
    expect(trimHistory(shortChat)).toEqual(shortChat);
  });

  it('resolves configured text models with deduplication', () => {
    expect(getTextModels({ groqTextModels: ['model-a', 'model-b', 'model-a'] })).toEqual([
      'model-a',
      'model-b',
    ]);
  });

  it('injects tool names and optional preferred username into system prompt', () => {
    const prompt = buildSystemPrompt({ userName: 'Ali' }, ['web_search', 'list_games']);
    expect(prompt).toContain('- web_search');
    expect(prompt).toContain('- list_games');
    expect(prompt).toContain('Preferred name: Ali');
  });
});
