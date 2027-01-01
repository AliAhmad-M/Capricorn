import { globalShortcut } from 'electron';

import { DEFAULT_QUICK_ASK_SHORTCUT, DEFAULT_TOGGLE_SHORTCUT } from '../../shared/constants';
import type { ShortcutRegistrationStatus } from '../../shared/types';

export interface ShortcutHandlers {
  onToggleView: () => void;
  onQuickAsk: () => void;
}

export interface ShortcutConfig {
  toggleViewShortcut: string;
  quickAskShortcut: string;
}

export interface ShortcutManager {
  apply: (config: ShortcutConfig) => ShortcutRegistrationStatus;
  getStatus: () => ShortcutRegistrationStatus;
  unregisterAll: () => void;
}

const VALID_MODIFIERS = new Set([
  'command',
  'cmd',
  'control',
  'ctrl',
  'commandorcontrol',
  'cmdorctrl',
  'alt',
  'option',
  'altgr',
  'shift',
  'super',
  'meta',
]);

export function normalizeAccelerator(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const parts = trimmed
    .split('+')
    .map(p => p.trim())
    .filter(Boolean);
  if (parts.length < 2) {
    throw new Error('Shortcut must include at least one modifier key (e.g. Alt+Space).');
  }

  const key = parts[parts.length - 1]!;
  const modifiers = parts.slice(0, -1);
  if (!modifiers.every(mod => VALID_MODIFIERS.has(mod.toLowerCase()))) {
    throw new Error(`Invalid modifier in shortcut "${trimmed}".`);
  }
  if (VALID_MODIFIERS.has(key.toLowerCase())) {
    throw new Error('Shortcut must end with a non-modifier key.');
  }

  return parts.join('+');
}

export function createShortcutManager(handlers: ShortcutHandlers): ShortcutManager {
  let registeredToggle: string | null = null;
  let registeredQuickAsk: string | null = null;
  let status: ShortcutRegistrationStatus = {
    toggleViewRegistered: false,
    quickAskRegistered: false,
  };

  function safeUnregister(accelerator: string | null): void {
    if (!accelerator) return;
    try {
      globalShortcut.unregister(accelerator);
    } catch {
      // Ignore already-unregistered shortcut
    }
  }

  function apply(config: ShortcutConfig): ShortcutRegistrationStatus {
    safeUnregister(registeredToggle);
    safeUnregister(registeredQuickAsk);
    registeredToggle = null;
    registeredQuickAsk = null;

    const toggleAcc = config.toggleViewShortcut.trim() || DEFAULT_TOGGLE_SHORTCUT;
    const quickAskAcc = config.quickAskShortcut.trim() || DEFAULT_QUICK_ASK_SHORTCUT;

    let toggleOk = false;
    try {
      toggleOk = globalShortcut.register(toggleAcc, handlers.onToggleView);
      if (toggleOk) registeredToggle = toggleAcc;
    } catch {
      toggleOk = false;
    }

    let quickAskOk = false;
    if (quickAskAcc.toLowerCase() !== toggleAcc.toLowerCase()) {
      try {
        quickAskOk = globalShortcut.register(quickAskAcc, handlers.onQuickAsk);
        if (quickAskOk) registeredQuickAsk = quickAskAcc;
      } catch {
        quickAskOk = false;
      }
    }

    status = {
      toggleViewRegistered: toggleOk,
      quickAskRegistered: quickAskOk,
    };

    return { ...status };
  }

  return {
    apply,
    getStatus: () => ({ ...status }),
    unregisterAll() {
      safeUnregister(registeredToggle);
      safeUnregister(registeredQuickAsk);
      registeredToggle = null;
      registeredQuickAsk = null;
      status = { toggleViewRegistered: false, quickAskRegistered: false };
    },
  };
}
