import { useEffect, useState } from 'preact/hooks';

const ASSET_DIR = '../../assets';
const SPRITES = ['idle', 'idle_blink', 'think', 'drag', 'eureka', 'respond'] as const;

interface LoaderProps {
  view: string;
  requireStart: boolean;
  onComplete: () => void;
}

interface LogEntry {
  text: string;
  bad: boolean;
}

function loadSprite(name: string): Promise<boolean> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = `${ASSET_DIR}/${name}.jpg`;
  });
}

function waitForUserStart(): Promise<void> {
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

export function Loader({ view, requireStart, onComplete }: LoaderProps) {
  const [progress, setProgress] = useState(0);
  const [label, setLabel] = useState('Loading assets');
  const [logs, setLogs] = useState<LogEntry[]>([{ text: '> boot sequence start', bad: false }]);
  const [readyPrompt, setReadyPrompt] = useState(false);
  const [fading, setFading] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const pushLog = (text: string, bad = false) => {
      setLogs(prev => [...prev, { text, bad }].slice(-6));
    };

    const run = async () => {
      let done = 0;
      const total = SPRITES.length + 1;

      const spriteTasks = SPRITES.map(async name => {
        const ok = await loadSprite(name);
        if (cancelled) return;
        done += 1;
        setProgress(done / total);
        pushLog(`> sprite/${name} ... ${ok ? 'OK' : 'FAILED'}`, !ok);
      });

      const fontTask = Promise.race([
        document.fonts.ready.then(() => true),
        new Promise<boolean>(resolve => setTimeout(() => resolve(false), 1200)),
      ]).then(ok => {
        if (cancelled) return;
        done += 1;
        setProgress(done / total);
        pushLog(`> font/chakra-petch ... ${ok ? 'OK' : 'FAILED'}`, !ok);
      });

      await Promise.all([...spriteTasks, fontTask]);
      if (cancelled) return;

      pushLog('> assets loaded (model warming in background)');
      setLabel('Ready');

      if (requireStart && view === 'full') {
        setReadyPrompt(true);
        await waitForUserStart();
        if (cancelled) return;
      }

      setFading(true);
      await new Promise(resolve => setTimeout(resolve, 200));
      if (!cancelled) onComplete();
    };

    void run();

    return () => {
      cancelled = true;
    };
  }, [onComplete, requireStart, view]);

  const percent = `${String(Math.round(progress * 100)).padStart(3, '0')}%`;

  return (
    <div
      id="loader"
      class={`loader${readyPrompt ? ' ready' : ''}${fading ? ' done' : ''}`}
      aria-label="Loading"
    >
      <div class="loader-grid" />
      <div class="loader-box">
        <h1 class="loader-title" data-text="CAPRICORN">
          CAPRICORN
        </h1>
        <div class="loader-bar">
          <div id="loader-fill" class="loader-fill" style={{ '--progress': String(progress) }} />
        </div>
        <div class="loader-meta">
          <span id="loader-label" role="status">
            {label}
          </span>
          <span id="loader-percent">{percent}</span>
        </div>
        <div id="loader-log" class="loader-log" aria-hidden="true">
          {logs.map((entry, idx) => (
            <div key={idx} class={entry.bad ? 'loader-line bad' : 'loader-line'}>
              {entry.text}
            </div>
          ))}
        </div>
        <p class="loader-start">Press any key</p>
      </div>
    </div>
  );
}
