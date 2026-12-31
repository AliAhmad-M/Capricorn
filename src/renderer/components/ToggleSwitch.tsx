interface ToggleSwitchProps {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  status?: string;
  onChange: (checked: boolean) => void;
}

export function ToggleSwitch({
  id,
  label,
  description,
  checked,
  disabled = false,
  status,
  onChange,
}: ToggleSwitchProps) {
  return (
    <div class="cfg-row">
      <div class="cfg-row-copy">
        <label class="cfg-row-title" for={id}>
          {label}
        </label>
        <p class="cfg-row-desc">{description}</p>
        {status && (
          <p class="cfg-inline-msg cfg-inline-msg--error" role="status" aria-live="polite">
            {status}
          </p>
        )}
      </div>
      <label class={`cfg-switch${checked ? ' is-on' : ''}${disabled ? ' is-disabled' : ''}`}>
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={e => onChange((e.target as HTMLInputElement).checked)}
        />
        <span class="cfg-switch-track" aria-hidden="true">
          <span class="cfg-switch-thumb" />
        </span>
      </label>
    </div>
  );
}
