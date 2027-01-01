import * as path from 'path';
import { pathToFileURL } from 'url';

import { app, BrowserWindow, Menu, screen } from 'electron';

import {
  BUBBLE_ROOM,
  CHAT_GAP,
  CHAT_SIZE,
  PORTRAIT_SIZE,
  PORTRAIT_WINDOW,
  QUICK_ASK_SIZE,
} from '../../shared/constants';
import type { TranscriptEntry } from '../../shared/types';

export interface WindowManagerOptions {
  shouldMinimizeToTray?: () => boolean;
  canDismissQuickAskOnBlur?: () => boolean;
  onQuitRequested?: () => void;
}

export interface WindowManager {
  readonly rendererUrl: string;
  createWindows: (startInMini: boolean) => void;
  setQuitting: (quitting: boolean) => void;
  broadcast: (channel: string, payload: unknown, except?: Electron.WebContents | null) => void;
  getPrimaryAudioTarget: () => Electron.WebContents | null;
  isChatOpen: () => boolean;
  showFull: () => void;
  showPortrait: () => void;
  hideToTray: () => void;
  restoreFromTray: () => void;
  toggleView: () => void;
  openChat: (transcript: TranscriptEntry[]) => void;
  closeChat: () => void;
  toggleChat: (transcript: TranscriptEntry[]) => void;
  toggleQuickAsk: (transcript: TranscriptEntry[]) => void;
  openQuickAsk: (transcript: TranscriptEntry[]) => void;
  closeQuickAsk: () => void;
  openSettingsFromPortrait: () => void;
  openSettingsFromTray: () => void;
  onSettingsReady: () => void;
  closeSettings: () => void;
  dragStart: () => void;
  dragMove: () => void;
  dragEnd: () => void;
  setIgnoreMouse: (ignore: boolean) => void;
  showContextMenu: () => void;
}

export function createWindowManager(options: WindowManagerOptions = {}): WindowManager {
  const rendererPage = path.join(__dirname, '../../renderer/index.html');
  const appIcon = path.join(__dirname, '../../../app-icon.ico');
  const webPreferences: Electron.WebPreferences = {
    preload: path.join(__dirname, '../../preload/index.js'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    backgroundThrottling: false,
  };

  let fullWin: BrowserWindow | null = null;
  let portraitWin: BrowserWindow | null = null;
  let chatWin: BrowserWindow | null = null;
  let quickAskWin: BrowserWindow | null = null;
  let settingsOpenedFromPortrait = false;
  let isQuitting = false;
  let lastVisibleMode: 'full' | 'portrait' = 'full';

  let portraitReady = false;
  let wantPortraitVisible = false;
  let initialPortraitBounds: Electron.Rectangle | null = null;
  let pendingSettingsReveal: NodeJS.Timeout | null = null;

  let dragOrigin: {
    cursor: { x: number; y: number };
    portrait: Electron.Rectangle;
    chat: Electron.Rectangle | null;
    moved: boolean;
  } | null = null;

  function requestQuit(): void {
    isQuitting = true;
    if (options.onQuitRequested) {
      options.onQuitRequested();
    } else {
      app.quit();
    }
  }

  function createFullWindow(show: boolean): BrowserWindow {
    const win = new BrowserWindow({
      width: 1040,
      height: 700,
      minWidth: 720,
      minHeight: 560,
      show: false,
      backgroundColor: '#000000',
      autoHideMenuBar: true,
      title: 'Capricorn',
      icon: appIcon,
      webPreferences,
    });

    if (show) {
      win.once('ready-to-show', () => {
        if (!win.isDestroyed() && lastVisibleMode === 'full') {
          win.show();
        }
      });
    }

    win.on('close', event => {
      const minimizeToTray = options.shouldMinimizeToTray?.() ?? true;
      if (!isQuitting && minimizeToTray) {
        event.preventDefault();
        win.hide();
      }
    });

    win.on('closed', () => {
      if (isQuitting) app.quit();
    });

    void win.loadFile(rendererPage, { query: { view: 'full' } });
    return win;
  }

  function createOverlay(
    view: 'portrait' | 'chat' | 'quick-ask',
    size: { width: number; height: number },
    position: { x?: number; y?: number } = {}
  ): BrowserWindow {
    const win = new BrowserWindow({
      ...size,
      ...position,
      useContentSize: true,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      hasShadow: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      title: 'Capricorn',
      icon: appIcon,
      webPreferences,
    });
    void win.loadFile(rendererPage, { query: { view } });
    return win;
  }

  function placeChat(portrait: { x: number; y: number; width: number; height: number }): {
    x: number;
    y: number;
  } {
    const area = screen.getDisplayMatching(portrait).workArea;
    const { width: cw, height: ch } = CHAT_SIZE;

    const space = {
      right: area.x + area.width - (portrait.x + portrait.width),
      left: portrait.x - area.x,
      below: area.y + area.height - (portrait.y + portrait.height),
      above: portrait.y - area.y,
    };

    const need = {
      right: cw + CHAT_GAP,
      left: cw + CHAT_GAP,
      below: ch + CHAT_GAP,
      above: ch + CHAT_GAP,
    };

    const order = ['right', 'left', 'below', 'above'] as const;
    const side =
      order.find(s => space[s] >= need[s]) ??
      order.reduce((best, s) => (space[s] / need[s] > space[best] / need[best] ? s : best));

    const centerX = portrait.x + portrait.width / 2 - cw / 2;

    const roomDown = area.y + area.height - portrait.y;
    const roomUp = portrait.y + portrait.height - area.y;
    const sideY =
      roomDown >= ch
        ? portrait.y
        : roomUp >= ch
          ? portrait.y + portrait.height - ch
          : roomDown >= roomUp
            ? portrait.y
            : portrait.y + portrait.height - ch;

    let x: number;
    let y: number;
    if (side === 'right') {
      x = portrait.x + portrait.width + CHAT_GAP;
      y = sideY;
    } else if (side === 'left') {
      x = portrait.x - CHAT_GAP - cw;
      y = sideY;
    } else if (side === 'below') {
      x = centerX;
      y = portrait.y + portrait.height + CHAT_GAP;
    } else {
      x = centerX;
      y = portrait.y - CHAT_GAP - ch;
    }

    const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max));
    return {
      x: Math.round(clamp(x, area.x, area.x + area.width - cw)),
      y: Math.round(clamp(y, area.y, area.y + area.height - ch)),
    };
  }

  function portraitRect(): { x: number; y: number; width: number; height: number } {
    const bounds = portraitWin!.getBounds();
    return {
      x: bounds.x,
      y: bounds.y + BUBBLE_ROOM,
      width: bounds.width,
      height: bounds.height - BUBBLE_ROOM,
    };
  }

  function closeChat(): void {
    if (chatWin && !chatWin.isDestroyed()) chatWin.hide();
    if (portraitWin && !portraitWin.isDestroyed()) {
      portraitWin.webContents.send('capri:chat-visibility', false);
    }
  }

  function closeQuickAsk(): void {
    if (quickAskWin && !quickAskWin.isDestroyed()) quickAskWin.hide();
  }

  function openQuickAsk(transcript: TranscriptEntry[]): void {
    if (!quickAskWin || quickAskWin.isDestroyed()) return;
    closeChat();
    const cursor = screen.getCursorScreenPoint();
    const area = screen.getDisplayNearestPoint(cursor).workArea;
    const x = Math.round(area.x + (area.width - QUICK_ASK_SIZE.width) / 2);
    const y = Math.round(area.y + Math.max(48, Math.round(area.height * 0.16)));
    quickAskWin.setBounds({ x, y, ...QUICK_ASK_SIZE });
    quickAskWin.webContents.send('capri:sync', transcript);
    quickAskWin.show();
    quickAskWin.focus();
    quickAskWin.webContents.send('capri:focus');
  }

  function openChat(transcript: TranscriptEntry[]): void {
    if (!portraitWin || !chatWin || !portraitWin.isVisible()) return;
    const { x, y } = placeChat(portraitRect());
    chatWin.setBounds({ x, y, ...CHAT_SIZE });
    chatWin.webContents.send('capri:sync', transcript);
    chatWin.show();
    chatWin.focus();
    chatWin.webContents.send('capri:focus');
    portraitWin.webContents.send('capri:chat-visibility', true);
  }

  function showPortraitWindowNow(): void {
    if (!portraitWin || portraitWin.isDestroyed()) return;
    if (initialPortraitBounds && !portraitWin.isVisible()) {
      portraitWin.setBounds(initialPortraitBounds);
      initialPortraitBounds = null;
    }
    portraitWin.show();
  }

  function showFull(): void {
    if (!fullWin || fullWin.isDestroyed()) return;
    lastVisibleMode = 'full';
    wantPortraitVisible = false;
    settingsOpenedFromPortrait = false;
    closeChat();
    closeQuickAsk();
    if (portraitWin && !portraitWin.isDestroyed()) portraitWin.hide();
    if (fullWin.isMinimized()) fullWin.restore();
    fullWin.show();
    fullWin.focus();
  }

  function showPortrait(): void {
    if (!portraitWin || portraitWin.isDestroyed()) return;
    lastVisibleMode = 'portrait';
    wantPortraitVisible = true;
    closeChat();
    closeQuickAsk();
    if (fullWin && !fullWin.isDestroyed()) fullWin.hide();
    if (portraitReady) {
      showPortraitWindowNow();
    }
  }

  function hideToTray(): void {
    wantPortraitVisible = false;
    closeChat();
    closeQuickAsk();
    if (portraitWin && !portraitWin.isDestroyed()) portraitWin.hide();
    if (fullWin && !fullWin.isDestroyed()) fullWin.hide();
  }

  function restoreFromTray(): void {
    if (lastVisibleMode === 'portrait') {
      showPortrait();
    } else {
      showFull();
    }
  }

  function revealFullForSettings(): void {
    if (pendingSettingsReveal) {
      clearTimeout(pendingSettingsReveal);
      pendingSettingsReveal = null;
    }
    if (!fullWin || fullWin.isDestroyed()) return;
    if (fullWin.isMinimized()) fullWin.restore();
    fullWin.show();
    fullWin.focus();
  }

  function openSettings(fromPortrait: boolean): void {
    if (!fullWin || fullWin.isDestroyed()) return;
    settingsOpenedFromPortrait = fromPortrait;
    wantPortraitVisible = false;
    closeChat();
    closeQuickAsk();
    if (portraitWin && !portraitWin.isDestroyed()) portraitWin.hide();

    if (fullWin.isVisible() && !fullWin.isMinimized()) {
      fullWin.webContents.send('capri:settings-open');
      fullWin.focus();
      return;
    }

    // Ask renderer to switch to SettingsPage first, then show fullWin once painted (no chat flash)
    if (pendingSettingsReveal) clearTimeout(pendingSettingsReveal);
    pendingSettingsReveal = setTimeout(revealFullForSettings, 350);
    fullWin.webContents.send('capri:settings-open');
  }

  function closeSettings(): void {
    if (pendingSettingsReveal) {
      clearTimeout(pendingSettingsReveal);
      pendingSettingsReveal = null;
    }

    if (settingsOpenedFromPortrait) {
      settingsOpenedFromPortrait = false;
      // Hide fullWin before telling it to leave settings so chat never flashes on close
      showPortrait();
      if (fullWin && !fullWin.isDestroyed()) {
        fullWin.webContents.send('capri:settings-close');
      }
      return;
    }

    if (fullWin && !fullWin.isDestroyed()) {
      fullWin.webContents.send('capri:settings-close');
    }
  }

  return {
    rendererUrl: pathToFileURL(rendererPage).href,

    createWindows(startInMini: boolean) {
      lastVisibleMode = startInMini ? 'portrait' : 'full';
      wantPortraitVisible = startInMini;

      const { workArea } = screen.getPrimaryDisplay();
      initialPortraitBounds = {
        x: workArea.x + workArea.width - PORTRAIT_SIZE.width - 40,
        y: workArea.y + workArea.height - PORTRAIT_SIZE.height - BUBBLE_ROOM - 40,
        ...PORTRAIT_WINDOW,
      };

      portraitWin = createOverlay('portrait', PORTRAIT_WINDOW, {
        x: initialPortraitBounds.x,
        y: initialPortraitBounds.y,
      });

      portraitWin.once('ready-to-show', () => {
        portraitReady = true;
        if (wantPortraitVisible) {
          showPortraitWindowNow();
        }
      });

      chatWin = createOverlay('chat', CHAT_SIZE);
      quickAskWin = createOverlay('quick-ask', QUICK_ASK_SIZE);
      quickAskWin.on('blur', () => {
        if (options.canDismissQuickAskOnBlur?.() !== false) {
          closeQuickAsk();
        }
      });
      fullWin = createFullWindow(!startInMini);
    },

    setQuitting(quitting: boolean) {
      isQuitting = quitting;
    },

    broadcast(channel, payload, except) {
      for (const win of [fullWin, portraitWin, chatWin, quickAskWin]) {
        if (win && !win.isDestroyed() && win.webContents !== except) {
          win.webContents.send(channel, payload);
        }
      }
    },

    getPrimaryAudioTarget() {
      const candidates = [fullWin, quickAskWin, chatWin, portraitWin];
      for (const win of candidates) {
        if (win && !win.isDestroyed() && win.isVisible()) {
          return win.webContents;
        }
      }
      for (const win of [fullWin, portraitWin]) {
        if (win && !win.isDestroyed()) {
          return win.webContents;
        }
      }
      return null;
    },

    isChatOpen() {
      const miniChatOpen = Boolean(chatWin && !chatWin.isDestroyed() && chatWin.isVisible());
      const fullChatOpen = Boolean(
        fullWin && !fullWin.isDestroyed() && fullWin.isVisible() && !fullWin.isMinimized()
      );
      const quickAskOpen = Boolean(
        quickAskWin && !quickAskWin.isDestroyed() && quickAskWin.isVisible()
      );
      return miniChatOpen || fullChatOpen || quickAskOpen;
    },

    showFull,
    showPortrait,
    hideToTray,
    restoreFromTray,

    toggleView() {
      if (!fullWin || fullWin.isDestroyed()) return;
      if (fullWin.isVisible() && !fullWin.isMinimized()) showPortrait();
      else showFull();
    },

    openChat,
    closeChat,
    toggleChat(transcript) {
      if (!chatWin || chatWin.isDestroyed()) return;
      if (chatWin.isVisible()) closeChat();
      else openChat(transcript);
    },

    openQuickAsk,
    closeQuickAsk,
    toggleQuickAsk(transcript) {
      if (!quickAskWin || quickAskWin.isDestroyed()) return;
      if (quickAskWin.isVisible()) closeQuickAsk();
      else openQuickAsk(transcript);
    },

    openSettingsFromPortrait() {
      openSettings(true);
    },

    openSettingsFromTray() {
      openSettings(false);
    },

    onSettingsReady() {
      if (pendingSettingsReveal) {
        revealFullForSettings();
      }
    },

    closeSettings,

    dragStart() {
      if (!portraitWin || portraitWin.isDestroyed()) return;
      dragOrigin = {
        cursor: screen.getCursorScreenPoint(),
        portrait: portraitWin.getBounds(),
        chat: chatWin && !chatWin.isDestroyed() && chatWin.isVisible() ? chatWin.getBounds() : null,
        moved: false,
      };
    },

    dragMove() {
      if (!dragOrigin || !portraitWin || portraitWin.isDestroyed()) return;
      dragOrigin.moved = true;
      const cursor = screen.getCursorScreenPoint();
      const dx = cursor.x - dragOrigin.cursor.x;
      const dy = cursor.y - dragOrigin.cursor.y;

      const p = dragOrigin.portrait;
      portraitWin.setBounds({ x: p.x + dx, y: p.y + dy, width: p.width, height: p.height });

      const c = dragOrigin.chat;
      if (c && chatWin && !chatWin.isDestroyed()) {
        chatWin.setBounds({ x: c.x + dx, y: c.y + dy, width: c.width, height: c.height });
      }
    },

    dragEnd() {
      const moved = dragOrigin?.moved;
      dragOrigin = null;
      if (moved && chatWin && !chatWin.isDestroyed() && chatWin.isVisible()) {
        const { x, y } = placeChat(portraitRect());
        chatWin.setBounds({ x, y, ...CHAT_SIZE });
      }
    },

    setIgnoreMouse(ignore) {
      portraitWin?.setIgnoreMouseEvents(ignore === true, { forward: true });
    },

    showContextMenu() {
      if (!portraitWin || portraitWin.isDestroyed()) return;
      Menu.buildFromTemplate([
        { label: 'Open full view', click: showFull },
        { label: 'Hide to tray', click: hideToTray },
        { type: 'separator' },
        { label: 'Open settings', click: () => openSettings(true) },
        { type: 'separator' },
        { label: 'Quit Capricorn', click: requestQuit },
      ]).popup({ window: portraitWin });
    },
  };
}
