import { globalShortcut } from 'electron';

import { DEFAULT_SUMMON_MINI_SHORTCUT, DEFAULT_TOGGLE_SHORTCUT } from '../../shared/constants';
import type { ShortcutRegistrationStatus } from '../../shared/types';

export interface ShortcutHandlers {
  onToggleView: () => void;
  onSummonMini: () => void;
}

export interface ShortcutConfig {
  toggleViewShortcut: string;
  summonMiniShortcut: string;
}

export interface ShortcutManager {
  apply: (config: ShortcutConfig) => ShortcutRegistrationStatus;
  setSummonActive: (active: boolean) => void;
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
    throw new Error('Shortcut must include at least one modifier key (e.g. Ctrl+Space).');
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
  let registeredSummon: string | null = null;
  let configuredToggle: string | null = null;
  let configuredSummon: string | null = null;
  let summonActive = false;
  let status: ShortcutRegistrationStatus = {
    toggleViewRegistered: false,
    summonMiniRegistered: false,
  };

  function safeUnregister(accelerator: string | null): void {
    if (!accelerator) return;
    try {
      globalShortcut.unregister(accelerator);
    } catch {
      // Ignore already-unregistered shortcut
    }
  }

  function registerSummonIfActive(): boolean {
    safeUnregister(registeredSummon);
    registeredSummon = null;

    if (!configuredSummon) return false;
    if (configuredSummon.toLowerCase() === configuredToggle?.toLowerCase()) {
      return false;
    }

    let ok = false;
    try {
      ok = globalShortcut.register(configuredSummon, handlers.onSummonMini);
      if (ok) {
        if (summonActive) {
          registeredSummon = configuredSummon;
        } else {
          // Only keep the summon shortcut bound while hidden to tray so other apps keep Ctrl+Space
          safeUnregister(configuredSummon);
        }
      }
    } catch {
      ok = false;
    }

    return ok;
  }

  function apply(config: ShortcutConfig): ShortcutRegistrationStatus {
    safeUnregister(registeredToggle);
    safeUnregister(registeredSummon);
    registeredToggle = null;
    registeredSummon = null;

    const toggleAcc = config.toggleViewShortcut.trim() || DEFAULT_TOGGLE_SHORTCUT;
    const summonAcc = config.summonMiniShortcut.trim() || DEFAULT_SUMMON_MINI_SHORTCUT;
    configuredToggle = toggleAcc;
    configuredSummon = summonAcc;

    let toggleOk = false;
    try {
      toggleOk = globalShortcut.register(toggleAcc, handlers.onToggleView);
      if (toggleOk) registeredToggle = toggleAcc;
    } catch {
      toggleOk = false;
    }

    const summonOk = registerSummonIfActive();

    status = {
      toggleViewRegistered: toggleOk,
      summonMiniRegistered: summonOk,
    };

    return { ...status };
  }

  function setSummonActive(active: boolean): void {
    if (summonActive === active) return;
    summonActive = active;

    if (!configuredSummon) return;

    if (!summonActive) {
      safeUnregister(registeredSummon);
      registeredSummon = null;
      return;
    }

    const ok = registerSummonIfActive();
    status = { ...status, summonMiniRegistered: ok };
  }

  return {
    apply,
    setSummonActive,
    getStatus: () => ({ ...status }),
    unregisterAll() {
      safeUnregister(registeredToggle);
      safeUnregister(registeredSummon);
      registeredToggle = null;
      registeredSummon = null;
      status = { toggleViewRegistered: false, summonMiniRegistered: false };
    },
  };
}
