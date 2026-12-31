const VOICE_CONFIG = {
  MAX_MS: 60_000,
  BARS: 48,
  BAR_INTERVAL_MS: 40,
};

export interface VoiceRecorderCallbacks {
  getCanvas: () => HTMLCanvasElement | null;
  onActiveChange: (active: boolean) => void;
  onStatusHint: (message: string, durationMs?: number) => void;
  onRecorded: (blob: Blob) => Promise<void>;
}

function getRecorderOptions(): MediaRecorderOptions | undefined {
  const mimeType = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ].find(type => MediaRecorder.isTypeSupported(type));

  return mimeType ? { mimeType } : undefined;
}

export class VoiceRecorderController {
  private active = false;
  private stopRequested = false;
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private raf = 0;
  private maxTimer: ReturnType<typeof setTimeout> | null = null;
  private chunks: Blob[] = [];
  private levels: number[] = [];
  private recordingError = false;
  private lastBar = 0;

  constructor(private readonly callbacks: VoiceRecorderCallbacks) {}

  isActive(): boolean {
    return this.active;
  }

  private drawMeter = (now: number): void => {
    const meter = this.callbacks.getCanvas();
    if (!meter || !this.analyser) return;
    const ctx = meter.getContext('2d');
    if (!ctx) return;

    const data = new Uint8Array(this.analyser.fftSize);
    this.analyser.getByteTimeDomainData(data);

    let sum = 0;
    for (const v of data) {
      const n = (v - 128) / 128;
      sum += n * n;
    }
    const level = Math.min(1, Math.sqrt(sum / data.length) * 7);

    if (now - this.lastBar >= VOICE_CONFIG.BAR_INTERVAL_MS) {
      this.lastBar = now;
      this.levels.push(level);
      if (this.levels.length > VOICE_CONFIG.BARS) this.levels.shift();
    }

    const dpr = window.devicePixelRatio || 1;
    const w = meter.width / dpr;
    const h = meter.height / dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = getComputedStyle(meter).color;

    const slot = w / VOICE_CONFIG.BARS;
    const barWidth = Math.max(2, slot * 0.6);
    this.levels.forEach((l, i) => {
      const barHeight = Math.max(2, l * h);
      ctx.fillRect(i * slot, (h - barHeight) / 2, barWidth, barHeight);
    });

    this.raf = requestAnimationFrame(this.drawMeter);
  };

  private releaseAudio(): void {
    cancelAnimationFrame(this.raf);
    if (this.maxTimer !== null) {
      clearTimeout(this.maxTimer);
      this.maxTimer = null;
    }
    this.stream?.getTracks().forEach(track => track.stop());
    this.audioCtx?.close().catch(() => undefined);
    this.stream = null;
    this.audioCtx = null;
    this.analyser = null;
    this.recorder = null;
    this.callbacks.onActiveChange(false);
  }

  async start(): Promise<void> {
    if (this.active) return;
    this.active = true;
    this.stopRequested = false;
    this.callbacks.onActiveChange(true);

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch (error) {
      this.active = false;
      this.releaseAudio();
      console.error('Failed to access the microphone:', error);
      const name = (error as { name?: string }).name ?? '';
      const message =
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Allow microphone access to use voice input'
          : name === 'NotFoundError' || name === 'DevicesNotFoundError'
            ? 'No microphone found'
            : name === 'NotReadableError' || name === 'TrackStartError'
              ? 'Microphone is busy or unavailable'
              : 'Could not start the microphone';
      this.callbacks.onStatusHint(message, 3000);
      return;
    }

    if (this.stopRequested) {
      this.active = false;
      this.releaseAudio();
      return;
    }

    this.chunks = [];
    this.levels = [];
    this.recordingError = false;

    try {
      try {
        this.audioCtx = new AudioContext();
        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 512;
        this.audioCtx.createMediaStreamSource(this.stream).connect(this.analyser);
      } catch (error) {
        console.warn('Audio meter unavailable; recording will continue:', error);
        this.audioCtx?.close().catch(() => undefined);
        this.audioCtx = null;
        this.analyser = null;
      }

      const recorder = new MediaRecorder(this.stream, getRecorderOptions());
      this.recorder = recorder;

      recorder.ondataavailable = event => {
        if (event.data.size > 0) this.chunks.push(event.data);
      };

      recorder.onerror = event => {
        const recorderError = (event as Event & { error?: DOMException }).error;
        this.recordingError = true;
        console.error('Audio recording failed:', recorderError);
        this.active = false;
        this.releaseAudio();
        this.callbacks.onStatusHint('Recording failed. Try again, choom.', 4000);
      };

      recorder.onstop = () => {
        void this.finishRecording();
      };

      recorder.start(250);
      if (this.analyser) {
        this.raf = requestAnimationFrame(this.drawMeter);
      }
      this.maxTimer = setTimeout(() => this.stop(), VOICE_CONFIG.MAX_MS);
    } catch (error) {
      this.active = false;
      this.releaseAudio();
      console.error('Failed to start audio recording:', error);
      this.callbacks.onStatusHint('Could not start recording. Try again, choom.', 4000);
    }
  }

  stop(): void {
    if (!this.active) return;
    if (!this.recorder) {
      this.stopRequested = true;
      return;
    }
    if (this.recorder.state !== 'recording') return;
    this.recorder.stop();
  }

  dispose(): void {
    this.stopRequested = true;
    if (this.recorder?.state === 'recording') {
      try {
        this.recorder.stop();
      } catch {
        // Ignore teardown errors
      }
    }
    this.active = false;
    this.releaseAudio();
  }

  private async finishRecording(): Promise<void> {
    if (this.recordingError) {
      this.recordingError = false;
      this.releaseAudio();
      this.active = false;
      return;
    }

    const blob = new Blob(this.chunks, {
      type: (this.recorder?.mimeType ?? '') || (this.chunks[0]?.type ?? '') || 'audio/webm',
    });
    this.releaseAudio();
    this.active = false;

    if (blob.size === 0) {
      this.callbacks.onStatusHint('No audio was recorded', 2000);
      return;
    }

    await this.callbacks.onRecorded(blob);
  }
}
