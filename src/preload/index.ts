import { contextBridge, ipcRenderer } from 'electron';

import type {
  CapriAPI,
  CapriSettingsAPI,
  CapriState,
  CapriWindowAPI,
  ConfirmationRequest,
  InteractionKind,
  ProactiveEvent,
  ToolUsage,
  TossEvent,
  TranscriptEntry,
  VoiceSfxKind,
} from '../shared/types';

function listen<T>(channel: string, callback: (payload: T) => void): () => void {
  const handler = (_event: Electron.IpcRendererEvent, payload: T) => callback(payload);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

function listenVoid(channel: string, callback: () => void): () => void {
  const handler = () => callback();
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const capriApi: CapriAPI = {
  warmup: () => ipcRenderer.invoke('capri:warmup'),
  ask: (query, options) => ipcRenderer.invoke('capri:ask', query, options),
  cancel: () => ipcRenderer.send('capri:cancel'),
  respondConfirmation: (id, decision) =>
    ipcRenderer.send('capri:confirm-response', { id, decision }),
  openExternalUrl: url => ipcRenderer.invoke('capri:open-external', url),
  openLocalPath: targetPath => ipcRenderer.invoke('capri:open-local-path', targetPath),
  newChat: () => ipcRenderer.invoke('capri:new-chat'),
  listChats: () => ipcRenderer.invoke('capri:list-chats'),
  openChat: sessionId => ipcRenderer.invoke('capri:open-chat', sessionId),
  deleteChat: sessionId => ipcRenderer.invoke('capri:delete-chat', sessionId),
  clearChats: () => ipcRenderer.invoke('capri:clear-chats'),
  searchChats: query => ipcRenderer.invoke('capri:search-chats', query),
  transcribe: audio => ipcRenderer.invoke('capri:transcribe', audio),
  speak: text => ipcRenderer.invoke('capri:speak', text),
  getVoiceSfx: (kind: VoiceSfxKind) => ipcRenderer.invoke('capri:voice-sfx', kind),
  stopSpeech: () => ipcRenderer.send('capri:stop-speech'),
  onTextDelta: callback => listen<{ turnId: number; text: string }>('capri:text-delta', callback),
  onAudioStart: callback =>
    listen<{ turnId: number; sampleRate: number }>('capri:audio-start', callback),
  onAudioChunk: callback =>
    listen<{ turnId: number; chunk: Uint8Array }>('capri:audio-chunk', callback),
  onAudioEnd: callback => listen<{ turnId: number }>('capri:audio-end', callback),
  onAudioError: callback =>
    listen<{ turnId: number; error: string }>('capri:audio-error', callback),
  onConfirmRequest: callback => listen<ConfirmationRequest>('capri:confirm-request', callback),
  onConfirmResolved: callback => listen<{ id: string }>('capri:confirm-resolved', callback),
  onProactive: callback => listen<ProactiveEvent>('capri:proactive', callback),
  onScreenCapture: callback => listen<{ label: string }>('capri:screen-capture', callback),
  triggerProactiveTest: () => ipcRenderer.invoke('capri:proactive-test'),
};

const capriWindowApi: CapriWindowAPI = {
  showFull: () => ipcRenderer.send('win:full'),
  showPortrait: () => ipcRenderer.send('win:portrait'),
  openSettings: () => ipcRenderer.send('win:settings-open'),
  notifySettingsReady: () => ipcRenderer.send('win:settings-ready'),
  closeSettings: () => ipcRenderer.send('win:settings-close'),
  toggleChat: () => ipcRenderer.send('win:chat-toggle'),
  closeChat: () => ipcRenderer.send('win:chat-close'),
  dragStart: () => ipcRenderer.send('win:drag-start'),
  dragMove: () => ipcRenderer.send('win:drag-move'),
  dragEnd: () => ipcRenderer.send('win:drag-end'),
  setIgnoreMouse: ignore => ipcRenderer.send('win:ignore-mouse', ignore),
  showMenu: () => ipcRenderer.send('win:menu'),
  sendState: state => ipcRenderer.send('win:state', state),
  triggerOverdrive: () => ipcRenderer.send('win:overdrive'),
  recordInteraction: (kind: InteractionKind) => ipcRenderer.send('win:interaction', kind),
  onState: callback => listen<CapriState>('capri:state', callback),
  onSync: callback => listen<TranscriptEntry[]>('capri:sync', callback),
  onToolUsage: callback => listen<ToolUsage>('capri:tool-usage', callback),
  onFocus: callback => listenVoid('capri:focus', callback),
  onSettingsOpen: callback => listenVoid('capri:settings-open', callback),
  onSettingsClose: callback => listenVoid('capri:settings-close', callback),
  onSpeechEnabled: callback => listen<boolean>('capri:speech-enabled', callback),
  onUiSoundsEnabled: callback => listen<boolean>('capri:ui-sounds-enabled', callback),
  onChatVisibility: callback => listen<boolean>('capri:chat-visibility', callback),
  onToss: callback => listen<TossEvent>('capri:toss', callback),
  onOverdrive: callback => listenVoid('capri:overdrive', callback),
};

const capriSettingsApi: CapriSettingsAPI = {
  get: () => ipcRenderer.invoke('settings:get'),
  setGroqApiKey: apiKey => ipcRenderer.invoke('settings:set-groq-api-key', apiKey),
  setBraveApiKey: apiKey => ipcRenderer.invoke('settings:set-brave-api-key', apiKey),
  setGroqTextModels: models => ipcRenderer.invoke('settings:set-groq-text-models', models),
  setGroqVoiceModels: models => ipcRenderer.invoke('settings:set-groq-voice-models', models),
  setFishApiKey: apiKey => ipcRenderer.invoke('settings:set-fish-api-key', apiKey),
  setProxyAccess: options => ipcRenderer.invoke('settings:set-proxy-access', options),
  checkInviteStatus: () => ipcRenderer.invoke('settings:check-invite-status'),
  setFishVoiceId: voiceId => ipcRenderer.invoke('settings:set-fish-voice-id', voiceId),
  setFishTtsModels: models => ipcRenderer.invoke('settings:set-fish-tts-models', models),
  setUserName: userName => ipcRenderer.invoke('settings:set-user-name', userName),
  setUserGender: userGender => ipcRenderer.invoke('settings:set-user-gender', userGender),
  setRequireStart: requireStart => ipcRenderer.invoke('settings:set-require-start', requireStart),
  setStartInMini: startInMini => ipcRenderer.invoke('settings:set-start-in-mini', startInMini),
  setMinimizeToTray: minimizeToTray =>
    ipcRenderer.invoke('settings:set-minimize-to-tray', minimizeToTray),
  setLaunchAtLogin: launchAtLogin =>
    ipcRenderer.invoke('settings:set-launch-at-login', launchAtLogin),
  setShortcuts: shortcuts => ipcRenderer.invoke('settings:set-shortcuts', shortcuts),
  selectStartDirectory: () => ipcRenderer.invoke('capri-settings:select-start-directory'),
  setStartDirectory: directory =>
    ipcRenderer.invoke('capri-settings:set-start-directory', directory),
  setExecutableNickname: (category, executablePath, nickname) =>
    ipcRenderer.invoke('settings:set-executable-nickname', category, executablePath, nickname),
  selectGamePaths: () => ipcRenderer.invoke('capri-settings:select-game-paths'),
  setGamePaths: paths => ipcRenderer.invoke('capri-settings:set-game-paths', paths),
  selectSoftwarePaths: () => ipcRenderer.invoke('capri-settings:select-software-paths'),
  selectExecutables: () => ipcRenderer.invoke('capri-settings:select-executables'),
  setSoftwarePaths: paths => ipcRenderer.invoke('capri-settings:set-software-paths', paths),
  setSpeechEnabled: enabled => ipcRenderer.invoke('settings:set-speech-enabled', enabled),
  setUiSoundsEnabled: enabled => ipcRenderer.invoke('settings:set-ui-sounds-enabled', enabled),
  setShellCommandEnabled: enabled =>
    ipcRenderer.invoke('settings:set-shell-command-enabled', enabled),
  rescanInstalledApps: () => ipcRenderer.invoke('settings:rescan-installed-apps'),
  getAppIndexStats: () => ipcRenderer.invoke('settings:get-app-index-stats'),
  setProactive: proactive => ipcRenderer.invoke('settings:set-proactive', proactive),
  setTimeZone: timeZone => ipcRenderer.invoke('settings:set-time-zone', timeZone),
};

contextBridge.exposeInMainWorld('capri', capriApi);
contextBridge.exposeInMainWorld('capriWindow', capriWindowApi);
contextBridge.exposeInMainWorld('capriSettings', capriSettingsApi);
