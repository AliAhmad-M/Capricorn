import { useEffect, useRef, useState } from 'preact/hooks';

import type {
  CapriState,
  ConfirmationDecision,
  ConfirmationRequest,
  TranscriptEntry,
} from '../../shared/types';
import { VoiceRecorderController } from '../audio/voiceRecorder';
import { ConfirmationCard } from './ConfirmationCard';
import { HistoryDrawer } from './HistoryDrawer';
import { MarkdownMessage } from './MarkdownMessage';
import { ToolActivityList, type ToolActivityItem } from './ToolActivityList';

interface ChatPanelProps {
  view: string;
  state: CapriState;
  busy: boolean;
  transcript: TranscriptEntry[];
  streamingText: string | null;
  toolActivities: ToolActivityItem[];
  confirmations: ConfirmationRequest[];
  screenNotice?: string | null;
  hasBrainAccess: boolean;
  defaultProxyUrl: string;
  historyOpen: boolean;
  onHistoryOpenChange: (open: boolean) => void;
  onSend: (query: string, options?: { attachScreen?: boolean }) => Promise<void>;
  onCancel: () => void;
  onRespondConfirmation: (id: string, decision: ConfirmationDecision) => void;
  onNewChat: () => Promise<void>;
  onComposerDragOver?: () => void;
  onLongDraft?: () => void;
  onSessionOpened: (entries: TranscriptEntry[]) => void;
  onActiveCleared: () => void;
  onQuickSaveApiKey: (apiKey: string) => Promise<void>;
  onQuickSaveInviteCode: (inviteCode: string, proxyUrl?: string) => Promise<void>;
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
  toolActivities,
  confirmations,
  screenNotice = null,
  hasBrainAccess,
  defaultProxyUrl,
  historyOpen,
  onHistoryOpenChange,
  onSend,
  onCancel,
  onRespondConfirmation,
  onNewChat,
  onComposerDragOver,
  onLongDraft,
  onSessionOpened,
  onActiveCleared,
  onQuickSaveApiKey,
  onQuickSaveInviteCode,
  onOpenSettings,
  onDockClick,
  onBusyOverride,
  focusTrigger,
}: ChatPanelProps) {
  const [inputValue, setInputValue] = useState('');
  const [placeholder, setPlaceholder] = useState('Type a request');
  const [recording, setRecording] = useState(false);
  const [onboardingMode, setOnboardingMode] = useState<'invite' | 'apikey'>(
    defaultProxyUrl ? 'invite' : 'apikey'
  );
  const [onboardingKey, setOnboardingKey] = useState('');
  const [onboardingInvite, setOnboardingInvite] = useState('');
  const [onboardingProxyUrl, setOnboardingProxyUrl] = useState(defaultProxyUrl);
  const [onboardingError, setOnboardingError] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [attachScreen, setAttachScreen] = useState(false);

  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const meterRef = useRef<HTMLCanvasElement>(null);
  const placeholderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recorderRef = useRef<VoiceRecorderController | null>(null);
  const promptHistoryRef = useRef<string[]>([]);
  const historyCursorRef = useRef(-1);
  const longDraftFiredRef = useRef(false);

  const onSendRef = useRef(onSend);
  const onBusyOverrideRef = useRef(onBusyOverride);
  onSendRef.current = onSend;
  onBusyOverrideRef.current = onBusyOverride;

  const defaultPlaceholder = 'Type a request';

  const showHint = (message: string, durationMs = 3000) => {
    if (placeholderTimerRef.current) clearTimeout(placeholderTimerRef.current);
    setPlaceholder(message);
    placeholderTimerRef.current = setTimeout(() => {
      setPlaceholder(defaultPlaceholder);
    }, durationMs);
  };

  // Auto-grow multi-line textarea height without showing scrollbars until max height
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const baseHeight = view === 'chat' ? 42 : 44;
    if (!inputValue) {
      el.style.height = `${baseHeight}px`;
      el.style.overflowY = 'hidden';
      return;
    }
    el.style.height = `${baseHeight}px`;
    const nextHeight = Math.min(Math.max(baseHeight, el.scrollHeight), 120);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > 120 ? 'auto' : 'hidden';
  }, [inputValue, view]);

  useEffect(() => {
    const controller = new VoiceRecorderController({
      getCanvas: () => meterRef.current,
      onActiveChange: active => {
        if (active && inputRef.current && meterRef.current) {
          const rect = inputRef.current.getBoundingClientRect();
          const dpr = window.devicePixelRatio || 1;
          meterRef.current.style.width = `${rect.width}px`;
          meterRef.current.style.height = `${Math.max(42, rect.height)}px`;
          meterRef.current.width = Math.round(rect.width * dpr);
          meterRef.current.height = Math.round(Math.max(42, rect.height) * dpr);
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
          setPlaceholder(defaultPlaceholder);
          onBusyOverrideRef.current(false);
          if (text) {
            await onSendRef.current(text);
          } else {
            showHint('No speech detected', 2500);
          }
        } catch (error) {
          console.error('Voice transcription failed:', error);
          showHint('Transcription failed. Try that again!', 4000);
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

  // Auto-scroll chat log when messages, streaming text, tools, or confirmations change
  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [transcript, streamingText, toolActivities, confirmations]);

  // Focus input when requested or when turn finishes
  useEffect(() => {
    if (!busy && !historyOpen) {
      inputRef.current?.focus();
    }
  }, [busy, historyOpen, focusTrigger]);

  const submitQuery = () => {
    if (busy) return;
    const query = inputValue.trim();
    if (!query) return;
    const shouldAttachScreen = attachScreen;
    promptHistoryRef.current = [query, ...promptHistoryRef.current.slice(0, 29)];
    historyCursorRef.current = -1;
    longDraftFiredRef.current = false;
    setInputValue('');
    setAttachScreen(false);
    void onSend(query, shouldAttachScreen ? { attachScreen: true } : undefined);
  };

  const handleSubmit = (event: Event) => {
    event.preventDefault();
    if (busy) return;
    submitQuery();
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submitQuery();
      return;
    }

    if (event.key === 'Escape' && busy) {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
      return;
    }

    const el = inputRef.current;
    if (!el) return;

    if (event.key === 'ArrowUp' && el.selectionStart === 0 && el.selectionEnd === 0) {
      const history = promptHistoryRef.current;
      if (history.length === 0) return;
      const nextCursor = Math.min(history.length - 1, historyCursorRef.current + 1);
      historyCursorRef.current = nextCursor;
      setInputValue(history[nextCursor] ?? '');
      event.preventDefault();
    } else if (event.key === 'ArrowDown' && historyCursorRef.current >= 0) {
      const nextCursor = historyCursorRef.current - 1;
      historyCursorRef.current = nextCursor;
      setInputValue(nextCursor < 0 ? '' : (promptHistoryRef.current[nextCursor] ?? ''));
      event.preventDefault();
    }
  };

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragOver(false);
    if (busy) return;
    const files = event.dataTransfer?.files;
    if (!files || files.length === 0) return;
    const paths: string[] = [];
    for (const rawFile of Array.from(files)) {
      const file = rawFile as File & { path?: string };
      if (file.path) paths.push(`"${file.path}"`);
      else if (file.name) paths.push(file.name);
    }
    if (paths.length > 0) {
      setInputValue(prev => (prev ? `${prev} ${paths.join(' ')}` : paths.join(' ')));
      inputRef.current?.focus();
    }
  };

  const handleMicClick = () => {
    if (busy) return;
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (recorder.isActive()) recorder.stop();
    else void recorder.start();
  };

  useEffect(() => {
    if (defaultProxyUrl) {
      setOnboardingProxyUrl(prev => prev || defaultProxyUrl);
      setOnboardingMode('invite');
    }
  }, [defaultProxyUrl]);

  const handleOnboardingSubmit = async (event: Event) => {
    event.preventDefault();
    if (onboardingMode === 'invite') {
      const code = onboardingInvite.trim();
      const url = (onboardingProxyUrl || defaultProxyUrl).trim();
      if (!url) {
        setOnboardingError('Enter the proxy URL shared with your invite.');
        return;
      }
      if (!code) {
        setOnboardingError('Paste your friend invite code to get started.');
        return;
      }
      setSavingKey(true);
      setOnboardingError('');
      try {
        await onQuickSaveInviteCode(code, url);
        setOnboardingInvite('');
      } catch (error) {
        setOnboardingError((error as Error).message || 'Could not activate invite code.');
      } finally {
        setSavingKey(false);
      }
      return;
    }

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
            {transcript.length === 0 &&
            streamingText === null &&
            toolActivities.length === 0 &&
            confirmations.length === 0 ? (
              !hasBrainAccess ? (
                <div class="onboarding-card">
                  <h2 class="onboarding-title">Connect Capri</h2>
                  <div class="onboarding-tabs" role="tablist" aria-label="Setup method">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={onboardingMode === 'invite'}
                      class={`small-button${onboardingMode === 'invite' ? ' active' : ''}`}
                      onClick={() => {
                        setOnboardingMode('invite');
                        setOnboardingError('');
                      }}
                    >
                      Friend invite code
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={onboardingMode === 'apikey'}
                      class={`small-button${onboardingMode === 'apikey' ? ' active' : ''}`}
                      onClick={() => {
                        setOnboardingMode('apikey');
                        setOnboardingError('');
                      }}
                    >
                      Own Groq API key
                    </button>
                  </div>

                  {onboardingMode === 'invite' ? (
                    <>
                      <p class="onboarding-copy">
                        Enter your friend invite code to start chatting right away—no API keys
                        needed.
                      </p>
                      <form
                        class="onboarding-form onboarding-form--stack"
                        onSubmit={e => void handleOnboardingSubmit(e)}
                      >
                        {!defaultProxyUrl && (
                          <input
                            class="onboarding-input"
                            type="url"
                            autocomplete="off"
                            placeholder="https://capricorn-proxy....workers.dev"
                            value={onboardingProxyUrl}
                            disabled={savingKey}
                            onInput={e => {
                              setOnboardingProxyUrl((e.target as HTMLInputElement).value);
                              setOnboardingError('');
                            }}
                          />
                        )}
                        <div class="onboarding-form">
                          <input
                            class="onboarding-input"
                            type="text"
                            autocomplete="off"
                            spellcheck={false}
                            placeholder="CAPRI-XXXX-XXXX"
                            value={onboardingInvite}
                            disabled={savingKey}
                            onInput={e => {
                              setOnboardingInvite((e.target as HTMLInputElement).value);
                              setOnboardingError('');
                            }}
                          />
                          <button class="small-button" type="submit" disabled={savingKey}>
                            {savingKey ? 'Checking...' : 'Activate'}
                          </button>
                        </div>
                      </form>
                    </>
                  ) : (
                    <>
                      <p class="onboarding-copy">
                        Add your Groq API key to start chatting with Capri. Keys are stored
                        encrypted on your PC via Windows DPAPI.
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
                    </>
                  )}
                  {onboardingError && <p class="onboarding-error">{onboardingError}</p>}
                  <div class="onboarding-actions">
                    <span class="settings-optional">
                      Optional: configure voice &amp; apps in Settings.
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
                    {entry.who === 'capri' ? <MarkdownMessage text={entry.text} /> : entry.text}
                  </div>
                ))}
                <ToolActivityList items={toolActivities} />
                {confirmations.map(req => (
                  <ConfirmationCard key={req.id} request={req} onRespond={onRespondConfirmation} />
                ))}
                {streamingText !== null && (
                  <div class="msg capri">
                    <MarkdownMessage text={streamingText} typing />
                  </div>
                )}
              </>
            )}
          </div>

          {(Boolean(screenNotice) || attachScreen) && !historyOpen && (
            <div class="screen-capture-pill" role="status" aria-live="polite">
              <span class="screen-capture-dot" />
              <span>{screenNotice ?? 'Screen attached'}</span>
              {attachScreen && !screenNotice && (
                <button
                  type="button"
                  class="screen-capture-clear"
                  aria-label="Remove screen attachment"
                  title="Remove"
                  onClick={() => setAttachScreen(false)}
                >
                  &times;
                </button>
              )}
            </div>
          )}

          <form
            id="form"
            class={`composer${dragOver ? ' is-drag-over' : ''}`}
            autocomplete="off"
            hidden={historyOpen}
            onSubmit={handleSubmit}
            onDragOver={e => {
              e.preventDefault();
              if (!dragOver) {
                setDragOver(true);
                onComposerDragOver?.();
              }
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
          >
            <div
              class={`composer-input-wrap${attachScreen ? ' has-screen' : ''}`}
              hidden={recording}
            >
              <textarea
                ref={inputRef}
                id="input"
                class="composer-textarea"
                rows={1}
                placeholder={busy ? 'Press Esc or Stop to cancel...' : placeholder}
                aria-label="Request"
                value={inputValue}
                disabled={busy}
                onInput={e => {
                  const next = (e.target as HTMLTextAreaElement).value;
                  setInputValue(next);
                  historyCursorRef.current = -1;
                  if (next.trim().length === 0) {
                    longDraftFiredRef.current = false;
                  } else if (!longDraftFiredRef.current && next.trim().length >= 65) {
                    longDraftFiredRef.current = true;
                    onLongDraft?.();
                  }
                }}
                onKeyDown={handleKeyDown}
              />
              <button
                class={`composer-screen${attachScreen ? ' active' : ''}`}
                type="button"
                aria-label={attachScreen ? 'Remove screen attachment' : 'Share screen with Capri'}
                aria-pressed={attachScreen}
                title={attachScreen ? 'Screen attached (click to remove)' : 'Look at my screen'}
                disabled={busy}
                onClick={() => setAttachScreen(prev => !prev)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <rect x="2" y="3" width="20" height="14" rx="2" />
                  <path d="M8 21h8M12 17v4" />
                </svg>
              </button>
            </div>
            <canvas
              ref={meterRef}
              id="voice-meter"
              class="voice-meter"
              hidden={!recording}
              aria-hidden="true"
            />
            {busy ? (
              <button
                class="send send--stop"
                type="button"
                aria-label="Stop response"
                title="Stop (Esc)"
                onClick={onCancel}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <rect x="6" y="6" width="12" height="12" />
                </svg>
              </button>
            ) : (
              <button class="send" type="submit" aria-label="Send request" title="Send (Enter)">
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M2 21 23 12 2 3v7l15 2-15 2z" />
                </svg>
              </button>
            )}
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
