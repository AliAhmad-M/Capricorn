// Streams 16-bit signed little-endian mono PCM audio chunks via WebAudio
// with a real-time AnalyserNode so UI elements can react to Capri's voice.
export class CapriStreamPlayer {
  ctx: AudioContext | null = null;
  analyser: AnalyserNode | null = null;
  private analyserBins: Uint8Array<ArrayBuffer> | null = null;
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
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.72;
      this.analyser.connect(this.ctx.destination);
      this.analyserBins = new Uint8Array(new ArrayBuffer(this.analyser.fftSize));
    }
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
    source.connect(this.analyser ?? this.ctx.destination);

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

  isPlaying(): boolean {
    return this.sources.size > 0;
  }

  /** Returns normalized real-time speech loudness in [0, 1]. */
  getLevel(): number {
    if (!this.analyser || !this.analyserBins || this.sources.size === 0) return 0;
    this.analyser.getByteTimeDomainData(this.analyserBins);
    let sumSq = 0;
    for (const sample of this.analyserBins) {
      const norm = (sample - 128) / 128;
      sumSq += norm * norm;
    }
    const rms = Math.sqrt(sumSq / this.analyserBins.length);
    // Speech RMS typically sits in 0.02..0.28; boost gently and clamp to [0, 1]
    return Math.min(1, Math.max(0, (rms - 0.012) * 4.4));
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
