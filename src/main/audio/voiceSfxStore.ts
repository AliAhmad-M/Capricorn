import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import { DEFAULT_TTS_VOICE } from '../../shared/constants';
import type { AppSettings, VoiceSfxKind } from '../../shared/types';
import { textToSpeech } from '../brain/tts';
import { resolveProxyAccess } from '../settings/proxy';

interface ClipSpec {
  id: string;
  file: string;
  text: string;
}

export const VOICE_SFX_CLIPS: Record<VoiceSfxKind, readonly ClipSpec[]> = {
  poke: [
    { id: 'poke_1', file: 'poke_1.mp3', text: '[surprised, playful] Hey!' },
    { id: 'poke_2', file: 'poke_2.mp3', text: '[curious, surprised] Huh?' },
    { id: 'poke_3', file: 'poke_3.mp3', text: '[giggling, playful] Hehe!' },
    { id: 'poke_4', file: 'poke_4.mp3', text: '[delighted, surprised] Ooh!' },
    { id: 'poke_5', file: 'poke_5.mp3', text: '[startled, playful] Whoa!' },
    { id: 'poke_6', file: 'poke_6.mp3', text: '[playfully indignant, surprised] What?!' },
  ],
  poke_hard: [
    { id: 'poke_hard_1', file: 'poke_hard_1.mp3', text: '[playfully annoyed, loud] Stop!' },
    { id: 'poke_hard_2', file: 'poke_hard_2.mp3', text: '[startled, indignant] Hey!' },
    { id: 'poke_hard_3', file: 'poke_hard_3.mp3', text: '[wincing, startled] Ow!' },
    { id: 'poke_hard_4', file: 'poke_hard_4.mp3', text: '[flustered, playful] Easy!' },
  ],
  pat: [
    { id: 'pat_1', file: 'pat_1.mp3', text: '[giggling, warm] Hehe, nice!' },
    { id: 'pat_2', file: 'pat_2.mp3', text: '[warm, delighted, smiling] Aww, thanks!' },
    { id: 'pat_3', file: 'pat_3.mp3', text: '[happy, cheerful] Ooh, nice!' },
    { id: 'pat_4', file: 'pat_4.mp3', text: '[soft, contented, smiling] Mmm, okay!' },
    { id: 'pat_5', file: 'pat_5.mp3', text: '[giggling, playful, happy] Hehe!' },
    { id: 'pat_6', file: 'pat_6.mp3', text: '[warm, giggling] Aww, hehe!' },
  ],
  toss: [
    { id: 'toss_1', file: 'toss_1.mp3', text: '[startled, excited] Whoa!' },
    { id: 'toss_2', file: 'toss_2.mp3', text: '[excited, laughing, gleeful] Weeeee!' },
    { id: 'toss_3', file: 'toss_3.mp3', text: '[surprised, shouting playfully] Heyyy!' },
  ],
  bounce: [
    { id: 'bounce_1', file: 'bounce_1.mp3', text: '[wincing, startled] Ow!' },
    { id: 'bounce_2', file: 'bounce_2.mp3', text: '[gasping, startled] Oof!' },
    { id: 'bounce_3', file: 'bounce_3.mp3', text: '[surprised, breathless] Whoa!' },
    { id: 'bounce_4', file: 'bounce_4.mp3', text: '[yelping, startled] Ack!' },
    { id: 'bounce_5', file: 'bounce_5.mp3', text: '[wincing, playful] Oww!' },
  ],
  dizzy: [
    { id: 'dizzy_1', file: 'dizzy_1.mp3', text: '[dizzy, breathless] Whoa, dizzy!' },
    {
      id: 'dizzy_2',
      file: 'dizzy_2.mp3',
      text: '[flustered, dizzy, laughing] Hey, stop shaking me!',
    },
    { id: 'dizzy_3', file: 'dizzy_3.mp3', text: "[dizzy, disoriented] Everything's spinning!" },
    {
      id: 'dizzy_4',
      file: 'dizzy_4.mp3',
      text: '[breathless, playfully panicked] Whoa, slow down!',
    },
    {
      id: 'dizzy_5',
      file: 'dizzy_5.mp3',
      text: '[dizzy, giggling, breathless] Okay, okay, dizzy now!',
    },
  ],
  konami: [
    { id: 'konami_1', file: 'konami_1.mp3', text: '[excited, cheering, overjoyed] Yayyy!' },
    { id: 'konami_2', file: 'konami_2.mp3', text: '[gleeful, excited, cheerful] Yipeee!' },
    { id: 'konami_3', file: 'konami_3.mp3', text: '[cheering, energetic, ecstatic] Woohoo!' },
    { id: 'konami_4', file: 'konami_4.mp3', text: '[hyped, excited, triumphant] Heck yeah!' },
    { id: 'konami_5', file: 'konami_5.mp3', text: "[pumped up, cheering, excited] Let's gooo!" },
    { id: 'konami_6', file: 'konami_6.mp3', text: '[giggling, excited, delighted] Hehe, awesome!' },
  ],
};

export const VOICE_SFX_KINDS: readonly VoiceSfxKind[] = [
  'poke',
  'poke_hard',
  'pat',
  'toss',
  'bounce',
  'dizzy',
  'konami',
];

export function isVoiceSfxKind(value: unknown): value is VoiceSfxKind {
  return typeof value === 'string' && (VOICE_SFX_KINDS as readonly string[]).includes(value);
}

function getElectronApp(): { getPath?: (name: string) => string } | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { app?: { getPath?: (name: string) => string } };
    return typeof electron === 'object' && electron?.app ? electron.app : null;
  } catch {
    return null;
  }
}

export function resolveVoiceSfxCacheRoot(): string {
  try {
    const electronApp = getElectronApp();
    if (electronApp?.getPath) {
      return path.join(electronApp.getPath('userData'), 'voice-sfx', 'v4');
    }
  } catch {
    // fallback
  }
  return path.join(os.homedir(), '.capricorn', 'voice-sfx', 'v4');
}

function resolveBundledVoiceSfxDir(): string {
  return path.join(__dirname, '../../../assets/voice-sfx');
}

function sanitizeVoiceFolder(voiceId: string): string {
  return voiceId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'default';
}

export class VoiceSfxStore {
  private readonly cacheRoot: string;
  private readonly bundledDir: string;
  private readonly synthesizeFn: (text: string, settings: Partial<AppSettings>) => Promise<Buffer>;
  private readonly memCache = new Map<string, Uint8Array>();
  private readonly inFlight = new Map<string, Promise<Uint8Array | null>>();
  private readonly lastPicked = new Map<VoiceSfxKind, number>();

  constructor(
    options: {
      cacheRoot?: string;
      bundledDir?: string;
      synthesize?: (text: string, settings: Partial<AppSettings>) => Promise<Buffer>;
    } = {}
  ) {
    this.cacheRoot = options.cacheRoot ?? resolveVoiceSfxCacheRoot();
    this.bundledDir = options.bundledDir ?? resolveBundledVoiceSfxDir();
    this.synthesizeFn = options.synthesize ?? textToSpeech;
  }

  private resolveVoiceId(settings: Partial<AppSettings>): string {
    return (
      (settings.fishVoiceId?.trim() ?? '') ||
      (process.env['FISH_AUDIO_VOICE_ID']?.trim() ?? '') ||
      DEFAULT_TTS_VOICE
    );
  }

  private hasDirectFishKey(settings: Partial<AppSettings>): boolean {
    return Boolean(
      (settings.fishApiKey?.trim() ?? '') || (process.env['FISH_AUDIO_API_KEY']?.trim() ?? '')
    );
  }

  private hasAnyTtsAccess(settings: Partial<AppSettings>): boolean {
    return this.hasDirectFishKey(settings) || Boolean(resolveProxyAccess(settings));
  }

  private pickClip(kind: VoiceSfxKind, settings: Partial<AppSettings>): ClipSpec {
    const clips = VOICE_SFX_CLIPS[kind];
    // For invite-proxy users without a direct Fish key, cap to 1 generated clip per category to conserve daily TTS quota
    const pool = this.hasDirectFishKey(settings) ? clips : clips.slice(0, 1);
    if (pool.length <= 1) return pool[0]!;

    const prev = this.lastPicked.get(kind) ?? -1;
    const next = (prev + 1) % pool.length;
    this.lastPicked.set(kind, next);
    return pool[next]!;
  }

  private async tryReadFile(filePath: string): Promise<Uint8Array | null> {
    try {
      const buf = await fs.readFile(filePath);
      return buf.length > 0 ? new Uint8Array(buf) : null;
    } catch {
      return null;
    }
  }

  async getClip(
    kind: VoiceSfxKind,
    settings: Partial<AppSettings>
  ): Promise<{ clipKey: string; audio: Uint8Array } | null> {
    if (settings.speechEnabled === false) return null;

    const voiceId = this.resolveVoiceId(settings);
    const voiceFolder = sanitizeVoiceFolder(voiceId);
    const clip = this.pickClip(kind, settings);
    const clipKey = `${voiceFolder}/${clip.id}`;

    const fromMem = this.memCache.get(clipKey);
    if (fromMem) {
      return { clipKey, audio: fromMem };
    }

    const diskPath = path.join(this.cacheRoot, voiceFolder, clip.file);
    const fromDisk = await this.tryReadFile(diskPath);
    if (fromDisk) {
      this.memCache.set(clipKey, fromDisk);
      return { clipKey, audio: fromDisk };
    }

    if (voiceId === DEFAULT_TTS_VOICE) {
      const fromBundle = await this.tryReadFile(path.join(this.bundledDir, clip.file));
      if (fromBundle) {
        this.memCache.set(clipKey, fromBundle);
        return { clipKey, audio: fromBundle };
      }
    }

    if (!this.hasAnyTtsAccess(settings)) {
      return null;
    }

    let pending = this.inFlight.get(clipKey);
    if (!pending) {
      pending = (async () => {
        try {
          const buf = await this.synthesizeFn(clip.text, settings);
          if (!buf || buf.length === 0) return null;
          const bytes = new Uint8Array(buf);
          this.memCache.set(clipKey, bytes);
          await fs.mkdir(path.dirname(diskPath), { recursive: true });
          await fs.writeFile(diskPath, buf);
          return bytes;
        } catch (error) {
          console.warn(
            `[capri:voice-sfx] could not synthesize "${clip.id}": ${(error as Error).message}`
          );
          return null;
        } finally {
          this.inFlight.delete(clipKey);
        }
      })();
      this.inFlight.set(clipKey, pending);
    }

    const audio = await pending;
    return audio ? { clipKey, audio } : null;
  }
}

let defaultVoiceSfxStore: VoiceSfxStore | null = null;

export function getVoiceSfxStore(): VoiceSfxStore {
  defaultVoiceSfxStore ??= new VoiceSfxStore();
  return defaultVoiceSfxStore;
}
