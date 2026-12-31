import { useState } from 'preact/hooks';

import type { SecretStatus } from '../../shared/types';

interface SecretKeyFieldProps {
  id: string;
  label: string;
  description: string;
  optional?: boolean;
  placeholder?: string;
  status: SecretStatus;
  onSave: (value: string) => Promise<void>;
  onClear: () => Promise<void>;
}

export function SecretKeyField({
  id,
  label,
  description,
  optional = false,
  placeholder = 'Paste API key...',
  status,
  onSave,
  onClear,
}: SecretKeyFieldProps) {
  const [value, setValue] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);

  const handleSave = async () => {
    const trimmed = value.trim();
    if (!trimmed || saving) return;

    setSaving(true);
    setFeedback(null);
    try {
      await onSave(trimmed);
      setValue('');
      setRevealed(false);
      setFeedback({ text: 'Saved', kind: 'ok' });
      setTimeout(() => setFeedback(null), 2000);
    } catch (error) {
      setFeedback({ text: (error as Error).message || 'Could not save key', kind: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    if (saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      await onClear();
      setValue('');
      setFeedback({ text: 'Cleared', kind: 'ok' });
      setTimeout(() => setFeedback(null), 2000);
    } catch (error) {
      setFeedback({ text: (error as Error).message || 'Could not clear key', kind: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const inputPlaceholder = status.configured
    ? 'Enter a new key to replace current key'
    : placeholder;

  return (
    <div class="cfg-block">
      <div class="cfg-block-title-wrap">
        <label class="cfg-row-title" for={id}>
          {label}
        </label>
        {optional && <span class="cfg-tag">Optional</span>}
      </div>
      <p class="cfg-row-desc">{description}</p>

      <div class="cfg-input-wrap">
        {revealed ? (
          <input
            id={id}
            class="cfg-input cfg-input--with-icon"
            type="text"
            autocomplete="off"
            spellcheck={false}
            value={value}
            placeholder={inputPlaceholder}
            disabled={saving}
            onInput={e => {
              setValue((e.target as HTMLInputElement).value);
              setFeedback(null);
            }}
            onKeyDown={e => {
              if (e.key === 'Enter' && value.trim()) {
                e.preventDefault();
                void handleSave();
              }
            }}
          />
        ) : (
          <input
            id={id}
            class="cfg-input cfg-input--with-icon"
            type="password"
            autocomplete="off"
            spellcheck={false}
            value={value}
            placeholder={inputPlaceholder}
            disabled={saving}
            onInput={e => {
              setValue((e.target as HTMLInputElement).value);
              setFeedback(null);
            }}
            onKeyDown={e => {
              if (e.key === 'Enter' && value.trim()) {
                e.preventDefault();
                void handleSave();
              }
            }}
          />
        )}
        <button
          class="cfg-input-icon-btn"
          type="button"
          aria-label={revealed ? 'Hide API key' : 'Show API key'}
          title={revealed ? 'Hide API key' : 'Show API key'}
          aria-pressed={revealed}
          disabled={saving}
          onClick={() => setRevealed(prev => !prev)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
            <circle cx="12" cy="12" r="3" />
            {revealed && <path d="m3 3 18 18" />}
          </svg>
        </button>
      </div>

      <div class="cfg-actions-row">
        <button
          class="cfg-btn cfg-btn--primary"
          type="button"
          disabled={saving || !value.trim()}
          onClick={() => void handleSave()}
        >
          {saving ? 'Saving...' : 'Save'}
        </button>

        {status.source === 'settings' && (
          <button
            class="cfg-btn cfg-btn--danger"
            type="button"
            disabled={saving}
            onClick={() => void handleClear()}
          >
            Clear
          </button>
        )}

        {feedback && (
          <span
            class={`cfg-inline-msg cfg-inline-msg--${feedback.kind}`}
            role="status"
            aria-live="polite"
          >
            {feedback.text}
          </span>
        )}
      </div>
    </div>
  );
}
