import { contextBridge, ipcRenderer } from 'electron';

import type { CapriAPI, CapriWindowAPI, CapriSettingsAPI } from './types';

const capriApi: CapriAPI = {
  warmup: () => ipcRenderer.invoke('capri:warmup'),
  ask: (query: string, options?: { speak?: boolean }) =>
    ipcRenderer.invoke('capri:ask', query, options),
  newChat: () => ipcRenderer.invoke('capri:new-chat'),
  listChats: () => ipcRenderer.invoke('capri:list-chats'),
  openChat: (sessionId: string) => ipcRenderer.invoke('capri:open-chat', sessionId),
  deleteChat: (sessionId: string) => ipcRenderer.invoke('capri:delete-chat', sessionId),
  clearChats: () => ipcRenderer.invoke('capri:clear-chats'),
  searchChats: (query: string) => ipcRenderer.invoke('capri:search-chats', query),
  transcribe: (audio: { audio: ArrayBuffer; mimeType: string }) =>
    ipcRenderer.invoke('capri:transcribe', audio),
  speak: (text: string) => ipcRenderer.invoke('capri:speak', text),
  stopSpeech: () => ipcRenderer.send('capri:stop-speech'),
  onTextDelta: (callback: (payload: { turnId: number; text: string }) => void) =>
    ipcRenderer.on('capri:text-delta', (_event, payload) => callback(payload)),
  onAudioStart: (callback: (payload: { turnId: number; sampleRate: number }) => void) =>
    ipcRenderer.on('capri:audio-start', (_event, payload) => callback(payload)),
  onAudioChunk: (callback: (payload: { turnId: number; chunk: Uint8Array }) => void) =>
    ipcRenderer.on('capri:audio-chunk', (_event, payload) => callback(payload)),
  onAudioEnd: (callback: (payload: { turnId: number }) => void) =>
    ipcRenderer.on('capri:audio-end', (_event, payload) => callback(payload)),
  onAudioError: (callback: (payload: { turnId: number; error: string }) => void) =>
    ipcRenderer.on('capri:audio-error', (_event, payload) => callback(payload)),
};

const capriWindowApi: CapriWindowAPI = {
  showFull: () => ipcRenderer.send('win:full'),
  showPortrait: () => ipcRenderer.send('win:portrait'),
  closeSettings: () => ipcRenderer.send('win:settings-close'),
  toggleChat: () => ipcRenderer.send('win:chat-toggle'),
  closeChat: () => ipcRenderer.send('win:chat-close'),
  dragStart: () => ipcRenderer.send('win:drag-start'),
  dragMove: () => ipcRenderer.send('win:drag-move'),
  dragEnd: () => ipcRenderer.send('win:drag-end'),
  setIgnoreMouse: (ignore: boolean) => ipcRenderer.send('win:ignore-mouse', ignore),
  showMenu: () => ipcRenderer.send('win:menu'),
  sendState: (state: string) => ipcRenderer.send('win:state', state),
  onState: (callback: (state: string) => void) =>
    ipcRenderer.on('capri:state', (_event, state) => callback(state)),
  onSync: (callback: (transcript: Array<{ who: 'you' | 'capri'; text: string }>) => void) =>
    ipcRenderer.on('capri:sync', (_event, transcript) => callback(transcript)),
  onToolUsage: (callback: (toolUsage: { id: string; label: string; active: boolean }) => void) =>
    ipcRenderer.on('capri:tool-usage', (_event, toolUsage) => callback(toolUsage)),
  onFocus: (callback: () => void) => ipcRenderer.on('capri:focus', () => callback()),
  onSettingsOpen: (callback: () => void) => ipcRenderer.on('capri:settings-open', () => callback()),
  onSettingsClose: (callback: () => void) =>
    ipcRenderer.on('capri:settings-close', () => callback()),
  onSpeechEnabled: (callback: (enabled: boolean) => void) =>
    ipcRenderer.on('capri:speech-enabled', (_event, enabled) => callback(enabled)),
};

const capriSettingsApi: CapriSettingsAPI = {
  get: () => ipcRenderer.invoke('settings:get'),
  setGroqApiKey: (apiKey: string) => ipcRenderer.invoke('settings:set-groq-api-key', apiKey),
  setBraveApiKey: (apiKey: string) => ipcRenderer.invoke('settings:set-brave-api-key', apiKey),
  setGroqTextModels: (models: string[]) =>
    ipcRenderer.invoke('settings:set-groq-text-models', models),
  setGroqVoiceModels: (models: string[]) =>
    ipcRenderer.invoke('settings:set-groq-voice-models', models),
  setFishApiKey: (apiKey: string) => ipcRenderer.invoke('settings:set-fish-api-key', apiKey),
  setFishVoiceId: (voiceId: string) => ipcRenderer.invoke('settings:set-fish-voice-id', voiceId),
  setFishTtsModels: (models: string[]) =>
    ipcRenderer.invoke('settings:set-fish-tts-models', models),
  setUserName: (userName: string) => ipcRenderer.invoke('settings:set-user-name', userName),
  setRequireStart: (requireStart: boolean) =>
    ipcRenderer.invoke('settings:set-require-start', requireStart),
  setStartInMini: (startInMini: boolean) =>
    ipcRenderer.invoke('settings:set-start-in-mini', startInMini),
  selectStartDirectory: () => ipcRenderer.invoke('capri-settings:select-start-directory'),
  setStartDirectory: (directory: string) =>
    ipcRenderer.invoke('capri-settings:set-start-directory', directory),
  setExecutableNickname: (
    category: 'game' | 'software',
    executablePath: string,
    nickname: string
  ) => ipcRenderer.invoke('settings:set-executable-nickname', category, executablePath, nickname),
  selectGamePaths: () => ipcRenderer.invoke('capri-settings:select-game-paths'),
  setGamePaths: (paths: string[]) => ipcRenderer.invoke('capri-settings:set-game-paths', paths),
  selectSoftwarePaths: () => ipcRenderer.invoke('capri-settings:select-software-paths'),
  selectExecutables: () => ipcRenderer.invoke('capri-settings:select-executables'),
  setSoftwarePaths: (paths: string[]) =>
    ipcRenderer.invoke('capri-settings:set-software-paths', paths),
  setSpeechEnabled: (enabled: boolean) =>
    ipcRenderer.invoke('settings:set-speech-enabled', enabled),
  setTimeZone: (timeZone: string) => ipcRenderer.invoke('settings:set-time-zone', timeZone),
};

contextBridge.exposeInMainWorld('capri', capriApi);
contextBridge.exposeInMainWorld('capriWindow', capriWindowApi);
contextBridge.exposeInMainWorld('capriSettings', capriSettingsApi);
