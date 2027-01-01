import { describe, expect, it } from 'vitest';

import { StreamCleaner, stripReasoning } from '../src/main/brain/streamCleaner';
import { cleanTextForSpeech } from '../src/main/brain/tts';

describe('StreamCleaner', () => {
  it('strips <think> blocks split across arbitrary chunk boundaries', () => {
    const cleaner = new StreamCleaner();
    const chunks = ['<thi', 'nk>internal ', 'reasoning</th', 'ink>   Hey ', 'choom!'];
    const output = chunks.map(chunk => cleaner.push(chunk)).join('') + cleaner.flush();
    expect(output).toBe('Hey choom!');
  });

  it('replaces em-dashes and en-dashes with comma spacing', () => {
    const cleaner = new StreamCleaner();
    const output = cleaner.push('Easy—peasy ') + cleaner.push('right – now!') + cleaner.flush();
    expect(output).toBe('Easy, peasy right, now!');
  });

  it('suppresses unclosed <think> content on flush', () => {
    const cleaner = new StreamCleaner();
    const output = cleaner.push('Hello <think>never finished') + cleaner.flush();
    expect(output.trim()).toBe('Hello');
    expect(output).not.toContain('never finished');
  });
});

describe('stripReasoning', () => {
  it('removes complete and trailing think blocks', () => {
    expect(stripReasoning('<think>plan</think> Done.')).toBe('Done.');
    expect(stripReasoning('Answer <think>partial')).toBe('Answer');
  });
});

describe('cleanTextForSpeech', () => {
  it('strips ASCII emoticons and Unicode emojis without breaking times or words', () => {
    expect(cleanTextForSpeech('Heyyy!! I love it! :D').trim()).toBe('Heyyy!! I love it!');
    expect(cleanTextForSpeech("Let's do something fun! >:D").trim()).toBe(
      "Let's do something fun!"
    );
    expect(cleanTextForSpeech('Just messing with ya! :P ;) :3 ^_^ xD <3').trim()).toBe(
      'Just messing with ya!'
    );
    expect(cleanTextForSpeech("It's 10:30 right now! :D").trim()).toBe("It's 10:30 right now!");
  });
});
