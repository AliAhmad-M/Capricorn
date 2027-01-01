import { useEffect, useState } from 'preact/hooks';

interface ShortcutFieldProps {
  id: string;
  label: string;
  description: string;
  value: string;
  defaultValue: string;
  registered: boolean;
  onSave: (accelerator: string) => Promise<void>;
}

const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'AltGraph']);

function keyEventToAccelerator(event: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;

  const parts: string[] = [];
  if (event.ctrlKey) parts.push('CommandOrControl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  if (event.metaKey) parts.push('Super');

  if (parts.length === 0) return null;

  let key = event.key;
  if (key === ' ') key = 'Space';
  else if (key.length === 1) key = key.toUpperCase();
  else if (key.startsWith('Arrow')) key = key.slice(5);

  parts.push(key);
  return parts.join('+');
}

function formatAccelerator(accelerator: string): string {
  return accelerator.replace(/CommandOrControl/gi, 'Ctrl');
}

export function ShortcutField({
  id,
  label,
  description,
  value,
  defaultValue,
  registered,
  onSave,
}: ShortcutFieldProps) {
  const [recording, setRecording] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);

  useEffect(() => {
    if (!recording) return;

    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();

      if (event.key === 'Escape') {
        setRecording(false);
        return;
      }

      const accelerator = keyEventToAccelerator(event);
      if (!accelerator) return;

      setRecording(false);
      setSaving(true);
      setFeedback(null);
      void onSave(accelerator)
        .then(() => {
          setFeedback({ text: 'Shortcut updated', kind: 'ok' });
          setTimeout(() => setFeedback(null), 1800);
        })
        .catch((error: unknown) => {
          setFeedback({
            text: error instanceof Error ? error.message : 'Could not save shortcut',
            kind: 'error',
          });
        })
        .finally(() => setSaving(false));
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [recording, onSave]);

  const handleReset = async () => {
    if (value === defaultValue || saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      await onSave(defaultValue);
      setFeedback({ text: 'Reset to default', kind: 'ok' });
      setTimeout(() => setFeedback(null), 1800);
    } catch (error) {
      setFeedback({
        text: error instanceof Error ? error.message : 'Could not reset shortcut',
        kind: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div class="cfg-row">
      <div class="cfg-row-copy">
        <label class="cfg-row-title" for={id}>
          {label}
        </label>
        <p class="cfg-row-desc">{description}</p>
        {!registered && !feedback && (
          <p class="cfg-inline-msg cfg-inline-msg--error">
            Shortcut is unavailable (already claimed by another app). Record a different combo.
          </p>
        )}
        {feedback && (
          <p
            class={`cfg-inline-msg cfg-inline-msg--${feedback.kind}`}
            role="status"
            aria-live="polite"
          >
            {feedback.text}
          </p>
        )}
      </div>

      <div class="cfg-shortcut-controls">
        <button
          id={id}
          type="button"
          class={`cfg-shortcut-btn${recording ? ' is-recording' : ''}`}
          disabled={saving}
          onClick={() => {
            setFeedback(null);
            setRecording(prev => !prev);
          }}
        >
          {recording ? 'Press keys...' : formatAccelerator(value)}
        </button>
        {value !== defaultValue && (
          <button
            type="button"
            class="cfg-btn cfg-btn--ghost cfg-shortcut-reset"
            disabled={saving || recording}
            onClick={() => void handleReset()}
          >
            Reset
          </button>
        )}
      </div>
    </div>
  );
}
