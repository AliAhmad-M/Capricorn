import { useEffect, useState } from 'preact/hooks';

import { MAX_MODEL_ID_LENGTH, MAX_MODEL_LIST_LENGTH } from '../../shared/constants';

interface ModelListEditorProps {
  label: string;
  description: string;
  placeholder?: string;
  models: string[];
  onSave: (models: string[]) => Promise<string[]>;
}

function listsEqual(a: string[], b: string[]): boolean {
  const cleanA = a.map(item => item.trim()).filter(Boolean);
  const cleanB = b.map(item => item.trim()).filter(Boolean);
  return cleanA.length === cleanB.length && cleanA.every((item, idx) => item === cleanB[idx]);
}

export function ModelListEditor({
  label,
  description,
  placeholder = 'e.g. provider/model-id',
  models,
  onSave,
}: ModelListEditorProps) {
  const [rows, setRows] = useState<string[]>(models.length ? models : ['']);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);

  useEffect(() => {
    setRows(models.length ? models.slice(0, MAX_MODEL_LIST_LENGTH) : ['']);
  }, [models]);

  const dirty = !listsEqual(rows, models);

  const moveRow = (from: number, delta: number) => {
    const to = from + delta;
    if (to < 0 || to >= rows.length) return;
    const next = [...rows];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    setRows(next);
    setFeedback(null);
  };

  const handleSave = async () => {
    const cleaned = rows.map(row => row.trim()).filter(Boolean);
    if (cleaned.length > MAX_MODEL_LIST_LENGTH) {
      setFeedback({
        text: `Maximum ${MAX_MODEL_LIST_LENGTH} models allowed.`,
        kind: 'error',
      });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const saved = await onSave(cleaned);
      setRows(saved.length ? saved : ['']);
      setFeedback({ text: 'Model order saved', kind: 'ok' });
      setTimeout(() => setFeedback(null), 2000);
    } catch (error) {
      setFeedback({
        text: (error as Error).message || `Couldn't save ${label.toLowerCase()}`,
        kind: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div class="cfg-block">
      <div class="cfg-block-head">
        <div class="cfg-block-title-wrap">
          <span class="cfg-row-title">{label}</span>
          <span class="cfg-tag">
            {rows.filter(r => r.trim()).length}/{MAX_MODEL_LIST_LENGTH} priority
          </span>
        </div>
      </div>
      <p class="cfg-row-desc">{description}</p>

      <div class="cfg-model-list" aria-label={label}>
        {rows.map((model, index) => (
          <div key={index} class="cfg-model-row">
            <span
              class="cfg-model-rank"
              title={index === 0 ? 'Primary model' : `Fallback #${index}`}
            >
              {index === 0 ? '1°' : `${index + 1}`}
            </span>
            <input
              class="cfg-input"
              type="text"
              maxLength={MAX_MODEL_ID_LENGTH}
              autocomplete="off"
              spellcheck={false}
              placeholder={placeholder}
              aria-label={`${label} ${index + 1}`}
              value={model}
              disabled={saving}
              onInput={e => {
                const next = [...rows];
                next[index] = (e.target as HTMLInputElement).value;
                setRows(next);
                setFeedback(null);
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' && dirty) {
                  e.preventDefault();
                  void handleSave();
                }
              }}
            />
            <div class="cfg-model-controls">
              {rows.length > 1 && (
                <>
                  <button
                    class="cfg-icon-btn"
                    type="button"
                    title="Move up"
                    aria-label={`Move ${label.toLowerCase()} ${index + 1} up`}
                    disabled={saving || index === 0}
                    onClick={() => moveRow(index, -1)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="m18 15-6-6-6 6" />
                    </svg>
                  </button>
                  <button
                    class="cfg-icon-btn"
                    type="button"
                    title="Move down"
                    aria-label={`Move ${label.toLowerCase()} ${index + 1} down`}
                    disabled={saving || index === rows.length - 1}
                    onClick={() => moveRow(index, 1)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="m6 9 6 6 6-6" />
                    </svg>
                  </button>
                  <button
                    class="cfg-icon-btn cfg-icon-btn--danger"
                    type="button"
                    title="Remove model"
                    aria-label={`Remove ${label.toLowerCase()} ${index + 1}`}
                    disabled={saving}
                    onClick={() => {
                      setRows(rows.filter((_, idx) => idx !== index));
                      setFeedback(null);
                    }}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>

      <div class="cfg-block-footer">
        <button
          class="cfg-btn cfg-btn--ghost"
          type="button"
          disabled={saving || rows.length >= MAX_MODEL_LIST_LENGTH}
          onClick={() => {
            if (rows.length < MAX_MODEL_LIST_LENGTH) setRows([...rows, '']);
          }}
        >
          + Add fallback
        </button>

        <div class="cfg-footer-right">
          {feedback && (
            <span
              class={`cfg-inline-msg cfg-inline-msg--${feedback.kind}`}
              role="status"
              aria-live="polite"
            >
              {feedback.text}
            </span>
          )}
          <button
            class="cfg-btn cfg-btn--primary"
            type="button"
            disabled={saving || !dirty}
            onClick={() => void handleSave()}
          >
            {saving ? 'Saving...' : 'Save models'}
          </button>
        </div>
      </div>
    </div>
  );
}
