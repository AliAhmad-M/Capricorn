import { randomUUID } from 'crypto';

import type {
  ConfirmationDecision,
  ConfirmationRequest,
  ConfirmationRisk,
} from '../../shared/types';

export interface ConfirmationCallbacks {
  onRequest: (request: ConfirmationRequest) => void;
  onResolved: (id: string) => void;
}

export interface ConfirmationBroker {
  request: (
    params: {
      toolName: string;
      title: string;
      detail: string;
      risk: ConfirmationRisk;
    },
    signal?: AbortSignal
  ) => Promise<boolean>;
  respond: (id: string, decision: ConfirmationDecision) => void;
  clearSessionAllowances: () => void;
  rejectAllPending: () => void;
  hasPending: () => boolean;
}

export function createConfirmationBroker(callbacks: ConfirmationCallbacks): ConfirmationBroker {
  const pending = new Map<
    string,
    { toolName: string; risk: ConfirmationRisk; resolve: (allowed: boolean) => void }
  >();
  const sessionAllowedTools = new Set<string>();

  return {
    request(params, signal) {
      if (signal?.aborted) {
        return Promise.resolve(false);
      }

      if (params.risk !== 'destructive' && sessionAllowedTools.has(params.toolName)) {
        return Promise.resolve(true);
      }

      const id = randomUUID();
      const payload: ConfirmationRequest = {
        id,
        toolName: params.toolName,
        title: params.title,
        detail: params.detail,
        risk: params.risk,
      };

      return new Promise<boolean>(resolve => {
        const onAbort = () => {
          if (!pending.has(id)) return;
          pending.delete(id);
          callbacks.onResolved(id);
          resolve(false);
        };

        const finish = (allowed: boolean) => {
          signal?.removeEventListener('abort', onAbort);
          resolve(allowed);
        };

        pending.set(id, { toolName: params.toolName, risk: params.risk, resolve: finish });
        signal?.addEventListener('abort', onAbort, { once: true });
        callbacks.onRequest(payload);
      });
    },

    respond(id, decision) {
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);

      if (decision === 'allow-session' && entry.risk !== 'destructive') {
        sessionAllowedTools.add(entry.toolName);
      }

      callbacks.onResolved(id);
      entry.resolve(decision === 'allow' || decision === 'allow-session');
    },

    clearSessionAllowances() {
      sessionAllowedTools.clear();
    },

    rejectAllPending() {
      for (const [id, entry] of pending.entries()) {
        pending.delete(id);
        callbacks.onResolved(id);
        entry.resolve(false);
      }
    },

    hasPending() {
      return pending.size > 0;
    },
  };
}
