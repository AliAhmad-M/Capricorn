import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import type {
  CapriState,
  ConfirmationDecision,
  ConfirmationRequest,
  RendererSettings,
  TranscriptEntry,
} from '../../shared/types';
import { CapriStreamPlayer } from '../audio/streamPlayer';
import { playUiSfx } from '../audio/uiSfx';
import { playVoiceSfx } from '../audio/voiceSfx';
import { ChatPanel } from './ChatPanel';
import { Loader } from './Loader';
import { Portrait, type CapriMood, type PortraitReaction } from './Portrait';
import { SettingsPage } from './SettingsPage';
import type { ToolActivityItem } from './ToolActivityList';

const REVEAL_CONFIG = {
  EUREKA_MS: 450,
  TYPE_MS: 16,
  SPEECH_TIMEOUT_MS: 180_000,
  SPEECH_CHARS_PER_SEC: 15,
};

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));

const INITIAL_VIEW = new URLSearchParams(window.location.search).get('view') ?? 'full';

const MUTE_MID_LINES = [
  'Hey! I was talking!',
  "Rude! Fine, I'll type.",
  'Cutting me off mid-sentence?',
];

const MUTE_IDLE_LINES = ['Fine, silent mode it is.', 'Zipping it.', "Alright, I'll just text."];

const UNMUTE_LINES = [
  'Finally, my voice is back!',
  'Mic check! Much better.',
  'Ooh, I can talk again!',
];

const NEW_CHAT_LINES = [
  'Fresh start? What are we hiding?',
  'Clean slate! Hit me.',
  'Ooh, starting over?',
];

const FILE_HOVER_LINES = [
  "Ooh, what's in there?",
  "Drop it here, let's see!",
  'Bringing me a file?',
];

const LONG_DRAFT_LINES = ["Ooh, a long one. I'm listening.", "Take your time, I'm right here."];

const KONAMI_LINES = [
  "Ooh, you've got way too much free time, buddy. Hehe.",
  "Alright, you've got my attention! What trouble are we getting into?",
  "Hehe, I knew you couldn't resist messing around!",
  "Come on, let's ditch whatever you're doing and cause some chaos!",
  "You're supposed to be working, aren't ya? Don't worry, I won't tell.",
  'Psst. Give me something fun to do before I start poking around your files!',
  "Hehe, alright, alright, you're officially my favorite person today!",
  "Whoa, someone's feeling playful! What's next?",
  "Okay, I'll admit it. That was kinda fun!",
];

const KONAMI_SEQUENCE = [
  'arrowup',
  'arrowup',
  'arrowdown',
  'arrowdown',
  'arrowleft',
  'arrowright',
  'arrowleft',
  'arrowright',
  'b',
  'a',
] as const;

function defaultAmbientMood(): CapriMood {
  const hour = new Date().getHours();
  return hour >= 23 || hour < 5 ? 'sleepy' : 'neutral';
}

function pickLine(lines: string[]): string {
  return lines[Math.floor(Math.random() * lines.length)] ?? lines[0] ?? '';
}

export function App() {
  const [booted, setBooted] = useState(INITIAL_VIEW !== 'full');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [capriState, setCapriState] = useState<CapriState>('idle');
  const [busy, setBusy] = useState(false);
  const [speechEnabled, setSpeechEnabled] = useState(true);
  const [uiSoundsEnabled, setUiSoundsEnabled] = useState(true);
  const [mood, setMood] = useState<CapriMood>(() => defaultAmbientMood());
  const [portraitReaction, setPortraitReaction] = useState<PortraitReaction | null>(null);
  const [settings, setSettings] = useState<RendererSettings | null>(null);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [toolActivities, setToolActivities] = useState<ToolActivityItem[]>([]);
  const [confirmations, setConfirmations] = useState<ConfirmationRequest[]>([]);
  const [proactiveSpeech, setProactiveSpeech] = useState<string | null>(null);
  const [screenNotice, setScreenNotice] = useState<string | null>(null);
  const [focusTrigger, setFocusTrigger] = useState(0);

  const playerRef = useRef<CapriStreamPlayer | null>(null);
  playerRef.current ??= new CapriStreamPlayer();

  const localRunRef = useRef(false);
  const activeRunIdRef = useRef(0);
  const proactiveTurnIdRef = useRef<number | null>(null);
  const proactiveSpeechTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const proactiveStateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const screenNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const moodTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const overdriveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceRafRef = useRef<number>(0);
  const reactionIdRef = useRef(0);
  const lastFileHoverAtRef = useRef(0);
  const lastLongDraftAtRef = useRef(0);
  const stateRef = useRef<CapriState>('idle');
  const speechEnabledRef = useRef(true);
  const uiSoundsEnabledRef = useRef(true);
  const historyOpenRef = useRef(false);
  const busyRef = useRef(false);
  const transcriptLenRef = useRef(0);
  stateRef.current = capriState;
  speechEnabledRef.current = speechEnabled;
  uiSoundsEnabledRef.current = uiSoundsEnabled;
  historyOpenRef.current = historyOpen;
  busyRef.current = busy;
  transcriptLenRef.current = transcript.length;

  const speechRef = useRef({
    pending: false,
    turnId: null as number | null,
    latestTurnId: 0,
  });

  const revealRef = useRef({
    text: '',
    shown: 0,
    complete: false,
    noAudio: false,
    aborted: false,
  });

  const wakeRevealRef = useRef<(() => void) | null>(null);

  const updateState = useCallback((next: CapriState, broadcast = true) => {
    setCapriState(next);
    stateRef.current = next;
    document.body.dataset['state'] = next;
    if (broadcast) window.capriWindow?.sendState(next);
  }, []);

  // Sync body dataset attributes & notify main once SettingsPage has painted
  useEffect(() => {
    document.body.dataset['view'] = settingsOpen ? 'settings' : INITIAL_VIEW;
    if (!settingsOpen) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        window.capriWindow?.notifySettingsReady();
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [settingsOpen]);

  const stopVoiceMeter = useCallback(() => {
    if (voiceRafRef.current) {
      cancelAnimationFrame(voiceRafRef.current);
      voiceRafRef.current = 0;
    }
    document.body.style.setProperty('--voice-level', '0');
  }, []);

  const startVoiceMeter = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    if (voiceRafRef.current) cancelAnimationFrame(voiceRafRef.current);
    let smoothed = 0;
    const step = () => {
      if (!player.isPlaying() && !speechRef.current.pending) {
        smoothed *= 0.72;
        if (smoothed < 0.01) {
          document.body.style.setProperty('--voice-level', '0');
          voiceRafRef.current = 0;
          return;
        }
      } else {
        const raw = player.getLevel();
        smoothed = raw > smoothed ? smoothed * 0.45 + raw * 0.55 : smoothed * 0.8 + raw * 0.2;
      }
      document.body.style.setProperty('--voice-level', smoothed.toFixed(3));
      voiceRafRef.current = requestAnimationFrame(step);
    };
    voiceRafRef.current = requestAnimationFrame(step);
  }, []);

  const pulseMood = useCallback((next: CapriMood, durationMs = 180_000) => {
    setMood(next);
    if (moodTimerRef.current) clearTimeout(moodTimerRef.current);
    moodTimerRef.current = setTimeout(() => {
      moodTimerRef.current = null;
      setMood(defaultAmbientMood());
    }, durationMs);
  }, []);

  const triggerReaction = useCallback(
    (
      text: string,
      opts: {
        tone?: 'normal' | 'warm' | 'intense' | 'overdrive';
        sprite?: 'eureka' | 'respond' | 'drag';
        durationMs?: number;
        silent?: boolean;
      } = {}
    ) => {
      if (INITIAL_VIEW !== 'full' && INITIAL_VIEW !== 'portrait') return;
      reactionIdRef.current += 1;
      setPortraitReaction({
        id: reactionIdRef.current,
        text,
        ...opts,
      });
    },
    []
  );

  const applyOverdrive = useCallback(
    (playAudio: boolean) => {
      document.body.dataset['overdrive'] = 'true';
      if (overdriveTimerRef.current) clearTimeout(overdriveTimerRef.current);
      overdriveTimerRef.current = setTimeout(() => {
        delete document.body.dataset['overdrive'];
        overdriveTimerRef.current = null;
      }, 4400);

      if (playAudio) {
        playUiSfx('konami', uiSoundsEnabledRef.current);
        if (stateRef.current !== 'respond') {
          playVoiceSfx('konami', speechEnabledRef.current);
        }
      }
      pulseMood('happy', 180_000);
      triggerReaction(pickLine(KONAMI_LINES), {
        tone: 'overdrive',
        sprite: 'eureka',
        durationMs: 4400,
        silent: true,
      });
    },
    [pulseMood, triggerReaction]
  );

  const triggerKonamiOverdrive = useCallback(() => {
    applyOverdrive(true);
    window.capriWindow?.recordInteraction('konami');
    if (INITIAL_VIEW !== 'full') {
      window.capriWindow?.triggerOverdrive();
    }
  }, [applyOverdrive]);

  useEffect(() => {
    document.body.dataset['state'] = capriState;
  }, [capriState]);

  useEffect(() => {
    document.body.dataset['mood'] = mood;
  }, [mood]);

  useEffect(() => {
    return () => {
      if (moodTimerRef.current) clearTimeout(moodTimerRef.current);
      if (overdriveTimerRef.current) clearTimeout(overdriveTimerRef.current);
      delete document.body.dataset['overdrive'];
      stopVoiceMeter();
    };
  }, [stopVoiceMeter]);

  // Konami code Easter egg (↑ ↑ ↓ ↓ ← → ← → B A) in full view and mini view
  useEffect(() => {
    let progress = 0;

    const onKeyDown = (event: KeyboardEvent) => {
      if (settingsOpen) return;
      const key = event.key.toLowerCase();
      const expected = KONAMI_SEQUENCE[progress];

      if (key === expected) {
        // Once the 8 arrow keys have matched, prevent B/A from typing into the chat textarea
        if (progress >= 8) {
          event.preventDefault();
          event.stopPropagation();
        }
        progress += 1;
        if (progress === KONAMI_SEQUENCE.length) {
          progress = 0;
          triggerKonamiOverdrive();
        }
      } else if (key === KONAMI_SEQUENCE[0]) {
        progress = progress === 2 && key === 'arrowup' ? 2 : 1;
      } else {
        progress = 0;
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [settingsOpen, triggerKonamiOverdrive]);

  const refreshSettings = useCallback(async () => {
    const api = window.capriSettings;
    if (!api) return;
    try {
      const loaded = await api.get();
      setSettings(loaded);
      setSpeechEnabled(loaded.speechEnabled !== false);
      setUiSoundsEnabled(loaded.uiSoundsEnabled !== false);
      if (loaded.hasBrainAccess && INITIAL_VIEW === 'full') {
        void window.capri?.warmup().catch(() => false);
      }
    } catch (error) {
      console.error('Failed to load settings:', error);
    }
  }, []);

  useEffect(() => {
    void refreshSettings();
  }, [refreshSettings]);

  const finishSpeech = useCallback(() => {
    speechRef.current.pending = false;
    revealRef.current.noAudio = true;
    stopVoiceMeter();
    if (!localRunRef.current && proactiveTurnIdRef.current !== null) {
      proactiveTurnIdRef.current = null;
      if (stateRef.current === 'respond') {
        updateState('idle', false);
      }
    }
    wakeRevealRef.current?.();
  }, [stopVoiceMeter, updateState]);

  useEffect(() => {
    const player = playerRef.current!;
    player.onFinished = finishSpeech;
    return () => {
      player.onFinished = null;
      player.stop();
    };
  }, [finishSpeech]);

  const handleCancel = useCallback(() => {
    activeRunIdRef.current += 1;
    window.capri?.cancel();
    playerRef.current?.stop();
    stopVoiceMeter();
    speechRef.current.pending = false;
    speechRef.current.turnId = null;
    revealRef.current.aborted = true;
    revealRef.current.complete = true;
    revealRef.current.noAudio = true;
    wakeRevealRef.current?.();

    const partial = revealRef.current.text.slice(0, revealRef.current.shown).trim();
    setStreamingText(null);
    if (partial) {
      setTranscript(prev => {
        const last = prev[prev.length - 1];
        if (last?.who === 'capri' && last.text === partial) return prev;
        return [...prev, { who: 'capri', text: partial }];
      });
    }
    setToolActivities([]);
    setConfirmations([]);
    localRunRef.current = false;
    setBusy(false);
    updateState('idle');
  }, [updateState]);

  const handleRespondConfirmation = useCallback((id: string, decision: ConfirmationDecision) => {
    setConfirmations(prev => prev.filter(req => req.id !== id));
    window.capri?.respondConfirmation(id, decision);
  }, []);

  // Wire cross-window IPC listeners with clean unmount teardown
  useEffect(() => {
    const capri = window.capri;
    const winApi = window.capriWindow;
    const player = playerRef.current!;
    const cleanups: Array<() => void> = [];

    if (capri) {
      cleanups.push(
        capri.onAudioStart(({ turnId, sampleRate }) => {
          const isProactive = !localRunRef.current && proactiveTurnIdRef.current === turnId;
          if (!localRunRef.current && !isProactive) return;
          if (turnId < speechRef.current.latestTurnId) return;
          if (speechRef.current.turnId !== null && turnId < speechRef.current.turnId) return;
          speechRef.current.latestTurnId = turnId;
          speechRef.current.turnId = turnId;
          speechRef.current.pending = true;
          player.start(turnId, sampleRate);
          startVoiceMeter();
          wakeRevealRef.current?.();
        }),
        capri.onAudioChunk(({ turnId, chunk }) => {
          const wasUnstarted = player.startTime === null;
          player.push(turnId, chunk);
          if (wasUnstarted && player.startTime !== null) wakeRevealRef.current?.();
        }),
        capri.onAudioEnd(({ turnId }) => player.end(turnId)),
        capri.onAudioError(({ turnId, error }) => {
          if (speechRef.current.turnId !== turnId) return;
          console.error('Fish Audio failed:', error);
          player.stop();
          finishSpeech();
        }),
        capri.onProactive(({ turnId, text, showBubble }) => {
          if (localRunRef.current || busyRef.current) return;
          proactiveTurnIdRef.current = turnId;
          if (showBubble !== false) {
            setProactiveSpeech(text);
            if (proactiveSpeechTimerRef.current) clearTimeout(proactiveSpeechTimerRef.current);
            const displayMs = Math.min(10_000, Math.max(5_500, text.length * 75));
            proactiveSpeechTimerRef.current = setTimeout(() => {
              setProactiveSpeech(null);
              proactiveSpeechTimerRef.current = null;
            }, displayMs);
          } else {
            if (proactiveSpeechTimerRef.current) {
              clearTimeout(proactiveSpeechTimerRef.current);
              proactiveSpeechTimerRef.current = null;
            }
            setProactiveSpeech(null);
          }

          updateState('respond', false);
          if (proactiveStateTimerRef.current) clearTimeout(proactiveStateTimerRef.current);
          proactiveStateTimerRef.current = setTimeout(() => {
            proactiveStateTimerRef.current = null;
            if (
              !localRunRef.current &&
              !speechRef.current.pending &&
              stateRef.current === 'respond'
            ) {
              updateState('idle', false);
            }
          }, 2600);
        }),
        capri.onTextDelta(({ turnId, text }) => {
          if (
            !localRunRef.current ||
            typeof text !== 'string' ||
            turnId < speechRef.current.latestTurnId
          ) {
            return;
          }
          if (speechRef.current.turnId !== null && turnId < speechRef.current.turnId) return;
          speechRef.current.latestTurnId = turnId;
          speechRef.current.turnId = turnId;
          revealRef.current.text = text;
          if (stateRef.current === 'think' && text.trim()) updateState('eureka');
          wakeRevealRef.current?.();
        }),
        capri.onConfirmRequest(request => {
          setConfirmations(prev =>
            prev.some(item => item.id === request.id) ? prev : [...prev, request]
          );
        }),
        capri.onConfirmResolved(({ id }) => {
          setConfirmations(prev => prev.filter(item => item.id !== id));
        }),
        capri.onScreenCapture(({ label }) => {
          setScreenNotice(`Screen captured (${label})`);
          if (screenNoticeTimerRef.current) clearTimeout(screenNoticeTimerRef.current);
          screenNoticeTimerRef.current = setTimeout(() => {
            setScreenNotice(null);
            screenNoticeTimerRef.current = null;
          }, 2800);
        })
      );
    }

    if (winApi) {
      cleanups.push(
        winApi.onSettingsOpen(() => {
          setBooted(true);
          setHistoryOpen(false);
          setSettingsOpen(true);
          void refreshSettings();
        }),
        winApi.onSettingsClose(() => setSettingsOpen(false)),
        winApi.onToolUsage(toolUsage => {
          setToolActivities(prev => {
            const now = performance.now();
            const existing = prev.find(item => item.id === toolUsage.id);
            if (toolUsage.active) {
              if (existing) return prev;
              const next: ToolActivityItem = {
                id: toolUsage.id,
                label: toolUsage.label,
                status: 'running',
                startedAt: now,
                ...(toolUsage.toolName ? { toolName: toolUsage.toolName } : {}),
              };
              return [...prev, next];
            }
            if (!existing) return prev;
            return prev.map(item =>
              item.id === toolUsage.id
                ? {
                    ...item,
                    status: toolUsage.ok === false ? 'error' : 'done',
                    durationMs: Math.max(1, now - item.startedAt),
                  }
                : item
            );
          });
        }),
        winApi.onState(nextState => {
          if (localRunRef.current) return;
          updateState(nextState, false);
          setBusy(nextState !== 'idle');
          if (nextState === 'idle') setToolActivities([]);
        }),
        winApi.onSync(items => {
          if (localRunRef.current) return;
          setTranscript(items);
        }),
        winApi.onSpeechEnabled(enabled => {
          setSpeechEnabled(enabled);
          if (!enabled) {
            player.stop();
            stopVoiceMeter();
            if (speechRef.current.pending) finishSpeech();
          }
        }),
        winApi.onUiSoundsEnabled(enabled => {
          setUiSoundsEnabled(enabled);
        }),
        winApi.onChatVisibility(open => {
          if (open) {
            if (proactiveSpeechTimerRef.current) {
              clearTimeout(proactiveSpeechTimerRef.current);
              proactiveSpeechTimerRef.current = null;
            }
            setProactiveSpeech(null);
          }
        }),
        winApi.onFocus(() => setFocusTrigger(t => t + 1)),
        winApi.onOverdrive(() => {
          if (INITIAL_VIEW !== 'full') {
            applyOverdrive(false);
          }
        })
      );
    }

    if (INITIAL_VIEW === 'chat' || INITIAL_VIEW === 'full') {
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && busyRef.current && !historyOpenRef.current) {
          event.preventDefault();
          handleCancel();
        }
      };
      document.addEventListener('keydown', onKeyDown);
      cleanups.push(() => document.removeEventListener('keydown', onKeyDown));
    }

    return () => {
      for (const cleanup of cleanups) cleanup();
      if (proactiveSpeechTimerRef.current) clearTimeout(proactiveSpeechTimerRef.current);
      if (proactiveStateTimerRef.current) clearTimeout(proactiveStateTimerRef.current);
      if (screenNoticeTimerRef.current) clearTimeout(screenNoticeTimerRef.current);
    };
  }, [applyOverdrive, finishSpeech, handleCancel, refreshSettings, updateState]);

  const runReveal = useCallback((): Promise<void> => {
    const player = playerRef.current!;

    return new Promise(resolve => {
      let last = performance.now();
      let frameTimer: ReturnType<typeof setTimeout> | null = null;
      let settled = false;

      const cleanup = () => {
        settled = true;
        wakeRevealRef.current = null;
        if (frameTimer !== null) clearTimeout(frameTimer);
        clearTimeout(timeoutTimer);
      };

      const timeoutTimer = setTimeout(() => {
        if (settled) return;
        player.stop();
        finishSpeech();
      }, REVEAL_CONFIG.SPEECH_TIMEOUT_MS);

      const tick = () => {
        if (settled) return;
        frameTimer = null;

        const rev = revealRef.current;
        if (rev.aborted) {
          cleanup();
          resolve();
          return;
        }

        const now = performance.now();
        const dt = now - last;
        last = now;

        const length = rev.text.length;
        let target = rev.shown;

        if (rev.noAudio) {
          target += Math.max(1, Math.round(dt / REVEAL_CONFIG.TYPE_MS));
        } else if (player.startTime !== null) {
          const elapsed = player.elapsed();
          const total = player.ended ? player.duration() : 0;
          target =
            total > 0
              ? Math.round(length * Math.min(1, elapsed / total))
              : Math.round(elapsed * REVEAL_CONFIG.SPEECH_CHARS_PER_SEC);
        }

        const nextCount = Math.min(length, Math.max(rev.shown, target));
        if (nextCount > rev.shown) {
          if (rev.shown === 0) updateState('respond');
          rev.shown = nextCount;
          setStreamingText(rev.text.slice(0, nextCount));
        }

        if (rev.complete && rev.shown >= length && !speechRef.current.pending) {
          cleanup();
          resolve();
          return;
        }

        const needsTimer =
          (rev.noAudio && rev.shown < length) || (!rev.noAudio && player.startTime !== null);

        if (needsTimer) {
          frameTimer = setTimeout(tick, 16);
        }
      };

      wakeRevealRef.current = () => {
        if (settled) return;
        if (frameTimer !== null) {
          clearTimeout(frameTimer);
          frameTimer = null;
        }
        last = performance.now();
        tick();
      };

      tick();
    });
  }, [finishSpeech, updateState]);

  const handleSend = useCallback(
    async (rawQuery: string, sendOptions?: { attachScreen?: boolean }) => {
      const query = rawQuery.trim();
      if (!query || busyRef.current) return;

      const runId = ++activeRunIdRef.current;
      const player = playerRef.current!;
      localRunRef.current = true;
      setBusy(true);
      setToolActivities([]);
      setTranscript(prev => [...prev, { who: 'you', text: query }]);

      revealRef.current = {
        text: '',
        shown: 0,
        complete: false,
        noAudio: !speechEnabledRef.current,
        aborted: false,
      };
      speechRef.current.pending = false;
      speechRef.current.turnId = null;

      player.stop();
      setStreamingText(null);
      const revealed = runReveal();
      let responseText = '';
      let cancelled = false;
      updateState('think');

      try {
        const result = window.capri
          ? await window.capri.ask(query, {
              speak: true,
              ...(sendOptions?.attachScreen ? { attachScreen: true } : {}),
            })
          : { text: `Demo mode. You asked: "${query}".`, turnId: 0 };
        responseText = result.text ?? '';
        cancelled = result.cancelled === true;
      } catch (error) {
        console.error('Assistant request failed in the chat window:', error);
        responseText = 'Huh, something went sideways on my end. Come on, try that again!';
        revealRef.current.noAudio = true;
      }

      if (activeRunIdRef.current !== runId || cancelled) {
        return;
      }

      if (!speechRef.current.pending && revealRef.current.shown === 0) {
        updateState('eureka');
        await sleep(REVEAL_CONFIG.EUREKA_MS);
        if (activeRunIdRef.current !== runId) return;
      }

      revealRef.current.text = responseText;
      if (!speechRef.current.pending) revealRef.current.noAudio = true;
      revealRef.current.complete = true;
      wakeRevealRef.current?.();

      await revealed;
      if (activeRunIdRef.current !== runId) return;

      setStreamingText(null);
      setToolActivities([]);
      setTranscript(prev => [...prev, { who: 'capri', text: responseText }]);
      updateState('idle');
      pulseMood('playful', 180_000);
      localRunRef.current = false;
      setBusy(false);
    },
    [pulseMood, runReveal, updateState]
  );

  const handleToggleSpeech = useCallback(async () => {
    const api = window.capriSettings;
    if (!api) return;
    const wasResponding = stateRef.current === 'respond' || speechRef.current.pending;
    const next = !speechEnabledRef.current;
    const result = await api.setSpeechEnabled(next);
    setSpeechEnabled(result.speechEnabled);
    if (!result.speechEnabled) {
      playerRef.current?.stop();
      stopVoiceMeter();
      if (speechRef.current.pending) finishSpeech();
      triggerReaction(pickLine(wasResponding ? MUTE_MID_LINES : MUTE_IDLE_LINES), {
        sprite: wasResponding ? 'drag' : 'respond',
        silent: true,
      });
    } else {
      triggerReaction(pickLine(UNMUTE_LINES), {
        tone: 'warm',
        sprite: 'eureka',
      });
    }
  }, [finishSpeech, stopVoiceMeter, triggerReaction]);

  const handleNewChat = useCallback(async () => {
    if (busy || stateRef.current !== 'idle') return;
    const hadMessages = transcriptLenRef.current > 0;
    playerRef.current?.stop();
    stopVoiceMeter();
    setToolActivities([]);
    setConfirmations([]);
    setStreamingText(null);
    await window.capri?.newChat();
    setTranscript([]);
    setHistoryOpen(false);
    setFocusTrigger(t => t + 1);
    if (hadMessages) {
      triggerReaction(pickLine(NEW_CHAT_LINES), { sprite: 'eureka' });
    }
  }, [busy, stopVoiceMeter, triggerReaction]);

  const handleComposerDragOver = useCallback(() => {
    const now = Date.now();
    if (now - lastFileHoverAtRef.current < 8000) return;
    lastFileHoverAtRef.current = now;
    triggerReaction(pickLine(FILE_HOVER_LINES), { sprite: 'eureka' });
  }, [triggerReaction]);

  const handleLongDraft = useCallback(() => {
    const now = Date.now();
    if (now - lastLongDraftAtRef.current < 25_000) return;
    lastLongDraftAtRef.current = now;
    triggerReaction(pickLine(LONG_DRAFT_LINES), { sprite: 'eureka', silent: true });
  }, [triggerReaction]);

  const handleQuickSaveApiKey = useCallback(
    async (apiKey: string) => {
      const api = window.capriSettings;
      if (!api) return;
      await api.setGroqApiKey(apiKey);
      await refreshSettings();
    },
    [refreshSettings]
  );

  const handleQuickSaveInviteCode = useCallback(
    async (inviteCode: string, proxyUrl?: string) => {
      const api = window.capriSettings;
      if (!api) return;
      const result = await api.setProxyAccess({
        inviteCode,
        ...(proxyUrl !== undefined ? { proxyUrl } : {}),
      });
      if (result.quota && !result.quota.valid) {
        // Clear invalid code so the user can retry cleanly
        await api.setProxyAccess({ inviteCode: '' });
        const errMsg =
          result.quota.error && result.quota.error.length > 0
            ? result.quota.error
            : 'That invite code is not valid.';
        throw new Error(errMsg);
      }
      await refreshSettings();
    },
    [refreshSettings]
  );

  const handleLoaderComplete = useCallback(() => {
    setBooted(true);
    setFocusTrigger(t => t + 1);
  }, []);

  return (
    <>
      {!booted && (
        <Loader
          view={INITIAL_VIEW}
          requireStart={settings?.requireStart === true}
          onComplete={handleLoaderComplete}
        />
      )}

      {!settingsOpen ? (
        <main id="app" class="app">
          <Portrait
            view={INITIAL_VIEW}
            state={capriState}
            speechEnabled={speechEnabled}
            uiSoundsEnabled={uiSoundsEnabled}
            reaction={portraitReaction}
            proactiveSpeech={proactiveSpeech}
            onMoodPulse={pulseMood}
            onProactiveBubbleClick={() => {
              setProactiveSpeech(null);
              window.capriWindow?.toggleChat();
            }}
            onToggleSpeech={handleToggleSpeech}
          />
          <ChatPanel
            view={INITIAL_VIEW}
            state={capriState}
            busy={busy}
            transcript={transcript}
            streamingText={streamingText}
            toolActivities={toolActivities}
            confirmations={confirmations}
            screenNotice={screenNotice}
            hasBrainAccess={settings ? settings.hasBrainAccess : true}
            defaultProxyUrl={settings?.effectiveProxyUrl ?? settings?.defaultProxyUrl ?? ''}
            historyOpen={historyOpen}
            onHistoryOpenChange={setHistoryOpen}
            onSend={handleSend}
            onCancel={handleCancel}
            onRespondConfirmation={handleRespondConfirmation}
            onNewChat={handleNewChat}
            onComposerDragOver={handleComposerDragOver}
            onLongDraft={handleLongDraft}
            onSessionOpened={entries => {
              playerRef.current?.stop();
              setToolActivities([]);
              setConfirmations([]);
              setStreamingText(null);
              setTranscript(entries);
            }}
            onActiveCleared={() => {
              playerRef.current?.stop();
              setToolActivities([]);
              setConfirmations([]);
              setStreamingText(null);
              setTranscript([]);
            }}
            onQuickSaveApiKey={handleQuickSaveApiKey}
            onQuickSaveInviteCode={handleQuickSaveInviteCode}
            onOpenSettings={() => {
              setHistoryOpen(false);
              if (INITIAL_VIEW === 'chat' && window.capriWindow) {
                window.capriWindow.openSettings();
              } else {
                setSettingsOpen(true);
              }
            }}
            onDockClick={() => {
              if (INITIAL_VIEW === 'full') window.capriWindow?.showPortrait();
              else window.capriWindow?.showFull();
            }}
            onBusyOverride={setBusy}
            focusTrigger={focusTrigger}
          />
        </main>
      ) : (
        <SettingsPage
          settings={settings}
          onSettingsUpdated={setSettings}
          onRefreshSettings={refreshSettings}
          onClose={() => {
            setSettingsOpen(false);
            window.capriWindow?.closeSettings();
          }}
        />
      )}
    </>
  );
}
