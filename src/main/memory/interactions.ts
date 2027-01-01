import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import type { InteractionKind } from '../../shared/types';

const MEMORY_FILENAME = 'interaction-memory.json';
const MAX_RECENT_ENTRIES = 30;
const RECENT_WINDOW_MS = 10 * 60_000;

export const INTERACTION_KINDS: readonly InteractionKind[] = [
  'poke',
  'poke_hard',
  'headpat',
  'drag',
  'shake',
  'toss',
  'corner',
  'konami',
];

export type InteractionCounts = Record<InteractionKind, number>;

export interface RecentInteractionEntry {
  kind: InteractionKind;
  at: number;
}

export interface InteractionMemoryData {
  totals: InteractionCounts;
  recent: RecentInteractionEntry[];
  lastUpdatedAt: number;
}

function emptyCounts(): InteractionCounts {
  return {
    poke: 0,
    poke_hard: 0,
    headpat: 0,
    drag: 0,
    shake: 0,
    toss: 0,
    corner: 0,
    konami: 0,
  };
}

export function isInteractionKind(value: unknown): value is InteractionKind {
  return typeof value === 'string' && (INTERACTION_KINDS as readonly string[]).includes(value);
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

export function resolveDefaultInteractionMemoryPath(): string {
  try {
    const electronApp = getElectronApp();
    if (electronApp?.getPath) {
      return path.join(electronApp.getPath('userData'), MEMORY_FILENAME);
    }
  } catch {
    // Fall back to user-scoped folder outside Electron main.
  }

  return path.join(os.homedir(), '.capricorn', MEMORY_FILENAME);
}

function normalizeData(raw: unknown): InteractionMemoryData {
  const totals = emptyCounts();
  let recent: RecentInteractionEntry[] = [];
  let lastUpdatedAt = 0;

  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    if (record['totals'] && typeof record['totals'] === 'object') {
      const rawTotals = record['totals'] as Record<string, unknown>;
      for (const kind of INTERACTION_KINDS) {
        const value = rawTotals[kind];
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
          totals[kind] = Math.floor(value);
        }
      }
    }

    if (Array.isArray(record['recent'])) {
      recent = record['recent']
        .filter((item): item is RecentInteractionEntry => {
          if (!item || typeof item !== 'object') return false;
          const entry = item as Record<string, unknown>;
          return (
            isInteractionKind(entry['kind']) &&
            typeof entry['at'] === 'number' &&
            Number.isFinite(entry['at']) &&
            entry['at'] > 0
          );
        })
        .slice(-MAX_RECENT_ENTRIES);
    }

    if (typeof record['lastUpdatedAt'] === 'number' && Number.isFinite(record['lastUpdatedAt'])) {
      lastUpdatedAt = record['lastUpdatedAt'];
    }
  }

  return { totals, recent, lastUpdatedAt };
}

function pluralize(count: number, singular: string, plural: string): string {
  return count === 1 ? singular : `${count} ${plural}`;
}

function formatRecentSummary(
  entries: readonly RecentInteractionEntry[],
  now: number
): string | null {
  const active = entries.filter(
    entry => now - entry.at <= RECENT_WINDOW_MS && entry.at <= now + 5_000
  );
  if (active.length === 0) return null;

  const counts = emptyCounts();
  let latestAt = 0;
  for (const entry of active) {
    counts[entry.kind] += 1;
    if (entry.at > latestAt) latestAt = entry.at;
  }

  const phrases: string[] = [];
  if (counts.headpat > 0) {
    phrases.push(
      counts.headpat === 1 ? 'gave you a headpat' : `gave you ${counts.headpat} headpats`
    );
  }
  const totalPokes = counts.poke + counts.poke_hard;
  if (totalPokes > 0) {
    if (counts.poke_hard > 0) {
      phrases.push(`poke-spammed you (${pluralize(totalPokes, 'poke', 'pokes')})`);
    } else {
      phrases.push(totalPokes === 1 ? 'poked you' : `poked you ${totalPokes} times`);
    }
  }
  if (counts.toss > 0) {
    phrases.push(
      counts.toss === 1
        ? 'tossed you across the screen'
        : `tossed you across the screen ${counts.toss} times`
    );
  }
  if (counts.shake > 0) {
    phrases.push(counts.shake === 1 ? 'shook you dizzy' : `shook you dizzy ${counts.shake} times`);
  }
  if (counts.corner > 0) {
    phrases.push('stuck you in a corner');
  }
  if (counts.drag > 0 && counts.toss === 0 && counts.shake === 0 && counts.corner === 0) {
    phrases.push('dragged you around');
  }
  if (counts.konami > 0) {
    phrases.push('triggered the Konami code');
  }

  if (phrases.length === 0) return null;

  const ageSec = Math.max(0, Math.round((now - latestAt) / 1000));
  const when =
    ageSec < 45
      ? 'just now'
      : ageSec < 120
        ? 'about a minute ago'
        : `${Math.round(ageSec / 60)} minutes ago`;

  const joined =
    phrases.length === 1
      ? phrases[0]!
      : `${phrases.slice(0, -1).join(', ')} and ${phrases[phrases.length - 1]!}`;

  return `Recently (${when}): the user ${joined}.`;
}

function formatHabitSummary(totals: InteractionCounts): string | null {
  const totalAll = INTERACTION_KINDS.reduce((sum, kind) => sum + totals[kind], 0);
  if (totalAll < 3) return null;

  const gentleScore = totals.headpat * 2;
  const roughCount = totals.poke + totals.poke_hard + totals.shake + totals.toss + totals.corner;
  const roughScore =
    totals.poke + totals.poke_hard * 2 + totals.shake * 2 + totals.toss * 2 + totals.corner;

  const highlights: string[] = [];
  if (totals.headpat >= 2) highlights.push('headpats');
  if (totals.poke + totals.poke_hard >= 2) highlights.push('pokes');
  if (totals.toss >= 2) highlights.push('tossing you across the screen');
  if (totals.shake >= 2) highlights.push('shaking you dizzy');
  if (totals.corner >= 2) highlights.push('dropping you in corners');
  if (totals.konami >= 2) highlights.push('the Konami code');

  const detail = highlights.length > 0 ? ` (${highlights.slice(0, 3).join(', ')})` : '';

  if (gentleScore > 0 && (roughScore === 0 || gentleScore >= roughScore * 1.6)) {
    return `Overall habit: usually gentle and affectionate with you${detail}.`;
  }
  if (roughScore > 0 && (gentleScore === 0 || roughScore >= gentleScore * 1.8)) {
    return `Overall habit: loves teasing and messing with you${detail}.`;
  }
  if (totals.headpat > 0 && roughCount > 0) {
    return `Overall habit: playful mix of affection and teasing${detail}.`;
  }
  return `Overall habit: likes fiddling with your portrait${detail}.`;
}

export class InteractionMemoryStore {
  private readonly filePath: string;
  private data: InteractionMemoryData = {
    totals: emptyCounts(),
    recent: [],
    lastUpdatedAt: 0,
  };
  private loaded = false;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(filePath: string = resolveDefaultInteractionMemoryPath()) {
    this.filePath = filePath;
  }

  getPath(): string {
    return this.filePath;
  }

  async load(): Promise<InteractionMemoryData> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      this.data = normalizeData(JSON.parse(raw));
    } catch {
      this.data = {
        totals: emptyCounts(),
        recent: [],
        lastUpdatedAt: 0,
      };
    }
    this.loaded = true;
    return this.getSnapshot();
  }

  getSnapshot(): InteractionMemoryData {
    return {
      totals: { ...this.data.totals },
      recent: this.data.recent.map(entry => ({ ...entry })),
      lastUpdatedAt: this.data.lastUpdatedAt,
    };
  }

  record(kind: InteractionKind, now: number = Date.now()): Promise<void> {
    this.data.totals[kind] += 1;
    this.data.recent.push({ kind, at: now });
    if (this.data.recent.length > MAX_RECENT_ENTRIES) {
      this.data.recent = this.data.recent.slice(-MAX_RECENT_ENTRIES);
    }
    this.data.lastUpdatedAt = now;
    this.loaded = true;

    const payload = JSON.stringify(this.data, null, 2);
    this.writeChain = this.writeChain
      .then(async () => {
        await fs.mkdir(path.dirname(this.filePath), { recursive: true });
        await fs.writeFile(this.filePath, payload, 'utf8');
      })
      .catch(error => {
        console.error('[capri:memory] failed to save interaction memory:', error);
      });

    return this.writeChain;
  }

  formatPromptContext(now: number = Date.now()): string | null {
    const lines: string[] = [];
    const recentLine = formatRecentSummary(this.data.recent, now);
    const habitLine = formatHabitSummary(this.data.totals);
    if (recentLine) lines.push(`- ${recentLine}`);
    if (habitLine) lines.push(`- ${habitLine}`);
    return lines.length > 0 ? lines.join('\n') : null;
  }

  isLoaded(): boolean {
    return this.loaded;
  }
}

let defaultStore: InteractionMemoryStore | null = null;

export function getInteractionMemoryStore(): InteractionMemoryStore {
  defaultStore ??= new InteractionMemoryStore();
  return defaultStore;
}
