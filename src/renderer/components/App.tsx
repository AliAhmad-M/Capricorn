import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import type { CapriState, RendererSettings, ToolUsage, TranscriptEntry } from '../../shared/types';
import { CapriStreamPlayer } from '../audio/streamPlayer';
import { ChatPanel } from './ChatPanel';
import { Loader } from './Loader';
import { Portrait } from './Portrait';
import { SettingsPage } from './SettingsPage';

const REVEAL_CONFIG = {
  EUREKA_MS: 900,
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
  const [activeTools, setActiveTools] = useState<ToolUsage[]>([]);
  const [focusTrigger, setFocusTrigger] = useState(0);

  const playerRef = useRef<CapriStreamPlayer | null>(null);
  playerRef.current ??= new CapriStreamPlayer();

  const localRunRef = useRef(false);
  const stateRef = useRef<CapriState>('idle');
  const speechEnabledRef = useRef(true);
  const historyOpenRef = useRef(false);
  stateRef.current = capriState;
  speechEnabledRef.current = speechEnabled;
  historyOpenRef.current = historyOpen;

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
  });

  const wakeRevealRef = useRef<(() => void) | null>(null);

  const updateState = useCallback((next: CapriState, broadcast = true) => {
    setCapriState(next);
    stateRef.current = next;
    document.body.dataset['state'] = next;
    if (broadcast) window.capriWindow?.sendState(next);
  }, []);

  // Sync body dataset attributes
  useEffect(() => {
    document.body.dataset['view'] = settingsOpen ? 'settings' : INITIAL_VIEW;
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
      if (loaded.hasGroqApiKey && INITIAL_VIEW === 'full') {
        // Non-blocking background warmup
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
    wakeRevealRef.current?.();
  }, []);

  useEffect(() => {
    const player = playerRef.current!;
    player.onFinished = finishSpeech;
    return () => {
      player.onFinished = null;
      player.stop();
    };
  }, [finishSpeech]);

  // Wire cross-window IPC listeners with clean unmount teardown
  useEffect(() => {
    const capri = window.capri;
    const winApi = window.capriWindow;
    const player = playerRef.current!;
    const cleanups: Array<() => void> = [];

    if (capri) {
      cleanups.push(
        capri.onAudioStart(({ turnId, sampleRate }) => {
          if (!localRunRef.current || turnId < speechRef.current.latestTurnId) return;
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
        })
      );
    }

    if (winApi) {
      cleanups.push(
        winApi.onSettingsOpen(() => {
          setBooted(true);
          setHistoryOpen(false);
          setSettingsOpen(true);
        }),
        winApi.onSettingsClose(() => setSettingsOpen(false)),
        winApi.onToolUsage(toolUsage => {
          setActiveTools(prev => {
            const filtered = prev.filter(item => item.id !== toolUsage.id);
            return toolUsage.active ? [...filtered, toolUsage] : filtered;
          });
        }),
        winApi.onState(nextState => {
          if (localRunRef.current) return;
          updateState(nextState, false);
          setBusy(nextState !== 'idle');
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
        winApi.onFocus(() => setFocusTrigger(t => t + 1))
      );
    }

    if (INITIAL_VIEW === 'chat') {
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !historyOpenRef.current) {
          winApi?.closeChat();
        }
      };
      document.addEventListener('keydown', onKeyDown);
      cleanups.push(() => document.removeEventListener('keydown', onKeyDown));
    }

    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [finishSpeech, updateState]);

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

        const now = performance.now();
        const dt = now - last;
        last = now;

        const rev = revealRef.current;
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
      if (!query || busy) return;

      const player = playerRef.current!;
      localRunRef.current = true;
      setBusy(true);
      setTranscript(prev => [...prev, { who: 'you', text: query }]);

      revealRef.current = {
        text: '',
        shown: 0,
        complete: false,
        noAudio: !speechEnabledRef.current,
      };
      speechRef.current.pending = false;
      speechRef.current.turnId = null;

      player.stop();
      setStreamingText(null);
      const revealed = runReveal();
      let responseText = '';
      updateState('think');

      try {
        const result = window.capri
          ? await window.capri.ask(query, { speak: true })
          : { text: `Demo mode. You asked: "${query}".`, turnId: 0 };
        responseText = result.text ?? '';
      } catch (error) {
        console.error('Assistant request failed in the chat window:', error);
        responseText = 'Ugh, something went sideways on my end. Give it another shot, choom.';
        revealRef.current.noAudio = true;
      }

      if (!speechRef.current.pending && revealRef.current.shown === 0) {
        updateState('eureka');
        await sleep(REVEAL_CONFIG.EUREKA_MS);
      }

      revealRef.current.text = responseText;
      if (!speechRef.current.pending) revealRef.current.noAudio = true;
      revealRef.current.complete = true;
      wakeRevealRef.current?.();

      await revealed;

      setStreamingText(null);
      setTranscript(prev => [...prev, { who: 'capri', text: responseText }]);
      updateState('idle');
      localRunRef.current = false;
      setBusy(false);
    },
    [busy, runReveal, updateState]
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
    setActiveTools([]);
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

  const handleLoaderComplete = useCallback(() => {
    setBooted(true);
    setFocusTrigger(t => t + 1);
    if (settings?.startInMini && INITIAL_VIEW === 'full') {
      window.capriWindow?.showPortrait();
    }
  }, [settings?.startInMini]);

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
            onToggleSpeech={handleToggleSpeech}
          />
          <ChatPanel
            view={INITIAL_VIEW}
            state={capriState}
            busy={busy}
            transcript={transcript}
            streamingText={streamingText}
            activeTools={activeTools}
            hasGroqApiKey={settings ? settings.hasGroqApiKey : true}
            historyOpen={historyOpen}
            onHistoryOpenChange={setHistoryOpen}
            onSend={handleSend}
            onNewChat={handleNewChat}
            onSessionOpened={entries => {
              playerRef.current?.stop();
              setActiveTools([]);
              setStreamingText(null);
              setTranscript(entries);
            }}
            onActiveCleared={() => {
              playerRef.current?.stop();
              setActiveTools([]);
              setStreamingText(null);
              setTranscript([]);
            }}
            onQuickSaveApiKey={handleQuickSaveApiKey}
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
