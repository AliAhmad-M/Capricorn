const THINK_OPEN = '<think>';
const THINK_CLOSE = '</think>';
const UNICODE_EMOJI_RE = /(?![\u0000-\u00FF])[\p{Extended_Pictographic}\uFE0E\uFE0F\u200D]+/gu;

export function stripUnicodeEmojis(text: string): string {
  return text.replace(UNICODE_EMOJI_RE, '').replace(/ {2,}/g, ' ');
}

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
    let result = stripUnicodeEmojis(text.replace(/\s*[—–]\s*/g, ', '));
    if (!this.started) {
      result = result.trimStart();
      if (result) this.started = true;
    }
    return result;
  }
}

export function stripReasoning(text: string): string {
  const end = text.lastIndexOf(THINK_CLOSE);
  const answer = end === -1 ? text : text.slice(end + THINK_CLOSE.length);
  return stripUnicodeEmojis(answer.replace(/<think>[\s\S]*$/i, '')).trim();
}
