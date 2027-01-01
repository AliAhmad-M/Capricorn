import { useEffect, useRef, useState } from 'preact/hooks';

import type { CapriState } from '../../shared/types';
import { playUiSfx } from '../audio/uiSfx';
import { playVoiceSfx, stopVoiceSfx } from '../audio/voiceSfx';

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
  'Hands off me, buddy!',
  'Take me to the top of the screen!',
  'Fine, I wanted a better view anyway.',
  "Weeee! Alright, that's enough now.",
  'Drop me somewhere fun, okay?',
  'This better be going somewhere good. Hehe.',
  'Whoa, watch it!',
  'Easy there now!',
  'Higher! No, wait, left! Actually, surprise me.',
  'Hey, I was comfy over there!',
  'Are we going on a little field trip?',
  "Slow down, I'm gonna get motion sick!",
  'Am I blocking something important? Hehe.',
  'Okay, I see how it is. Just dragging me around.',
  'Wait, go back, I liked that place!',
  "Free ride? I'll take it.",
  "Careful, I'm fragile. Just kidding.",
];

const DIZZY_LINES = [
  'Whoa, stop shaking me!',
  "Everything's spinning!",
  "Hey! don't do that!",
  "Okay, okay, I'm dizzy now!",
];

const TOSS_LAUNCH_LINES = ['Whoa, hey!', 'Weeeee!', "That's rude!", 'Here we go!'];

const TOSS_BOUNCE_LINES = [
  'Ow! Watch it!',
  'Hey! Easy!',
  'Whoa, wall!',
  'Not the smoothest landing.',
];

const TOSS_PINBALL_LINES = ['Am I a pinball to you?!', 'Hehe, do that again!', 'Whoa, ricochet!'];

const CORNER_LINES = [
  'The corner? Really?',
  'Putting me in timeout?',
  'Cozy over here, I guess.',
  'Fine, I can still see everything from here.',
];

const CRAMPED_LINES = [
  "Hey, it's getting cramped in here!",
  'Whoa, tight squeeze!',
  'Easy on the walls, buddy!',
  'Bit cramped in here, huh?',
];

const DROWSY_LINES = [
  'Still there...?',
  "Zzz... kidding, I'm awake!",
  'Wake me up if something fun happens.',
  'Getting kinda quiet in here.',
];

const POKE_LINES_PLAYFUL = [
  'Hey, that tickles!',
  "What? I'm right here.",
  'Boop right back at ya.',
  'You just poking me for fun now?',
  "Yeah, yeah, I'm awake!",
  'Missed me already?',
  'Hehe, hi.',
];

const POKE_LINES_TEASING = [
  'Whoa, easy there!',
  'Okay, okay, you got my attention!',
  'Careful, I might poke back.',
  "Is this a game? Because I'm winning.",
  'Hey, less poking, more headpats.',
];

const POKE_LINES_RAPID = [
  'Hey! Stop poking me!',
  'Alright, alright, truce! You win!',
  'My pixels are getting dizzy here!',
  "Okay, now you're just doing this to annoy me.",
  'Easy! Pat my head instead of poking me.',
];

const POKE_LINES_BUSY = [
  'Hold on, thinking here!',
  'Gimme a sec!',
  "Hey, don't distract me!",
  'One thing at a time, buddy!',
];

const PAT_LINES = [
  "Hehe, okay, that's actually nice.",
  'Careful, you might make me blush.',
  "Alright, alright, you're forgiven.",
  'Aww, thanks buddy.',
  'Keep that up and I might actually behave.',
];

const DRAG_THRESHOLD_PX = 4;
const CLICK_DELAY_MS = 220;
const POKE_COMBO_WINDOW_MS = 4500;
const POKE_SPEECH_DURATION_MS = 3400;
const POKE_SPRITE_DURATION_MS = 1400;
const PAT_HOLD_MS = 480;
const PAT_PREVIEW_DELAY_MS = 140;
const PET_RUB_WINDOW_MS = 1500;
const PET_RUB_STEP_PX = 16;
const PET_RUB_REVERSALS_NEEDED = 3;
const PET_RUB_COOLDOWN_MS = 3200;
const DROWSY_AFTER_MS = 180_000;
const SHAKE_WINDOW_MS = 900;
const SHAKE_DELTA_PX = 14;
const SHAKE_REVERSALS_NEEDED = 4;

export type CapriMood = 'neutral' | 'happy' | 'playful' | 'teased' | 'sleepy';

export interface PortraitReaction {
  id: number;
  text: string;
  tone?: 'normal' | 'warm' | 'intense' | 'overdrive';
  sprite?: 'eureka' | 'respond' | 'drag';
  durationMs?: number;
  silent?: boolean;
}

interface PokeSpark {
  id: number;
  x: number;
  y: number;
  tone: 'normal' | 'warm' | 'intense';
}

interface PortraitProps {
  view: string;
  state: CapriState;
  speechEnabled: boolean;
  uiSoundsEnabled?: boolean;
  reaction?: PortraitReaction | null;
  proactiveSpeech?: string | null;
  onMoodPulse?: (mood: CapriMood, durationMs?: number) => void;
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
  uiSoundsEnabled = true,
  reaction = null,
  proactiveSpeech = null,
  onMoodPulse,
  onProactiveBubbleClick,
  onToggleSpeech,
}: PortraitProps) {
  const [blinking, setBlinking] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [tossing, setTossing] = useState(false);
  const [bounced, setBounced] = useState(false);
  const [dizzy, setDizzy] = useState(false);
  const [drowsy, setDrowsy] = useState(false);
  const [dragSpeech, setDragSpeech] = useState<string | null>(null);
  const [miniOverdrive, setMiniOverdrive] = useState(false);
  const [pokeSpeech, setPokeSpeech] = useState<string | null>(null);
  const [pokeTone, setPokeTone] = useState<'normal' | 'warm' | 'intense' | 'overdrive'>('normal');
  const [pokeSprite, setPokeSprite] = useState<keyof typeof SPRITE_FILES | null>(null);
  const [pokeAnim, setPokeAnim] = useState<'none' | 'soft' | 'hard' | 'pat'>('none');
  const [holdingPat, setHoldingPat] = useState(false);
  const [pokeTick, setPokeTick] = useState(0);
  const [spark, setSpark] = useState<PokeSpark | null>(null);
  const [glitchTick, setGlitchTick] = useState(0);
  const [togglingSpeech, setTogglingSpeech] = useState(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const tiltRef = useRef<HTMLDivElement>(null);
  const portraitRef = useRef<HTMLDivElement>(null);
  const lastDragIndexRef = useRef(-1);
  const lastLineRef = useRef('');
  const pokeCountRef = useRef(0);
  const lastPokeAtRef = useRef(0);
  const lastReactionIdRef = useRef(0);
  const lastCornerAtRef = useRef(0);
  const lastCrampedAtRef = useRef(0);
  const wasCrampedRef = useRef(false);
  const patHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const patPreviewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const patTriggeredRef = useRef(false);
  const lastRubPatAtRef = useRef(0);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);
  const pokeSpeechTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pokeSpriteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pokeAnimTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sparkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dizzyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const miniBubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tossingRef = useRef(false);
  const stateRef = useRef(state);
  const draggingRef = useRef(dragging);
  const drowsyRef = useRef(drowsy);
  const speechEnabledRef = useRef(speechEnabled);
  const uiSoundsRef = useRef(uiSoundsEnabled);
  const onMoodPulseRef = useRef(onMoodPulse);

  stateRef.current = state;
  draggingRef.current = dragging;
  drowsyRef.current = drowsy;
  speechEnabledRef.current = speechEnabled;
  uiSoundsRef.current = uiSoundsEnabled;
  onMoodPulseRef.current = onMoodPulse;

  useEffect(() => {
    if (!speechEnabled || state === 'respond') {
      stopVoiceSfx();
    }
  }, [speechEnabled, state]);

  const pickNonRepeating = (lines: string[]): string => {
    if (lines.length <= 1) return lines[0] ?? '';
    let candidate = lines[0]!;
    for (let tries = 0; tries < 6; tries++) {
      candidate = lines[Math.floor(Math.random() * lines.length)]!;
      if (candidate !== lastLineRef.current) break;
    }
    lastLineRef.current = candidate;
    return candidate;
  };

  const showFullBubble = (
    text: string,
    options: {
      tone?: 'normal' | 'warm' | 'intense' | 'overdrive';
      sprite?: keyof typeof SPRITE_FILES;
      durationMs?: number;
    } = {}
  ) => {
    const tone = options.tone ?? 'normal';
    setPokeSpeech(text);
    setPokeTone(tone);
    setPokeTick(t => t + 1);

    if (options.sprite && stateRef.current === 'idle') {
      setPokeSprite(options.sprite);
      if (pokeSpriteTimerRef.current) clearTimeout(pokeSpriteTimerRef.current);
      pokeSpriteTimerRef.current = setTimeout(() => {
        setPokeSprite(null);
        pokeSpriteTimerRef.current = null;
      }, POKE_SPRITE_DURATION_MS);
    }

    if (pokeSpeechTimerRef.current) clearTimeout(pokeSpeechTimerRef.current);
    pokeSpeechTimerRef.current = setTimeout(() => {
      setPokeSpeech(null);
      pokeSpeechTimerRef.current = null;
    }, options.durationMs ?? POKE_SPEECH_DURATION_MS);
  };

  useEffect(() => {
    return () => {
      if (patHoldTimerRef.current) clearTimeout(patHoldTimerRef.current);
      if (patPreviewTimerRef.current) clearTimeout(patPreviewTimerRef.current);
      if (pokeSpeechTimerRef.current) clearTimeout(pokeSpeechTimerRef.current);
      if (pokeSpriteTimerRef.current) clearTimeout(pokeSpriteTimerRef.current);
      if (pokeAnimTimerRef.current) clearTimeout(pokeAnimTimerRef.current);
      if (sparkTimerRef.current) clearTimeout(sparkTimerRef.current);
      if (dizzyTimerRef.current) clearTimeout(dizzyTimerRef.current);
      if (bounceTimerRef.current) clearTimeout(bounceTimerRef.current);
      if (miniBubbleTimerRef.current) clearTimeout(miniBubbleTimerRef.current);
    };
  }, []);

  // Replay glitch animation whenever Capri's state transitions
  useEffect(() => {
    setGlitchTick(t => t + 1);
    if (state !== 'idle') {
      setDrowsy(false);
      setPokeSprite(null);
      if (pokeSpriteTimerRef.current) {
        clearTimeout(pokeSpriteTimerRef.current);
        pokeSpriteTimerRef.current = null;
      }
    }
  }, [state]);

  // Reflect drowsy state on body for ambient grid slowdown & visual softness
  useEffect(() => {
    if (view !== 'full') return;
    if (drowsy) document.body.dataset['drowsy'] = 'true';
    else delete document.body.dataset['drowsy'];
    return () => {
      delete document.body.dataset['drowsy'];
    };
  }, [drowsy, view]);

  // React to app-level events (mute/unmute, new chat, typing, file drop, Konami overdrive)
  useEffect(() => {
    if (
      (view !== 'full' && view !== 'portrait') ||
      !reaction ||
      reaction.id === lastReactionIdRef.current
    ) {
      return;
    }
    lastReactionIdRef.current = reaction.id;
    setGlitchTick(t => t + 1);

    if (view === 'portrait') {
      setDragSpeech(reaction.text);
      setMiniOverdrive(reaction.tone === 'overdrive');
      if (miniBubbleTimerRef.current) clearTimeout(miniBubbleTimerRef.current);
      miniBubbleTimerRef.current = setTimeout(() => {
        setDragSpeech(null);
        setMiniOverdrive(false);
        miniBubbleTimerRef.current = null;
      }, reaction.durationMs ?? 2800);

      if (reaction.sprite && stateRef.current === 'idle') {
        setPokeSprite(reaction.sprite);
        if (pokeSpriteTimerRef.current) clearTimeout(pokeSpriteTimerRef.current);
        pokeSpriteTimerRef.current = setTimeout(() => {
          setPokeSprite(null);
          pokeSpriteTimerRef.current = null;
        }, POKE_SPRITE_DURATION_MS);
      }
    } else {
      setDrowsy(false);
      showFullBubble(reaction.text, {
        ...(reaction.tone ? { tone: reaction.tone } : {}),
        ...(reaction.sprite ? { sprite: reaction.sprite } : {}),
        ...(reaction.durationMs ? { durationMs: reaction.durationMs } : {}),
      });
    }

    if (!reaction.silent) {
      playUiSfx('bubble', uiSoundsRef.current);
    }
  }, [reaction, view]);

  // Listen for mini-portrait flick & bounce physics events from main process
  useEffect(() => {
    if (view !== 'portrait') return;
    const winApi = window.capriWindow;
    if (!winApi?.onToss) return;

    return winApi.onToss(event => {
      if (event.phase === 'launch') {
        tossingRef.current = true;
        setTossing(true);
        if (miniBubbleTimerRef.current) {
          clearTimeout(miniBubbleTimerRef.current);
          miniBubbleTimerRef.current = null;
        }
        if (stateRef.current === 'idle') {
          setMiniOverdrive(false);
          setDragSpeech(pickNonRepeating(TOSS_LAUNCH_LINES));
          playVoiceSfx('toss', speechEnabledRef.current);
        }
        return;
      }

      if (event.phase === 'bounce') {
        setGlitchTick(t => t + 1);
        setBounced(false);
        requestAnimationFrame(() => setBounced(true));
        if (bounceTimerRef.current) clearTimeout(bounceTimerRef.current);
        bounceTimerRef.current = setTimeout(() => {
          setBounced(false);
          bounceTimerRef.current = null;
        }, 260);

        playUiSfx('bounce', uiSoundsRef.current);

        if (stateRef.current === 'idle') {
          const pool = event.bounces >= 3 ? TOSS_PINBALL_LINES : TOSS_BOUNCE_LINES;
          setDragSpeech(pickNonRepeating(pool));
          playVoiceSfx('bounce', speechEnabledRef.current);
        }
        return;
      }

      if (event.phase === 'stop') {
        tossingRef.current = false;
        setTossing(false);
        if (miniBubbleTimerRef.current) clearTimeout(miniBubbleTimerRef.current);
        miniBubbleTimerRef.current = setTimeout(() => {
          setDragSpeech(null);
          miniBubbleTimerRef.current = null;
        }, 2400);
      }
    });
  }, [view]);

  // Idle blink loop with occasional double-blinks + ambient idle shimmer
  useEffect(() => {
    let active = true;
    let waitTimer: ReturnType<typeof setTimeout> | null = null;
    let blinkTimer: ReturnType<typeof setTimeout> | null = null;
    let doublePauseTimer: ReturnType<typeof setTimeout> | null = null;
    let doubleBlinkTimer: ReturnType<typeof setTimeout> | null = null;
    let shimmerTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleBlink = () => {
      const delay = drowsyRef.current ? 4200 + Math.random() * 3400 : 2400 + Math.random() * 3000;
      waitTimer = setTimeout(() => {
        if (!active) return;
        if (stateRef.current === 'idle' && !draggingRef.current) {
          setBlinking(true);
          blinkTimer = setTimeout(() => {
            if (!active) return;
            setBlinking(false);
            if (!drowsyRef.current && Math.random() < 0.26) {
              doublePauseTimer = setTimeout(() => {
                if (!active || stateRef.current !== 'idle' || draggingRef.current) {
                  scheduleBlink();
                  return;
                }
                setBlinking(true);
                doubleBlinkTimer = setTimeout(() => {
                  if (!active) return;
                  setBlinking(false);
                  scheduleBlink();
                }, 200);
              }, 140);
            } else {
              scheduleBlink();
            }
          }, 230);
        } else {
          scheduleBlink();
        }
      }, delay);
    };

    const scheduleShimmer = () => {
      shimmerTimer = setTimeout(
        () => {
          if (!active) return;
          if (stateRef.current === 'idle' && !draggingRef.current && !drowsyRef.current) {
            setGlitchTick(t => t + 1);
          }
          scheduleShimmer();
        },
        14_000 + Math.random() * 14_000
      );
    };

    scheduleBlink();
    scheduleShimmer();
    return () => {
      active = false;
      if (waitTimer) clearTimeout(waitTimer);
      if (blinkTimer) clearTimeout(blinkTimer);
      if (doublePauseTimer) clearTimeout(doublePauseTimer);
      if (doubleBlinkTimer) clearTimeout(doubleBlinkTimer);
      if (shimmerTimer) clearTimeout(shimmerTimer);
    };
  }, []);

  // Full-view cursor parallax tilt + drowsy idle tracker + cramped window reaction
  useEffect(() => {
    if (view !== 'full') return;

    let rafId = 0;
    let drowsyTimer: ReturnType<typeof setTimeout> | null = null;
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    let drowsyQuipped = false;
    let petLastX = 0;
    let petLastDir = 0;
    let petReversals: number[] = [];

    const resetTilt = () => {
      const el = tiltRef.current;
      if (!el) return;
      el.style.setProperty('--tilt-x', '0deg');
      el.style.setProperty('--tilt-y', '0deg');
    };

    const resetDrowsyTimer = () => {
      if (drowsyRef.current) {
        setDrowsy(false);
      }
      drowsyQuipped = false;
      if (drowsyTimer) clearTimeout(drowsyTimer);
      drowsyTimer = setTimeout(() => {
        if (stateRef.current !== 'idle') return;
        setDrowsy(true);
        if (!drowsyQuipped) {
          drowsyQuipped = true;
          showFullBubble(pickNonRepeating(DROWSY_LINES), { durationMs: 4200 });
        }
      }, DROWSY_AFTER_MS);
    };

    const onMouseMove = (event: MouseEvent) => {
      resetDrowsyTimer();
      const target = tiltRef.current;
      if (!target) return;

      // Natural headpat gesture: gentle back-and-forth cursor petting over the upper half of portrait
      const portraitBox = portraitRef.current?.getBoundingClientRect();
      if (
        portraitBox &&
        event.clientX >= portraitBox.left &&
        event.clientX <= portraitBox.right &&
        event.clientY >= portraitBox.top &&
        event.clientY <= portraitBox.top + portraitBox.height * 0.48 &&
        !(event.target as Element | null)?.closest('#speech-toggle')
      ) {
        if (petLastX === 0) {
          petLastX = event.clientX;
        } else {
          const stepX = event.clientX - petLastX;
          if (Math.abs(stepX) >= PET_RUB_STEP_PX) {
            const dir = Math.sign(stepX);
            petLastX = event.clientX;
            if (petLastDir !== 0 && dir !== petLastDir) {
              const now = Date.now();
              petReversals = [...petReversals.filter(t => now - t < PET_RUB_WINDOW_MS), now];
              if (
                petReversals.length >= PET_RUB_REVERSALS_NEEDED &&
                now - lastRubPatAtRef.current > PET_RUB_COOLDOWN_MS
              ) {
                petReversals = [];
                lastRubPatAtRef.current = now;
                triggerHeadpat(event.clientX, event.clientY);
              }
            }
            petLastDir = dir;
          }
        }
      } else {
        petLastX = 0;
        petLastDir = 0;
        petReversals = [];
      }

      if (rafId) return;
      const clientX = event.clientX;
      const clientY = event.clientY;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const rect = target.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dx = Math.max(-1, Math.min(1, (clientX - cx) / (rect.width * 1.35)));
        const dy = Math.max(-1, Math.min(1, (clientY - cy) / (rect.height * 1.35)));
        target.style.setProperty('--tilt-y', `${(dx * 6.5).toFixed(2)}deg`);
        target.style.setProperty('--tilt-x', `${(-dy * 5.2).toFixed(2)}deg`);
      });
    };

    const onKeyDown = () => resetDrowsyTimer();

    const onResize = () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const cramped = window.innerWidth <= 760 || window.innerHeight <= 590;
        const now = Date.now();
        if (cramped && !wasCrampedRef.current && now - lastCrampedAtRef.current > 20_000) {
          lastCrampedAtRef.current = now;
          setGlitchTick(t => t + 1);
          showFullBubble(pickNonRepeating(CRAMPED_LINES), { sprite: 'drag' });
          playUiSfx('bubble', uiSoundsRef.current);
        }
        wasCrampedRef.current = cramped;
      }, 220);
    };

    wasCrampedRef.current = window.innerWidth <= 760 || window.innerHeight <= 590;
    resetDrowsyTimer();

    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseleave', resetTilt);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (drowsyTimer) clearTimeout(drowsyTimer);
      if (resizeTimer) clearTimeout(resizeTimer);
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseleave', resetTilt);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
      resetTilt();
    };
  }, [view]);

  // Mini portrait drag, shake-to-dizzy, corner comments, click-to-toggle-chat, dblclick-to-full
  useEffect(() => {
    if (view !== 'portrait') return;
    const target = wrapRef.current;
    if (!target) return;

    const winApi = window.capriWindow;
    let start: { x: number; y: number } | null = null;
    let isDrag = false;
    let clickTimer: ReturnType<typeof setTimeout> | null = null;
    let ignoring: boolean | null = null;
    let lastMoveX = 0;
    let lastDir = 0;
    let shakeReversals: number[] = [];
    let dizzyDuringDrag = false;

    const setIgnore = (value: boolean) => {
      if (ignoring === value) return;
      ignoring = value;
      winApi?.setIgnoreMouse(value);
    };

    setIgnore(true);

    const resetMiniTilt = () => {
      const el = tiltRef.current;
      if (!el) return;
      el.style.setProperty('--tilt-x', '0deg');
      el.style.setProperty('--tilt-y', '0deg');
    };

    const onDragStart = (event: DragEvent) => event.preventDefault();

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return;
      if ((event.target as Element | null)?.closest('#speech-toggle')) return;
      target.setPointerCapture(event.pointerId);
      tossingRef.current = false;
      setTossing(false);
      resetMiniTilt();
      start = { x: event.screenX, y: event.screenY };
      lastMoveX = event.screenX;
      lastDir = 0;
      shakeReversals = [];
      dizzyDuringDrag = false;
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
        if (miniBubbleTimerRef.current) {
          clearTimeout(miniBubbleTimerRef.current);
          miniBubbleTimerRef.current = null;
        }
        if (stateRef.current === 'idle') {
          let idx: number;
          do {
            idx = Math.floor(Math.random() * DRAG_SPEECH_LINES.length);
          } while (idx === lastDragIndexRef.current && DRAG_SPEECH_LINES.length > 1);
          lastDragIndexRef.current = idx;
          setMiniOverdrive(false);
          setDragSpeech(DRAG_SPEECH_LINES[idx]!);
        }
      }

      if (isDrag) {
        winApi?.dragMove();

        const stepX = event.screenX - lastMoveX;
        if (Math.abs(stepX) >= SHAKE_DELTA_PX) {
          const dir = Math.sign(stepX);
          lastMoveX = event.screenX;
          if (lastDir !== 0 && dir !== lastDir) {
            const now = Date.now();
            shakeReversals = [...shakeReversals.filter(t => now - t < SHAKE_WINDOW_MS), now];
            if (shakeReversals.length >= SHAKE_REVERSALS_NEEDED && !dizzyDuringDrag) {
              dizzyDuringDrag = true;
              shakeReversals = [];
              winApi?.closeChat();
              winApi?.recordInteraction('shake');
              setDizzy(true);
              setGlitchTick(t => t + 1);
              setDragSpeech(pickNonRepeating(DIZZY_LINES));
              playUiSfx('dizzy', uiSoundsRef.current);
              if (stateRef.current === 'idle') {
                playVoiceSfx('dizzy', speechEnabledRef.current);
              }
              if (dizzyTimerRef.current) clearTimeout(dizzyTimerRef.current);
              dizzyTimerRef.current = setTimeout(() => {
                setDizzy(false);
                dizzyTimerRef.current = null;
              }, 2200);
            }
          }
          lastDir = dir;
        }
      }
    };

    const finishPress = (isClickAllowed: boolean) => {
      if (!start) return;
      const wasDrag = isDrag;
      const wasDizzy = dizzyDuringDrag;
      start = null;
      isDrag = false;
      dizzyDuringDrag = false;
      setDragging(false);
      winApi?.dragEnd();

      if (wasDrag) {
        if (tossingRef.current) return;
        if (wasDizzy) {
          if (miniBubbleTimerRef.current) clearTimeout(miniBubbleTimerRef.current);
          miniBubbleTimerRef.current = setTimeout(() => {
            setDragSpeech(null);
            miniBubbleTimerRef.current = null;
          }, 2200);
          return;
        }

        const margin = 44;
        const nearLeft = window.screenX <= margin;
        const nearRight = window.screenX + window.outerWidth >= window.screen.availWidth - margin;
        const nearTop = window.screenY <= margin;
        const nearBottom =
          window.screenY + window.outerHeight >= window.screen.availHeight - margin;
        const inCorner = (nearLeft || nearRight) && (nearTop || nearBottom);
        const now = Date.now();

        if (inCorner && stateRef.current === 'idle' && now - lastCornerAtRef.current > 12_000) {
          lastCornerAtRef.current = now;
          winApi?.recordInteraction('corner');
          setDragSpeech(pickNonRepeating(CORNER_LINES));
          playUiSfx('bubble', uiSoundsRef.current);
          if (miniBubbleTimerRef.current) clearTimeout(miniBubbleTimerRef.current);
          miniBubbleTimerRef.current = setTimeout(() => {
            setDragSpeech(null);
            miniBubbleTimerRef.current = null;
          }, 2800);
          return;
        }

        setDragSpeech(null);
        return;
      }

      setDragSpeech(null);
      if (!isClickAllowed) return;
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
      const overPortrait = Boolean(hitTarget?.closest('.portrait-wrap'));
      const overInteractive =
        overPortrait || Boolean(hitTarget?.closest('.drag-speech.is-proactive'));
      setIgnore(!overInteractive);

      const tiltEl = tiltRef.current;
      if (!tiltEl) return;
      if (!overPortrait) {
        resetMiniTilt();
        return;
      }
      const rect = tiltEl.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = Math.max(-1, Math.min(1, (event.clientX - cx) / (rect.width * 0.6)));
      const dy = Math.max(-1, Math.min(1, (event.clientY - cy) / (rect.height * 0.6)));
      tiltEl.style.setProperty('--tilt-y', `${(dx * 5.8).toFixed(2)}deg`);
      tiltEl.style.setProperty('--tilt-x', `${(-dy * 5.2).toFixed(2)}deg`);
    };

    const onMouseLeave = () => resetMiniTilt();

    target.addEventListener('dragstart', onDragStart);
    target.addEventListener('pointerdown', onPointerDown);
    target.addEventListener('pointermove', onPointerMove);
    target.addEventListener('pointerup', onPointerUp);
    target.addEventListener('pointercancel', onPointerCancel);
    target.addEventListener('lostpointercapture', onPointerCancel);
    target.addEventListener('dblclick', onDblClick);
    target.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseleave', onMouseLeave);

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
      document.removeEventListener('mouseleave', onMouseLeave);
      resetMiniTilt();
    };
  }, [view]);

  const spawnSpark = (clientX: number, clientY: number, tone: 'normal' | 'warm' | 'intense') => {
    const box = portraitRef.current?.getBoundingClientRect();
    if (!box || box.width <= 0 || box.height <= 0) return;
    const x = Math.max(8, Math.min(box.width - 8, clientX - box.left));
    const y = Math.max(8, Math.min(box.height - 8, clientY - box.top));
    setSpark({ id: Date.now(), x, y, tone });
    if (sparkTimerRef.current) clearTimeout(sparkTimerRef.current);
    sparkTimerRef.current = setTimeout(() => setSpark(null), 420);
  };

  const triggerHeadpat = (clientX: number, clientY: number) => {
    patTriggeredRef.current = true;
    setHoldingPat(false);
    pokeCountRef.current = 0;
    setDrowsy(false);
    spawnSpark(clientX, clientY, 'warm');

    setPokeAnim('none');
    requestAnimationFrame(() => setPokeAnim('pat'));
    if (pokeAnimTimerRef.current) clearTimeout(pokeAnimTimerRef.current);
    pokeAnimTimerRef.current = setTimeout(() => setPokeAnim('none'), 520);

    playUiSfx('pat', uiSoundsRef.current);
    if (stateRef.current === 'idle') {
      playVoiceSfx('pat', speechEnabledRef.current);
    }
    window.capriWindow?.recordInteraction('headpat');
    onMoodPulseRef.current?.('happy', 180_000);
    showFullBubble(pickNonRepeating(PAT_LINES), {
      tone: 'warm',
      sprite: 'respond',
      durationMs: 3600,
    });
  };

  const triggerQuickPoke = (clientX: number, clientY: number) => {
    const now = Date.now();
    if (now - lastPokeAtRef.current > POKE_COMBO_WINDOW_MS) {
      pokeCountRef.current = 0;
    }
    pokeCountRef.current += 1;
    lastPokeAtRef.current = now;
    const count = pokeCountRef.current;

    const isRapid = count >= 6;
    const isTeasing = count >= 3 && count < 6;

    window.capriWindow?.recordInteraction(isRapid ? 'poke_hard' : 'poke');
    setDrowsy(false);
    spawnSpark(clientX, clientY, isRapid ? 'intense' : 'normal');
    setGlitchTick(t => t + 1);
    setPokeAnim('none');
    requestAnimationFrame(() => setPokeAnim(isRapid ? 'hard' : 'soft'));
    if (pokeAnimTimerRef.current) clearTimeout(pokeAnimTimerRef.current);
    pokeAnimTimerRef.current = setTimeout(() => setPokeAnim('none'), isRapid ? 420 : 320);

    playUiSfx(isRapid ? 'poke_hard' : 'poke', uiSoundsRef.current);
    if (stateRef.current === 'idle') {
      playVoiceSfx(isRapid ? 'poke_hard' : 'poke', speechEnabledRef.current);
    }

    if (stateRef.current !== 'idle') {
      showFullBubble(pickNonRepeating(POKE_LINES_BUSY), { tone: 'normal' });
    } else if (isRapid) {
      onMoodPulseRef.current?.('teased', 120_000);
      showFullBubble(pickNonRepeating(POKE_LINES_RAPID), {
        tone: 'intense',
        sprite: 'drag',
      });
    } else if (isTeasing) {
      showFullBubble(pickNonRepeating(POKE_LINES_TEASING), {
        tone: 'normal',
        sprite: count % 2 === 0 ? 'drag' : 'respond',
      });
    } else {
      showFullBubble(pickNonRepeating(POKE_LINES_PLAYFUL), {
        tone: 'normal',
        sprite: count % 2 === 1 ? 'eureka' : 'respond',
      });
    }
  };

  const handleFullPointerDown = (event: PointerEvent) => {
    if (view !== 'full' || event.button !== 0) return;
    if ((event.target as Element | null)?.closest('#speech-toggle')) return;
    patTriggeredRef.current = false;
    pointerDownPosRef.current = { x: event.clientX, y: event.clientY };
    if (patHoldTimerRef.current) clearTimeout(patHoldTimerRef.current);
    if (patPreviewTimerRef.current) clearTimeout(patPreviewTimerRef.current);
    const px = event.clientX;
    const py = event.clientY;
    patPreviewTimerRef.current = setTimeout(() => {
      patPreviewTimerRef.current = null;
      if (pointerDownPosRef.current) setHoldingPat(true);
    }, PAT_PREVIEW_DELAY_MS);
    patHoldTimerRef.current = setTimeout(() => {
      patHoldTimerRef.current = null;
      triggerHeadpat(px, py);
    }, PAT_HOLD_MS);
  };

  const handleFullPointerUp = (event: PointerEvent) => {
    if (view !== 'full' || event.button !== 0) return;
    if (!pointerDownPosRef.current) return;
    pointerDownPosRef.current = null;
    setHoldingPat(false);
    if (patPreviewTimerRef.current) {
      clearTimeout(patPreviewTimerRef.current);
      patPreviewTimerRef.current = null;
    }
    if (patHoldTimerRef.current) {
      clearTimeout(patHoldTimerRef.current);
      patHoldTimerRef.current = null;
    }
    if (patTriggeredRef.current) {
      patTriggeredRef.current = false;
      return;
    }
    triggerQuickPoke(event.clientX, event.clientY);
  };

  const cancelFullPointer = () => {
    pointerDownPosRef.current = null;
    setHoldingPat(false);
    if (patPreviewTimerRef.current) {
      clearTimeout(patPreviewTimerRef.current);
      patPreviewTimerRef.current = null;
    }
    if (patHoldTimerRef.current) {
      clearTimeout(patHoldTimerRef.current);
      patHoldTimerRef.current = null;
    }
  };

  const activeSpriteKey: keyof typeof SPRITE_FILES =
    (dragging || dizzy || tossing) && state === 'idle' && view === 'portrait'
      ? 'drag'
      : pokeSprite && state === 'idle'
        ? pokeSprite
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
        class={`drag-speech${showingProactiveBubble ? ' is-proactive' : ''}${
          miniOverdrive && dragSpeech !== null ? ' drag-speech--overdrive' : ''
        }`}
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
      <div
        class={`portrait-wrap${view === 'full' ? ' is-interactive' : ''}${
          holdingPat ? ' is-holding-pat' : ''
        }${
          pokeAnim === 'soft'
            ? ' is-poked'
            : pokeAnim === 'hard'
              ? ' is-poked-hard'
              : pokeAnim === 'pat'
                ? ' is-patted'
                : ''
        }${dizzy ? ' is-dizzy' : ''}${bounced ? ' is-bounced' : ''}${drowsy ? ' is-drowsy' : ''}`}
        title={view === 'full' ? 'Click to poke · Hold or pet her head' : undefined}
        ref={wrapRef}
        onPointerDown={view === 'full' ? handleFullPointerDown : undefined}
        onPointerUp={view === 'full' ? handleFullPointerUp : undefined}
        onPointerLeave={view === 'full' ? cancelFullPointer : undefined}
        onPointerCancel={view === 'full' ? cancelFullPointer : undefined}
      >
        <div class="portrait-tilt" ref={tiltRef}>
          <div class="frame">
            <div
              ref={portraitRef}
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
              {spark && (
                <span
                  key={spark.id}
                  class={`poke-spark${
                    spark.tone === 'intense'
                      ? ' poke-spark--intense'
                      : spark.tone === 'warm'
                        ? ' poke-spark--warm'
                        : ''
                  }`}
                  style={{ left: `${spark.x}px`, top: `${spark.y}px` }}
                  aria-hidden="true"
                />
              )}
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
      </div>
      <div class="status" role="status" aria-live="polite">
        <span class="dot" />
        <span id="status-label">{STATE_LABELS[state]}</span>
      </div>
      {view === 'full' && pokeSpeech && (
        <div
          key={pokeTick}
          class={`poke-speech${
            pokeTone === 'overdrive'
              ? ' poke-speech--overdrive'
              : pokeTone === 'intense'
                ? ' poke-speech--intense'
                : pokeTone === 'warm'
                  ? ' poke-speech--warm'
                  : ''
          }`}
          role="status"
          aria-live="polite"
          onClick={() => setPokeSpeech(null)}
        >
          <span>{pokeSpeech}</span>
        </div>
      )}
    </section>
  );
}
