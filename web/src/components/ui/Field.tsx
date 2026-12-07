import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';

const control =
  'w-full rounded-ds border bg-ds-canvas px-3.5 py-3 text-[15px] text-ds-text placeholder:text-ds-muted ' +
  'transition-colors duration-200 focus:border-ds-accent focus:outline-none focus:ring-0';

function controlState(error?: string) {
  return error ? 'border-ds-danger' : 'border-ds-border hover:border-ds-border-strong';
}

interface FieldShellProps {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}

function FieldShell({ id, label, hint, error, children }: FieldShellProps) {
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-[13px] font-medium text-ds-muted">
        {label}
      </label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="text-[13px] text-ds-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm font-medium text-ds-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function describedBy(id: string, hint?: string, error?: string) {
  return error ? `${id}-error` : hint ? `${id}-hint` : undefined;
}

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  /** Client (zod) or API validation message for this field. */
  error?: string;
}

/** Labelled text input. The label is always visible; errors are announced and tied to the input. */
export function Input({ label, hint, error, id, className = '', ...props }: InputProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <FieldShell id={fieldId} label={label} hint={hint} error={error}>
      <input
        id={fieldId}
        className={`${control} ${controlState(error)} ${className}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, hint, error)}
        {...props}
      />
    </FieldShell>
  );
}

interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label: string;
  options: { value: string; label: string }[];
  hint?: string;
  error?: string;
}

export function Select({ label, options, hint, error, id, className = '', ...props }: SelectProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <FieldShell id={fieldId} label={label} hint={hint} error={error}>
      <select
        id={fieldId}
        className={`${control} ${controlState(error)} cursor-pointer ${className}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, hint, error)}
        {...props}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

/** On/off switch. Accent track when on. */
export function Toggle({
  label,
  checked,
  onChange,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="inline-flex items-center gap-3 text-[13px] font-medium text-ds-muted disabled:opacity-50"
    >
      <span
        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors duration-200 ${
          checked ? 'bg-ds-accent' : 'bg-ds-border-strong'
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white transition-transform duration-200 ${
            checked ? 'translate-x-6' : 'translate-x-1'
          }`}
        />
      </span>
      {label}
    </button>
  );
}

interface CheckboxProps {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  name?: string;
  id?: string;
  hint?: string;
  /** Validation message; announced (`role="alert"`) and tied to the input. */
  error?: string;
}

/** Labelled checkbox (44px touch row). The label wraps the input; hint and error are linked by aria-describedby. */
export function Checkbox({ label, checked, onChange, name, id, hint, error }: CheckboxProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <div className="space-y-2">
      <label
        htmlFor={fieldId}
        className="flex min-h-11 cursor-pointer items-start gap-3 text-[15px] text-ds-text"
      >
        <input
          id={fieldId}
          type="checkbox"
          name={name}
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(fieldId, hint, error)}
          className="mt-0.5 h-5 w-5 shrink-0 rounded border-ds-border-strong bg-ds-canvas text-ds-accent focus:ring-0 focus:ring-offset-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-accent"
        />
        <span>{label}</span>
      </label>
      {hint && !error && (
        <p id={`${fieldId}-hint`} className="text-[13px] text-ds-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${fieldId}-error`} role="alert" className="text-sm font-medium text-ds-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export interface RadioOption {
  value: string;
  label: string;
}

interface RadioGroupProps {
  /** The question or group name; the fieldset's legend. */
  legend: string;
  name: string;
  options: RadioOption[];
  /** Selected value, or undefined / '' while nothing is chosen. */
  value: string | undefined;
  onChange: (value: string) => void;
  hint?: string;
  error?: string;
  /** Give the error `role="alert"` (default). Pass false when a form-level summary alert already announces it. */
  announceError?: boolean;
}

/** Radio options in a `fieldset` with a `legend`. The error is linked to the fieldset by aria-describedby. */
export function RadioGroup({
  legend,
  name,
  options,
  value,
  onChange,
  hint,
  error,
  announceError = true,
}: RadioGroupProps) {
  const id = useId();
  return (
    <fieldset aria-describedby={describedBy(id, hint, error)} className="min-w-0 space-y-2">
      <legend className="text-[15px] font-medium text-ds-text">{legend}</legend>
      <div className="flex flex-wrap gap-3">
        {options.map((o) => (
          <label
            key={o.value}
            className="flex min-h-11 min-w-20 cursor-pointer items-center gap-2 rounded-ds border border-ds-border px-3.5 text-[15px] text-ds-text hover:border-ds-border-strong"
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              aria-invalid={error ? true : undefined}
              className="h-5 w-5 border-ds-border-strong bg-ds-canvas text-ds-accent focus:ring-0 focus:ring-offset-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ds-accent"
            />
            {o.label}
          </label>
        ))}
      </div>
      {hint && !error && (
        <p id={`${id}-hint`} className="text-[13px] text-ds-muted">
          {hint}
        </p>
      )}
      {error && (
        <p
          id={`${id}-error`}
          role={announceError ? 'alert' : undefined}
          className="text-sm font-medium text-ds-danger"
        >
          {error}
        </p>
      )}
    </fieldset>
  );
}

interface RangeProps {
  label: string;
  value: number;
  onChange: (next: number) => void;
  min: number;
  max: number;
  step?: number;
  /** Text for the current value, shown beside the slider and used as aria-valuetext. Default: the number. */
  format?: (value: number) => string;
  name?: string;
  id?: string;
  hint?: string;
  error?: string;
}

/** Slider with a visible label and a live value readout (e.g. volume as a percentage). */
export function Range({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  format = String,
  name,
  id,
  hint,
  error,
}: RangeProps) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const text = format(value);
  return (
    <FieldShell id={fieldId} label={label} hint={hint} error={error}>
      <div className="flex items-center gap-4">
        <input
          id={fieldId}
          type="range"
          name={name}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          aria-valuetext={text}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(fieldId, hint, error)}
          className="h-2 min-w-0 flex-1 cursor-pointer accent-ds-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ds-accent"
        />
        <output htmlFor={fieldId} className="w-12 text-right text-sm tabular-nums text-ds-muted">
          {text}
        </output>
      </div>
    </FieldShell>
  );
}
