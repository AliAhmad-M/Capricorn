export type SecretKeyName = 'groqApiKey' | 'braveApiKey' | 'fishApiKey' | 'inviteCode';

export interface InviteQuotaBucket {
  chat: number;
  stt: number;
  tts: number;
  search: number;
}

export interface InviteQuotaStatus {
  valid: boolean;
  label?: string;
  expiresAt?: string | null;
  day?: string;
  limits?: InviteQuotaBucket;
  usage?: InviteQuotaBucket;
  remaining?: InviteQuotaBucket;
  services?: {
    groq: boolean;
    fish: boolean;
    brave: boolean;
  };
  error?: string;
  code?: string;
}

export type SecretSource = 'settings' | 'env' | 'none';

export interface SecretStatus {
  configured: boolean;
  source: SecretSource;
  hint: string;
}

export interface ShortcutRegistrationStatus {
  toggleViewRegistered: boolean;
  summonMiniRegistered: boolean;
}

export type UserGender = 'male' | 'female' | 'unspecified';

export type ProactiveFrequency = 'rare' | 'normal' | 'chatty';

export type ProactiveSource = 'mix' | 'llm' | 'local';

export type ProactiveTrigger =
  | 'boot_greeting'
  | 'unlock'
  | 'resume'
  | 'idle_return'
  | 'bored_idle'
  | 'late_night'
  | 'morning_greeting'
  | 'long_session'
  | 'power_ac'
  | 'power_battery'
  | 'high_cpu'
  | 'high_ram'
  | 'game_launched'
  | 'app_launched'
  | 'random_banter';

export interface ProactiveEvent {
  turnId: number;
  text: string;
  trigger: ProactiveTrigger;
  source: 'llm' | 'local';
  showBubble?: boolean;
}

export interface AppSettings {
  timeZone: string;
  gamePaths: string[];
  softwarePaths: string[];
  gameExecutableNicknames: Record<string, string>;
  softwareExecutableNicknames: Record<string, string>;
  userName: string;
  userGender: UserGender;
  startDirectory: string;
  requireStart: boolean;
  startInMini: boolean;
  minimizeToTray: boolean;
  launchAtLogin: boolean;
  toggleViewShortcut: string;
  summonMiniShortcut: string;
  groqApiKey: string;
  groqTextModel?: string;
  groqTextModels: string[];
  groqVoiceModel?: string;
  groqVoiceModels: string[];
  braveApiKey: string;
  fishApiKey: string;
  fishVoiceId: string;
  fishTtsModels: string[];
  proxyUrl: string;
  inviteCode: string;
  speechEnabled: boolean;
  uiSoundsEnabled: boolean;
  proactiveEnabled: boolean;
  proactiveFrequency: ProactiveFrequency;
  proactiveSource: ProactiveSource;
  shellCommandEnabled: boolean;
  groqModel?: string;
  fishModel?: string;
}

export interface BrainConfiguration {
  groqTextModel: string;
  groqTextModels: string[];
  groqVoiceModel: string;
  groqVoiceModels: string[];
  fishTtsModels: string[];
}

export interface RendererSettings extends Omit<
  AppSettings,
  'groqApiKey' | 'braveApiKey' | 'fishApiKey' | 'inviteCode' | 'groqModel' | 'fishModel'
> {
  defaultStartDirectory: string;
  defaultProxyUrl: string;
  effectiveProxyUrl: string;
  groqTextModel: string;
  groqTextModels: string[];
  groqVoiceModel: string;
  groqVoiceModels: string[];
  fishTtsModels: string[];
  hasGroqApiKey: boolean;
  hasBraveApiKey: boolean;
  hasFishApiKey: boolean;
  hasInviteCode: boolean;
  hasBrainAccess: boolean;
  groqApiKeyStatus: SecretStatus;
  braveApiKeyStatus: SecretStatus;
  fishApiKeyStatus: SecretStatus;
  inviteCodeStatus: SecretStatus;
  shortcutStatus: ShortcutRegistrationStatus;
}

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
}

export interface ConversationMessage {
  role: string;
  content?: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolResult {
  ok: boolean;
  result?: string;
  error?: string;
}

export interface ToolUsage {
  id: string;
  toolName?: string;
  label: string;
  active: boolean;
  ok?: boolean;
}

export type ConfirmationRisk = 'write' | 'destructive';

export type ConfirmationDecision = 'allow' | 'allow-session' | 'deny';

export interface ConfirmationRequest {
  id: string;
  toolName: string;
  title: string;
  detail: string;
  risk: ConfirmationRisk;
}

export interface TranscriptEntry {
  who: 'you' | 'capri';
  text: string;
}

export type ChatHistoryRole = 'user' | 'assistant';

export interface ChatHistoryEntry {
  id: string;
  timestamp: string;
  role: ChatHistoryRole;
  text: string;
  sessionId?: string;
}

export interface ChatHistoryMatch {
  id: string;
  timestamp: string;
  role: ChatHistoryRole;
  snippet: string;
  text: string;
  matchCount: number;
  sessionId?: string;
}

export interface ChatHistorySearchResult {
  query: string;
  caseSensitive: boolean;
  totalMatches: number;
  matches: ChatHistoryMatch[];
}

export interface ChatSessionSummary {
  id: string;
  title: string;
  preview: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
}

export interface ChatSessionDetail {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: ChatHistoryEntry[];
}

export interface ChatSessionListResult {
  activeSessionId: string;
  sessions: ChatSessionSummary[];
}

export interface OpenedChatSessionResult {
  sessionId: string;
  title: string;
  transcript: TranscriptEntry[];
}

export type StringMatchAlgorithm = 'naive' | 'kmp';

export interface AskResult {
  text: string;
  messages: ConversationMessage[];
  cancelled?: boolean;
}

export type ViewMode = 'full' | 'portrait' | 'chat' | 'settings';

export type CapriState = 'idle' | 'think' | 'eureka' | 'respond';

export interface TossEvent {
  phase: 'launch' | 'bounce' | 'stop';
  bounces: number;
}

export type InteractionKind =
  'poke' | 'poke_hard' | 'headpat' | 'drag' | 'shake' | 'toss' | 'corner' | 'konami';

export type VoiceSfxKind = 'poke' | 'poke_hard' | 'pat' | 'toss' | 'bounce' | 'dizzy' | 'konami';

export interface ExecutableEntry {
  name: string;
  nickname: string;
  path: string;
  directory: string;
  rootFolder: string;
  relativeFolder: string;
}

export interface AppIndexStats {
  total: number;
  games: number;
  software: number;
  updatedAt: number;
}

export interface CapriAPI {
  warmup: () => Promise<boolean>;
  ask: (
    query: string,
    options?: { speak?: boolean; attachScreen?: boolean }
  ) => Promise<{ text: string; turnId: number; cancelled?: boolean }>;
  cancel: () => void;
  respondConfirmation: (id: string, decision: ConfirmationDecision) => void;
  openExternalUrl: (url: string) => Promise<{ ok: boolean; error?: string }>;
  openLocalPath: (targetPath: string) => Promise<{ ok: boolean; error?: string }>;
  newChat: () => Promise<{ sessionId: string }>;
  listChats: () => Promise<ChatSessionListResult>;
  openChat: (sessionId: string) => Promise<OpenedChatSessionResult>;
  deleteChat: (sessionId: string) => Promise<{
    deleted: boolean;
    deletedCount: number;
    clearedActive: boolean;
    activeSessionId: string;
  }>;
  clearChats: () => Promise<{
    deleted: boolean;
    deletedCount: number;
    activeSessionId: string;
  }>;
  searchChats: (query: string) => Promise<ChatHistorySearchResult>;
  transcribe: (audio: {
    audio: ArrayBuffer;
    mimeType: string;
  }) => Promise<{ text: string; error?: string }>;
  speak: (text: string) => Promise<Uint8Array>;
  getVoiceSfx: (kind: VoiceSfxKind) => Promise<{ clipKey: string; audio: Uint8Array } | null>;
  stopSpeech: () => void;
  onTextDelta: (callback: (payload: { turnId: number; text: string }) => void) => () => void;
  onAudioStart: (callback: (payload: { turnId: number; sampleRate: number }) => void) => () => void;
  onAudioChunk: (callback: (payload: { turnId: number; chunk: Uint8Array }) => void) => () => void;
  onAudioEnd: (callback: (payload: { turnId: number }) => void) => () => void;
  onAudioError: (callback: (payload: { turnId: number; error: string }) => void) => () => void;
  onConfirmRequest: (callback: (request: ConfirmationRequest) => void) => () => void;
  onConfirmResolved: (callback: (payload: { id: string }) => void) => () => void;
  onProactive: (callback: (event: ProactiveEvent) => void) => () => void;
  onScreenCapture: (callback: (payload: { label: string }) => void) => () => void;
  triggerProactiveTest: () => Promise<{ ok: boolean; text?: string; error?: string }>;
}

export interface CapriWindowAPI {
  showFull: () => void;
  showPortrait: () => void;
  openSettings: () => void;
  notifySettingsReady: () => void;
  closeSettings: () => void;
  toggleChat: () => void;
  closeChat: () => void;
  dragStart: () => void;
  dragMove: () => void;
  dragEnd: () => void;
  setIgnoreMouse: (ignore: boolean) => void;
  showMenu: () => void;
  sendState: (state: CapriState) => void;
  triggerOverdrive: () => void;
  recordInteraction: (kind: InteractionKind) => void;
  onState: (callback: (state: CapriState) => void) => () => void;
  onSync: (callback: (transcript: TranscriptEntry[]) => void) => () => void;
  onToolUsage: (callback: (toolUsage: ToolUsage) => void) => () => void;
  onFocus: (callback: () => void) => () => void;
  onSettingsOpen: (callback: () => void) => () => void;
  onSettingsClose: (callback: () => void) => () => void;
  onSpeechEnabled: (callback: (enabled: boolean) => void) => () => void;
  onUiSoundsEnabled: (callback: (enabled: boolean) => void) => () => void;
  onChatVisibility: (callback: (open: boolean) => void) => () => void;
  onToss: (callback: (event: TossEvent) => void) => () => void;
  onOverdrive: (callback: () => void) => () => void;
}

export interface CapriSettingsAPI {
  get: () => Promise<RendererSettings>;
  setGroqApiKey: (
    apiKey: string
  ) => Promise<BrainConfiguration & { hasGroqApiKey: boolean; groqApiKeyStatus: SecretStatus }>;
  setBraveApiKey: (
    apiKey: string
  ) => Promise<{ hasBraveApiKey: boolean; braveApiKeyStatus: SecretStatus }>;
  setGroqTextModels: (models: string[]) => Promise<BrainConfiguration>;
  setGroqVoiceModels: (models: string[]) => Promise<BrainConfiguration>;
  setFishApiKey: (
    apiKey: string
  ) => Promise<{ hasFishApiKey: boolean; fishApiKeyStatus: SecretStatus }>;
  setProxyAccess: (options: { proxyUrl?: string; inviteCode?: string }) => Promise<{
    proxyUrl: string;
    effectiveProxyUrl: string;
    hasInviteCode: boolean;
    hasBrainAccess: boolean;
    inviteCodeStatus: SecretStatus;
    quota?: InviteQuotaStatus;
  }>;
  checkInviteStatus: () => Promise<InviteQuotaStatus>;
  setFishVoiceId: (voiceId: string) => Promise<{ fishVoiceId: string }>;
  setFishTtsModels: (models: string[]) => Promise<{ fishTtsModels: string[] }>;
  setUserName: (userName: string) => Promise<RendererSettings>;
  setUserGender: (userGender: UserGender) => Promise<RendererSettings>;
  setRequireStart: (requireStart: boolean) => Promise<{ requireStart: boolean }>;
  setStartInMini: (startInMini: boolean) => Promise<{ startInMini: boolean }>;
  setMinimizeToTray: (minimizeToTray: boolean) => Promise<{ minimizeToTray: boolean }>;
  setLaunchAtLogin: (launchAtLogin: boolean) => Promise<{ launchAtLogin: boolean }>;
  setShortcuts: (shortcuts: {
    toggleViewShortcut?: string;
    summonMiniShortcut?: string;
  }) => Promise<{
    toggleViewShortcut: string;
    summonMiniShortcut: string;
    shortcutStatus: ShortcutRegistrationStatus;
  }>;
  selectStartDirectory: () => Promise<string[]>;
  setStartDirectory: (directory: string) => Promise<{ startDirectory: string }>;
  setExecutableNickname: (
    category: 'game' | 'software',
    executablePath: string,
    nickname: string
  ) => Promise<RendererSettings>;
  selectGamePaths: () => Promise<string[]>;
  setGamePaths: (paths: string[]) => Promise<string[]>;
  selectSoftwarePaths: () => Promise<string[]>;
  selectExecutables: () => Promise<string[]>;
  setSoftwarePaths: (paths: string[]) => Promise<string[]>;
  setSpeechEnabled: (enabled: boolean) => Promise<{ speechEnabled: boolean }>;
  setUiSoundsEnabled: (enabled: boolean) => Promise<{ uiSoundsEnabled: boolean }>;
  setShellCommandEnabled: (enabled: boolean) => Promise<{ shellCommandEnabled: boolean }>;
  rescanInstalledApps: () => Promise<AppIndexStats>;
  getAppIndexStats: () => Promise<AppIndexStats>;
  setProactive: (options: {
    proactiveEnabled?: boolean;
    proactiveFrequency?: ProactiveFrequency;
    proactiveSource?: ProactiveSource;
  }) => Promise<{
    proactiveEnabled: boolean;
    proactiveFrequency: ProactiveFrequency;
    proactiveSource: ProactiveSource;
  }>;
  setTimeZone: (timeZone: string) => Promise<RendererSettings>;
}

declare global {
  interface Window {
    capri?: CapriAPI;
    capriWindow?: CapriWindowAPI;
    capriSettings?: CapriSettingsAPI;
  }
}
