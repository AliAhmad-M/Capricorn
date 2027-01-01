import type { ConfirmationDecision, ConfirmationRequest } from '../../shared/types';

interface ConfirmationCardProps {
  request: ConfirmationRequest;
  onRespond: (id: string, decision: ConfirmationDecision) => void;
}

export function ConfirmationCard({ request, onRespond }: ConfirmationCardProps) {
  const isDestructive = request.risk === 'destructive';

  return (
    <div
      class={`confirm-card${isDestructive ? ' confirm-card--danger' : ''}`}
      role="alertdialog"
      aria-label={request.title}
    >
      <div class="confirm-head">
        <span class="confirm-kicker">
          {isDestructive ? 'CONFIRM DESTRUCTIVE ACTION' : 'ACTION APPROVAL'}
        </span>
        <span class="confirm-tool">{request.toolName}</span>
      </div>
      <strong class="confirm-title">{request.title}</strong>
      <pre class="confirm-detail">{request.detail}</pre>
      <div class="confirm-actions">
        <button
          class={`confirm-btn ${isDestructive ? 'confirm-btn--danger' : 'confirm-btn--approve'}`}
          type="button"
          onClick={() => onRespond(request.id, 'allow')}
        >
          Approve
        </button>
        {!isDestructive && (
          <button
            class="confirm-btn confirm-btn--session"
            type="button"
            onClick={() => onRespond(request.id, 'allow-session')}
          >
            Allow this session
          </button>
        )}
        <button
          class="confirm-btn confirm-btn--deny"
          type="button"
          onClick={() => onRespond(request.id, 'deny')}
        >
          Deny
        </button>
      </div>
    </div>
  );
}
