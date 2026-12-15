// Renderer-side app state
const CONFIG = {
  ASSET_DIR: '../../assets',
  FILES: {
    idle: 'idle',
    blink: 'idle_blink',
    think: 'think',
    drag: 'drag',
    eureka: 'eureka',
    respond: 'respond',
  },
  LABELS: {
    idle: 'Idle',
    think: 'Thinking',
    eureka: 'Ready',
    respond: 'Responding',
  },
  EUREKA_MS: 900,
  TYPE_MS: 16,
  STEP_MS: 120,
  LOAD_MIN_MS: 1000,
  FONT_TIMEOUT_MS: 3000,
  WARMUP_TIMEOUT_MS: 130000,
  LOADER_FADE_MS: 250,
  SPEECH_TIMEOUT_MS: 180000,
  SPEECH_CHARS_PER_SEC: 15,
};

// Cache the UI elements once
const elements = {
  app: document.querySelector<HTMLElement>('.app')!,
  loader: document.querySelector<HTMLElement>('#loader')!,
  loaderFill: document.querySelector<HTMLElement>('#loader-fill')!,
  loaderLabel: document.querySelector<HTMLElement>('#loader-label')!,
  loaderPercent: document.querySelector<HTMLElement>('#loader-percent')!,
  loaderLog: document.querySelector<HTMLElement>('#loader-log')!,
  sprite: document.querySelector<HTMLImageElement>('#sprite')!,
  portrait: document.querySelector<HTMLElement>('.portrait')!,
  speechToggle: document.querySelector<HTMLButtonElement>('#speech-toggle')!,
  statusLabel: document.querySelector<HTMLElement>('#status-label')!,
  log: document.querySelector<HTMLElement>('#log')!,
  form: document.querySelector<HTMLFormElement>('#form')!,
  input: document.querySelector<HTMLInputElement>('#input')!,
  meter: document.querySelector<HTMLCanvasElement>('#voice-meter')!,
  sendBtn: document.querySelector<HTMLButtonElement>('#form .send')!,
  micBtn: document.querySelector<HTMLButtonElement>('#form .composer-mic')!,
  dock: document.querySelector<HTMLButtonElement>('#dock')!,
  settings: document.querySelector<HTMLButtonElement>('#settings')!,
  settingsPage: document.querySelector<HTMLElement>('#settings-page')!,
  settingsBack: document.querySelector<HTMLButtonElement>('#settings-back')!,
  chips: [...document.querySelectorAll<HTMLElement>('.chip')],
};

// Streams each assistant response
class CapriStreamPlayer {
  ctx: AudioContext | null = null;
  turnId: number | null = null;
  sampleRate = 44100;
  startTime: number | null = null;
  nextTime = 0;
  leftover: Uint8Array | null = null;
  ended = false;
  sources = new Set<AudioBufferSourceNode>();
  onFinished: (() => void) | null = null;

  start(turnId: number, sampleRate: number): void {
    this.stop();
    this.turnId = turnId;
    this.sampleRate = sampleRate;
    this.ended = false;
    this.ctx ||= new AudioContext({ latencyHint: 'interactive' });
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  // 16-bit signed little-endian mono PCM
  push(turnId: number, bytes: Uint8Array): void {
    if (turnId !== this.turnId || !this.ctx) return;

    let data = bytes;
    if (this.leftover) {
      data = new Uint8Array(this.leftover.length + bytes.length);
      data.set(this.leftover);
      data.set(bytes, this.leftover.length);
    }

    const usable = data.length - (data.length % 2);
    this.leftover = usable < data.length ? data.slice(usable) : null;
    if (!usable) return;

    const frames = usable / 2;
    const view = new DataView(data.buffer, data.byteOffset, usable);
    const buffer = this.ctx.createBuffer(1, frames, this.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < frames; i++) channel[i] = view.getInt16(i * 2, true) / 32768;

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.ctx.destination);

    const now = this.ctx.currentTime;
    if (this.nextTime < now) this.nextTime = now + 0.05;
    if (this.startTime === null) this.startTime = this.nextTime;
    source.start(this.nextTime);
    this.nextTime += buffer.duration;

    this.sources.add(source);
    source.onended = () => {
      this.sources.delete(source);
      this.checkFinished();
    };
  }

  end(turnId: number): void {
    if (turnId !== this.turnId) return;
    this.ended = true;
    this.checkFinished();
  }

  checkFinished(): void {
    if (this.ended && this.sources.size === 0) {
      this.turnId = null;
      this.onFinished?.();
    }
  }

  // Seconds played so far
  elapsed(): number {
    if (this.startTime === null || !this.ctx) return 0;
    return Math.max(0, this.ctx.currentTime - this.startTime);
  }

  // Seconds from the first sample to the end of everything scheduled
  duration(): number {
    return this.startTime === null ? 0 : this.nextTime - this.startTime;
  }

  // Stop the audio streaming
  stop(): void {
    for (const source of this.sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {}
    }
    this.sources.clear();
    this.turnId = null;
    this.leftover = null;
    this.ended = false;
    this.startTime = null;
    this.nextTime = 0;
  }
}

// Dialogue that appears when portrait is dragged
const dragSpeech = document.getElementById('drag-speech')!;
const dragSpeechText = document.getElementById('drag-speech-text')!;
const DRAG_SPEECH_LINES = [
  'Hey, put me down!',
  'Where are you taking me?',
  'I can walk, you know.',
  'Weeeee! This is fun!',
  'Unhand me, you gonk!',
  'Take me to the top of the screen!',
  'Fine, I wanted to move anyway.',
  "Weeee. Okay, that's enough now.",
  'Drop me somewhere nice. Ok?',
  'This better be going somewhere good.',
];

let lastDragSpeechIndex = -1;

function showDragSpeech(): void {
  if (appState.current !== 'idle') return;

  let index: number;

  do {
    index = Math.floor(Math.random() * DRAG_SPEECH_LINES.length);
  } while (index === lastDragSpeechIndex && DRAG_SPEECH_LINES.length > 1);

  lastDragSpeechIndex = index;
  dragSpeechText.textContent = DRAG_SPEECH_LINES[index]!;
  dragSpeech.hidden = false;
}

function hideDragSpeech(): void {
  dragSpeech.hidden = true;
}

// Which window this page is running in
const VIEW = new URLSearchParams(location.search).get('view') || 'full';
document.body.dataset['view'] = VIEW;
const winApi = (window as Window & { capriWindow?: CapriWindowAPI }).capriWindow;

interface AppState {
  current: string;
  busy: boolean;
  localRun: boolean;
}

const appState: AppState = {
  current: 'idle',
  busy: false,
  localRun: false,
};
const toolUsageMessages = new Map<string, HTMLElement>();

const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));
const spritePath = (key: string): string =>
  `${CONFIG.ASSET_DIR}/${CONFIG.FILES[key as keyof typeof CONFIG.FILES]}.jpg`;
const spriteUrl = (key: string): string => new URL(spritePath(key), document.baseURI).href;

// Show the portrait sprite
function showSprite(key: string): void {
  elements.sprite.src = spritePath(key);
  elements.portrait.style.setProperty('--sprite', `url("${spriteUrl(key)}")`);
}

// Cache all sprites first
const loadedSprites: HTMLImageElement[] = [];
function loadSprite(key: string): Promise<boolean> {
  return new Promise(resolve => {
    const sprite = new Image();
    sprite.onload = () => resolve(true);
    sprite.onerror = () => resolve(false);
    sprite.src = spritePath(key);
    loadedSprites.push(sprite);
  });
}

// Append a line to the boot log on loading
function logLine(text: string, bad = false): void {
  const line = document.createElement('div');
  line.className = bad ? 'loader-line bad' : 'loader-line';
  line.textContent = text;
  elements.loaderLog.appendChild(line);

  while (elements.loaderLog.children.length > 6) {
    elements.loaderLog.firstChild?.remove();
  }
}

// Advance the loading meter as we progress
function setLoaderProgress(done: number, total: number): void {
  const fraction = done / total;
  elements.loaderFill.style.setProperty('--progress', String(fraction));
  elements.loaderPercent.textContent = `${String(Math.round(fraction * 100)).padStart(3, '0')}%`;
}

// Wait for key to start
function waitForStart(): Promise<void> {
  return new Promise(resolve => {
    const go = () => {
      window.removeEventListener('keydown', go);
      window.removeEventListener('pointerdown', go);
      resolve();
    };
    window.addEventListener('keydown', go);
    window.addEventListener('pointerdown', go);
  });
}

// Start the loading screen initially
async function runLoadingScreen(): Promise<void> {
  const capriSettings = (window as unknown as { capriSettings: CapriSettingsAPI }).capriSettings;
  const settingsPromise = capriSettings.get().then(
    settings => ({ ok: true as const, settings }),
    (error: unknown) => ({ ok: false as const, error })
  );
  const assetTasks = [
    ...Object.keys(CONFIG.FILES).map(key => ({
      label: `sprite/${CONFIG.FILES[key as keyof typeof CONFIG.FILES]}`,
      run: loadSprite(key),
    })),
    {
      label: 'font/chakra-petch',
      run: Promise.race([
        document.fonts.ready.then(() => true),
        sleep(CONFIG.FONT_TIMEOUT_MS).then(() => false),
      ]),
    },
  ];

  logLine('> boot sequence start');

  let finished = 0;

  const tracked = assetTasks.map(async ({ label, run }, index) => {
    const ok = await run;
    await sleep(CONFIG.STEP_MS * (index + 1));

    finished += 1;
    setLoaderProgress(finished, assetTasks.length);
    logLine(`> ${label} ... ${ok ? 'OK' : 'FAILED'}`, !ok);
  });

  await Promise.all([...tracked, sleep(CONFIG.LOAD_MIN_MS)]);

  logLine('> assets loaded');

  // Model warmup starts only after assets finish loading
  elements.loaderLabel.textContent = 'Initializing model';

  const warmupOk = await Promise.race([
    (window as unknown as { capri?: CapriAPI }).capri?.warmup?.().catch(() => false) ??
      Promise.resolve(true),
    sleep(CONFIG.WARMUP_TIMEOUT_MS).then(() => false),
  ]);

  logLine(`> model/system-prompt ... ${warmupOk ? 'OK' : 'FAILED'}`, !warmupOk);

  logLine('> loading complete');
  elements.loaderLabel.textContent = 'Ready';

  let requireStart = false;
  let startInMini = false;
  const startupSettings = await settingsPromise;
  if (!startupSettings.ok) {
    const errorMessage =
      startupSettings.error instanceof Error
        ? startupSettings.error.message
        : String(startupSettings.error);
    console.error('Failed to load startup settings:', startupSettings.error);
    logLine(`> settings/startup ... FAILED (${errorMessage})`, true);
  } else {
    requireStart = startupSettings.settings.requireStart === true;
    startInMini = startupSettings.settings.startInMini === true;
  }

  if (requireStart && VIEW === 'full') {
    elements.loader.classList.add('ready');
    await waitForStart();
  } else {
    await sleep(250);
  }

  elements.app.inert = false;
  elements.loader.classList.add('done');
  await sleep(CONFIG.LOADER_FADE_MS);
  elements.loader.remove();
  if (startInMini && VIEW === 'full') winApi?.showPortrait();
}

let isDraggingPortrait = false;

// Switch the app mood
function setState(nextState: AppState['current'], broadcast = true): void {
  appState.current = nextState;
  elements.dock.disabled = nextState !== 'idle';
  elements.settings.disabled = nextState !== 'idle';
  document.body.dataset['state'] = nextState;

  if (!isDraggingPortrait) {
    showSprite(nextState);
  }

  elements.statusLabel.textContent =
    CONFIG.LABELS[nextState as keyof typeof CONFIG.LABELS] || nextState;

  elements.sprite.classList.remove('glitch');

  // Replay animation on state change
  void elements.sprite.offsetWidth;
  elements.sprite.classList.add('glitch');

  // Broadcast sprite state across windows
  if (broadcast) winApi?.sendState(nextState);
}

// Sprite blink animation
function blinkLoop(): void {
  setTimeout(
    async () => {
      if (appState.current === 'idle' && !isDraggingPortrait) {
        showSprite('blink');
        await sleep(250);

        if (appState.current === 'idle' && !isDraggingPortrait) {
          showSprite('idle');
        }
      }

      blinkLoop();
    },
    2500 + Math.random() * 3000
  );
}

// Create a chat bubble
function addMessage(who: string, text = ''): HTMLElement {
  document.querySelector('#empty')?.remove();

  const message = document.createElement('div');
  message.className = `msg ${who}`;
  message.textContent = text;
  elements.log.appendChild(message);
  elements.log.scrollTop = elements.log.scrollHeight;

  return message;
}

// Update the tool status
function updateToolUsage({
  id,
  label,
  active,
}: {
  id: string;
  label: string;
  active: boolean;
}): void {
  const existingMessage = toolUsageMessages.get(id);
  existingMessage?.remove();
  toolUsageMessages.delete(id);

  if (!active) return;

  const message = addMessage('tool-usage', `- ${label}`);
  toolUsageMessages.set(id, message);
}

// Lock the UI during a response
function setBusy(isBusy: boolean): void {
  appState.busy = isBusy;
  elements.input.disabled = isBusy;
  elements.sendBtn.disabled = isBusy;
  elements.micBtn.disabled = isBusy;

  if (!isBusy) {
    elements.input.focus();
  }
}

const ask = (window as Window & { capri?: CapriAPI }).capri
  ? (query: string) => (window as Window & { capri: CapriAPI }).capri.ask(query, { speak: true })
  : async (query: string) => {
      await sleep(2000);
      return { text: `Demo mode. You asked: "${query}".` };
    };

// Stream text and audio
const player = new CapriStreamPlayer();
const speech = {
  pending: false,
  turnId: null as number | null,
  latestTurnId: 0,
};
let wakeReveal: (() => void) | null = null;

// Text shown with audio
const reveal = {
  text: '',
  shown: 0,
  element: null as HTMLElement | null,
  complete: false,
  noAudio: false,
};

// Reset the reveal animation state
function resetReveal(): void {
  reveal.text = '';
  reveal.shown = 0;
  reveal.element = null;
  reveal.complete = false;
  reveal.noAudio = false;
  speech.pending = false;
  speech.turnId = null;
}

function finishSpeech(): void {
  speech.pending = false;
  reveal.noAudio = true;
  wakeReveal?.();
}

player.onFinished = finishSpeech;

// Speech on/off toggle on the portrait
const speechSetting = { enabled: true };
function applySpeechSetting(enabled: boolean): void {
  speechSetting.enabled = enabled;

  const button = elements.speechToggle;
  const label = enabled ? 'Turn speech off' : 'Turn speech on';
  button.setAttribute('aria-pressed', String(enabled));
  button.setAttribute('aria-label', label);
  button.title = label;

  if (!enabled) {
    player.stop();
    // Send the pending text normally
    if (speech.pending) finishSpeech();
  }
}

// Initialize the speech toggle button
function initSpeechToggle(): void {
  const button = elements.speechToggle;

  // Keep clicks off the portrait's drag, click and double click handlers
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'dblclick']) {
    button.addEventListener(type, event => event.stopPropagation());
  }

  button.addEventListener('contextmenu', event => {
    event.preventDefault();
    event.stopPropagation();
  });

  button.addEventListener('click', async () => {
    const next = !speechSetting.enabled;
    button.disabled = true;

    try {
      const capriSettings = (window as unknown as { capriSettings: CapriSettingsAPI })
        .capriSettings;
      const result = await capriSettings.setSpeechEnabled(next);
      applySpeechSetting(result.speechEnabled);
    } catch (error) {
      console.error('Failed to change the speech setting:', error);
    } finally {
      button.disabled = false;
    }
  });

  // Stay in sync with the other windows
  winApi?.onSpeechEnabled(applySpeechSetting);

  const capriSettings = (window as unknown as { capriSettings: CapriSettingsAPI }).capriSettings;
  capriSettings.get().then(
    settings => applySpeechSetting(settings.speechEnabled !== false),
    error => console.error('Failed to load the speech setting:', error)
  );
}

// Start playing audio
(window as Window & { capri?: CapriAPI }).capri?.onAudioStart?.(({ turnId, sampleRate }) => {
  if (!appState.localRun || turnId < speech.latestTurnId) return;
  if (speech.turnId !== null && turnId < speech.turnId) return;

  speech.latestTurnId = turnId;
  speech.turnId = turnId;
  speech.pending = true;
  player.start(turnId, sampleRate);
  wakeReveal?.();
});

// Push audio chunk
(window as Window & { capri?: CapriAPI }).capri?.onAudioChunk?.(({ turnId, chunk }) => {
  const wasUnstarted = player.startTime === null;
  player.push(turnId, chunk);
  if (wasUnstarted && player.startTime !== null) wakeReveal?.();
});

// Audio finished
(window as Window & { capri?: CapriAPI }).capri?.onAudioEnd?.(({ turnId }) => player.end(turnId));

// Error in audio
(window as Window & { capri?: CapriAPI }).capri?.onAudioError?.(({ turnId, error }) => {
  if (speech.turnId !== turnId) return;

  console.error('Fish Audio failed:', error);
  player.stop();
  finishSpeech();
});

// Collect text
(window as Window & { capri?: CapriAPI }).capri?.onTextDelta?.(({ turnId, text }) => {
  if (!appState.localRun || typeof text !== 'string' || turnId < speech.latestTurnId) return;
  if (speech.turnId !== null && turnId < speech.turnId) return;

  speech.latestTurnId = turnId;
  speech.turnId = turnId;
  reveal.text = text;

  // The answer has started arriving, so show Ready until the voice begins
  if (appState.current === 'think' && text.trim()) setState('eureka');
  wakeReveal?.();
});

// Keep adding text
function renderReveal(count: number): void {
  if (count <= reveal.shown) return;

  if (!reveal.element) {
    setState('respond');
    reveal.element = addMessage('capri');
    reveal.element.classList.add('typing');
  }

  reveal.element.textContent = reveal.text.slice(0, count);
  reveal.shown = count;
  elements.log.scrollTop = elements.log.scrollHeight;
}

// Type in sync with audio without idle timer spin
function runReveal(): Promise<void> {
  return new Promise(resolve => {
    let last = performance.now();
    let frameTimer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;

    const cleanup = () => {
      settled = true;
      wakeReveal = null;
      if (frameTimer !== null) clearTimeout(frameTimer);
      clearTimeout(timeoutTimer);
    };

    const timeoutTimer = setTimeout(() => {
      if (settled) return;
      player.stop();
      finishSpeech();
    }, CONFIG.SPEECH_TIMEOUT_MS);

    const tick = () => {
      if (settled) return;
      frameTimer = null;

      const now = performance.now();
      const dt = now - last;
      last = now;

      const length = reveal.text.length;
      let target = reveal.shown;

      if (reveal.noAudio) {
        // No voice, type at the normal speed
        target += Math.max(1, Math.round(dt / CONFIG.TYPE_MS));
      } else if (player.startTime !== null) {
        const elapsed = player.elapsed();

        // All audio has been generated
        const total = player.ended ? player.duration() : 0;
        target =
          total > 0
            ? Math.round(length * Math.min(1, elapsed / total))
            : Math.round(elapsed * CONFIG.SPEECH_CHARS_PER_SEC);
      }

      renderReveal(Math.min(length, Math.max(reveal.shown, target)));

      if (reveal.complete && reveal.shown >= length && !speech.pending) {
        reveal.element?.classList.remove('typing');
        cleanup();
        resolve();
        return;
      }

      const needsTimer =
        (reveal.noAudio && reveal.shown < length) || (!reveal.noAudio && player.startTime !== null);

      if (needsTimer) {
        frameTimer = setTimeout(tick, 16);
      }
    };

    wakeReveal = () => {
      if (settled) return;
      if (frameTimer !== null) {
        clearTimeout(frameTimer);
        frameTimer = null;
      }
      last = performance.now();
      tick();
    };

    tick();
  });
}

// Send a user prompt and render result
async function handleRequest(rawQuery: string): Promise<void> {
  const query = rawQuery.trim();
  if (!query || appState.busy) return;

  appState.localRun = true;
  setBusy(true);
  addMessage('you', query);

  resetReveal();
  if (!speechSetting.enabled) reveal.noAudio = true;
  player.stop();
  const revealed = runReveal();
  let responseText = '';
  setState('think');

  // Update the GUI when Capri replies
  try {
    const { text = '' } = await ask(query);
    responseText = text;
  } catch (error) {
    console.error('Assistant request failed in the chat window:', error);
    responseText = 'Ugh, something went sideways on my end. Give it another shot, choom.';
    reveal.noAudio = true;
  }

  // No voice to wait for, move to ready state
  if (!speech.pending && reveal.shown === 0) {
    setState('eureka');
    await sleep(CONFIG.EUREKA_MS);
  }

  // Respond with the final text
  reveal.text = responseText;
  if (!speech.pending) reveal.noAudio = true;
  reveal.complete = true;
  wakeReveal?.();

  await revealed;

  if (reveal.element) reveal.element.textContent = responseText;

  setState('idle');
  appState.localRun = false;
  setBusy(false);
}

// Click once to record audio
const VOICE = {
  MAX_MS: 60000,
  BARS: 48,
  BAR_INTERVAL_MS: 40,
};

const voice = {
  active: false,
  stopRequested: false,
  recorder: null as MediaRecorder | null,
  stream: null as MediaStream | null,
  audioCtx: null as AudioContext | null,
  analyser: null as AnalyserNode | null,
  raf: 0,
  maxTimer: 0 as number | ReturnType<typeof setTimeout>,
  chunks: [] as Blob[],
  levels: [] as number[],
  recordingError: false,
  lastBar: 0,
};

// Live voice input meter
function drawMeter(now: number): void {
  const { meter } = elements;
  if (!voice.analyser) return;
  const ctx = meter.getContext('2d');
  if (!ctx) return;
  const data = new Uint8Array(voice.analyser.fftSize);
  voice.analyser.getByteTimeDomainData(data);

  // RMS of the current frame
  let sum = 0;
  for (const v of data) {
    const n = (v - 128) / 128;
    sum += n * n;
  }
  const level = Math.min(1, Math.sqrt(sum / data.length) * 7);

  if (now - voice.lastBar >= VOICE.BAR_INTERVAL_MS) {
    voice.lastBar = now;
    voice.levels.push(level);
    if (voice.levels.length > VOICE.BARS) voice.levels.shift();
  }

  const dpr = window.devicePixelRatio || 1;
  const w = meter.width / dpr;
  const h = meter.height / dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = getComputedStyle(meter).color;

  const slot = w / VOICE.BARS;
  const barWidth = Math.max(2, slot * 0.6);
  voice.levels.forEach((l, i) => {
    const barHeight = Math.max(2, l * h);
    ctx.fillRect(i * slot, (h - barHeight) / 2, barWidth, barHeight);
  });

  voice.raf = requestAnimationFrame(drawMeter);
}

// Show voice input meter
function showMeter(show: boolean): void {
  const { meter, input } = elements;
  if (show) {
    // Match the input's size before hiding it
    const rect = input.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    meter.style.width = `${rect.width}px`;
    meter.style.height = `${rect.height}px`;
    meter.width = Math.round(rect.width * dpr);
    meter.height = Math.round(rect.height * dpr);
  }
  input.hidden = show;
  meter.hidden = !show;
  setMicActive(show);
}

// Update mic button state
function setMicActive(active: boolean): void {
  elements.micBtn.classList.toggle('recording', active);
  elements.micBtn.setAttribute('aria-pressed', String(active));
  elements.micBtn.title = active ? 'Stop recording and send' : 'Start voice recording';
  elements.micBtn.setAttribute(
    'aria-label',
    active ? 'Stop recording and send' : 'Start voice recording'
  );
}

// Update GUI when audio sent
function releaseAudio(): void {
  cancelAnimationFrame(voice.raf);
  clearTimeout(voice.maxTimer);
  voice.stream?.getTracks().forEach(track => track.stop());
  voice.audioCtx?.close().catch(() => {});
  voice.stream = voice.audioCtx = voice.analyser = voice.recorder = null;
  showMeter(false);
}

// Return type of audio
function getRecorderOptions(): MediaRecorderOptions | undefined {
  const mimeType = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4',
  ].find(type => MediaRecorder.isTypeSupported(type));

  return mimeType ? { mimeType } : undefined;
}

// Begin recording and update GUI
async function startRecording(): Promise<void> {
  if (voice.active || appState.busy) return;
  voice.active = true;
  voice.stopRequested = false;
  setMicActive(true);

  try {
    voice.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
    });
  } catch (error) {
    voice.active = false;
    releaseAudio();
    console.error('Failed to access the microphone:', error);
    const message =
      (error as { name?: string }).name === 'NotAllowedError' ||
      (error as { name?: string }).name === 'SecurityError'
        ? 'Allow microphone access to use voice input'
        : (error as { name?: string }).name === 'NotFoundError' ||
            (error as { name?: string }).name === 'DevicesNotFoundError'
          ? 'No microphone found'
          : (error as { name?: string }).name === 'NotReadableError' ||
              (error as { name?: string }).name === 'TrackStartError'
            ? 'Microphone is busy or unavailable'
            : 'Could not start the microphone';
    elements.input.placeholder = message;
    setTimeout(() => {
      elements.input.placeholder = 'Type a request';
    }, 3000);
    return;
  }

  if (voice.stopRequested) {
    voice.active = false;
    releaseAudio();
    return;
  }

  voice.chunks = [];
  voice.levels = [];
  voice.recordingError = false;

  try {
    try {
      voice.audioCtx = new AudioContext();
      voice.analyser = voice.audioCtx.createAnalyser();
      voice.analyser.fftSize = 512;
      voice.audioCtx.createMediaStreamSource(voice.stream).connect(voice.analyser);
    } catch (error) {
      console.warn('Audio meter unavailable; recording will continue:', error);
      voice.audioCtx
        ?.close()
        .catch(closeError => console.warn('Failed to close the audio meter:', closeError));
      voice.audioCtx = voice.analyser = null;
    }

    voice.recorder = new MediaRecorder(voice.stream, getRecorderOptions());
    voice.recorder.ondataavailable = event => {
      if (event.data.size > 0) voice.chunks.push(event.data);
    };
    voice.recorder.onerror = event => {
      const recorderError = (event as Event & { error?: DOMException }).error;
      voice.recordingError = true;
      console.error('Audio recording failed:', recorderError);
      voice.active = false;
      releaseAudio();
      elements.input.placeholder = 'Recording failed. Try again, choom.';
      setTimeout(() => {
        elements.input.placeholder = 'Type a request';
      }, 4000);
    };
    voice.recorder.onstop = finishRecording;
    voice.recorder.start(250);

    showMeter(true);
    if (voice.analyser) voice.raf = requestAnimationFrame(drawMeter);
    voice.maxTimer = setTimeout(stopRecording, VOICE.MAX_MS);
  } catch (error) {
    voice.active = false;
    releaseAudio();
    console.error('Failed to start audio recording:', error);
    elements.input.placeholder = 'Could not start recording. Try again, choom.';
    setTimeout(() => {
      elements.input.placeholder = 'Type a request';
    }, 4000);
  }
}

// Stop recording and update GUI
function stopRecording(): void {
  if (!voice.active) return;
  if (!voice.recorder) {
    voice.stopRequested = true;
    return;
  }
  if (voice.recorder.state !== 'recording') return;
  voice.recorder.stop();
}

// Finish recording and update GUI
async function finishRecording(): Promise<void> {
  if (voice.recordingError) {
    voice.recordingError = false;
    releaseAudio();
    voice.active = false;
    return;
  }

  const blob = new Blob(voice.chunks, {
    type: voice.recorder?.mimeType || voice.chunks[0]?.type || 'audio/webm',
  });
  releaseAudio();
  voice.active = false;

  if (blob.size === 0) {
    elements.input.placeholder = 'No audio was recorded';
    setTimeout(() => {
      elements.input.placeholder = 'Type a request';
    }, 2000);
    return;
  }

  setBusy(true);
  elements.input.placeholder = 'Transcribing...';

  try {
    const result = await (window as Window & { capri: CapriAPI }).capri.transcribe({
      audio: await blob.arrayBuffer(),
      mimeType: blob.type,
    });
    if (result.error) {
      elements.input.placeholder = result.error;
      setTimeout(() => {
        elements.input.placeholder = 'Type a request';
      }, 4000);
      setBusy(false);
      return;
    }
    const text = result.text.trim();
    elements.input.placeholder = 'Type a request';
    setBusy(false);
    if (text) handleRequest(text);
    else {
      elements.input.placeholder = 'No speech detected';
      setTimeout(() => {
        elements.input.placeholder = 'Type a request';
      }, 2500);
    }
  } catch (error) {
    console.error('Voice transcription failed:', error);
    elements.input.placeholder = 'Transcription failed. Give it another shot, choom.';
    setTimeout(() => {
      elements.input.placeholder = 'Type a request';
    }, 4000);
    setBusy(false);
  }
}

// Initialize mic button
function initVoiceInput(): void {
  const mic = elements.micBtn;

  mic.addEventListener('click', () => {
    if (mic.disabled) return;
    if (voice.active) stopRecording();
    else startRecording();
  });
  mic.addEventListener('contextmenu', event => event.preventDefault());
}

// Bind the form, buttons, and window events
function bindEvents(): void {
  elements.form.addEventListener('submit', event => {
    event.preventDefault();
    const query = elements.input.value;
    elements.input.value = '';
    handleRequest(query);
  });
}

// Drag and double click
const DRAG_THRESHOLD_PX = 4;
const CLICK_DELAY_MS = 220;

// Initialize the mini view window
function initPortraitMode(): void {
  const target = document.querySelector<HTMLElement>('.portrait-wrap')!;
  let start: { x: number; y: number } | null = null;
  let dragging = false;
  let clickTimer: ReturnType<typeof setTimeout> | null = null;

  function updateDragSprite(): void {
    if (VIEW !== 'portrait' || appState.current !== 'idle') return;

    if (isDraggingPortrait) {
      showSprite('drag');
    } else {
      showSprite(appState.current);
    }
  }

  // Stop the browser from starting its own image drag
  target.addEventListener('dragstart', event => event.preventDefault());

  // Drag when pointer is held down
  target.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    target.setPointerCapture(event.pointerId);
    start = { x: event.screenX, y: event.screenY };
    dragging = false;
    winApi?.dragStart();
  });

  // Drag when the pointer is moved
  target.addEventListener('pointermove', event => {
    if (!start) return;

    const dx = event.screenX - start.x;
    const dy = event.screenY - start.y;

    if (!dragging && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
      dragging = true;
      isDraggingPortrait = true;

      showDragSpeech();
      updateDragSprite();
    }

    if (dragging) {
      winApi?.dragMove();
    }
  });

  // Stop dragging
  function finishPress(isClickAllowed: boolean): void {
    if (!start) return;

    const wasDrag = dragging;

    start = null;
    dragging = false;
    isDraggingPortrait = false;

    hideDragSpeech();
    winApi?.dragEnd();

    updateDragSprite();

    if (wasDrag || !isClickAllowed) return;

    // Wait for double click
    clearTimeout(clickTimer!);
    clickTimer = setTimeout(() => winApi?.toggleChat(), CLICK_DELAY_MS);
  }

  target.addEventListener('pointerup', () => finishPress(true));
  target.addEventListener('pointercancel', () => finishPress(false));
  target.addEventListener('lostpointercapture', () => finishPress(false));

  // Go to full view on double click
  target.addEventListener('dblclick', () => {
    clearTimeout(clickTimer!);
    winApi?.showFull();
  });

  // Handle context menu
  target.addEventListener('contextmenu', event => {
    event.preventDefault();
    winApi?.showMenu();
  });

  // Handle ignore mouse
  let ignoring: boolean | null = null;
  const setIgnore = (value: boolean) => {
    if (ignoring === value) return;
    ignoring = value;
    winApi?.setIgnoreMouse(value);
  };
  setIgnore(true);
  document.addEventListener('mousemove', event => {
    if (start) return;
    setIgnore(!(event.target as Element | null)?.closest('.portrait-wrap'));
  });
}

// Initialize chat window in mini view
function initChatWindow(): void {
  winApi?.onFocus(() => elements.input.focus());
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') winApi?.closeChat();
  });
}

// Initialize view switching logic
function initViewSwitching(): void {
  elements.dock.textContent = VIEW === 'full' ? 'Mini view' : 'Full view';
  elements.settings.addEventListener('click', showSettingsPage);
  elements.settingsBack.addEventListener('click', () => {
    hideSettingsPage();
    winApi?.closeSettings();
  });
  elements.dock.addEventListener('click', () => {
    if (VIEW === 'full') winApi?.showPortrait();
    else winApi?.showFull();
  });

  winApi?.onSettingsOpen(showSettingsPage);
  winApi?.onSettingsClose(hideSettingsPage);
  winApi?.onToolUsage(updateToolUsage);

  // Copy state from another window
  winApi?.onState(state => {
    if (appState.localRun) return;
    setState(state, false);
    setBusy(state !== 'idle');
  });

  // Update the messages UI
  winApi?.onSync(items => {
    if (appState.localRun || !items.length) return;
    elements.log.replaceChildren();
    items.forEach(({ who, text }) => addMessage(who, text));
    for (const message of toolUsageMessages.values()) {
      elements.log.appendChild(message);
    }
  });
}

// Reveal the settings panel
function showSettingsPage(): void {
  elements.app.hidden = true;
  elements.settingsPage.hidden = false;
  document.body.dataset['view'] = 'settings';
}

// Hide the settings panel
function hideSettingsPage(): void {
  elements.settingsPage.hidden = true;
  elements.app.hidden = false;
  document.body.dataset['view'] = VIEW;
}

initViewSwitching();
if (VIEW === 'portrait') initPortraitMode();
if (VIEW === 'chat') initChatWindow();

showSprite('idle');
bindEvents();
initVoiceInput();
initSpeechToggle();

runLoadingScreen().then(() => {
  elements.input.focus();
  blinkLoop();
});

// Type declarations for window.capri, window.capriWindow, window.capriSettings
interface CapriAPI {
  warmup: () => Promise<boolean>;
  ask: (query: string, options?: { speak?: boolean }) => Promise<{ text: string; turnId: number }>;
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

interface CapriWindowAPI {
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
  onSync: (callback: (transcript: Array<{ who: 'you' | 'capri'; text: string }>) => void) => void;
  onToolUsage: (
    callback: (toolUsage: { id: string; label: string; active: boolean }) => void
  ) => void;
  onFocus: (callback: () => void) => void;
  onSettingsOpen: (callback: () => void) => void;
  onSettingsClose: (callback: () => void) => void;
  onSpeechEnabled: (callback: (enabled: boolean) => void) => void;
}

interface CapriSettingsAPI {
  get: () => Promise<{
    userName: string;
    requireStart: boolean;
    startInMini: boolean;
    groqApiKey: string;
    fishApiKey: string;
    fishVoiceId: string;
    braveApiKey: string;
    groqTextModels: string[];
    groqVoiceModels: string[];
    fishTtsModels: string[];
    speechEnabled: boolean;
    timeZone: string;
    startDirectory: string;
    defaultStartDirectory: string;
    gamePaths: string[];
    softwarePaths: string[];
    gameExecutableNicknames: Record<string, string>;
    softwareExecutableNicknames: Record<string, string>;
    groqTextModel: string;
    groqVoiceModel: string;
    hasBraveApiKey: boolean;
    hasFishApiKey: boolean;
  }>;
  setGroqApiKey: (apiKey: string) => Promise<{
    groqTextModel: string;
    groqTextModels: string[];
    groqVoiceModel: string;
    groqVoiceModels: string[];
    fishTtsModels: string[];
  }>;
  setBraveApiKey: (apiKey: string) => Promise<{ hasBraveApiKey: boolean }>;
  setGroqTextModels: (models: string[]) => Promise<{
    groqTextModel: string;
    groqTextModels: string[];
    groqVoiceModel: string;
    groqVoiceModels: string[];
    fishTtsModels: string[];
  }>;
  setGroqVoiceModels: (models: string[]) => Promise<{
    groqTextModel: string;
    groqTextModels: string[];
    groqVoiceModel: string;
    groqVoiceModels: string[];
    fishTtsModels: string[];
  }>;
  setFishApiKey: (apiKey: string) => Promise<{ hasFishApiKey: boolean }>;
  setFishVoiceId: (voiceId: string) => Promise<{ fishVoiceId: string }>;
  setFishTtsModels: (models: string[]) => Promise<{ fishTtsModels: string[] }>;
  setUserName: (userName: string) => Promise<{ userName: string }>;
  setRequireStart: (requireStart: boolean) => Promise<{ requireStart: boolean }>;
  setStartInMini: (startInMini: boolean) => Promise<{ startInMini: boolean }>;
  selectStartDirectory: () => Promise<string[]>;
  setStartDirectory: (directory: string) => Promise<{ startDirectory: string }>;
  setExecutableNickname: (
    category: 'game' | 'software',
    executablePath: string,
    nickname: string
  ) => Promise<{
    userName: string;
    requireStart: boolean;
    startInMini: boolean;
    groqApiKey: string;
    fishApiKey: string;
    fishVoiceId: string;
    braveApiKey: string;
    groqTextModels: string[];
    groqVoiceModels: string[];
    fishTtsModels: string[];
    speechEnabled: boolean;
    timeZone: string;
    startDirectory: string;
    gamePaths: string[];
    softwarePaths: string[];
    gameExecutableNicknames: Record<string, string>;
    softwareExecutableNicknames: Record<string, string>;
  }>;
  selectGamePaths: () => Promise<string[]>;
  setGamePaths: (paths: string[]) => Promise<string[]>;
  selectSoftwarePaths: () => Promise<string[]>;
  selectExecutables: () => Promise<string[]>;
  setSoftwarePaths: (paths: string[]) => Promise<string[]>;
  setSpeechEnabled: (enabled: boolean) => Promise<{ speechEnabled: boolean }>;
  setTimeZone: (timeZone: string) => Promise<{
    userName: string;
    requireStart: boolean;
    startInMini: boolean;
    groqApiKey: string;
    fishApiKey: string;
    fishVoiceId: string;
    braveApiKey: string;
    groqTextModels: string[];
    groqVoiceModels: string[];
    fishTtsModels: string[];
    speechEnabled: boolean;
    timeZone: string;
    startDirectory: string;
    gamePaths: string[];
    softwarePaths: string[];
    gameExecutableNicknames: Record<string, string>;
    softwareExecutableNicknames: Record<string, string>;
  }>;
}