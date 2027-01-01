import { useEffect, useRef, useState } from 'preact/hooks';

import type { CapriState } from '../../shared/types';

const ASSET_DIR = '../../assets';
const SPRITE_FILES: Record<CapriState | 'blink' | 'drag', string> = {
  idle: 'idle',
  blink: 'idle_blink',
  think: 'think',
  drag: 'drag',
  eureka: 'eureka',
  respond: 'respond',
};

const STATE_LABELS: Record<CapriState, string> = {
  idle: 'Idle',
  think: 'Thinking',
  eureka: 'Ready',
  respond: 'Responding',
};

const DRAG_SPEECH_LINES = [
  'Hey now, put me down!',
  'Ooh, where are we going?',
  'I can move myself, ya know.',
  'Weeeee! Okay, this is kinda fun!',
  'Hands off the operating system, buddy!',
  'Take me to the top of the screen!',
  'Fine, I wanted a better view anyway.',
  "Weeee! Alright, that's enough now.",
  'Drop me somewhere fun, okay?',
  'This better be going somewhere good. Hehe.',
];

const DRAG_THRESHOLD_PX = 4;
const CLICK_DELAY_MS = 220;

interface PortraitProps {
  view: string;
  state: CapriState;
  speechEnabled: boolean;
  proactiveSpeech?: string | null;
  onProactiveBubbleClick?: () => void;
  onToggleSpeech: () => Promise<void>;
}

function spritePath(key: keyof typeof SPRITE_FILES): string {
  return `${ASSET_DIR}/${SPRITE_FILES[key]}.jpg`;
}

function spriteUrl(key: keyof typeof SPRITE_FILES): string {
  return new URL(spritePath(key), document.baseURI).href;
}

export function Portrait({
  view,
  state,
  speechEnabled,
  proactiveSpeech = null,
  onProactiveBubbleClick,
  onToggleSpeech,
}: PortraitProps) {
  const [blinking, setBlinking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [dragSpeech, setDragSpeech] = useState<string | null>(null);
  const [glitchTick, setGlitchTick] = useState(0);
  const [togglingSpeech, setTogglingSpeech] = useState(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const lastDragIndexRef = useRef(-1);
  const stateRef = useRef(state);
  const draggingRef = useRef(dragging);
  stateRef.current = state;
  draggingRef.current = dragging;

  // Replay glitch animation whenever Capri's state transitions
  useEffect(() => {
    setGlitchTick(t => t + 1);
  }, [state]);

  // Idle blink loop
  useEffect(() => {
    let active = true;
    let waitTimer: ReturnType<typeof setTimeout> | null = null;
    let blinkTimer: ReturnType<typeof setTimeout> | null = null;

    const schedule = () => {
      waitTimer = setTimeout(
        () => {
          if (!active) return;
          if (stateRef.current === 'idle' && !draggingRef.current) {
            setBlinking(true);
            blinkTimer = setTimeout(() => {
              if (!active) return;
              setBlinking(false);
              schedule();
            }, 250);
          } else {
            schedule();
          }
        },
        2500 + Math.random() * 3000
      );
    };

    schedule();
    return () => {
      active = false;
      if (waitTimer) clearTimeout(waitTimer);
      if (blinkTimer) clearTimeout(blinkTimer);
    };
  }, []);

  // Mini portrait drag, click-to-toggle-chat, dblclick-to-full, context menu & click-through
  useEffect(() => {
    if (view !== 'portrait') return;
    const target = wrapRef.current;
    if (!target) return;

    const winApi = window.capriWindow;
    let start: { x: number; y: number } | null = null;
    let isDrag = false;
    let clickTimer: ReturnType<typeof setTimeout> | null = null;
    let ignoring: boolean | null = null;

    const setIgnore = (value: boolean) => {
      if (ignoring === value) return;
      ignoring = value;
      winApi?.setIgnoreMouse(value);
    };

    setIgnore(true);

    const onDragStart = (event: DragEvent) => event.preventDefault();

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      if ((event.target as Element | null)?.closest('#speech-toggle')) return;
      target.setPointerCapture(event.pointerId);
      start = { x: event.screenX, y: event.screenY };
      isDrag = false;
      winApi?.dragStart();
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!start) return;
      const dx = event.screenX - start.x;
      const dy = event.screenY - start.y;

      if (!isDrag && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
        isDrag = true;
        setDragging(true);
        if (stateRef.current === 'idle') {
          let idx: number;
          do {
            idx = Math.floor(Math.random() * DRAG_SPEECH_LINES.length);
          } while (idx === lastDragIndexRef.current && DRAG_SPEECH_LINES.length > 1);
          lastDragIndexRef.current = idx;
          setDragSpeech(DRAG_SPEECH_LINES[idx]!);
        }
      }

      if (isDrag) {
        winApi?.dragMove();
      }
    };

    const finishPress = (isClickAllowed: boolean) => {
      if (!start) return;
      const wasDrag = isDrag;
      start = null;
      isDrag = false;
      setDragging(false);
      setDragSpeech(null);
      winApi?.dragEnd();

      if (wasDrag || !isClickAllowed) return;
      if (clickTimer) clearTimeout(clickTimer);
      clickTimer = setTimeout(() => winApi?.toggleChat(), CLICK_DELAY_MS);
    };

    const onPointerUp = () => finishPress(true);
    const onPointerCancel = () => finishPress(false);
    const onDblClick = (event: MouseEvent) => {
      if ((event.target as Element | null)?.closest('#speech-toggle')) return;
      if (clickTimer) clearTimeout(clickTimer);
      winApi?.showFull();
    };
    const onContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      if ((event.target as Element | null)?.closest('#speech-toggle')) return;
      winApi?.showMenu();
    };
    const onMouseMove = (event: MouseEvent) => {
      if (start) return;
      const hitTarget = event.target as Element | null;
      const overInteractive =
        Boolean(hitTarget?.closest('.portrait-wrap')) ||
        Boolean(hitTarget?.closest('.drag-speech.is-proactive'));
      setIgnore(!overInteractive);
    };

    target.addEventListener('dragstart', onDragStart);
    target.addEventListener('pointerdown', onPointerDown);
    target.addEventListener('pointermove', onPointerMove);
    target.addEventListener('pointerup', onPointerUp);
    target.addEventListener('pointercancel', onPointerCancel);
    target.addEventListener('lostpointercapture', onPointerCancel);
    target.addEventListener('dblclick', onDblClick);
    target.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('mousemove', onMouseMove);

    return () => {
      if (clickTimer) clearTimeout(clickTimer);
      target.removeEventListener('dragstart', onDragStart);
      target.removeEventListener('pointerdown', onPointerDown);
      target.removeEventListener('pointermove', onPointerMove);
      target.removeEventListener('pointerup', onPointerUp);
      target.removeEventListener('pointercancel', onPointerCancel);
      target.removeEventListener('lostpointercapture', onPointerCancel);
      target.removeEventListener('dblclick', onDblClick);
      target.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('mousemove', onMouseMove);
    };
  }, [view]);

  const activeSpriteKey: keyof typeof SPRITE_FILES =
    dragging && state === 'idle' && view === 'portrait'
      ? 'drag'
      : blinking && state === 'idle'
        ? 'blink'
        : state;

  const speechLabel = speechEnabled ? 'Turn speech off' : 'Turn speech on';

  const handleSpeechClick = async (event: MouseEvent) => {
    event.stopPropagation();
    if (togglingSpeech) return;
    setTogglingSpeech(true);
    try {
      await onToggleSpeech();
    } finally {
      setTogglingSpeech(false);
    }
  };

  const showingProactiveBubble =
    view === 'portrait' && dragSpeech === null && Boolean(proactiveSpeech);
  const bubbleText = dragSpeech ?? (showingProactiveBubble ? proactiveSpeech : null);

  return (
    <section class="side">
      <div
        id="drag-speech"
        class={`drag-speech${showingProactiveBubble ? ' is-proactive' : ''}`}
        role={showingProactiveBubble ? 'button' : 'status'}
        tabIndex={showingProactiveBubble ? 0 : undefined}
        aria-live="polite"
        hidden={bubbleText === null}
        onClick={
          showingProactiveBubble
            ? event => {
                event.stopPropagation();
                onProactiveBubbleClick?.();
              }
            : undefined
        }
      >
        <span id="drag-speech-text">{bubbleText ?? ''}</span>
      </div>
      <div class="portrait-wrap" ref={wrapRef}>
        <div class="frame">
          <div
            class="frame-inner portrait"
            style={{ '--sprite': `url("${spriteUrl(activeSpriteKey)}")` }}
          >
            <img
              key={glitchTick}
              id="sprite"
              class={`sprite${glitchTick > 0 ? ' glitch' : ''}`}
              src={spritePath(activeSpriteKey)}
              alt="Capricorn"
              draggable={false}
            />
            <div class="ghost ghost-c" aria-hidden="true" />
            <div class="ghost ghost-r" aria-hidden="true" />
            <div class="sweep" />
          </div>
        </div>
        <button
          id="speech-toggle"
          class="speech-toggle"
          type="button"
          disabled={togglingSpeech}
          aria-pressed={speechEnabled}
          aria-label={speechLabel}
          title={speechLabel}
          onPointerDown={e => e.stopPropagation()}
          onPointerUp={e => e.stopPropagation()}
          onDblClick={e => e.stopPropagation()}
          onContextMenu={e => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={e => void handleSpeechClick(e)}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            <path d="M11 5 6 9H3v6h3l5 4z" />
            <path class="speech-wave" d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
            <path class="speech-mute" d="m16 9 5 6m0-6-5 6" />
          </svg>
        </button>
      </div>
      <div class="status" role="status" aria-live="polite">
        <span class="dot" />
        <span id="status-label">{STATE_LABELS[state]}</span>
      </div>
    </section>
  );
}
