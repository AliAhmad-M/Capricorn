import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

import type { ChatHistoryMatch, ChatSessionSummary, TranscriptEntry } from '../../shared/types';

interface HistoryDrawerProps {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onSessionOpened: (transcript: TranscriptEntry[]) => void;
  onActiveCleared: () => void;
}

function formatHistoryTimestamp(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return '';

  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    return `Today, ${new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(date)}`;
  }

  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function HistoryDrawer({
  open,
  busy,
  onClose,
  onSessionOpened,
  onActiveCleared,
}: HistoryDrawerProps) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [sessions, setSessions] = useState<ChatSessionSummary[]>([]);
  const [activeSessionId, setActiveSessionId] = useState('');
  const [matches, setMatches] = useState<ChatHistoryMatch[] | null>(null);
  const [emptyMessage, setEmptyMessage] = useState<string | null>(null);
  const [clearingAll, setClearingAll] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const requestCounterRef = useRef(0);

  const refreshList = useCallback(async (searchText: string) => {
    const requestId = ++requestCounterRef.current;
    const trimmed = searchText.trim();
    const api = window.capri;

    if (!api?.listChats) {
      setSessions([]);
      setMatches(null);
      setStatus('');
      setEmptyMessage('Chat history is unavailable in demo mode.');
      return;
    }

    setStatus(trimmed ? 'Searching chats...' : 'Loading chat history...');
    setEmptyMessage(null);

    try {
      if (trimmed && api.searchChats) {
        const result = await api.searchChats(trimmed);
        if (requestId !== requestCounterRef.current) return;

        setSessions([]);
        if (!result.matches.length) {
          setMatches([]);
          setStatus('0 matches');
          setEmptyMessage(`No messages match "${trimmed}".`);
          return;
        }

        setMatches(result.matches);
        setStatus(
          result.totalMatches > result.matches.length
            ? `Showing ${result.matches.length} of ${result.totalMatches} matching messages`
            : `${result.totalMatches} matching ${result.totalMatches === 1 ? 'message' : 'messages'}`
        );
        return;
      }

      const listResult = await api.listChats();
      if (requestId !== requestCounterRef.current) return;

      setMatches(null);
      setActiveSessionId(listResult.activeSessionId);
      setSessions(listResult.sessions);

      if (!listResult.sessions.length) {
        setStatus('');
        setEmptyMessage('No saved chats yet. Start talking to Capri to build your history.');
        return;
      }

      setStatus(
        `${listResult.sessions.length} saved ${listResult.sessions.length === 1 ? 'chat' : 'chats'}`
      );
    } catch (error) {
      if (requestId !== requestCounterRef.current) return;
      console.error('Failed to load chat history:', error);
      setStatus('');
      setMatches(null);
      setSessions([]);
      setEmptyMessage('Could not load chat history.');
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    void refreshList('');
    searchInputRef.current?.focus();
  }, [open, refreshList]);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      void refreshList(query);
    }, 140);
    return () => clearTimeout(timer);
  }, [open, query, refreshList]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const reopenSession = async (sessionId: string) => {
    const api = window.capri;
    if (!api?.openChat || busy) return;

    setStatus('Opening chat...');
    try {
      const opened = await api.openChat(sessionId);
      setStatus('');
      onSessionOpened(opened.transcript);
      onClose();
    } catch (error) {
      console.error('Failed to reopen chat session:', error);
      setStatus('Could not reopen that chat.');
    }
  };

  const deleteSession = async (sessionId: string) => {
    const api = window.capri;
    if (!api?.deleteChat || busy) return;

    try {
      const result = await api.deleteChat(sessionId);
      if (!result.deleted) return;
      if (result.clearedActive) {
        onActiveCleared();
      }
      await refreshList(query);
    } catch (error) {
      console.error('Failed to delete chat session:', error);
      setStatus('Could not delete that chat.');
    }
  };

  const clearAll = async () => {
    const api = window.capri;
    if (!api?.clearChats || busy) return;

    setClearingAll(true);
    try {
      const result = await api.clearChats();
      if (!result.deleted) return;
      onActiveCleared();
      setQuery('');
      await refreshList('');
    } catch (error) {
      console.error('Failed to clear chat history:', error);
      setStatus('Could not clear chat logs.');
    } finally {
      setClearingAll(false);
    }
  };

  if (!open) return null;

  return (
    <section id="history-panel" class="history-panel" aria-label="Chat history">
      <div class="history-toolbar">
        <div class="history-search-wrap">
          <input
            ref={searchInputRef}
            id="history-search"
            class="history-search-input"
            type="text"
            value={query}
            placeholder="Search past chats..."
            aria-label="Search past chats"
            autocomplete="off"
            onInput={e => setQuery((e.target as HTMLInputElement).value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void refreshList(query);
              }
            }}
          />
          {query && (
            <button
              id="history-search-clear"
              class="history-search-clear"
              type="button"
              aria-label="Clear search"
              title="Clear search"
              onClick={() => {
                setQuery('');
                searchInputRef.current?.focus();
              }}
            >
              &times;
            </button>
          )}
        </div>
        {matches === null && sessions.length > 0 && (
          <button
            id="history-clear-all"
            class="small-button history-danger-button"
            type="button"
            title="Delete all chat logs"
            disabled={clearingAll}
            onClick={() => void clearAll()}
          >
            Clear all
          </button>
        )}
        <button id="history-close" class="small-button" type="button" onClick={onClose}>
          Back
        </button>
      </div>
      <p id="history-status" class="history-status" role="status" aria-live="polite">
        {status}
      </p>
      <div id="history-list" class="history-list" role="list">
        {emptyMessage ? (
          <p class="history-empty">{emptyMessage}</p>
        ) : matches !== null ? (
          matches.map(match => (
            <div key={match.id} role="listitem">
              <button
                type="button"
                class="history-item"
                onClick={() => {
                  if (match.sessionId) void reopenSession(match.sessionId);
                }}
              >
                <div class="history-item-head">
                  <span class={`history-role-tag ${match.role}`}>
                    {match.role === 'user' ? 'You' : 'Capri'}
                  </span>
                  <span class="history-item-meta">{formatHistoryTimestamp(match.timestamp)}</span>
                </div>
                <p class="history-item-preview">{match.snippet}</p>
                <div class="history-item-meta">
                  <span>
                    {match.matchCount > 1
                      ? `${match.matchCount} matches in message`
                      : 'Click to reopen chat'}
                  </span>
                </div>
              </button>
            </div>
          ))
        ) : (
          sessions.map(session => (
            <div key={session.id} class="history-row" role="listitem">
              <button
                type="button"
                class={session.id === activeSessionId ? 'history-item active' : 'history-item'}
                onClick={() => void reopenSession(session.id)}
              >
                <div class="history-item-head">
                  <span class="history-item-title" title={session.title}>
                    {session.title}
                  </span>
                  {session.id === activeSessionId && <span class="history-item-badge">Active</span>}
                </div>
                <p class="history-item-preview">{session.preview}</p>
                <div class="history-item-meta">
                  <span>{formatHistoryTimestamp(session.updatedAt)}</span>
                  <span>
                    {session.messageCount} {session.messageCount === 1 ? 'msg' : 'msgs'}
                  </span>
                </div>
              </button>
              <button
                type="button"
                class="history-delete-button"
                title="Delete chat log"
                aria-label={`Delete chat "${session.title}"`}
                onClick={() => void deleteSession(session.id)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M3 6h18" />
                  <path d="M8 6V4h8v2" />
                  <path d="M19 6l-1 14H6L5 6" />
                  <path d="M10 11v6" />
                  <path d="M14 11v6" />
                </svg>
              </button>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
