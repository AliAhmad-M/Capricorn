import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

import { afterEach, describe, expect, it } from 'vitest';

import { defaultToolRegistry } from '../src/main/tools/registry';
import {
  convertUnit,
  deleteNote,
  evaluateMathExpression,
  listNotes,
  readNote,
  sanitizeNoteFilename,
  saveNote,
} from '../src/main/tools/utilities';

const tempDirs: string[] = [];

async function makeTempNotesDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'capricorn-notes-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Math & unit utilities', () => {
  it('evaluates arithmetic, powers, precedence, and math functions safely', () => {
    expect(evaluateMathExpression('2 + 3 * 4')).toBe(14);
    expect(evaluateMathExpression('(2 + 3) * 4')).toBe(20);
    expect(evaluateMathExpression('2 ^ 3 ^ 2')).toBe(512);
    expect(evaluateMathExpression('sqrt(144) + round(3.14159, 2)')).toBe(15.14);
    expect(evaluateMathExpression('-5 + max(2, 10)')).toBe(5);
  });

  it('rejects division by zero and unknown identifiers', () => {
    expect(() => evaluateMathExpression('10 / 0')).toThrow(/zero/i);
    expect(() => evaluateMathExpression('process.exit(1)')).toThrow();
  });

  it('converts temperature, length, mass, data, and time units', () => {
    expect(convertUnit(100, 'C', 'F').result).toBe(212);
    expect(convertUnit(32, 'F', 'C').result).toBe(0);
    expect(convertUnit(10, 'km', 'mi').result).toBeCloseTo(6.213712, 4);
    expect(convertUnit(2, 'GB', 'MB').result).toBe(2048);
    expect(convertUnit(1.5, 'hours', 'min').result).toBe(90);
    expect(() => convertUnit(5, 'km', 'kg')).toThrow(/Cannot convert/i);
  });
});

describe('Scratchpad notes', () => {
  it('sanitizes titles and supports save, append, read, list, and confirmed delete', async () => {
    const dir = await makeTempNotesDir();
    expect(sanitizeNoteFilename('../My Ideas!!.md')).toBe('My-Ideas.md');

    await saveNote('project-ideas', '- Build Phase 3', false, dir);
    await saveNote('project-ideas', '- Ship v0.5', true, dir);

    const content = await readNote('project-ideas', dir);
    expect(content).toContain('- Build Phase 3');
    expect(content).toContain('- Ship v0.5');

    const listed = await listNotes(dir);
    expect(listed).toContain('project-ideas');

    // Denied delete keeps the note
    const denied = await deleteNote('project-ideas', () => Promise.resolve(false), dir);
    expect(denied).toContain('Kept note');
    expect(await listNotes(dir)).toContain('project-ideas');

    // Approved delete removes the note
    const approved = await deleteNote('project-ideas', () => Promise.resolve(true), dir);
    expect(approved).toContain('Deleted note');
    expect(await listNotes(dir)).toContain('no saved notes');
  });
});

describe('Opt-in run_command guard & registry', () => {
  it('blocks run_command by default when shellCommandEnabled is false', async () => {
    const res = await defaultToolRegistry.executeCall(
      { function: { name: 'run_command', arguments: JSON.stringify({ command: 'echo hi' }) } },
      { shellCommandEnabled: false }
    );
    expect(res.ok).toBe(true);
    expect(res.result).toContain('disabled');
  });

  it('registers all desktop capability tools', () => {
    const names = defaultToolRegistry.getNames();
    for (const expected of [
      'get_audio_status',
      'set_system_volume',
      'control_media',
      'get_now_playing',
      'list_open_windows',
      'control_window',
      'system_power',
      'screen_brightness',
      'rescan_installed_apps',
      'read_clipboard',
      'write_clipboard',
      'capture_screen',
      'set_timer',
      'set_reminder',
      'watch_system_event',
      'list_schedules',
      'cancel_schedule',
      'run_command',
      'calculate',
      'save_note',
      'read_note',
      'list_notes',
      'delete_note',
    ]) {
      expect(names).toContain(expected);
    }
  });
});
