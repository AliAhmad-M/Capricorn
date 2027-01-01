import { globalShortcut } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildSystemPrompt, cleanTextForSpeech, isAbortError } from '../src/main/brain';
import { createShortcutManager, normalizeAccelerator } from '../src/main/lifecycle/shortcuts';
import { createConfirmationBroker } from '../src/main/tools/confirmations';

afterEach(() => {
  vi.clearAllMocks();
});

describe('ShortcutManager & normalizeAccelerator', () => {
  it('validates and normalizes valid Electron accelerators', () => {
    expect(normalizeAccelerator('Alt+Space', 'Alt+Space')).toBe('Alt+Space');
    expect(normalizeAccelerator('CommandOrControl+Shift+K', 'Alt+Space')).toBe(
      'CommandOrControl+Shift+K'
    );
    expect(() => normalizeAccelerator('Space', 'Alt+Space')).toThrow(/modifier/i);
    expect(() => normalizeAccelerator('Alt+Shift', 'Alt+Space')).toThrow(/non-modifier/i);
  });

  it('registers toggle always and binds summon shortcut only while hidden to tray', () => {
    const onSummonMini = vi.fn();
    const manager = createShortcutManager({
      onToggleView: vi.fn(),
      onSummonMini,
    });

    const first = manager.apply({
      toggleViewShortcut: 'CommandOrControl+Alt+C',
      summonMiniShortcut: 'CommandOrControl+Space',
    });
    expect(first).toEqual({ toggleViewRegistered: true, summonMiniRegistered: true });
    // Tested availability then immediately released since app is visible
    expect(globalShortcut.register).toHaveBeenCalledWith(
      'CommandOrControl+Alt+C',
      expect.any(Function)
    );
    expect(globalShortcut.unregister).toHaveBeenCalledWith('CommandOrControl+Space');

    vi.clearAllMocks();
    manager.setSummonActive(true);
    expect(globalShortcut.register).toHaveBeenCalledWith('CommandOrControl+Space', onSummonMini);

    vi.clearAllMocks();
    manager.setSummonActive(false);
    expect(globalShortcut.unregister).toHaveBeenCalledWith('CommandOrControl+Space');

    vi.clearAllMocks();
    manager.setSummonActive(true);
    manager.apply({
      toggleViewShortcut: 'CommandOrControl+Alt+V',
      summonMiniShortcut: 'Alt+K',
    });
    expect(globalShortcut.unregister).toHaveBeenCalledWith('CommandOrControl+Alt+C');
    expect(globalShortcut.unregister).toHaveBeenCalledWith('CommandOrControl+Space');
  });
});

describe('ConfirmationBroker', () => {
  it('resolves allow, deny, and remembers allow-session for non-destructive writes', async () => {
    const requested: string[] = [];
    const resolved: string[] = [];
    const broker = createConfirmationBroker({
      onRequest: req => {
        requested.push(req.id);
        broker.respond(req.id, 'allow-session');
      },
      onResolved: id => resolved.push(id),
    });

    const first = await broker.request({
      toolName: 'write_text_file',
      title: 'Create file',
      detail: 'C:\\notes.txt',
      risk: 'write',
    });
    expect(first).toBe(true);
    expect(requested).toHaveLength(1);
    expect(resolved).toHaveLength(1);

    // Second call for same non-destructive tool should auto-approve without prompting again
    const second = await broker.request({
      toolName: 'write_text_file',
      title: 'Create file',
      detail: 'C:\\other.txt',
      risk: 'write',
    });
    expect(second).toBe(true);
    expect(requested).toHaveLength(1);
  });

  it('auto-denies pending confirmation when AbortSignal aborts', async () => {
    const resolved: string[] = [];
    const broker = createConfirmationBroker({
      onRequest: () => undefined,
      onResolved: id => resolved.push(id),
    });

    const controller = new AbortController();
    const pending = broker.request(
      {
        toolName: 'delete_item',
        title: 'Move to Recycle Bin',
        detail: 'C:\\temp.txt',
        risk: 'destructive',
      },
      controller.signal
    );

    expect(broker.hasPending()).toBe(true);
    controller.abort();
    expect(await pending).toBe(false);
    expect(broker.hasPending()).toBe(false);
    expect(resolved).toHaveLength(1);
  });
});

describe('Dual-channel speech sanitization & cancellation helpers', () => {
  it('strips markdown formatting and code fences before speech synthesis', () => {
    const cleaned = cleanTextForSpeech(
      'Check **this** [link](https://example.com) and `code` ```ts\nconst x = 1;\n``` done!'
    );
    expect(cleaned).not.toContain('**');
    expect(cleaned).not.toContain('https://example.com');
    expect(cleaned).not.toContain('const x = 1');
    expect(cleaned).toContain('Check this link and code');
  });

  it('enables visual Markdown instructions when speech is muted', () => {
    const mutedPrompt = buildSystemPrompt({ speechEnabled: false }, ['web_search']);
    const spokenPrompt = buildSystemPrompt({ speechEnabled: true }, ['web_search']);
    expect(mutedPrompt).toContain('SPEECH MUTED');
    expect(spokenPrompt).not.toContain('SPEECH MUTED');
  });

  it('identifies abort errors accurately', () => {
    const err = new Error('Request was aborted.');
    err.name = 'AbortError';
    expect(isAbortError(err)).toBe(true);
    expect(isAbortError(new Error('Network down'))).toBe(false);
  });
});
