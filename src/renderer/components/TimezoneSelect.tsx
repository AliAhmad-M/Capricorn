import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

interface TimezoneOption {
  value: string;
  offsetLabel: string;
  offsetMinutes: number;
  searchKey: string;
}

function getOffsetMinutes(timeZone: string): number {
  const offset =
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
    })
      .formatToParts(new Date())
      .find(part => part.type === 'timeZoneName')?.value ?? 'GMT';

  const match = /^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(offset);
  if (!match) return 0;
  if (!match[1]) return 0;

  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
  return match[1] === '+' ? minutes : -minutes;
}

function formatOffset(offset: number): string {
  const sign = offset < 0 ? '-' : '+';
  const absolute = Math.abs(offset);
  const hours = String(Math.floor(absolute / 60)).padStart(2, '0');
  const minutes = String(absolute % 60).padStart(2, '0');
  return `UTC${sign}${hours}:${minutes}`;
}

function buildTimezoneOptions(currentTimeZone: string): TimezoneOption[] {
  const supported = [...new Set([...Intl.supportedValuesOf('timeZone'), 'UTC', currentTimeZone])];
  const options: TimezoneOption[] = [];

  for (const tz of supported) {
    try {
      const offsetMinutes = getOffsetMinutes(tz);
      const offsetLabel = formatOffset(offsetMinutes);
      options.push({
        value: tz,
        offsetLabel,
        offsetMinutes,
        searchKey: `${tz} ${tz.replace(/_/g, ' ')} ${offsetLabel}`.toLowerCase(),
      });
    } catch {
      // Skip unsupported entries
    }
  }

  return options.sort(
    (a, b) => a.offsetMinutes - b.offsetMinutes || a.value.localeCompare(b.value)
  );
}

interface TimezoneSelectProps {
  value: string;
  onChange: (timeZone: string) => Promise<void>;
}

export function TimezoneSelect({ value, onChange }: TimezoneSelectProps) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);

  const wrapRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const allOptions = useMemo(() => buildTimezoneOptions(value || 'Asia/Karachi'), [value]);
  const selected = allOptions.find(opt => opt.value === value) ?? allOptions[0];

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return allOptions;
    return allOptions.filter(opt => opt.searchKey.includes(q));
  }, [allOptions, filter]);

  useEffect(() => {
    if (!open) return;
    setFilter('');
    requestAnimationFrame(() => searchRef.current?.focus());

    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const choose = async (timeZone: string) => {
    setOpen(false);
    if (timeZone === value) return;
    setSaving(true);
    setFeedback(null);
    try {
      await onChange(timeZone);
      setFeedback({ text: 'Saved', kind: 'ok' });
      setTimeout(() => setFeedback(null), 1800);
    } catch (error) {
      setFeedback({ text: (error as Error).message || "Couldn't save timezone", kind: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div class="cfg-block">
      <div class="cfg-block-head">
        <label class="cfg-row-title" for="timezone-toggle">
          Timezone
        </label>
        {feedback && (
          <span
            class={`cfg-inline-msg cfg-inline-msg--${feedback.kind}`}
            role="status"
            aria-live="polite"
          >
            {feedback.text}
          </span>
        )}
      </div>
      <p class="cfg-row-desc">Used when Capri checks the current date, time, or schedule.</p>

      <div class="cfg-select" ref={wrapRef}>
        <button
          id="timezone-toggle"
          class="cfg-select-btn"
          type="button"
          role="combobox"
          aria-controls="timezone-options"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label="Timezone"
          disabled={saving}
          onClick={() => setOpen(prev => !prev)}
        >
          <span class="cfg-select-value">
            <strong>{selected?.value.replace(/_/g, ' ') ?? value}</strong>
            <span class="cfg-select-offset">{selected?.offsetLabel}</span>
          </span>
          <svg
            class={`cfg-select-chevron${open ? ' is-open' : ''}`}
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>

        {open && (
          <div id="timezone-options" class="cfg-select-menu" role="listbox" aria-label="Timezones">
            <div class="cfg-select-search-wrap">
              <input
                ref={searchRef}
                class="cfg-select-search"
                type="text"
                value={filter}
                placeholder="Search city or UTC offset (e.g. Karachi, London, +05)..."
                aria-label="Filter timezones"
                onInput={e => setFilter((e.target as HTMLInputElement).value)}
              />
            </div>
            <div class="cfg-select-list">
              {filtered.length === 0 ? (
                <div class="cfg-select-empty">No matching timezones</div>
              ) : (
                filtered.map(option => (
                  <button
                    key={option.value}
                    class="cfg-select-option"
                    type="button"
                    role="option"
                    aria-selected={option.value === value}
                    onClick={() => void choose(option.value)}
                  >
                    <span>{option.value.replace(/_/g, ' ')}</span>
                    <span class="cfg-select-offset">{option.offsetLabel}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
