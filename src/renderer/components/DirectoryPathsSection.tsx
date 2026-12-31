import { useState } from 'preact/hooks';

interface DirectoryPathsSectionProps {
  title: string;
  description: string;
  emptyTitle: string;
  emptyDescription: string;
  listAriaLabel: string;
  paths: string[];
  nicknames: Record<string, string>;
  onSelectFolders: () => Promise<string[]>;
  onSelectExecutables: () => Promise<string[]>;
  onSavePaths: (paths: string[]) => Promise<void>;
  onSaveNickname: (executablePath: string, nickname: string) => Promise<void>;
}

function getExecutableNickname(nicknames: Record<string, string>, executablePath: string): string {
  const exact = nicknames[executablePath];
  if (exact) return exact;
  const target = executablePath.toLowerCase();
  const match = Object.entries(nicknames).find(([key]) => key.toLowerCase() === target);
  return match ? match[1] : '';
}

function normalizePaths(paths: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const entry of paths) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const key = trimmed.replace(/[\\/]+$/, '').toLowerCase() || trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function DirectoryPathsSection({
  title,
  description,
  emptyTitle,
  emptyDescription,
  listAriaLabel,
  paths,
  nicknames,
  onSelectFolders,
  onSelectExecutables,
  onSavePaths,
  onSaveNickname,
}: DirectoryPathsSectionProps) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);

  const addFromPicker = async (picker: () => Promise<string[]>) => {
    setBusy(true);
    setFeedback(null);
    try {
      const selected = await picker();
      if (!Array.isArray(selected) || selected.length === 0) return;
      await onSavePaths(normalizePaths([...paths, ...selected]));
      setFeedback({ text: 'Saved', kind: 'ok' });
      setTimeout(() => setFeedback(null), 1800);
    } catch (error) {
      setFeedback({ text: (error as Error).message || "Couldn't update paths", kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const removePath = async (targetPath: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      await onSavePaths(paths.filter(entry => entry !== targetPath));
      setFeedback({ text: 'Removed', kind: 'ok' });
      setTimeout(() => setFeedback(null), 1500);
    } catch (error) {
      setFeedback({ text: (error as Error).message || "Couldn't remove path", kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const saveNickname = async (executablePath: string, nextValue: string) => {
    const previous = getExecutableNickname(nicknames, executablePath);
    const trimmed = nextValue.trim();
    if (trimmed === previous) return;

    try {
      await onSaveNickname(executablePath, trimmed);
      setFeedback({ text: 'Nickname saved', kind: 'ok' });
      setTimeout(() => setFeedback(null), 1800);
    } catch (error) {
      setFeedback({ text: (error as Error).message || "Couldn't save nickname", kind: 'error' });
    }
  };

  return (
    <div class="cfg-card">
      <div class="cfg-card-header">
        <div>
          <h3 class="cfg-card-title">{title}</h3>
          <p class="cfg-row-desc">{description}</p>
        </div>

        <div class="cfg-btn-group">
          <button
            class="cfg-btn cfg-btn--primary"
            type="button"
            disabled={busy}
            onClick={() => void addFromPicker(onSelectFolders)}
          >
            + Folder
          </button>
          <button
            class="cfg-btn cfg-btn--ghost"
            type="button"
            disabled={busy}
            onClick={() => void addFromPicker(onSelectExecutables)}
          >
            + .exe
          </button>
        </div>
      </div>

      {paths.length === 0 ? (
        <div class="cfg-empty">
          <strong>{emptyTitle}</strong>
          <span>{emptyDescription}</span>
        </div>
      ) : (
        <ul class="cfg-path-list" aria-label={listAriaLabel}>
          {paths.map(directoryPath => {
            const name = directoryPath.split(/[\\/]/).filter(Boolean).pop() ?? directoryPath;
            const isExecutable = directoryPath.toLowerCase().endsWith('.exe');
            const nickname = getExecutableNickname(nicknames, directoryPath);

            return (
              <li key={directoryPath} class="cfg-path-row">
                <div class="cfg-path-main">
                  <div class="cfg-path-title-row">
                    <span class={`cfg-kind-tag${isExecutable ? ' is-exe' : ''}`}>
                      {isExecutable ? 'EXE' : 'DIR'}
                    </span>
                    <strong class="cfg-path-name" title={name}>
                      {name}
                    </strong>
                  </div>
                  <span class="cfg-path-sub" title={directoryPath}>
                    {directoryPath}
                  </span>
                </div>

                {isExecutable && (
                  <input
                    class="cfg-input cfg-nickname-input"
                    type="text"
                    maxLength={60}
                    defaultValue={nickname}
                    placeholder="Nickname (optional)"
                    aria-label={`Custom nickname for ${name}`}
                    onKeyDown={e => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                    onBlur={e =>
                      void saveNickname(directoryPath, (e.target as HTMLInputElement).value)
                    }
                  />
                )}

                <button
                  class="cfg-icon-btn cfg-icon-btn--danger"
                  type="button"
                  disabled={busy}
                  title={`Remove ${name}`}
                  aria-label={`Remove ${directoryPath}`}
                  onClick={() => void removePath(directoryPath)}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </li>
            );
          })}
        </ul>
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
  );
}
