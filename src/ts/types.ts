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

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    arguments: string;
  };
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
  messages: Array<{ role: string; content?: string; tool_calls?: ToolCall[] }>;
}

export interface BrainConfiguration {
  groqApiKey: string;
  groqTextModel: string;
  groqTextModels: string[];
  groqVoiceModel: string;
  groqVoiceModels: string[];
  fishTtsModels: string[];
}

export interface SettingsGetResult
  extends Omit<AppSettings, 'groqApiKey' | 'braveApiKey' | 'fishApiKey'> {
  defaultStartDirectory: string;
  groqTextModel: string;
  groqTextModels: string[];
  groqVoiceModel: string;
  groqVoiceModels: string[];
  fishTtsModels: string[];
  // The renderer reads these keys back from get(), so they stay in the result
  groqApiKey: string;
  braveApiKey: string;
  fishApiKey: string;
  hasBraveApiKey: boolean;
  hasFishApiKey: boolean;
}

export interface SystemUsageResult {
  cpu: {
    usagePercent: number;
    logicalProcessors: number;
  };
  memory: {
    totalGB: number;
    usedGB: number;
    usagePercent: number;
  };
  gpu: {
    adapters: Array<{ name: string; driverVersion?: string }>;
    activeEngines: Array<{
      processId?: number;
      engineType: string;
      utilizationPercent: number;
    }>;
    utilizationNote: string;
  };
  disks: Array<{
    drive: string;
    label: string;
    totalGB: number;
    freeGB: number;
    usagePercent: number;
  }>;
  batteries: Array<{
    name: string;
    chargePercent: number;
    statusCode: number;
    status: string;
  }>;
  batteryNote?: string;
}

export interface ResourceProcessesResult {
  processCount: number;
  sampleSeconds: number;
  topCpu: Array<{
    name: string;
    pid: number;
    cpuPercent: number;
    memoryMB: number;
  }>;
  topMemory: Array<{
    name: string;
    pid: number;
    cpuPercent: number;
    memoryMB: number;
  }>;
}

export interface NetworkConnectivityResult {
  internetConnected: boolean;
  statusCode?: number;
  latencyMs?: number;
  error?: string;
  interfaces: Array<{
    name: string;
    address: string;
    family: string;
  }>;
}

export interface ExecutableEntry {
  name: string;
  nickname: string;
  path: string;
  directory: string;
  rootFolder: string;
  relativeFolder: string;
}

export interface ModelListSettings {
  groqTextModels?: string[];
  groqVoiceModels?: string[];
  fishTtsModels?: string[];
  groqTextModel?: string;
  groqVoiceModel?: string;
  fishModel?: string;
  groqModel?: string;
}

export type ViewMode = 'full' | 'portrait' | 'chat' | 'settings';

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
  onTextDelta: (callback: (payload: { turnId: number; text: string }) => void) => void;
  onAudioStart: (callback: (payload: { turnId: number; sampleRate: number }) => void) => void;
  onAudioChunk: (callback: (payload: { turnId: number; chunk: Uint8Array }) => void) => void;
  onAudioEnd: (callback: (payload: { turnId: number }) => void) => void;
  onAudioError: (callback: (payload: { turnId: number; error: string }) => void) => void;
}

export interface CapriWindowAPI {
  showFull: () => void;
  showPortrait: () => void;
  closeSettings: () => void;
  toggleChat: () => void;
  closeChat: () => void;
  dragStart: () => void;
  dragMove: () => void;
  dragEnd: () => void;
  setIgnoreMouse: (ignore: boolean) => void;
  showMenu: () => void;
  sendState: (state: string) => void;
  onState: (callback: (state: string) => void) => void;
  onSync: (callback: (transcript: TranscriptEntry[]) => void) => void;
  onToolUsage: (callback: (toolUsage: ToolUsage) => void) => void;
  onFocus: (callback: () => void) => void;
  onSettingsOpen: (callback: () => void) => void;
  onSettingsClose: (callback: () => void) => void;
  onSpeechEnabled: (callback: (enabled: boolean) => void) => void;
}

export interface CapriSettingsAPI {
  get: () => Promise<SettingsGetResult>;
  setGroqApiKey: (apiKey: string) => Promise<BrainConfiguration>;
  setBraveApiKey: (apiKey: string) => Promise<{ hasBraveApiKey: boolean }>;
  setGroqTextModels: (models: string[]) => Promise<BrainConfiguration>;
  setGroqVoiceModels: (models: string[]) => Promise<BrainConfiguration>;
  setFishApiKey: (apiKey: string) => Promise<{ hasFishApiKey: boolean }>;
  setFishVoiceId: (voiceId: string) => Promise<{ fishVoiceId: string }>;
  setFishTtsModels: (models: string[]) => Promise<{ fishTtsModels: string[] }>;
  setUserName: (userName: string) => Promise<AppSettings>;
  setRequireStart: (requireStart: boolean) => Promise<{ requireStart: boolean }>;
  setStartInMini: (startInMini: boolean) => Promise<{ startInMini: boolean }>;
  selectStartDirectory: () => Promise<string[]>;
  setStartDirectory: (directory: string) => Promise<{ startDirectory: string }>;
  setExecutableNickname: (
    category: 'game' | 'software',
    executablePath: string,
    nickname: string
  ) => Promise<AppSettings>;
  selectGamePaths: () => Promise<string[]>;
  setGamePaths: (paths: string[]) => Promise<string[]>;
  selectSoftwarePaths: () => Promise<string[]>;
  selectExecutables: () => Promise<string[]>;
  setSoftwarePaths: (paths: string[]) => Promise<string[]>;
  setSpeechEnabled: (enabled: boolean) => Promise<{ speechEnabled: boolean }>;
  setTimeZone: (timeZone: string) => Promise<AppSettings>;
}

declare global {
  interface Window {
    capri: CapriAPI;
    capriWindow: CapriWindowAPI;
    capriSettings: CapriSettingsAPI;
  }
}

export interface PowerShellResult {
  gpuAdapters: Array<{ Name: string; DriverVersion?: string }>;
  gpuEngines: Array<{ Name: string; UtilizationPercentage: number }>;
  gpuCounterError?: string;
  disks: Array<{ DeviceID: string; VolumeName: string; Size: number; FreeSpace: number }>;
  batteries: Array<{ Name: string; EstimatedChargeRemaining: number; BatteryStatus: number }>;
}

export interface ProcessListResult {
  processCount: number;
  sampleSeconds: number;
  topCpu: Array<{ name: string; pid: number; cpuPercent: number; memoryMB: number }>;
  topMemory: Array<{ name: string; pid: number; cpuPercent: number; memoryMB: number }>;
}