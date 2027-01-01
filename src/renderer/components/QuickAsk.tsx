import { useEffect, useRef, useState } from 'preact/hooks';

import type {
  CapriState,
  ConfirmationDecision,
  ConfirmationRequest,
  TranscriptEntry,
} from '../../shared/types';
import { VoiceRecorderController } from '../audio/voiceRecorder';
import { ConfirmationCard } from './ConfirmationCard';
import { MarkdownMessage } from './MarkdownMessage';
import { Portrait } from './Portrait';
import { ToolActivityList, type ToolActivityItem } from './ToolActivityList';

interface QuickAskProps {
  state: CapriState;
  busy: boolean;
  speechEnabled: boolean;
  transcript: TranscriptEntry[];
  streamingText: string | null;
  toolActivities: ToolActivityItem[];
  confirmations: ConfirmationRequest[];
  focusTrigger: number;
  onToggleSpeech: () => Promise<void>;
  onSend: (query: string) => Promise<void>;
  onCancel: () => void;
  onRespondConfirmation: (id: string, decision: ConfirmationDecision) => void;
  onBusyOverride: (busy: boolean) => void;
}

export function QuickAsk({
  state,
  busy,
  speechEnabled,
  transcript,
  streamingText,
  toolActivities,
  confirmations,
  focusTrigger,
  onToggleSpeech,
  onSend,
  onCancel,
  onRespondConfirmation,
  onBusyOverride,
}: QuickAskProps) {
  const [inputValue, setInputValue] = useState('');
  const [placeholder, setPlaceholder] = useState('Ask Capri anything...');
  const [recording, setRecording] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const meterRef = useRef<HTMLCanvasElement>(null);
  const recorderRef = useRef<VoiceRecorderController | null>(null);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onSendRef = useRef(onSend);
  const onBusyOverrideRef = useRef(onBusyOverride);
  onSendRef.current = onSend;
  onBusyOverrideRef.current = onBusyOverride;

  const showHint = (message: string, durationMs = 3000) => {
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    setPlaceholder(message);
    hintTimerRef.current = setTimeout(() => setPlaceholder('Ask Capri anything...'), durationMs);
  };

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    if (!inputValue) {
      el.style.height = '42px';
      el.style.overflowY = 'hidden';
      return;
    }
    el.style.height = '42px';
    const nextHeight = Math.min(Math.max(42, el.scrollHeight), 108);
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > 108 ? 'auto' : 'hidden';
  }, [inputValue]);

  useEffect(() => {
    if (!busy) inputRef.current?.focus();
  }, [focusTrigger, busy]);

  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [transcript, streamingText, toolActivities, confirmations]);

  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (busy) onCancel();
        else window.capriWindow?.closeQuickAsk();
      }
    };
    document.addEventListener('keydown', onGlobalKeyDown);
    return () => document.removeEventListener('keydown', onGlobalKeyDown);
  }, [busy, onCancel]);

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
          setPlaceholder('Ask Capri anything...');
          onBusyOverrideRef.current(false);
          if (text) await onSendRef.current(text);
          else showHint('No speech detected', 2500);
        } catch (error) {
          console.error('Voice transcription failed:', error);
          showHint('Transcription failed.', 3500);
          onBusyOverrideRef.current(false);
        }
      },
    });
    recorderRef.current = controller;
    return () => {
      controller.dispose();
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    };
  }, []);

  const submitQuery = () => {
    if (busy) return;
    const query = inputValue.trim();
    if (!query) return;
    setInputValue('');
    void onSend(query);
  };

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submitQuery();
    }
  };

  const handleMicClick = () => {
    if (busy) return;
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (recorder.isActive()) recorder.stop();
    else void recorder.start();
  };

  const recentEntries = transcript.slice(-8);

  return (
    <main class="quick-ask-shell">
      <div class="frame quick-ask-frame">
        <div class="frame-inner quick-ask-panel">
          <div class="quick-ask-side">
            <Portrait
              view="quick-ask"
              state={state}
              speechEnabled={speechEnabled}
              onToggleSpeech={onToggleSpeech}
            />
          </div>

          <div class="quick-ask-main">
            <header class="quick-ask-bar">
              <span class="panel-title">CAPRICORN // QUICK ASK</span>
              <div class="quick-ask-actions">
                <button
                  class="small-button"
                  type="button"
                  onClick={() => window.capriWindow?.showFull()}
                >
                  Full view
                </button>
                <button
                  class="small-button"
                  type="button"
                  title="Close (Esc)"
                  onClick={() => window.capriWindow?.closeQuickAsk()}
                >
                  Esc
                </button>
              </div>
            </header>

            <div class="log quick-ask-log" aria-live="polite" ref={logRef}>
              {recentEntries.length === 0 &&
              streamingText === null &&
              toolActivities.length === 0 &&
              confirmations.length === 0 ? (
                <p class="empty quick-ask-empty">Ask Capri anything. Esc to dismiss.</p>
              ) : (
                <>
                  {recentEntries.map((entry, idx) => (
                    <div key={idx} class={`msg ${entry.who}`}>
                      {entry.who === 'capri' ? <MarkdownMessage text={entry.text} /> : entry.text}
                    </div>
                  ))}
                  <ToolActivityList items={toolActivities} />
                  {confirmations.map(req => (
                    <ConfirmationCard
                      key={req.id}
                      request={req}
                      onRespond={onRespondConfirmation}
                    />
                  ))}
                  {streamingText !== null && (
                    <div class="msg capri">
                      <MarkdownMessage text={streamingText} typing />
                    </div>
                  )}
                </>
              )}
            </div>

            <form
              class="composer quick-ask-composer"
              autocomplete="off"
              onSubmit={e => {
                e.preventDefault();
                submitQuery();
              }}
            >
              <textarea
                ref={inputRef}
                class="composer-textarea"
                rows={1}
                placeholder={busy ? 'Press Esc or Stop to cancel...' : placeholder}
                aria-label="Quick ask Capricorn"
                value={inputValue}
                disabled={busy}
                hidden={recording}
                onInput={e => setInputValue((e.target as HTMLTextAreaElement).value)}
                onKeyDown={handleKeyDown}
              />
              <canvas ref={meterRef} class="voice-meter" hidden={!recording} aria-hidden="true" />
              {busy ? (
                <button
                  class="send send--stop"
                  type="button"
                  aria-label="Stop response"
                  title="Stop (Esc)"
                  onClick={onCancel}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <rect x="6" y="6" width="12" height="12" />
                  </svg>
                </button>
              ) : (
                <button class="send" type="submit" aria-label="Send" title="Send (Enter)">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M2 21 23 12 2 3v7l15 2-15 2z" />
                  </svg>
                </button>
              )}
              <button
                class={`composer-mic${recording ? ' recording' : ''}`}
                type="button"
                aria-label={recording ? 'Stop recording and send' : 'Start voice recording'}
                aria-pressed={recording}
                disabled={busy}
                onClick={handleMicClick}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="9" y="3" width="6" height="12" rx="3" />
                  <path d="M5 11a7 7 0 0 0 14 0M12 18v3m-4 0h8" />
                </svg>
              </button>
            </form>
          </div>
        </div>
      </div>
    </main>
  );
}
