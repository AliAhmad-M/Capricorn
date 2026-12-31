// Streams 16-bit signed little-endian mono PCM audio chunks via WebAudio
export class CapriStreamPlayer {
  ctx: AudioContext | null = null;
  turnId: number | null = null;
  sampleRate = 44100;
  startTime: number | null = null;
  nextTime = 0;
  leftover: Uint8Array | null = null;
  ended = false;
  sources = new Set<AudioBufferSourceNode>();
  onFinished: (() => void) | null = null;

  start(turnId: number, sampleRate: number): void {
    this.stop();
    this.turnId = turnId;
    this.sampleRate = sampleRate;
    this.ended = false;
    this.ctx ??= new AudioContext({ latencyHint: 'interactive' });
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  push(turnId: number, bytes: Uint8Array): void {
    if (turnId !== this.turnId || !this.ctx) return;

    let data = bytes;
    if (this.leftover) {
      data = new Uint8Array(this.leftover.length + bytes.length);
      data.set(this.leftover);
      data.set(bytes, this.leftover.length);
    }

    const usable = data.length - (data.length % 2);
    this.leftover = usable < data.length ? data.slice(usable) : null;
    if (!usable) return;

    const frames = usable / 2;
    const view = new DataView(data.buffer, data.byteOffset, usable);
    const buffer = this.ctx.createBuffer(1, frames, this.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) {
      channel[i] = view.getInt16(i * 2, true) / 32768;
    }

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.ctx.destination);

    const now = this.ctx.currentTime;
    if (this.nextTime < now) this.nextTime = now + 0.05;
    this.startTime ??= this.nextTime;
    source.start(this.nextTime);
    this.nextTime += buffer.duration;

    this.sources.add(source);
    source.onended = () => {
      this.sources.delete(source);
      this.checkFinished();
    };
  }

  end(turnId: number): void {
    if (turnId !== this.turnId) return;
    this.ended = true;
    this.checkFinished();
  }

  checkFinished(): void {
    if (this.ended && this.sources.size === 0) {
      this.turnId = null;
      this.onFinished?.();
    }
  }

  elapsed(): number {
    if (this.startTime === null || !this.ctx) return 0;
    return Math.max(0, this.ctx.currentTime - this.startTime);
  }

  duration(): number {
    return this.startTime === null ? 0 : this.nextTime - this.startTime;
  }

  stop(): void {
    for (const source of this.sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.sources.clear();
    this.turnId = null;
    this.leftover = null;
    this.ended = false;
    this.startTime = null;
    this.nextTime = 0;
  }
}
