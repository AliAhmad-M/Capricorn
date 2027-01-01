// Instant WebAudio playback for cached Capri voice reaction clips.

import type { VoiceSfxKind } from '../../shared/types';

let voiceCtx: AudioContext | null = null;
const decodedCache = new Map<string, AudioBuffer>();
let activeSource: AudioBufferSourceNode | null = null;
let inFlightCount = 0;
let playSeq = 0;
let lastBounceAt = 0;

function getContext(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  try {
    voiceCtx ??= new AudioContext({ latencyHint: 'interactive' });
    if (voiceCtx.state === 'suspended') {
      void voiceCtx.resume();
    }
    return voiceCtx;
  } catch {
    return null;
  }
}

export function stopVoiceSfx(): void {
  playSeq += 1;
  if (activeSource) {
    try {
      activeSource.stop();
    } catch {
      // ignore already-stopped node
    }
    activeSource = null;
  }
}

function playDecoded(buffer: AudioBuffer, token: number): void {
  if (token !== playSeq) return;
  const ctx = getContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume();
  }

  if (activeSource) {
    try {
      activeSource.stop();
    } catch {
      // ignore
    }
    activeSource = null;
  }

  const source = ctx.createBufferSource();
  const gain = ctx.createGain();
  source.buffer = buffer;
  gain.gain.value = 0.92;
  source.connect(gain);
  gain.connect(ctx.destination);
  activeSource = source;
  source.onended = () => {
    if (activeSource === source) activeSource = null;
  };
  source.start(0);
}

export function playVoiceSfx(kind: VoiceSfxKind, enabled: boolean): void {
  if (!enabled) return;
  const api = window.capri;
  if (!api?.getVoiceSfx) return;

  if (kind === 'bounce') {
    if (activeSource !== null || inFlightCount > 0) return;
    const now = performance.now();
    if (now - lastBounceAt < 260) return;
    lastBounceAt = now;
  }

  const token = ++playSeq;
  inFlightCount += 1;

  void api
    .getVoiceSfx(kind)
    .then(async result => {
      if (!result || token !== playSeq) return;
      if (kind === 'bounce' && activeSource !== null) return;

      const existing = decodedCache.get(result.clipKey);
      if (existing) {
        playDecoded(existing, token);
        return;
      }

      const ctx = getContext();
      if (!ctx) return;

      // Copy into a standalone ArrayBuffer because decodeAudioData detaches its input buffer
      const copy = new Uint8Array(result.audio.byteLength);
      copy.set(result.audio);
      const decoded = await ctx.decodeAudioData(copy.buffer);
      decodedCache.set(result.clipKey, decoded);
      if (kind === 'bounce' && activeSource !== null) return;
      playDecoded(decoded, token);
    })
    .catch(() => {
      // Non-critical reaction clip; ignore playback/network errors silently
    })
    .finally(() => {
      inFlightCount = Math.max(0, inFlightCount - 1);
    });
}
