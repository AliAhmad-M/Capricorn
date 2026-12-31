import { useEffect, useRef, useState } from 'preact/hooks';

import type { CapriState, ToolUsage, TranscriptEntry } from '../../shared/types';
import { VoiceRecorderController } from '../audio/voiceRecorder';
import { HistoryDrawer } from './HistoryDrawer';

interface ChatPanelProps {
  view: string;
  state: CapriState;
  busy: boolean;
  transcript: TranscriptEntry[];
  streamingText: string | null;
  activeTools: ToolUsage[];
  hasGroqApiKey: boolean;
  historyOpen: boolean;
  onHistoryOpenChange: (open: boolean) => void;
  onSend: (query: string) => Promise<void>;
  onNewChat: () => Promise<void>;
  onSessionOpened: (entries: TranscriptEntry[]) => void;
  onActiveCleared: () => void;
  onQuickSaveApiKey: (apiKey: string) => Promise<void>;
  onOpenSettings: () => void;
  onDockClick: () => void;
  onBusyOverride: (busy: boolean) => void;
  focusTrigger: number;
}

export function ChatPanel({
  view,
  state,
  busy,
  transcript,
  streamingText,
  activeTools,
  hasGroqApiKey,
  historyOpen,
  onHistoryOpenChange,
  onSend,
  onNewChat,
  onSessionOpened,
  onActiveCleared,
  onQuickSaveApiKey,
  onOpenSettings,
  onDockClick,
  onBusyOverride,
  focusTrigger,
}: ChatPanelProps) {
  const [inputValue, setInputValue] = useState('');
  const [placeholder, setPlaceholder] = useState('Type a request');
  const [recording, setRecording] = useState(false);
  const [onboardingKey, setOnboardingKey] = useState('');
  const [onboardingError, setOnboardingError] = useState('');
  const [savingKey, setSavingKey] = useState(false);

  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const meterRef = useRef<HTMLCanvasElement>(null);
  const placeholderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recorderRef = useRef<VoiceRecorderController | null>(null);

  const onSendRef = useRef(onSend);
  const onBusyOverrideRef = useRef(onBusyOverride);
  onSendRef.current = onSend;
  onBusyOverrideRef.current = onBusyOverride;

  const showHint = (message: string, durationMs = 3000) => {
    if (placeholderTimerRef.current) clearTimeout(placeholderTimerRef.current);
    setPlaceholder(message);
    placeholderTimerRef.current = setTimeout(() => {
      setPlaceholder('Type a request');
    }, durationMs);
  };

  useEffect(() => {
    const controller = new VoiceRecorderController({
      getCanvas: () => meterRef.current,
      onActiveChange: active => {
        if (active && inputRef.current && meterRef.current) {
          const rect = inputRef.current.getBoundingClientRect();
          const dpr = window.devicePixelRatio || 1;
          meterRef.current.style.width = `${rect.width}px`;
          meterRef.current.style.height = `${rect.height}px`;
          meterRef.current.width = Math.round(rect.width * dpr);
          meterRef.current.height = Math.round(rect.height * dpr);
        }
        setRecording(active);
      },
      onStatusHint: showHint,
      onRecorded: async blob => {
        const api = window.capri;
        if (!api?.transcribe) return;

        onBusyOverrideRef.current(true);
        setPlaceholder('Transcribing...');
        try {
          const result = await api.transcribe({
            audio: await blob.arrayBuffer(),
            mimeType: blob.type,
          });
          if (result.error) {
            showHint(result.error, 4000);
            onBusyOverrideRef.current(false);
            return;
          }
          const text = result.text.trim();
          setPlaceholder('Type a request');
          onBusyOverrideRef.current(false);
          if (text) {
            await onSendRef.current(text);
          } else {
            showHint('No speech detected', 2500);
          }
        } catch (error) {
          console.error('Voice transcription failed:', error);
          showHint('Transcription failed. Give it another shot, choom.', 4000);
          onBusyOverrideRef.current(false);
        }
      },
    });
    recorderRef.current = controller;

    return () => {
      controller.dispose();
      if (placeholderTimerRef.current) clearTimeout(placeholderTimerRef.current);
    };
  }, []);

  // Auto-scroll chat log when messages, streaming text, or tool usage change
  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [transcript, streamingText, activeTools]);

  // Focus input when requested or when turn finishes
  useEffect(() => {
    if (!busy && !historyOpen) {
      inputRef.current?.focus();
    }
  }, [busy, historyOpen, focusTrigger]);

  const handleSubmit = (event: Event) => {
    event.preventDefault();
    const query = inputValue.trim();
    if (!query || busy) return;
    setInputValue('');
    void onSend(query);
  };

  const handleMicClick = () => {
    if (busy) return;
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (recorder.isActive()) recorder.stop();
    else void recorder.start();
  };

  const handleOnboardingSubmit = async (event: Event) => {
    event.preventDefault();
    const trimmed = onboardingKey.trim();
    if (!trimmed) {
      setOnboardingError('Paste your Groq API key to get started.');
      return;
    }

    setSavingKey(true);
    setOnboardingError('');
    try {
      await onQuickSaveApiKey(trimmed);
      setOnboardingKey('');
    } catch (error) {
      setOnboardingError((error as Error).message || 'Could not save API key.');
    } finally {
      setSavingKey(false);
    }
  };

  const locked = state !== 'idle';

  return (
    <section class="main">
      <div class="frame quiet panel-frame">
        <div class="frame-inner panel">
          <div class="panel-bar">
            <span class="panel-title">CAPRICORN</span>
            <div class="panel-actions">
              <button
                id="new-chat"
                class="small-button panel-action-button"
                type="button"
                aria-label="New chat"
                title="Start a new chat"
                disabled={busy || locked}
                onClick={() => void onNewChat()}
              >
                <svg class="panel-action-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                <span class="panel-action-label">New chat</span>
              </button>
              <button
                id="history-toggle"
                class={`small-button panel-action-button${historyOpen ? ' active' : ''}`}
                type="button"
                aria-expanded={historyOpen}
                aria-controls="history-panel"
                aria-label="Chat history"
                title="Chat history"
                disabled={busy || locked}
                onClick={() => onHistoryOpenChange(!historyOpen)}
              >
                <svg class="panel-action-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                  <path d="M3 3v5h5" />
                  <path d="M12 7v5l3 2" />
                </svg>
                <span class="panel-action-label">History</span>
              </button>
              <button
                id="dock"
                class="small-button"
                type="button"
                disabled={locked}
                onClick={onDockClick}
              >
                {view === 'full' ? 'Mini view' : 'Full view'}
              </button>
              <button
                id="settings"
                class="small-button settings-button"
                type="button"
                aria-label="Settings"
                title="Settings"
                disabled={locked}
                onClick={onOpenSettings}
              >
                <svg class="settings-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33h-.08a1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51h-.08a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82v-.08a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1v-.08a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              </button>
            </div>
          </div>

          <HistoryDrawer
            open={historyOpen}
            busy={busy}
            onClose={() => onHistoryOpenChange(false)}
            onSessionOpened={onSessionOpened}
            onActiveCleared={onActiveCleared}
          />

          <div id="log" class="log" aria-live="polite" hidden={historyOpen} ref={logRef}>
            {transcript.length === 0 && streamingText === null && activeTools.length === 0 ? (
              !hasGroqApiKey ? (
                <div class="onboarding-card">
                  <h2 class="onboarding-title">Connect Capri&apos;s Brain</h2>
                  <p class="onboarding-copy">
                    Add your Groq API key to start chatting with Capri. Keys are stored encrypted on
                    your PC via Windows DPAPI.
                  </p>
                  <form class="onboarding-form" onSubmit={e => void handleOnboardingSubmit(e)}>
                    <input
                      class="onboarding-input"
                      type="password"
                      autocomplete="off"
                      placeholder="gsk_..."
                      value={onboardingKey}
                      disabled={savingKey}
                      onInput={e => {
                        setOnboardingKey((e.target as HTMLInputElement).value);
                        setOnboardingError('');
                      }}
                    />
                    <button class="small-button" type="submit" disabled={savingKey}>
                      {savingKey ? 'Saving...' : 'Save key'}
                    </button>
                  </form>
                  {onboardingError && <p class="onboarding-error">{onboardingError}</p>}
                  <div class="onboarding-actions">
                    <span class="settings-optional">
                      Optional: configure Fish Audio voice &amp; apps in Settings.
                    </span>
                    <button class="small-button" type="button" onClick={onOpenSettings}>
                      Open Settings
                    </button>
                  </div>
                </div>
              ) : (
                <p id="empty" class="empty">
                  Talk to Capri.
                </p>
              )
            ) : (
              <>
                {transcript.map((entry, idx) => (
                  <div key={idx} class={`msg ${entry.who}`}>
                    {entry.text}
                  </div>
                ))}
                {activeTools.map(tool => (
                  <div key={tool.id} class="msg tool-usage">
                    - {tool.label}
                  </div>
                ))}
                {streamingText !== null && <div class="msg capri typing">{streamingText}</div>}
              </>
            )}
          </div>

          <form
            id="form"
            class="composer"
            autocomplete="off"
            hidden={historyOpen}
            onSubmit={handleSubmit}
          >
            <input
              ref={inputRef}
              id="input"
              type="text"
              placeholder={placeholder}
              aria-label="Request"
              value={inputValue}
              disabled={busy}
              hidden={recording}
              onInput={e => setInputValue((e.target as HTMLInputElement).value)}
            />
            <canvas
              ref={meterRef}
              id="voice-meter"
              class="voice-meter"
              hidden={!recording}
              aria-hidden="true"
            />
            <button
              class="send"
              type="submit"
              aria-label="Send request"
              title="Send"
              disabled={busy}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="M2 21 23 12 2 3v7l15 2-15 2z" />
              </svg>
            </button>
            <button
              class={`composer-mic${recording ? ' recording' : ''}`}
              type="button"
              aria-label={recording ? 'Stop recording and send' : 'Start voice recording'}
              aria-pressed={recording}
              title={recording ? 'Stop recording and send' : 'Start voice recording'}
              disabled={busy}
              onClick={handleMicClick}
              onContextMenu={e => e.preventDefault()}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <rect x="9" y="3" width="6" height="12" rx="3" />
                <path d="M5 11a7 7 0 0 0 14 0M12 18v3m-4 0h8" />
              </svg>
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
