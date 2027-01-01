import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import type {
  CapriState,
  ConfirmationDecision,
  ConfirmationRequest,
  RendererSettings,
  TranscriptEntry,
} from '../../shared/types';
import { CapriStreamPlayer } from '../audio/streamPlayer';
import { ChatPanel } from './ChatPanel';
import { Loader } from './Loader';
import { Portrait } from './Portrait';
import { QuickAsk } from './QuickAsk';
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

export function App() {
  const [booted, setBooted] = useState(INITIAL_VIEW !== 'full');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [capriState, setCapriState] = useState<CapriState>('idle');
  const [busy, setBusy] = useState(false);
  const [speechEnabled, setSpeechEnabled] = useState(true);
  const [settings, setSettings] = useState<RendererSettings | null>(null);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [streamingText, setStreamingText] = useState<string | null>(null);
  const [toolActivities, setToolActivities] = useState<ToolActivityItem[]>([]);
  const [confirmations, setConfirmations] = useState<ConfirmationRequest[]>([]);
  const [proactiveSpeech, setProactiveSpeech] = useState<string | null>(null);
  const [focusTrigger, setFocusTrigger] = useState(0);

  const playerRef = useRef<CapriStreamPlayer | null>(null);
  playerRef.current ??= new CapriStreamPlayer();

  const localRunRef = useRef(false);
  const activeRunIdRef = useRef(0);
  const proactiveTurnIdRef = useRef<number | null>(null);
  const proactiveSpeechTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const proactiveStateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stateRef = useRef<CapriState>('idle');
  const speechEnabledRef = useRef(true);
  const historyOpenRef = useRef(false);
  const busyRef = useRef(false);
  stateRef.current = capriState;
  speechEnabledRef.current = speechEnabled;
  historyOpenRef.current = historyOpen;
  busyRef.current = busy;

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

  useEffect(() => {
    document.body.dataset['state'] = capriState;
  }, [capriState]);

  const refreshSettings = useCallback(async () => {
    const api = window.capriSettings;
    if (!api) return;
    try {
      const loaded = await api.get();
      setSettings(loaded);
      setSpeechEnabled(loaded.speechEnabled !== false);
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
    if (!localRunRef.current && proactiveTurnIdRef.current !== null) {
      proactiveTurnIdRef.current = null;
      if (stateRef.current === 'respond') {
        updateState('idle', false);
      }
    }
    wakeRevealRef.current?.();
  }, [updateState]);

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
            if (speechRef.current.pending) finishSpeech();
          }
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
        winApi.onFocus(() => setFocusTrigger(t => t + 1))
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
    };
  }, [finishSpeech, handleCancel, refreshSettings, updateState]);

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
    async (rawQuery: string) => {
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
          ? await window.capri.ask(query, { speak: true })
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
      localRunRef.current = false;
      setBusy(false);
    },
    [runReveal, updateState]
  );

  const handleToggleSpeech = useCallback(async () => {
    const api = window.capriSettings;
    if (!api) return;
    const next = !speechEnabledRef.current;
    const result = await api.setSpeechEnabled(next);
    setSpeechEnabled(result.speechEnabled);
    if (!result.speechEnabled) {
      playerRef.current?.stop();
      if (speechRef.current.pending) finishSpeech();
    }
  }, [finishSpeech]);

  const handleNewChat = useCallback(async () => {
    if (busy || stateRef.current !== 'idle') return;
    playerRef.current?.stop();
    setToolActivities([]);
    setConfirmations([]);
    setStreamingText(null);
    await window.capri?.newChat();
    setTranscript([]);
    setHistoryOpen(false);
    setFocusTrigger(t => t + 1);
  }, [busy]);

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

  if (INITIAL_VIEW === 'quick-ask') {
    return (
      <QuickAsk
        state={capriState}
        busy={busy}
        speechEnabled={speechEnabled}
        transcript={transcript}
        streamingText={streamingText}
        toolActivities={toolActivities}
        confirmations={confirmations}
        focusTrigger={focusTrigger}
        onToggleSpeech={handleToggleSpeech}
        onSend={handleSend}
        onCancel={handleCancel}
        onRespondConfirmation={handleRespondConfirmation}
        onBusyOverride={setBusy}
      />
    );
  }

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
            proactiveSpeech={proactiveSpeech}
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
            hasBrainAccess={settings ? settings.hasBrainAccess : true}
            defaultProxyUrl={settings?.effectiveProxyUrl ?? settings?.defaultProxyUrl ?? ''}
            historyOpen={historyOpen}
            onHistoryOpenChange={setHistoryOpen}
            onSend={handleSend}
            onCancel={handleCancel}
            onRespondConfirmation={handleRespondConfirmation}
            onNewChat={handleNewChat}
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
