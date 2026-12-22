import { randomUUID } from 'crypto';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import { asciiLowercaseBytes, loadStringMatch, searchBytes } from './stringMatch';
import type {
  ChatHistoryEntry,
  ChatHistoryMatch,
  ChatHistoryRole,
  ChatHistorySearchResult,
  ChatSessionDetail,
  ChatSessionSummary,
  StringMatchAlgorithm,
} from './types';

const SEPARATOR_BYTE = 0x00;
const HISTORY_FILENAME = 'chat-history.jsonl';
const LEGACY_SESSION_ID = 'legacy';
const DEFAULT_SEARCH_LIMIT = 15;
const MAX_SEARCH_LIMIT = 20;
const DEFAULT_SNIPPET_CONTEXT_CHARS = 80;
const MAX_SNIPPET_CHARS = 220;
const MAX_SESSION_TITLE_CHARS = 64;
const MAX_SESSION_PREVIEW_CHARS = 110;

export interface ChatHistorySearchOptions {
  caseSensitive?: boolean;
  limit?: number;
  algorithm?: StringMatchAlgorithm;
}

function getElectronApp(): { getPath?: (name: string) => string } | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { app?: { getPath?: (name: string) => string } };
    return typeof electron === 'object' && electron?.app ? electron.app : null;
  } catch {
    return null;
  }
}

export function resolveDefaultHistoryPath(): string {
  try {
    const app = getElectronApp();
    if (app?.getPath) {
      return path.join(app.getPath('userData'), HISTORY_FILENAME);
    }
  } catch {
    // Fall back to a user-scoped folder when Electron app paths are unavailable.
  }

  return path.join(os.homedir(), '.capricorn', HISTORY_FILENAME);
}

function isValidHistoryEntry(value: unknown): value is ChatHistoryEntry {
  if (!value || typeof value !== 'object') return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record['id'] === 'string' &&
    typeof record['timestamp'] === 'string' &&
    (record['role'] === 'user' || record['role'] === 'assistant') &&
    typeof record['text'] === 'string' &&
    (record['sessionId'] === undefined || typeof record['sessionId'] === 'string')
  );
}

function normalizeSessionId(sessionId: string | undefined): string | null {
  const trimmed = sessionId?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

function getEntrySessionId(entry: ChatHistoryEntry): string {
  return normalizeSessionId(entry.sessionId) ?? LEGACY_SESSION_ID;
}

function summarizeLine(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars).trimEnd()}...`;
}

function buildSessionTitle(messages: readonly ChatHistoryEntry[]): string {
  const firstUser = messages.find(entry => entry.role === 'user' && entry.text.trim());
  const source = firstUser ?? messages.find(entry => entry.text.trim());
  return source ? summarizeLine(source.text, MAX_SESSION_TITLE_CHARS) : 'Untitled chat';
}

// Convert a UTF-8 byte offset inside a JS string to the exact UTF-16 code-unit index.
function utf8ByteOffsetToUtf16Index(text: string, targetByteOffset: number): number {
  if (targetByteOffset <= 0) return 0;

  let byteCount = 0;
  let utf16Index = 0;

  while (utf16Index < text.length && byteCount < targetByteOffset) {
    const codePoint = text.codePointAt(utf16Index)!;
    const utf8Length = codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
    const utf16Length = codePoint > 0xffff ? 2 : 1;

    byteCount += utf8Length;
    utf16Index += utf16Length;
  }

  return utf16Index;
}

// Slice a readable snippet from the original JS string without cutting multi-byte chars or surrogate pairs.
function buildUtf8SafeSnippet(
  text: string,
  matchByteStart: number,
  matchByteLength: number,
  contextChars = DEFAULT_SNIPPET_CONTEXT_CHARS,
  maxChars = MAX_SNIPPET_CHARS
): string {
  if (text.length <= maxChars) return text;

  const matchStart = utf8ByteOffsetToUtf16Index(text, matchByteStart);
  const matchEnd = utf8ByteOffsetToUtf16Index(text, matchByteStart + matchByteLength);

  let start = Math.max(0, matchStart - contextChars);
  let end = Math.min(text.length, Math.max(matchEnd + contextChars, start + maxChars));

  if (end - start > maxChars) {
    end = Math.min(text.length, Math.max(matchEnd, start + maxChars));
  }

  // Avoid starting on a trailing low surrogate.
  if (start > 0 && start < text.length) {
    const code = text.charCodeAt(start);
    if (code >= 0xdc00 && code <= 0xdfff) start -= 1;
  }

  // Avoid ending on a leading high surrogate.
  if (end > 0 && end < text.length) {
    const code = text.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end += 1;
  }

  const prefix = start > 0 ? '...' : '';
  const suffix = end < text.length ? '...' : '';
  return `${prefix}${text.slice(start, end)}${suffix}`;
}

// Search stored chat messages using a single 0x00-delimited Uint8Array buffer and string-match.
export async function searchHistoryMessages(
  messages: readonly ChatHistoryEntry[],
  query: string,
  options: ChatHistorySearchOptions = {}
): Promise<ChatHistorySearchResult> {
  if (typeof query !== 'string' || query.length === 0) {
    throw new Error('Search query must be a non-empty string.');
  }

  const sm = await loadStringMatch();
  const rawQueryBytes = sm.encodeUtf8(query);

  if (rawQueryBytes.length === 0 || rawQueryBytes.includes(SEPARATOR_BYTE)) {
    throw new Error('Search query cannot be empty or contain null bytes.');
  }

  const caseSensitive = options.caseSensitive ?? false;
  const algorithm = options.algorithm ?? 'naive';
  const rawLimit = options.limit ?? DEFAULT_SEARCH_LIMIT;
  const limit = Number.isInteger(rawLimit)
    ? Math.min(MAX_SEARCH_LIMIT, Math.max(1, rawLimit))
    : DEFAULT_SEARCH_LIMIT;

  if (messages.length === 0) {
    return {
      query,
      caseSensitive,
      totalMatches: 0,
      matches: [],
    };
  }

  const encodedMessages = messages.map(entry => sm.encodeUtf8(entry.text));
  let totalLength = encodedMessages.length - 1;
  for (const encoded of encodedMessages) {
    totalLength += encoded.length;
  }

  // Build one plain Uint8Array (never Buffer) with 0x00 separators between messages.
  const buffer = new Uint8Array(totalLength);
  const messageStarts: number[] = new Array<number>(encodedMessages.length);

  let offset = 0;
  for (let i = 0; i < encodedMessages.length; i++) {
    const bytes = encodedMessages[i]!;
    messageStarts[i] = offset;
    buffer.set(bytes, offset);
    offset += bytes.length;

    if (i < encodedMessages.length - 1) {
      buffer[offset] = SEPARATOR_BYTE;
      offset += 1;
    }
  }

  const searchBuffer = caseSensitive ? buffer : asciiLowercaseBytes(buffer);
  const queryBytes = caseSensitive ? rawQueryBytes : asciiLowercaseBytes(rawQueryBytes);
  const positions = searchBytes(sm, searchBuffer, queryBytes, algorithm);

  const hitsByMessage = new Map<number, { firstLocalByteOffset: number; matchCount: number }>();

  for (const pos of positions) {
    const messageIndex = sm.offsetToMessage(messageStarts, pos);
    if (messageIndex < 0 || messageIndex >= messages.length) continue;

    const localByteOffset = pos - messageStarts[messageIndex]!;
    const existing = hitsByMessage.get(messageIndex);
    if (existing) {
      existing.matchCount += 1;
    } else {
      hitsByMessage.set(messageIndex, { firstLocalByteOffset: localByteOffset, matchCount: 1 });
    }
  }

  const allHitEntries = Array.from(hitsByMessage.entries());
  const recentHits = allHitEntries.slice(-limit).reverse();

  const matches: ChatHistoryMatch[] = recentHits.map(([messageIndex, hit]) => {
    const entry = messages[messageIndex]!;
    const match: ChatHistoryMatch = {
      id: entry.id,
      timestamp: entry.timestamp,
      role: entry.role,
      snippet: buildUtf8SafeSnippet(entry.text, hit.firstLocalByteOffset, queryBytes.length),
      text: entry.text,
      matchCount: hit.matchCount,
      sessionId: getEntrySessionId(entry),
    };
    return match;
  });

  return {
    query,
    caseSensitive,
    totalMatches: allHitEntries.length,
    matches,
  };
}

export class ChatHistoryStore {
  private readonly customFilePath: string | null;
  private entries: ChatHistoryEntry[] = [];
  private loaded = false;
  private writeQueue: Promise<void> = Promise.resolve();
  private activeSessionId: string;

  constructor(filePath?: string, initialSessionId?: string) {
    this.customFilePath = filePath ?? null;
    this.activeSessionId = normalizeSessionId(initialSessionId) ?? randomUUID();
  }

  getFilePath(): string {
    return this.customFilePath ?? resolveDefaultHistoryPath();
  }

  getActiveSessionId(): string {
    return this.activeSessionId;
  }

  startNewSession(sessionId?: string): string {
    this.activeSessionId = normalizeSessionId(sessionId) ?? randomUUID();
    return this.activeSessionId;
  }

  setActiveSessionId(sessionId: string): string {
    const trimmed = sessionId.trim();
    if (!trimmed) {
      throw new Error('Session ID must be a non-empty string.');
    }
    this.activeSessionId = trimmed;
    return this.activeSessionId;
  }

  private async readEntriesFromDisk(): Promise<ChatHistoryEntry[]> {
    const filePath = this.getFilePath();
    let content: string;

    try {
      content = await fs.readFile(filePath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return [];
      }
      throw error;
    }

    const parsed: ChatHistoryEntry[] = [];
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;

      try {
        const entry: unknown = JSON.parse(line);
        if (isValidHistoryEntry(entry)) {
          parsed.push(entry);
        }
      } catch {
        // Ignore corrupted or partially written lines so history remains readable.
      }
    }

    return parsed;
  }

  private async writeEntriesToDisk(entries: readonly ChatHistoryEntry[]): Promise<void> {
    const filePath = this.getFilePath();
    if (entries.length === 0) {
      await fs.rm(filePath, { force: true });
      return;
    }

    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const temporaryFile = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
    const serialized = `${entries.map(entry => JSON.stringify(entry)).join('\n')}\n`;
    await fs.writeFile(temporaryFile, serialized, 'utf8');
    await fs.rename(temporaryFile, filePath);
  }

  async load(): Promise<ChatHistoryEntry[]> {
    await this.writeQueue;
    this.entries = await this.readEntriesFromDisk();
    this.loaded = true;
    return [...this.entries];
  }

  async getMessages(options: { reload?: boolean } = {}): Promise<ChatHistoryEntry[]> {
    if (!this.loaded || options.reload) {
      return this.load();
    }

    await this.writeQueue;
    return [...this.entries];
  }

  async append(
    role: ChatHistoryRole,
    text: string,
    options: { id?: string; timestamp?: string; sessionId?: string } = {}
  ): Promise<ChatHistoryEntry> {
    const entry: ChatHistoryEntry = {
      id: options.id ?? randomUUID(),
      timestamp: options.timestamp ?? new Date().toISOString(),
      role,
      text,
      sessionId: normalizeSessionId(options.sessionId) ?? this.activeSessionId,
    };

    const writeTask = this.writeQueue.then(async () => {
      const filePath = this.getFilePath();
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.appendFile(filePath, `${JSON.stringify(entry)}\n`, 'utf8');

      if (this.loaded) {
        this.entries.push(entry);
      }
    });

    this.writeQueue = writeTask.catch(() => {
      // Keep the write queue usable if a single write fails.
    });

    await writeTask;
    return entry;
  }

  async appendTurn(
    userText: string,
    assistantText: string,
    options: { userTimestamp?: string; assistantTimestamp?: string; sessionId?: string } = {}
  ): Promise<ChatHistoryEntry[]> {
    const appended: ChatHistoryEntry[] = [];
    const sessionId = normalizeSessionId(options.sessionId) ?? this.activeSessionId;

    if (userText.trim()) {
      appended.push(
        await this.append('user', userText, {
          sessionId,
          ...(options.userTimestamp ? { timestamp: options.userTimestamp } : {}),
        })
      );
    }

    if (assistantText.trim()) {
      appended.push(
        await this.append('assistant', assistantText, {
          sessionId,
          ...(options.assistantTimestamp ? { timestamp: options.assistantTimestamp } : {}),
        })
      );
    }

    return appended;
  }

  async listSessions(options: { reload?: boolean } = {}): Promise<ChatSessionSummary[]> {
    const messages = await this.getMessages(options);
    const grouped = new Map<string, ChatHistoryEntry[]>();

    for (const entry of messages) {
      const sessionId = getEntrySessionId(entry);
      const list = grouped.get(sessionId);
      if (list) {
        list.push(entry);
      } else {
        grouped.set(sessionId, [entry]);
      }
    }

    const summaries: ChatSessionSummary[] = [];
    for (const [id, sessionMessages] of grouped.entries()) {
      const first = sessionMessages[0]!;
      const last = sessionMessages[sessionMessages.length - 1]!;
      summaries.push({
        id,
        title: buildSessionTitle(sessionMessages),
        preview: summarizeLine(last.text, MAX_SESSION_PREVIEW_CHARS),
        createdAt: first.timestamp,
        updatedAt: last.timestamp,
        messageCount: sessionMessages.length,
      });
    }

    summaries.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    return summaries;
  }

  async getSession(
    sessionId: string,
    options: { reload?: boolean } = {}
  ): Promise<ChatSessionDetail | null> {
    const targetId = sessionId.trim();
    if (!targetId) return null;

    const messages = await this.getMessages(options);
    const sessionMessages = messages.filter(entry => getEntrySessionId(entry) === targetId);
    if (sessionMessages.length === 0) return null;

    const first = sessionMessages[0]!;
    const last = sessionMessages[sessionMessages.length - 1]!;

    return {
      id: targetId,
      title: buildSessionTitle(sessionMessages),
      createdAt: first.timestamp,
      updatedAt: last.timestamp,
      messages: sessionMessages,
    };
  }

  async deleteSession(sessionId: string): Promise<{ deletedCount: number }> {
    const targetId = normalizeSessionId(sessionId);
    if (!targetId) {
      return { deletedCount: 0 };
    }

    let deletedCount = 0;

    const deleteTask = this.writeQueue.then(async () => {
      const current = await this.readEntriesFromDisk();
      const remaining = current.filter(entry => getEntrySessionId(entry) !== targetId);
      deletedCount = current.length - remaining.length;

      if (deletedCount > 0) {
        await this.writeEntriesToDisk(remaining);
      }

      this.entries = remaining;
      this.loaded = true;

      if (this.activeSessionId === targetId) {
        this.activeSessionId = randomUUID();
      }
    });

    this.writeQueue = deleteTask.catch(() => {
      // Keep the write queue usable if a single write fails.
    });

    await deleteTask;
    return { deletedCount };
  }

  async clearAll(): Promise<{ deletedCount: number }> {
    let deletedCount = 0;

    const clearTask = this.writeQueue.then(async () => {
      const current = await this.readEntriesFromDisk();
      deletedCount = current.length;
      await this.writeEntriesToDisk([]);
      this.entries = [];
      this.loaded = true;
      this.activeSessionId = randomUUID();
    });

    this.writeQueue = clearTask.catch(() => {
      // Keep the write queue usable if a single write fails.
    });

    await clearTask;
    return { deletedCount };
  }

  async search(
    query: string,
    options: ChatHistorySearchOptions & { reload?: boolean } = {}
  ): Promise<ChatHistorySearchResult> {
    const messages = await this.getMessages(
      options.reload !== undefined ? { reload: options.reload } : {}
    );
    return searchHistoryMessages(messages, query, options);
  }
}

let defaultHistoryStore = new ChatHistoryStore();

export function getChatHistoryStore(): ChatHistoryStore {
  return defaultHistoryStore;
}

export function setChatHistoryStore(store: ChatHistoryStore): void {
  defaultHistoryStore = store;
}
