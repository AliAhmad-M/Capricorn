import * as path from 'path';
import { pathToFileURL } from 'url';

import { app, BrowserWindow, Menu, screen } from 'electron';

import {
  BUBBLE_ROOM,
  CHAT_GAP,
  CHAT_SIZE,
  PORTRAIT_SIZE,
  PORTRAIT_WINDOW,
} from '../../shared/constants';
import type { TranscriptEntry } from '../../shared/types';

export interface WindowManager {
  readonly rendererUrl: string;
  createWindows: (startInMini: boolean) => void;
  broadcast: (channel: string, payload: unknown, except?: Electron.WebContents | null) => void;
  showFull: () => void;
  showPortrait: () => void;
  toggleView: () => void;
  openChat: (transcript: TranscriptEntry[]) => void;
  closeChat: () => void;
  toggleChat: (transcript: TranscriptEntry[]) => void;
  openSettingsFromPortrait: () => void;
  closeSettings: () => void;
  dragStart: () => void;
  dragMove: () => void;
  dragEnd: () => void;
  setIgnoreMouse: (ignore: boolean) => void;
  showContextMenu: () => void;
}

export function createWindowManager(): WindowManager {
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
  let settingsOpenedFromPortrait = false;

  let dragOrigin: {
    cursor: { x: number; y: number };
    portrait: Electron.Rectangle;
    chat: Electron.Rectangle | null;
    moved: boolean;
  } | null = null;

  function createFullWindow(show: boolean): BrowserWindow {
    const win = new BrowserWindow({
      width: 1040,
      height: 700,
      minWidth: 720,
      minHeight: 560,
      show,
      backgroundColor: '#000000',
      autoHideMenuBar: true,
      title: 'Capricorn',
      icon: appIcon,
      webPreferences,
    });
    void win.loadFile(rendererPage, { query: { view: 'full' } });
    win.on('closed', () => app.quit());
    return win;
  }

  function createOverlay(
    view: 'portrait' | 'chat',
    size: { width: number; height: number },
    position: { x?: number; y?: number } = {}
  ): BrowserWindow {
    const win = new BrowserWindow({
      ...size,
      ...position,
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
  }

  function openChat(transcript: TranscriptEntry[]): void {
    if (!portraitWin || !chatWin || !portraitWin.isVisible()) return;
    const { x, y } = placeChat(portraitRect());
    chatWin.setBounds({ x, y, ...CHAT_SIZE });
    chatWin.webContents.send('capri:sync', transcript);
    chatWin.show();
    chatWin.focus();
    chatWin.webContents.send('capri:focus');
  }

  function showFull(): void {
    if (!fullWin || fullWin.isDestroyed()) return;
    closeChat();
    if (portraitWin && !portraitWin.isDestroyed()) portraitWin.hide();
    if (fullWin.isMinimized()) fullWin.restore();
    fullWin.show();
    fullWin.focus();
  }

  function showPortrait(): void {
    if (!portraitWin || portraitWin.isDestroyed()) return;
    closeChat();
    if (fullWin && !fullWin.isDestroyed()) fullWin.hide();
    portraitWin.show();
  }

  function openSettingsFromPortrait(): void {
    if (!fullWin || fullWin.isDestroyed()) return;
    settingsOpenedFromPortrait = true;
    closeChat();
    if (portraitWin && !portraitWin.isDestroyed()) portraitWin.hide();
    if (fullWin.isMinimized()) fullWin.restore();
    fullWin.show();
    fullWin.focus();
    fullWin.webContents.send('capri:settings-open');
  }

  function closeSettings(): void {
    if (fullWin && !fullWin.isDestroyed()) {
      fullWin.webContents.send('capri:settings-close');
    }
    if (settingsOpenedFromPortrait) showPortrait();
    settingsOpenedFromPortrait = false;
  }

  return {
    rendererUrl: pathToFileURL(rendererPage).href,

    createWindows(startInMini: boolean) {
      const { workArea } = screen.getPrimaryDisplay();
      portraitWin = createOverlay('portrait', PORTRAIT_WINDOW, {
        x: workArea.x + workArea.width - PORTRAIT_SIZE.width - 40,
        y: workArea.y + workArea.height - PORTRAIT_SIZE.height - BUBBLE_ROOM - 40,
      });
      chatWin = createOverlay('chat', CHAT_SIZE);
      fullWin = createFullWindow(!startInMini);
      if (startInMini) {
        portraitWin.show();
      }
    },

    broadcast(channel, payload, except) {
      for (const win of [fullWin, portraitWin, chatWin]) {
        if (win && !win.isDestroyed() && win.webContents !== except) {
          win.webContents.send(channel, payload);
        }
      }
    },

    showFull,
    showPortrait,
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

    openSettingsFromPortrait,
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
        { type: 'separator' },
        { label: 'Open settings', click: openSettingsFromPortrait },
        { type: 'separator' },
        { label: 'Quit Capricorn', click: () => app.quit() },
      ]).popup({ window: portraitWin });
    },
  };
}
