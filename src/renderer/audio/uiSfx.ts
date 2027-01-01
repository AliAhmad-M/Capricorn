// Lightweight synthesized UI sound effects via WebAudio (zero audio assets).

export type UiSfxKind = 'poke' | 'poke_hard' | 'pat' | 'dizzy' | 'bubble' | 'bounce' | 'konami';

let sfxCtx: AudioContext | null = null;

function getContext(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  try {
    sfxCtx ??= new AudioContext({ latencyHint: 'interactive' });
    if (sfxCtx.state === 'suspended') {
      void sfxCtx.resume();
    }
    return sfxCtx;
  } catch {
    return null;
  }
}

function playTone(
  ctx: AudioContext,
  opts: {
    type: OscillatorType;
    startFreq: number;
    endFreq: number;
    startOffset: number;
    duration: number;
    peakGain: number;
  }
): void {
  const now = ctx.currentTime + opts.startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type;
  osc.frequency.setValueAtTime(opts.startFreq, now);
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, opts.endFreq), now + opts.duration);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(opts.peakGain, now + Math.min(0.012, opts.duration * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + opts.duration + 0.01);
}

export function playUiSfx(kind: UiSfxKind, enabled: boolean): void {
  if (!enabled) return;
  const ctx = getContext();
  if (!ctx) return;

  switch (kind) {
    case 'poke':
      playTone(ctx, {
        type: 'triangle',
        startFreq: 520,
        endFreq: 780,
        startOffset: 0,
        duration: 0.075,
        peakGain: 0.045,
      });
      break;
    case 'poke_hard':
      playTone(ctx, {
        type: 'sawtooth',
        startFreq: 680,
        endFreq: 290,
        startOffset: 0,
        duration: 0.07,
        peakGain: 0.04,
      });
      playTone(ctx, {
        type: 'square',
        startFreq: 920,
        endFreq: 420,
        startOffset: 0.055,
        duration: 0.065,
        peakGain: 0.032,
      });
      break;
    case 'pat':
      playTone(ctx, {
        type: 'sine',
        startFreq: 440,
        endFreq: 554,
        startOffset: 0,
        duration: 0.14,
        peakGain: 0.045,
      });
      playTone(ctx, {
        type: 'sine',
        startFreq: 554,
        endFreq: 659,
        startOffset: 0.09,
        duration: 0.18,
        peakGain: 0.04,
      });
      break;
    case 'dizzy':
      playTone(ctx, {
        type: 'sine',
        startFreq: 640,
        endFreq: 380,
        startOffset: 0,
        duration: 0.11,
        peakGain: 0.045,
      });
      playTone(ctx, {
        type: 'sine',
        startFreq: 460,
        endFreq: 260,
        startOffset: 0.1,
        duration: 0.13,
        peakGain: 0.04,
      });
      break;
    case 'bubble':
      playTone(ctx, {
        type: 'sine',
        startFreq: 620,
        endFreq: 860,
        startOffset: 0,
        duration: 0.055,
        peakGain: 0.028,
      });
      break;
    case 'bounce':
      playTone(ctx, {
        type: 'triangle',
        startFreq: 210,
        endFreq: 420,
        startOffset: 0,
        duration: 0.085,
        peakGain: 0.05,
      });
      break;
    case 'konami': {
      // Punchy retro-cyber ascending arpeggio fanfare
      const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5, 1318.5];
      notes.forEach((freq, idx) => {
        const isLast = idx === notes.length - 1;
        playTone(ctx, {
          type: idx % 2 === 0 ? 'square' : 'triangle',
          startFreq: freq,
          endFreq: isLast ? freq * 1.02 : freq,
          startOffset: idx * 0.072,
          duration: isLast ? 0.28 : 0.07,
          peakGain: isLast ? 0.045 : 0.036,
        });
      });
      break;
    }
  }
}
