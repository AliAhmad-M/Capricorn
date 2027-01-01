export interface ToolActivityItem {
  id: string;
  toolName?: string;
  label: string;
  status: 'running' | 'done' | 'error';
  startedAt: number;
  durationMs?: number;
}

interface ToolActivityListProps {
  items: ToolActivityItem[];
}

function formatDuration(ms: number | undefined): string {
  if (ms === undefined) return '';
  if (ms < 1000) return `${Math.max(1, Math.round(ms))}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function ToolActivityList({ items }: ToolActivityListProps) {
  if (items.length === 0) return null;

  return (
    <div class="tool-feed" role="status" aria-live="polite">
      {items.map(item => (
        <div key={item.id} class={`tool-card tool-card--${item.status}`}>
          <span class="tool-card-indicator" aria-hidden="true">
            {item.status === 'running' ? (
              <span class="tool-spinner" />
            ) : item.status === 'done' ? (
              <svg viewBox="0 0 24 24">
                <path d="M5 13l4 4L19 7" />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24">
                <path d="M12 8v5m0 4h.01" />
              </svg>
            )}
          </span>
          <span class="tool-card-label">{item.label}</span>
          {item.status !== 'running' && item.durationMs !== undefined && (
            <span class="tool-card-time">{formatDuration(item.durationMs)}</span>
          )}
        </div>
      ))}
    </div>
  );
}
