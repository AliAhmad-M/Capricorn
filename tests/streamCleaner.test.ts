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
  it('strips Unicode picture emojis while preserving ASCII emoticons', () => {
    const cleaner = new StreamCleaner();
    const output = cleaner.push('Heyyy! 😄✨ Looking good :D') + cleaner.flush();
    expect(output).toBe('Heyyy! Looking good :D');
    expect(stripReasoning('Nice work! 🔥 :P')).toBe('Nice work! :P');
  });
});

describe('stripReasoning', () => {
  it('removes complete and trailing think blocks', () => {
    expect(stripReasoning('<think>plan</think> Done.')).toBe('Done.');
    expect(stripReasoning('Answer <think>partial')).toBe('Answer');
  });
});

describe('cleanTextForSpeech', () => {
  it('converts common ASCII emoticons to spoken sounds and strips Unicode emojis', () => {
    expect(cleanTextForSpeech('Heyyy!! I love it! :D').trim()).toBe('Heyyy!! I love it! hehehe!');
    expect(cleanTextForSpeech("Let's do something fun! >:D").trim()).toBe(
      "Let's do something fun! heheh!"
    );
    expect(cleanTextForSpeech('That is hilarious xD').trim()).toBe('That is hilarious hahaha!');
    expect(cleanTextForSpeech('Wait what?! :O').trim()).toBe('Wait what?! whoa!');
    expect(cleanTextForSpeech('Oh no :( ').trim()).toBe('Oh no aww...');
    expect(cleanTextForSpeech('Not sure :/').trim()).toBe('Not sure hmm...');
    expect(cleanTextForSpeech("It's 10:30 right now! 😄 :D").trim()).toBe(
      "It's 10:30 right now! hehehe!"
    );
  });
});
