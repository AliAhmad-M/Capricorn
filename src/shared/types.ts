export type SecretKeyName = 'groqApiKey' | 'braveApiKey' | 'fishApiKey';

export type SecretSource = 'settings' | 'env' | 'none';

export interface SecretStatus {
  configured: boolean;
  source: SecretSource;
  hint: string;
}

export interface AppSettings {
  timeZone: string;
  gamePaths: string[];
  softwarePaths: string[];
  gameExecutableNicknames: Record<string, string>;
  softwareExecutableNicknames: Record<string, string>;
  userName: string;
  startDirectory: string;
  requireStart: boolean;
  startInMini: boolean;
  groqApiKey: string;
  groqTextModel?: string;
  groqTextModels: string[];
  groqVoiceModel?: string;
  groqVoiceModels: string[];
  braveApiKey: string;
  fishApiKey: string;
  fishVoiceId: string;
  fishTtsModels: string[];
  speechEnabled: boolean;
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
  'groqApiKey' | 'braveApiKey' | 'fishApiKey' | 'groqModel' | 'fishModel'
> {
  defaultStartDirectory: string;
  groqTextModel: string;
  groqTextModels: string[];
  groqVoiceModel: string;
  groqVoiceModels: string[];
  fishTtsModels: string[];
  hasGroqApiKey: boolean;
  hasBraveApiKey: boolean;
  hasFishApiKey: boolean;
  groqApiKeyStatus: SecretStatus;
  braveApiKeyStatus: SecretStatus;
  fishApiKeyStatus: SecretStatus;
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
  label: string;
  active: boolean;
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
}

export type ViewMode = 'full' | 'portrait' | 'chat' | 'settings';

export type CapriState = 'idle' | 'think' | 'eureka' | 'respond';

export interface ExecutableEntry {
  name: string;
  nickname: string;
  path: string;
  directory: string;
  rootFolder: string;
  relativeFolder: string;
}

export interface CapriAPI {
  warmup: () => Promise<boolean>;
  ask: (query: string, options?: { speak?: boolean }) => Promise<{ text: string; turnId: number }>;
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
  stopSpeech: () => void;
  onTextDelta: (callback: (payload: { turnId: number; text: string }) => void) => () => void;
  onAudioStart: (callback: (payload: { turnId: number; sampleRate: number }) => void) => () => void;
  onAudioChunk: (callback: (payload: { turnId: number; chunk: Uint8Array }) => void) => () => void;
  onAudioEnd: (callback: (payload: { turnId: number }) => void) => () => void;
  onAudioError: (callback: (payload: { turnId: number; error: string }) => void) => () => void;
}

export interface CapriWindowAPI {
  showFull: () => void;
  showPortrait: () => void;
  openSettings: () => void;
  closeSettings: () => void;
  toggleChat: () => void;
  closeChat: () => void;
  dragStart: () => void;
  dragMove: () => void;
  dragEnd: () => void;
  setIgnoreMouse: (ignore: boolean) => void;
  showMenu: () => void;
  sendState: (state: CapriState) => void;
  onState: (callback: (state: CapriState) => void) => () => void;
  onSync: (callback: (transcript: TranscriptEntry[]) => void) => () => void;
  onToolUsage: (callback: (toolUsage: ToolUsage) => void) => () => void;
  onFocus: (callback: () => void) => () => void;
  onSettingsOpen: (callback: () => void) => () => void;
  onSettingsClose: (callback: () => void) => () => void;
  onSpeechEnabled: (callback: (enabled: boolean) => void) => () => void;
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
  setFishVoiceId: (voiceId: string) => Promise<{ fishVoiceId: string }>;
  setFishTtsModels: (models: string[]) => Promise<{ fishTtsModels: string[] }>;
  setUserName: (userName: string) => Promise<RendererSettings>;
  setRequireStart: (requireStart: boolean) => Promise<{ requireStart: boolean }>;
  setStartInMini: (startInMini: boolean) => Promise<{ startInMini: boolean }>;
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
  setTimeZone: (timeZone: string) => Promise<RendererSettings>;
}

declare global {
  interface Window {
    capri?: CapriAPI;
    capriWindow?: CapriWindowAPI;
    capriSettings?: CapriSettingsAPI;
  }
}
