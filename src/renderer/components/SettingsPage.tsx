import { useEffect, useState } from 'preact/hooks';

import { DEFAULT_SUMMON_MINI_SHORTCUT, DEFAULT_TOGGLE_SHORTCUT } from '../../shared/constants';
import type {
  AppIndexStats,
  InviteQuotaStatus,
  ProactiveFrequency,
  ProactiveSource,
  RendererSettings,
  UserGender,
} from '../../shared/types';
import { DirectoryPathsSection } from './DirectoryPathsSection';
import { ModelListEditor } from './ModelListEditor';
import { SecretKeyField } from './SecretKeyField';
import { ShortcutField } from './ShortcutField';
import { TimezoneSelect } from './TimezoneSelect';
import { ToggleSwitch } from './ToggleSwitch';

type SettingsTab = 'general' | 'ai' | 'voice' | 'apps' | 'files';

interface TabMeta {
  id: SettingsTab;
  label: string;
  subtitle: string;
}

const TABS: readonly TabMeta[] = [
  {
    id: 'general',
    label: 'General',
    subtitle: 'Profile, launch behavior, and regional settings.',
  },
  {
    id: 'ai',
    label: 'AI & Search',
    subtitle: 'LLM credentials, fallback models, and web search keys.',
  },
  {
    id: 'voice',
    label: 'Voice & Audio',
    subtitle: 'Speech synthesis, Fish Audio voice presets, and transcription models.',
  },
  {
    id: 'apps',
    label: 'Apps & Games',
    subtitle: 'Libraries, standalone executables, and custom launch nicknames.',
  },
  {
    id: 'files',
    label: 'Files',
    subtitle: 'Default working directory for Capri file tools.',
  },
];

function TabIcon({ id }: { id: SettingsTab }) {
  switch (id) {
    case 'general':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="8" r="4" />
          <path d="M5 20a7 7 0 0 1 14 0" />
        </svg>
      );
    case 'ai':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path d="M9 9h6v6H9zM9 1v3M15 1v3M9 20v3M15 20v3M20 9h3M20 15h3M1 9h3M1 15h3" />
        </svg>
      );
    case 'voice':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3m-4 0h8" />
        </svg>
      );
    case 'apps':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="3" width="7" height="7" />
          <rect x="14" y="3" width="7" height="7" />
          <rect x="3" y="14" width="7" height="7" />
          <rect x="14" y="14" width="7" height="7" />
        </svg>
      );
    case 'files':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3.5 6.5h6l2 2H20a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10a1 1 0 0 1 .5-1Z" />
        </svg>
      );
  }
}

interface SettingsPageProps {
  settings: RendererSettings | null;
  onSettingsUpdated: (next: RendererSettings) => void;
  onRefreshSettings: () => Promise<void>;
  onClose: () => void;
}

export function SettingsPage({
  settings,
  onSettingsUpdated,
  onRefreshSettings,
  onClose,
}: SettingsPageProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [userName, setUserName] = useState(settings?.userName ?? '');
  const [userNameFeedback, setUserNameFeedback] = useState<{
    text: string;
    kind: 'ok' | 'error';
  } | null>(null);
  const [userGenderErr, setUserGenderErr] = useState('');
  const [requireStartErr, setRequireStartErr] = useState('');
  const [startInMiniErr, setStartInMiniErr] = useState('');
  const [minimizeToTrayErr, setMinimizeToTrayErr] = useState('');
  const [launchAtLoginErr, setLaunchAtLoginErr] = useState('');
  const [proactiveErr, setProactiveErr] = useState('');
  const [proactiveTestMsg, setProactiveTestMsg] = useState<{
    text: string;
    kind: 'ok' | 'error';
  } | null>(null);
  const [proactiveTesting, setProactiveTesting] = useState(false);
  const [speechErr, setSpeechErr] = useState('');
  const [uiSoundsErr, setUiSoundsErr] = useState('');
  const [fishVoiceId, setFishVoiceId] = useState(settings?.fishVoiceId ?? '');
  const [fishVoiceFeedback, setFishVoiceFeedback] = useState<{
    text: string;
    kind: 'ok' | 'error';
  } | null>(null);
  const [proxyUrl, setProxyUrl] = useState(settings?.proxyUrl ?? '');
  const [proxyUrlFeedback, setProxyUrlFeedback] = useState<{
    text: string;
    kind: 'ok' | 'error';
  } | null>(null);
  const [checkingQuota, setCheckingQuota] = useState(false);
  const [quotaFeedback, setQuotaFeedback] = useState<{
    text: string;
    kind: 'ok' | 'error';
  } | null>(null);
  const [startDirFeedback, setStartDirFeedback] = useState<{
    text: string;
    kind: 'ok' | 'error';
  } | null>(null);
  const [shellCmdErr, setShellCmdErr] = useState('');
  const [appIndexStats, setAppIndexStats] = useState<AppIndexStats | null>(null);
  const [rescanningApps, setRescanningApps] = useState(false);
  const [appRescanFeedback, setAppRescanFeedback] = useState<{
    text: string;
    kind: 'ok' | 'error';
  } | null>(null);

  useEffect(() => {
    void window.capriSettings
      ?.getAppIndexStats()
      .then(stats => setAppIndexStats(stats))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    setUserName(settings?.userName ?? '');
    setFishVoiceId(settings?.fishVoiceId ?? '');
    setProxyUrl(settings?.proxyUrl ?? '');
  }, [settings?.userName, settings?.fishVoiceId, settings?.proxyUrl]);

  // Close settings on Escape (unless typing inside an input or dropdown caught it first)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        const active = document.activeElement;
        if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
          (active as HTMLElement).blur();
          return;
        }
        event.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const api = window.capriSettings;
  const activeMeta = TABS.find(tab => tab.id === activeTab) ?? TABS[0]!;

  if (!settings || !api) {
    return (
      <main id="settings-page" class="cfg-shell">
        <div class="frame quiet cfg-frame">
          <div class="frame-inner cfg-loading">
            <span class="panel-title">SYSTEM SETTINGS</span>
            <p class="cfg-row-desc">Loading configuration...</p>
            <button class="cfg-btn cfg-btn--ghost" type="button" onClick={onClose}>
              Back to Capricorn
            </button>
          </div>
        </div>
      </main>
    );
  }

  const saveUserName = async () => {
    const trimmed = userName.trim();
    if (trimmed === settings.userName) return;
    try {
      const updated = await api.setUserName(trimmed);
      onSettingsUpdated(updated);
      setUserNameFeedback({ text: 'Saved', kind: 'ok' });
      setTimeout(() => setUserNameFeedback(null), 1800);
    } catch (error) {
      setUserName(settings.userName);
      setUserNameFeedback({
        text: (error as Error).message || "Couldn't save name",
        kind: 'error',
      });
    }
  };

  const saveUserGender = async (gender: UserGender) => {
    setUserGenderErr('');
    try {
      const updated = await api.setUserGender(gender);
      onSettingsUpdated(updated);
    } catch (error) {
      setUserGenderErr((error as Error).message || "Couldn't save gender");
    }
  };

  const toggleRequireStart = async (checked: boolean) => {
    setRequireStartErr('');
    try {
      const result = await api.setRequireStart(checked);
      onSettingsUpdated({ ...settings, requireStart: result.requireStart });
    } catch (error) {
      setRequireStartErr((error as Error).message || "Couldn't save setting");
    }
  };

  const toggleStartInMini = async (checked: boolean) => {
    setStartInMiniErr('');
    try {
      const result = await api.setStartInMini(checked);
      onSettingsUpdated({ ...settings, startInMini: result.startInMini });
    } catch (error) {
      setStartInMiniErr((error as Error).message || "Couldn't save setting");
    }
  };

  const toggleMinimizeToTray = async (checked: boolean) => {
    setMinimizeToTrayErr('');
    try {
      const result = await api.setMinimizeToTray(checked);
      onSettingsUpdated({ ...settings, minimizeToTray: result.minimizeToTray });
    } catch (error) {
      setMinimizeToTrayErr((error as Error).message || "Couldn't save setting");
    }
  };

  const toggleLaunchAtLogin = async (checked: boolean) => {
    setLaunchAtLoginErr('');
    try {
      const result = await api.setLaunchAtLogin(checked);
      onSettingsUpdated({ ...settings, launchAtLogin: result.launchAtLogin });
    } catch (error) {
      setLaunchAtLoginErr((error as Error).message || "Couldn't save setting");
    }
  };

  const toggleUiSoundsEnabled = async (checked: boolean) => {
    setUiSoundsErr('');
    try {
      const result = await api.setUiSoundsEnabled(checked);
      onSettingsUpdated({ ...settings, uiSoundsEnabled: result.uiSoundsEnabled });
    } catch (error) {
      setUiSoundsErr((error as Error).message || "Couldn't save setting");
    }
  };

  const toggleShellCommandEnabled = async (checked: boolean) => {
    setShellCmdErr('');
    try {
      const result = await api.setShellCommandEnabled(checked);
      onSettingsUpdated({ ...settings, shellCommandEnabled: result.shellCommandEnabled });
    } catch (error) {
      setShellCmdErr((error as Error).message || "Couldn't save setting");
    }
  };

  const handleRescanApps = async () => {
    if (rescanningApps) return;
    setRescanningApps(true);
    setAppRescanFeedback(null);
    try {
      const stats = await api.rescanInstalledApps();
      setAppIndexStats(stats);
      setAppRescanFeedback({
        text: `Found ${stats.games} games & ${stats.software} apps`,
        kind: 'ok',
      });
    } catch (error) {
      setAppRescanFeedback({
        text: (error as Error).message || 'Rescan failed',
        kind: 'error',
      });
    } finally {
      setRescanningApps(false);
    }
  };

  const updateProactive = async (patch: {
    proactiveEnabled?: boolean;
    proactiveFrequency?: ProactiveFrequency;
    proactiveSource?: ProactiveSource;
  }) => {
    setProactiveErr('');
    try {
      const result = await api.setProactive(patch);
      onSettingsUpdated({ ...settings, ...result });
    } catch (error) {
      setProactiveErr((error as Error).message || "Couldn't save proactive setting");
    }
  };

  const triggerProactiveNow = async () => {
    if (proactiveTesting || !window.capri) return;
    setProactiveTesting(true);
    setProactiveTestMsg(null);
    try {
      const res = await window.capri.triggerProactiveTest();
      if (res.ok) {
        setProactiveTestMsg({
          text: res.text ? `“${res.text}”` : 'Sent!',
          kind: 'ok',
        });
      } else {
        setProactiveTestMsg({
          text: res.error && res.error.length > 0 ? res.error : 'Busy right now',
          kind: 'error',
        });
      }
    } catch (error) {
      setProactiveTestMsg({
        text: (error as Error).message || 'Could not trigger line',
        kind: 'error',
      });
    } finally {
      setProactiveTesting(false);
    }
  };

  const toggleSpeechEnabled = async (checked: boolean) => {
    setSpeechErr('');
    try {
      const result = await api.setSpeechEnabled(checked);
      onSettingsUpdated({ ...settings, speechEnabled: result.speechEnabled });
    } catch (error) {
      setSpeechErr((error as Error).message || "Couldn't update speech");
    }
  };

  const saveFishVoiceId = async () => {
    const trimmed = fishVoiceId.trim();
    try {
      const result = await api.setFishVoiceId(trimmed);
      onSettingsUpdated({ ...settings, fishVoiceId: result.fishVoiceId });
      setFishVoiceFeedback({
        text: result.fishVoiceId ? 'Voice ID saved' : "Reset to Capri's default voice",
        kind: 'ok',
      });
      setTimeout(() => setFishVoiceFeedback(null), 2000);
    } catch (error) {
      setFishVoiceFeedback({
        text: (error as Error).message || "Couldn't save voice ID",
        kind: 'error',
      });
    }
  };

  const formatQuotaSummary = (quota: InviteQuotaStatus): { text: string; kind: 'ok' | 'error' } => {
    if (!quota.valid) {
      return {
        text: quota.error && quota.error.length > 0 ? quota.error : 'Invite code is not active.',
        kind: 'error',
      };
    }
    const label = quota.label ? `${quota.label} · ` : '';
    const r = quota.remaining;
    const l = quota.limits;
    if (r && l) {
      return {
        text: `${label}Chat ${r.chat}/${l.chat} · TTS ${r.tts}/${l.tts} · Voice ${r.stt}/${l.stt} left today`,
        kind: 'ok',
      };
    }
    return { text: `${label}Invite active`, kind: 'ok' };
  };

  const saveProxyUrl = async (value: string) => {
    setProxyUrlFeedback(null);
    try {
      const result = await api.setProxyAccess({ proxyUrl: value.trim() });
      onSettingsUpdated({
        ...settings,
        proxyUrl: result.proxyUrl,
        effectiveProxyUrl: result.effectiveProxyUrl,
        hasBrainAccess: result.hasBrainAccess,
      });
      setProxyUrl(result.proxyUrl);
      setProxyUrlFeedback({
        text: result.proxyUrl ? 'Proxy URL saved' : 'Using default proxy URL',
        kind: 'ok',
      });
      if (result.quota) setQuotaFeedback(formatQuotaSummary(result.quota));
      setTimeout(() => setProxyUrlFeedback(null), 2200);
    } catch (error) {
      setProxyUrlFeedback({
        text: (error as Error).message || "Couldn't save proxy URL",
        kind: 'error',
      });
    }
  };

  const checkInviteQuota = async () => {
    if (checkingQuota) return;
    setCheckingQuota(true);
    setQuotaFeedback(null);
    try {
      const status = await api.checkInviteStatus();
      setQuotaFeedback(formatQuotaSummary(status));
    } catch (error) {
      setQuotaFeedback({
        text: (error as Error).message || 'Could not check invite status',
        kind: 'error',
      });
    } finally {
      setCheckingQuota(false);
    }
  };

  const chooseStartDirectory = async () => {
    try {
      const [selected] = await api.selectStartDirectory();
      if (!selected) return;
      const result = await api.setStartDirectory(selected);
      onSettingsUpdated({ ...settings, startDirectory: result.startDirectory });
      setStartDirFeedback({ text: 'Start folder updated', kind: 'ok' });
      setTimeout(() => setStartDirFeedback(null), 2000);
    } catch (error) {
      setStartDirFeedback({
        text: (error as Error).message || "Couldn't save folder",
        kind: 'error',
      });
    }
  };

  const resetStartDirectory = async () => {
    try {
      const result = await api.setStartDirectory('');
      onSettingsUpdated({ ...settings, startDirectory: result.startDirectory });
      setStartDirFeedback({ text: 'Reset to default folder', kind: 'ok' });
      setTimeout(() => setStartDirFeedback(null), 2000);
    } catch (error) {
      setStartDirFeedback({
        text: (error as Error).message || "Couldn't reset folder",
        kind: 'error',
      });
    }
  };

  const activeStartDir = settings.startDirectory || settings.defaultStartDirectory;
  const activeStartDirName =
    activeStartDir.split(/[\\/]/).filter(Boolean).pop() ?? activeStartDir ?? 'Home';

  return (
    <main id="settings-page" class="cfg-shell">
      <div class="frame quiet cfg-frame">
        <div class="frame-inner cfg-layout">
          {/* Left Navigation Rail */}
          <aside class="cfg-sidebar" aria-label="Settings categories">
            <div class="cfg-sidebar-brand">
              <span class="cfg-kicker">CAPRICORN // SYS</span>
              <h1 class="cfg-sidebar-title">Settings</h1>
            </div>

            <nav class="cfg-nav" role="tablist" aria-orientation="vertical">
              {TABS.map(tab => {
                const isActive = tab.id === activeTab;
                const showSetupBadge = tab.id === 'ai' && !settings.hasBrainAccess;

                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    class={`cfg-nav-item${isActive ? ' is-active' : ''}`}
                    onClick={() => setActiveTab(tab.id)}
                  >
                    <span class="cfg-nav-icon">
                      <TabIcon id={tab.id} />
                    </span>
                    <span class="cfg-nav-label">{tab.label}</span>
                    {showSetupBadge && <span class="cfg-nav-badge is-warn">SETUP</span>}
                  </button>
                );
              })}
            </nav>

            <div class="cfg-sidebar-footer">
              <button
                id="settings-back"
                class="cfg-btn cfg-btn--ghost cfg-back-btn"
                type="button"
                onClick={onClose}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m15 18-6-6 6-6" />
                </svg>
                <span>Back to Capri</span>
                <kbd class="cfg-kbd">ESC</kbd>
              </button>
            </div>
          </aside>

          {/* Right Content Pane */}
          <section class="cfg-content" role="tabpanel" aria-label={activeMeta.label}>
            <header class="cfg-content-header">
              <div>
                <h2 class="cfg-content-title">{activeMeta.label}</h2>
                <p class="cfg-content-sub">{activeMeta.subtitle}</p>
              </div>
              <button
                class="cfg-icon-btn cfg-close-btn"
                type="button"
                title="Close settings (Esc)"
                aria-label="Close settings"
                onClick={onClose}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </button>
            </header>

            <div class="cfg-content-body">
              {activeTab === 'general' && (
                <>
                  <div class="cfg-card">
                    <div class="cfg-block">
                      <label class="cfg-row-title" for="user-name">
                        Your name
                      </label>
                      <p class="cfg-row-desc">
                        Capri uses this when addressing you. Leave blank for no name.
                      </p>
                      <input
                        id="user-name"
                        class="cfg-input"
                        type="text"
                        autocomplete="name"
                        maxLength={60}
                        placeholder="What should Capri call you?"
                        value={userName}
                        onInput={e => {
                          setUserName((e.target as HTMLInputElement).value);
                          setUserNameFeedback(null);
                        }}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void saveUserName();
                          }
                        }}
                        onBlur={() => void saveUserName()}
                      />
                      <div class="cfg-actions-row">
                        <button
                          class="cfg-btn cfg-btn--primary"
                          type="button"
                          disabled={userName.trim() === settings.userName}
                          onClick={() => void saveUserName()}
                        >
                          Save
                        </button>
                        {userNameFeedback && (
                          <span
                            class={`cfg-inline-msg cfg-inline-msg--${userNameFeedback.kind}`}
                            role="status"
                            aria-live="polite"
                          >
                            {userNameFeedback.text}
                          </span>
                        )}
                      </div>
                    </div>

                    <div class="cfg-divider" />

                    <div class="cfg-block">
                      <span class="cfg-row-title">Gender</span>
                      <p class="cfg-row-desc">Optional context for how Capri refers to you.</p>
                      <div class="cfg-seg-group" role="radiogroup" aria-label="Gender">
                        {(
                          [
                            ['male', 'Male'],
                            ['female', 'Female'],
                            ['unspecified', 'Prefer not to say'],
                          ] as const
                        ).map(([value, label]) => (
                          <button
                            key={value}
                            type="button"
                            role="radio"
                            aria-checked={settings.userGender === value}
                            class={`cfg-seg-btn${settings.userGender === value ? ' is-active' : ''}`}
                            onClick={() => void saveUserGender(value)}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      {userGenderErr && (
                        <span class="cfg-inline-msg cfg-inline-msg--error" role="status">
                          {userGenderErr}
                        </span>
                      )}
                    </div>

                    <div class="cfg-divider" />

                    <TimezoneSelect
                      value={settings.timeZone}
                      onChange={async tz => {
                        const updated = await api.setTimeZone(tz);
                        onSettingsUpdated(updated);
                      }}
                    />
                  </div>

                  <div class="cfg-card">
                    <h3 class="cfg-card-title">Startup &amp; Window</h3>
                    <ToggleSwitch
                      id="minimize-to-tray"
                      label="Keep running in system tray"
                      description="Minimize to the Windows system tray when closing the window instead of quitting."
                      checked={settings.minimizeToTray}
                      status={minimizeToTrayErr}
                      onChange={checked => void toggleMinimizeToTray(checked)}
                    />
                    <div class="cfg-divider" />
                    <ToggleSwitch
                      id="launch-at-login"
                      label="Launch on Windows startup"
                      description="Start Capricorn automatically when you sign in to Windows."
                      checked={settings.launchAtLogin}
                      status={launchAtLoginErr}
                      onChange={checked => void toggleLaunchAtLogin(checked)}
                    />
                    <div class="cfg-divider" />
                    <ToggleSwitch
                      id="start-in-mini"
                      label="Start in mini portrait view"
                      description="Launch directly into the floating desktop portrait overlay."
                      checked={settings.startInMini}
                      status={startInMiniErr}
                      onChange={checked => void toggleStartInMini(checked)}
                    />
                    <div class="cfg-divider" />
                    <ToggleSwitch
                      id="require-start"
                      label="Require key press on boot screen"
                      description="Pause on the boot screen until you press a key or click."
                      checked={settings.requireStart}
                      status={requireStartErr}
                      onChange={checked => void toggleRequireStart(checked)}
                    />
                  </div>

                  <div class="cfg-card">
                    <h3 class="cfg-card-title">Global Hotkeys</h3>
                    <ShortcutField
                      id="shortcut-summon-mini"
                      label="Summon mini view"
                      description="Open mini view when Capricorn is closed (hidden to tray)."
                      value={settings.summonMiniShortcut}
                      defaultValue={DEFAULT_SUMMON_MINI_SHORTCUT}
                      registered={settings.shortcutStatus.summonMiniRegistered}
                      onSave={async accelerator => {
                        const result = await api.setShortcuts({ summonMiniShortcut: accelerator });
                        onSettingsUpdated({ ...settings, ...result });
                      }}
                    />
                    <div class="cfg-divider" />
                    <ShortcutField
                      id="shortcut-toggle-view"
                      label="Toggle full / mini view"
                      description="Switch between the full window and the floating mini portrait."
                      value={settings.toggleViewShortcut}
                      defaultValue={DEFAULT_TOGGLE_SHORTCUT}
                      registered={settings.shortcutStatus.toggleViewRegistered}
                      onSave={async accelerator => {
                        const result = await api.setShortcuts({ toggleViewShortcut: accelerator });
                        onSettingsUpdated({ ...settings, ...result });
                      }}
                    />
                  </div>

                  <div class="cfg-card">
                    <h3 class="cfg-card-title">Proactive Banter</h3>
                    <ToggleSwitch
                      id="proactive-enabled"
                      label="Let Capri speak first"
                      description="Capri can chime in on idle, wake/unlock, late nights, high CPU/RAM, game launches, or random moments."
                      checked={settings.proactiveEnabled}
                      status={proactiveErr}
                      onChange={checked => void updateProactive({ proactiveEnabled: checked })}
                    />

                    <div class="cfg-divider" />

                    <div class="cfg-block">
                      <span class="cfg-row-title">Frequency</span>
                      <p class="cfg-row-desc">
                        Controls cooldown and how often Capri drops in on her own.
                      </p>
                      <div class="cfg-seg-group" role="radiogroup" aria-label="Banter frequency">
                        {(
                          [
                            ['rare', 'Rare'],
                            ['normal', 'Normal'],
                            ['chatty', 'Chatty'],
                          ] as const
                        ).map(([value, label]) => (
                          <button
                            key={value}
                            type="button"
                            role="radio"
                            aria-checked={settings.proactiveFrequency === value}
                            class={`cfg-seg-btn${settings.proactiveFrequency === value ? ' is-active' : ''}`}
                            disabled={!settings.proactiveEnabled}
                            onClick={() => void updateProactive({ proactiveFrequency: value })}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div class="cfg-divider" />

                    <div class="cfg-block">
                      <span class="cfg-row-title">Line source</span>
                      <p class="cfg-row-desc">
                        Mix blends live Groq lines with instant zero-cost local lines.
                      </p>
                      <div class="cfg-seg-group" role="radiogroup" aria-label="Banter line source">
                        {(
                          [
                            ['mix', 'Mix'],
                            ['llm', 'LLM only'],
                            ['local', 'Local only'],
                          ] as const
                        ).map(([value, label]) => (
                          <button
                            key={value}
                            type="button"
                            role="radio"
                            aria-checked={settings.proactiveSource === value}
                            class={`cfg-seg-btn${settings.proactiveSource === value ? ' is-active' : ''}`}
                            disabled={!settings.proactiveEnabled}
                            onClick={() => void updateProactive({ proactiveSource: value })}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                      <div class="cfg-actions-row">
                        <button
                          class="cfg-btn cfg-btn--ghost"
                          type="button"
                          disabled={proactiveTesting}
                          onClick={() => void triggerProactiveNow()}
                        >
                          {proactiveTesting ? 'Nudging...' : 'Nudge Capri now'}
                        </button>
                        {proactiveTestMsg && (
                          <span
                            class={`cfg-inline-msg cfg-inline-msg--${proactiveTestMsg.kind}`}
                            role="status"
                            aria-live="polite"
                          >
                            {proactiveTestMsg.text}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              )}

              {activeTab === 'ai' && (
                <>
                  <div class="cfg-card">
                    <h3 class="cfg-card-title">Friend Invite Access</h3>
                    <div class="cfg-block">
                      <label class="cfg-row-title" for="proxy-url">
                        Proxy URL
                      </label>
                      <p class="cfg-row-desc">
                        Shared Capricorn proxy server. Used automatically when you enter an invite
                        code instead of your own API keys.
                      </p>
                      <input
                        id="proxy-url"
                        class="cfg-input"
                        type="url"
                        autocomplete="off"
                        spellcheck={false}
                        placeholder={
                          settings.defaultProxyUrl || 'https://capricorn-proxy.yourname.workers.dev'
                        }
                        maxLength={512}
                        value={proxyUrl}
                        onInput={e => {
                          setProxyUrl((e.target as HTMLInputElement).value);
                          setProxyUrlFeedback(null);
                        }}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void saveProxyUrl(proxyUrl);
                          }
                        }}
                      />
                      <div class="cfg-actions-row">
                        <button
                          class="cfg-btn cfg-btn--primary"
                          type="button"
                          disabled={proxyUrl.trim() === settings.proxyUrl}
                          onClick={() => void saveProxyUrl(proxyUrl)}
                        >
                          Save
                        </button>
                        {settings.proxyUrl && (
                          <button
                            class="cfg-btn cfg-btn--ghost"
                            type="button"
                            onClick={() => void saveProxyUrl('')}
                          >
                            Clear
                          </button>
                        )}
                        {proxyUrlFeedback && (
                          <span
                            class={`cfg-inline-msg cfg-inline-msg--${proxyUrlFeedback.kind}`}
                            role="status"
                            aria-live="polite"
                          >
                            {proxyUrlFeedback.text}
                          </span>
                        )}
                      </div>
                    </div>

                    <div class="cfg-divider" />

                    <SecretKeyField
                      id="invite-code"
                      label="Friend invite code"
                      description="Use a limited shared test quota without setting up Groq, Fish Audio, or Brave keys."
                      optional
                      placeholder="CAPRI-XXXX-XXXX"
                      status={settings.inviteCodeStatus}
                      onSave={async code => {
                        const res = await api.setProxyAccess({ inviteCode: code });
                        if (res.quota) setQuotaFeedback(formatQuotaSummary(res.quota));
                        await onRefreshSettings();
                      }}
                      onClear={async () => {
                        await api.setProxyAccess({ inviteCode: '' });
                        setQuotaFeedback(null);
                        await onRefreshSettings();
                      }}
                    />

                    <div class="cfg-actions-row">
                      <button
                        class="cfg-btn cfg-btn--ghost"
                        type="button"
                        disabled={
                          checkingQuota || !settings.hasInviteCode || !settings.effectiveProxyUrl
                        }
                        onClick={() => void checkInviteQuota()}
                      >
                        {checkingQuota ? 'Checking...' : 'Check quota'}
                      </button>
                      {quotaFeedback && (
                        <span
                          class={`cfg-inline-msg cfg-inline-msg--${quotaFeedback.kind}`}
                          role="status"
                          aria-live="polite"
                        >
                          {quotaFeedback.text}
                        </span>
                      )}
                    </div>
                  </div>

                  <div class="cfg-card">
                    <h3 class="cfg-card-title">Groq Inference</h3>
                    <SecretKeyField
                      id="groq-api-key"
                      label="Groq API key"
                      description="Required for chat completions and Whisper speech-to-text."
                      placeholder="gsk_..."
                      status={settings.groqApiKeyStatus}
                      onSave={async key => {
                        await api.setGroqApiKey(key);
                        await onRefreshSettings();
                      }}
                      onClear={async () => {
                        await api.setGroqApiKey('');
                        await onRefreshSettings();
                      }}
                    />

                    <div class="cfg-divider" />

                    <ModelListEditor
                      label="Text models"
                      description="Tried in order from top to bottom if a model hits rate limits or fails."
                      placeholder="qwen/qwen3.8-27b"
                      models={settings.groqTextModels}
                      onSave={async models => {
                        const config = await api.setGroqTextModels(models);
                        onSettingsUpdated({ ...settings, ...config });
                        return config.groqTextModels;
                      }}
                    />
                  </div>

                  <div class="cfg-card">
                    <h3 class="cfg-card-title">Web Search</h3>
                    <SecretKeyField
                      id="brave-api-key"
                      label="Brave Search API key"
                      description="Uses DuckDuckGo automatically when left blank. Add a Brave key for faster, cleaner results."
                      optional
                      placeholder="BSA..."
                      status={settings.braveApiKeyStatus}
                      onSave={async key => {
                        await api.setBraveApiKey(key);
                        await onRefreshSettings();
                      }}
                      onClear={async () => {
                        await api.setBraveApiKey('');
                        await onRefreshSettings();
                      }}
                    />
                  </div>
                </>
              )}

              {activeTab === 'voice' && (
                <>
                  <div class="cfg-card">
                    <h3 class="cfg-card-title">Spoken Replies</h3>
                    <ToggleSwitch
                      id="speech-enabled-setting"
                      label="Speak replies aloud"
                      description="Stream Capri's responses through Fish Audio text-to-speech."
                      checked={settings.speechEnabled}
                      status={speechErr}
                      onChange={checked => void toggleSpeechEnabled(checked)}
                    />

                    <div class="cfg-divider" />

                    <ToggleSwitch
                      id="ui-sounds-enabled-setting"
                      label="UI sound effects"
                      description="Subtle synth blips and chimes when poking, patting, or shaking Capri."
                      checked={settings.uiSoundsEnabled}
                      status={uiSoundsErr}
                      onChange={checked => void toggleUiSoundsEnabled(checked)}
                    />

                    <div class="cfg-divider" />

                    <SecretKeyField
                      id="fish-api-key"
                      label="Fish Audio API key"
                      description="Enables live spoken audio replies in Capri's voice."
                      optional
                      status={settings.fishApiKeyStatus}
                      onSave={async key => {
                        await api.setFishApiKey(key);
                        await onRefreshSettings();
                      }}
                      onClear={async () => {
                        await api.setFishApiKey('');
                        await onRefreshSettings();
                      }}
                    />

                    <div class="cfg-divider" />

                    <div class="cfg-block">
                      <div class="cfg-block-title-wrap">
                        <label class="cfg-row-title" for="fish-voice-id">
                          Fish Audio Voice ID
                        </label>
                        <span class="cfg-tag">Optional</span>
                      </div>
                      <p class="cfg-row-desc">
                        Override Capri&apos;s default Fish Audio voice model ID. Leave blank for
                        default.
                      </p>
                      <input
                        id="fish-voice-id"
                        class="cfg-input"
                        type="text"
                        autocomplete="off"
                        spellcheck={false}
                        placeholder="Default Capri voice"
                        maxLength={256}
                        value={fishVoiceId}
                        onInput={e => {
                          setFishVoiceId((e.target as HTMLInputElement).value);
                          setFishVoiceFeedback(null);
                        }}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void saveFishVoiceId();
                          }
                        }}
                      />
                      <div class="cfg-actions-row">
                        <button
                          class="cfg-btn cfg-btn--primary"
                          type="button"
                          disabled={fishVoiceId.trim() === settings.fishVoiceId}
                          onClick={() => void saveFishVoiceId()}
                        >
                          Save
                        </button>
                        {fishVoiceFeedback && (
                          <span
                            class={`cfg-inline-msg cfg-inline-msg--${fishVoiceFeedback.kind}`}
                            role="status"
                            aria-live="polite"
                          >
                            {fishVoiceFeedback.text}
                          </span>
                        )}
                      </div>
                    </div>

                    <div class="cfg-divider" />

                    <ModelListEditor
                      label="TTS models"
                      description="Fish Audio synthesis models tried in priority order."
                      placeholder="s2.1-pro-free"
                      models={settings.fishTtsModels}
                      onSave={async models => {
                        const result = await api.setFishTtsModels(models);
                        onSettingsUpdated({ ...settings, fishTtsModels: result.fishTtsModels });
                        return result.fishTtsModels;
                      }}
                    />
                  </div>

                  <div class="cfg-card">
                    <h3 class="cfg-card-title">Voice Input (Speech-to-Text)</h3>
                    <ModelListEditor
                      label="Whisper models"
                      description="Groq transcription models used when recording from your microphone."
                      placeholder="whisper-large-v3-turbo"
                      models={settings.groqVoiceModels}
                      onSave={async models => {
                        const config = await api.setGroqVoiceModels(models);
                        onSettingsUpdated({ ...settings, ...config });
                        return config.groqVoiceModels;
                      }}
                    />
                  </div>
                </>
              )}

              {activeTab === 'apps' && (
                <>
                  <div class="cfg-card">
                    <div class="cfg-card-header">
                      <div>
                        <h3 class="cfg-card-title">Auto-Discovered Apps &amp; Games</h3>
                        <p class="cfg-row-desc">
                          Capri automatically scans Start Menu, Microsoft Store, Registry, Steam,
                          and Epic Games. Custom folders and nicknames below still take priority.
                        </p>
                      </div>
                    </div>
                    <div class="cfg-actions-row">
                      <button
                        class="cfg-btn cfg-btn--primary"
                        type="button"
                        disabled={rescanningApps}
                        onClick={() => void handleRescanApps()}
                      >
                        {rescanningApps ? 'Scanning...' : 'Rescan installed apps'}
                      </button>
                      {appRescanFeedback ? (
                        <span
                          class={`cfg-inline-msg cfg-inline-msg--${appRescanFeedback.kind}`}
                          role="status"
                          aria-live="polite"
                        >
                          {appRescanFeedback.text}
                        </span>
                      ) : appIndexStats && appIndexStats.total > 0 ? (
                        <span class="cfg-inline-msg">
                          Cached: {appIndexStats.games} games, {appIndexStats.software} apps
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <DirectoryPathsSection
                    title="Game Libraries"
                    description="Folders or standalone .exe files Capri can scan and launch when you ask to play a game."
                    emptyTitle="No game libraries configured"
                    emptyDescription="Add Steam, Epic, or custom game folders — or pick specific .exe files."
                    listAriaLabel="Configured game libraries"
                    paths={settings.gamePaths}
                    nicknames={settings.gameExecutableNicknames}
                    onSelectFolders={() => api.selectGamePaths()}
                    onSelectExecutables={() => api.selectExecutables()}
                    onSavePaths={async nextPaths => {
                      const saved = await api.setGamePaths(nextPaths);
                      onSettingsUpdated({ ...settings, gamePaths: saved });
                    }}
                    onSaveNickname={async (executablePath, nickname) => {
                      const updated = await api.setExecutableNickname(
                        'game',
                        executablePath,
                        nickname
                      );
                      onSettingsUpdated(updated);
                    }}
                  />

                  <DirectoryPathsSection
                    title="Software & Utilities"
                    description="Folders or specific apps Capri can launch by name or custom nickname."
                    emptyTitle="No software paths configured"
                    emptyDescription="Add application folders or standalone .exe tools."
                    listAriaLabel="Configured software folders"
                    paths={settings.softwarePaths}
                    nicknames={settings.softwareExecutableNicknames}
                    onSelectFolders={() => api.selectSoftwarePaths()}
                    onSelectExecutables={() => api.selectExecutables()}
                    onSavePaths={async nextPaths => {
                      const saved = await api.setSoftwarePaths(nextPaths);
                      onSettingsUpdated({ ...settings, softwarePaths: saved });
                    }}
                    onSaveNickname={async (executablePath, nickname) => {
                      const updated = await api.setExecutableNickname(
                        'software',
                        executablePath,
                        nickname
                      );
                      onSettingsUpdated(updated);
                    }}
                  />
                </>
              )}

              {activeTab === 'files' && (
                <>
                  <div class="cfg-card">
                    <div class="cfg-card-header">
                      <div>
                        <h3 class="cfg-card-title">Default Working Folder</h3>
                        <p class="cfg-row-desc">
                          Starting directory for Capri&apos;s file browsing and search tools.
                        </p>
                      </div>
                    </div>

                    <div class="cfg-path-row">
                      <div class="cfg-path-main">
                        <div class="cfg-path-title-row">
                          <span class="cfg-kind-tag">ROOT</span>
                          <strong class="cfg-path-name">{activeStartDirName}</strong>
                        </div>
                        <span class="cfg-path-sub" title={activeStartDir}>
                          {activeStartDir || 'Your Windows user folder'}
                        </span>
                      </div>
                    </div>

                    <div class="cfg-actions-row">
                      <button
                        class="cfg-btn cfg-btn--primary"
                        type="button"
                        onClick={() => void chooseStartDirectory()}
                      >
                        Choose folder
                      </button>
                      <button
                        class="cfg-btn cfg-btn--ghost"
                        type="button"
                        disabled={!settings.startDirectory}
                        onClick={() => void resetStartDirectory()}
                      >
                        Reset
                      </button>
                      {startDirFeedback && (
                        <span
                          class={`cfg-inline-msg cfg-inline-msg--${startDirFeedback.kind}`}
                          role="status"
                          aria-live="polite"
                        >
                          {startDirFeedback.text}
                        </span>
                      )}
                    </div>
                  </div>

                  <div class="cfg-card">
                    <h3 class="cfg-card-title">Shell Commands (Opt-In)</h3>
                    <ToggleSwitch
                      id="shell-command-enabled"
                      label="Allow PowerShell command execution"
                      description="Off by default. When enabled, Capri can propose PowerShell commands, and every command still asks for your explicit inline approval first."
                      checked={settings.shellCommandEnabled === true}
                      status={shellCmdErr}
                      onChange={checked => void toggleShellCommandEnabled(checked)}
                    />
                  </div>
                </>
              )}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
