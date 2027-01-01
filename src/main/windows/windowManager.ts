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
import type { InteractionKind, TranscriptEntry } from '../../shared/types';

export interface WindowManagerOptions {
  shouldMinimizeToTray?: () => boolean;
  onVisibilityChanged?: (hiddenToTray: boolean) => void;
  onInteraction?: (kind: InteractionKind) => void;
  onQuitRequested?: () => void;
}

export interface WindowManager {
  readonly rendererUrl: string;
  createWindows: (startInMini: boolean) => void;
  setQuitting: (quitting: boolean) => void;
  broadcast: (channel: string, payload: unknown, except?: Electron.WebContents | null) => void;
  getPrimaryAudioTarget: () => Electron.WebContents | null;
  isChatOpen: () => boolean;
  isHiddenToTray: () => boolean;
  showFull: () => void;
  showPortrait: () => void;
  summonMiniFromTray: (transcript: TranscriptEntry[]) => void;
  hideToTray: () => void;
  restoreFromTray: () => void;
  toggleView: () => void;
  openChat: (transcript: TranscriptEntry[]) => void;
  closeChat: () => void;
  toggleChat: (transcript: TranscriptEntry[]) => void;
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
  let settingsOpenedFromPortrait = false;
  let isQuitting = false;
  let lastVisibleMode: 'full' | 'portrait' = 'full';
  let lastHiddenToTray: boolean | null = null;

  let portraitReady = false;
  let wantFullVisible = false;
  let wantPortraitVisible = false;
  let pendingSummonTranscript: TranscriptEntry[] | null = null;
  let initialPortraitBounds: Electron.Rectangle | null = null;
  let pendingSettingsReveal: NodeJS.Timeout | null = null;

  let dragOrigin: {
    cursor: { x: number; y: number };
    portrait: Electron.Rectangle;
    chat: Electron.Rectangle | null;
    moved: boolean;
    samples: Array<{ x: number; y: number; t: number }>;
  } | null = null;
  let tossTimer: NodeJS.Timeout | null = null;

  function stopToss(notify = false, bounces = 0): void {
    if (tossTimer) {
      clearInterval(tossTimer);
      tossTimer = null;
      if (notify && portraitWin && !portraitWin.isDestroyed()) {
        portraitWin.webContents.send('capri:toss', { phase: 'stop', bounces });
      }
      if (
        chatWin &&
        !chatWin.isDestroyed() &&
        chatWin.isVisible() &&
        portraitWin &&
        !portraitWin.isDestroyed()
      ) {
        const { x, y } = placeChat(portraitRect());
        chatWin.setBounds({ x, y, ...CHAT_SIZE });
      }
    }
  }

  function requestQuit(): void {
    isQuitting = true;
    if (options.onQuitRequested) {
      options.onQuitRequested();
    } else {
      app.quit();
    }
  }

  function isHiddenToTray(): boolean {
    const fullVisible =
      wantFullVisible || Boolean(fullWin && !fullWin.isDestroyed() && fullWin.isVisible());
    const portraitVisible =
      wantPortraitVisible ||
      Boolean(portraitWin && !portraitWin.isDestroyed() && portraitWin.isVisible());
    return !fullVisible && !portraitVisible;
  }

  function notifyVisibility(): void {
    const hidden = isHiddenToTray();
    if (hidden === lastHiddenToTray) return;
    lastHiddenToTray = hidden;
    options.onVisibilityChanged?.(hidden);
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
        if (!win.isDestroyed() && lastVisibleMode === 'full' && wantFullVisible) {
          win.show();
          wantFullVisible = false;
          notifyVisibility();
        }
      });
    }

    win.on('show', () => {
      wantFullVisible = false;
      notifyVisibility();
    });

    win.on('hide', () => {
      wantFullVisible = false;
      notifyVisibility();
    });

    win.on('close', event => {
      const minimizeToTray = options.shouldMinimizeToTray?.() ?? true;
      if (!isQuitting && minimizeToTray) {
        event.preventDefault();
        wantFullVisible = false;
        win.hide();
        notifyVisibility();
      }
    });

    win.on('closed', () => {
      if (isQuitting) app.quit();
    });

    void win.loadFile(rendererPage, { query: { view: 'full' } });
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
    if (dragOrigin) dragOrigin.chat = null;
    if (chatWin && !chatWin.isDestroyed()) chatWin.hide();
    if (portraitWin && !portraitWin.isDestroyed()) {
      portraitWin.webContents.send('capri:chat-visibility', false);
    }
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
    notifyVisibility();
    if (pendingSummonTranscript) {
      const transcript = pendingSummonTranscript;
      pendingSummonTranscript = null;
      openChat(transcript);
    }
  }

  function showFull(): void {
    if (!fullWin || fullWin.isDestroyed()) return;
    stopToss();
    lastVisibleMode = 'full';
    wantFullVisible = true;
    wantPortraitVisible = false;
    pendingSummonTranscript = null;
    settingsOpenedFromPortrait = false;
    closeChat();
    if (portraitWin && !portraitWin.isDestroyed()) portraitWin.hide();
    if (fullWin.isMinimized()) fullWin.restore();
    fullWin.show();
    fullWin.focus();
    notifyVisibility();
  }

  function showPortrait(): void {
    if (!portraitWin || portraitWin.isDestroyed()) return;
    lastVisibleMode = 'portrait';
    wantFullVisible = false;
    wantPortraitVisible = true;
    closeChat();
    if (fullWin && !fullWin.isDestroyed()) fullWin.hide();
    if (portraitReady) {
      showPortraitWindowNow();
    } else {
      notifyVisibility();
    }
  }

  function summonMiniFromTray(transcript: TranscriptEntry[]): void {
    if (!isHiddenToTray()) return;
    if (!portraitWin || portraitWin.isDestroyed()) return;
    pendingSummonTranscript = transcript;
    showPortrait();
  }

  function hideToTray(): void {
    stopToss();
    wantFullVisible = false;
    wantPortraitVisible = false;
    pendingSummonTranscript = null;
    closeChat();
    if (portraitWin && !portraitWin.isDestroyed()) portraitWin.hide();
    if (fullWin && !fullWin.isDestroyed()) fullWin.hide();
    notifyVisibility();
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
    wantFullVisible = true;
    if (fullWin.isMinimized()) fullWin.restore();
    fullWin.show();
    fullWin.focus();
    notifyVisibility();
  }

  function openSettings(fromPortrait: boolean): void {
    if (!fullWin || fullWin.isDestroyed()) return;
    settingsOpenedFromPortrait = fromPortrait;
    wantFullVisible = true;
    wantPortraitVisible = false;
    pendingSummonTranscript = null;
    closeChat();
    if (portraitWin && !portraitWin.isDestroyed()) portraitWin.hide();
    notifyVisibility();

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
      wantFullVisible = !startInMini;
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

      portraitWin.on('show', notifyVisibility);
      portraitWin.on('hide', notifyVisibility);

      chatWin = createOverlay('chat', CHAT_SIZE);
      fullWin = createFullWindow(!startInMini);
      notifyVisibility();
    },

    setQuitting(quitting: boolean) {
      isQuitting = quitting;
    },

    broadcast(channel, payload, except) {
      for (const win of [fullWin, portraitWin, chatWin]) {
        if (win && !win.isDestroyed() && win.webContents !== except) {
          win.webContents.send(channel, payload);
        }
      }
    },

    getPrimaryAudioTarget() {
      const candidates = [fullWin, chatWin, portraitWin];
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
      return miniChatOpen || fullChatOpen;
    },

    isHiddenToTray,
    showFull,
    showPortrait,
    summonMiniFromTray,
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
      stopToss();
      const cursor = screen.getCursorScreenPoint();
      dragOrigin = {
        cursor,
        portrait: portraitWin.getBounds(),
        chat: chatWin && !chatWin.isDestroyed() && chatWin.isVisible() ? chatWin.getBounds() : null,
        moved: false,
        samples: [{ x: cursor.x, y: cursor.y, t: Date.now() }],
      };
    },

    dragMove() {
      if (!dragOrigin || !portraitWin || portraitWin.isDestroyed()) return;
      dragOrigin.moved = true;
      const cursor = screen.getCursorScreenPoint();
      const now = Date.now();
      dragOrigin.samples.push({ x: cursor.x, y: cursor.y, t: now });
      dragOrigin.samples = dragOrigin.samples.filter(s => now - s.t <= 110).slice(-8);

      const dx = cursor.x - dragOrigin.cursor.x;
      const dy = cursor.y - dragOrigin.cursor.y;

      const p = dragOrigin.portrait;
      portraitWin.setBounds({ x: p.x + dx, y: p.y + dy, width: p.width, height: p.height });

      const c = dragOrigin.chat;
      if (c && chatWin && !chatWin.isDestroyed() && chatWin.isVisible()) {
        chatWin.setBounds({ x: c.x + dx, y: c.y + dy, width: c.width, height: c.height });
      }
    },

    dragEnd() {
      const origin = dragOrigin;
      dragOrigin = null;
      if (!origin?.moved || !portraitWin || portraitWin.isDestroyed()) return;

      const samples = origin.samples;
      const now = Date.now();
      const last = samples[samples.length - 1];
      const first = samples[0];

      if (first && last && now - last.t <= 95 && last.t - first.t >= 12) {
        const dtSec = (last.t - first.t) / 1000;
        let vx = (last.x - first.x) / dtSec;
        let vy = (last.y - first.y) / dtSec;
        const speed = Math.hypot(vx, vy);

        if (speed >= 420) {
          closeChat();
          options.onInteraction?.('toss');
          const maxSpeed = 2300;
          if (speed > maxSpeed) {
            const scale = maxSpeed / speed;
            vx *= scale;
            vy *= scale;
          }

          const startBounds = portraitWin.getBounds();
          let x = startBounds.x;
          let y = startBounds.y;
          const { width, height } = startBounds;
          let bounces = 0;
          let lastTick = Date.now();

          portraitWin.webContents.send('capri:toss', { phase: 'launch', bounces: 0 });

          tossTimer = setInterval(() => {
            if (!portraitWin || portraitWin.isDestroyed() || !portraitWin.isVisible()) {
              stopToss();
              return;
            }

            const tickNow = Date.now();
            const stepSec = Math.min(0.032, Math.max(0.008, (tickNow - lastTick) / 1000));
            lastTick = tickNow;

            x += vx * stepSec;
            y += vy * stepSec;

            const area = screen.getDisplayMatching({
              x: Math.round(x),
              y: Math.round(y + BUBBLE_ROOM),
              width,
              height: Math.max(1, height - BUBBLE_ROOM),
            }).workArea;

            const minX = area.x;
            const maxX = area.x + area.width - width;
            const minY = area.y;
            const maxY = area.y + area.height - height;

            let hitEdge = false;
            if (x <= minX) {
              x = minX;
              if (vx < 0) {
                vx = -vx * 0.72;
                hitEdge = true;
              }
            } else if (x >= maxX) {
              x = maxX;
              if (vx > 0) {
                vx = -vx * 0.72;
                hitEdge = true;
              }
            }

            if (y <= minY) {
              y = minY;
              if (vy < 0) {
                vy = -vy * 0.72;
                hitEdge = true;
              }
            } else if (y >= maxY) {
              y = maxY;
              if (vy > 0) {
                vy = -vy * 0.72;
                hitEdge = true;
              }
            }

            portraitWin.setBounds({ x: Math.round(x), y: Math.round(y), width, height });

            if (hitEdge) {
              bounces += 1;
              portraitWin.webContents.send('capri:toss', { phase: 'bounce', bounces });
            }

            // Frame-rate normalized friction
            const dragFactor = Math.pow(0.948, stepSec * 60);
            vx *= dragFactor;
            vy *= dragFactor;

            if (Math.hypot(vx, vy) < 35) {
              stopToss(true, bounces);
            }
          }, 16);

          return;
        }
      }

      options.onInteraction?.('drag');

      if (chatWin && !chatWin.isDestroyed() && chatWin.isVisible()) {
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
