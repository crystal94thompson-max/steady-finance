import { useEffect, useId, useState, type ReactNode } from 'react';
import { centsToDecimalString, parseMoney, type Cents } from '../lib/money';

interface FieldShellProps {
  label: ReactNode;
  required?: boolean;
  /** Show the "Optional" marker on optional fields (default true). */
  showOptional?: boolean;
  help?: ReactNode;
  error?: string;
  children: (ids: { inputId: string; describedBy: string | undefined }) => ReactNode;
  className?: string;
}

/** Label + required/optional marker + help + error, consistent for every input. */
export function Field({ label, required, showOptional = true, help, error, children, className }: FieldShellProps) {
  const inputId = useId();
  const helpId = useId();
  const errorId = useId();
  const describedBy = [help ? helpId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`field ${error ? 'has-error' : ''} ${className ?? ''}`}>
      <label htmlFor={inputId} className="field-label">
        <span>{label}</span>
        {required ? <span className="tag tag-required">Required</span> : showOptional ? <span className="tag tag-optional">Optional</span> : null}
      </label>
      {children({ inputId, describedBy })}
      {help && !error && (
        <p id={helpId} className="field-help">
          {help}
        </p>
      )}
      {error && (
        <p id={errorId} className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

interface BaseInputProps {
  label: ReactNode;
  required?: boolean;
  showOptional?: boolean;
  help?: ReactNode;
  error?: string;
  disabled?: boolean;
  name?: string;
  className?: string;
}

export function TextInput({ value, onChange, placeholder, type = 'text', autoComplete, inputMode, list, onBlur, ...shell }: BaseInputProps & {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: 'text' | 'password' | 'search' | 'email' | 'url' | 'time';
  autoComplete?: string;
  inputMode?: 'text' | 'numeric' | 'decimal';
  /** Id of a <datalist> with suggestions. */
  list?: string;
  onBlur?: () => void;
}) {
  return (
    <Field {...shell}>
      {({ inputId, describedBy }) => (
        <input
          id={inputId}
          list={list}
          onBlur={onBlur}
          name={shell.name}
          className="input"
          type={type}
          value={value}
          placeholder={placeholder}
          autoComplete={autoComplete}
          inputMode={inputMode}
          disabled={shell.disabled}
          aria-invalid={shell.error ? true : undefined}
          aria-describedby={describedBy}
          aria-required={shell.required || undefined}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

export function TextArea({ value, onChange, rows = 3, placeholder, ...shell }: BaseInputProps & { value: string; onChange: (value: string) => void; rows?: number; placeholder?: string }) {
  return (
    <Field {...shell}>
      {({ inputId, describedBy }) => (
        <textarea
          id={inputId}
          name={shell.name}
          className="input textarea"
          rows={rows}
          value={value}
          placeholder={placeholder}
          disabled={shell.disabled}
          aria-invalid={shell.error ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

/**
 * Money input. Keeps the person's text while typing and reports cents (or null).
 * Accepts "1,200", "$45.50", etc.
 */
export function MoneyInput({ value, onChange, currencySymbol = '$', ...shell }: BaseInputProps & {
  value: Cents | null | string;
  onChange: (raw: string, cents: Cents | null) => void;
  currencySymbol?: string;
}) {
  const external = typeof value === 'number' ? centsToDecimalString(value) : (value ?? '');
  const [text, setText] = useState(external);
  useEffect(() => {
    // Only resync when the outside value means something different from what is typed.
    if (parseMoney(text) !== parseMoney(external)) setText(external);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [external]);
  return (
    <Field {...shell}>
      {({ inputId, describedBy }) => (
        <div className="input-affix">
          <span className="affix" aria-hidden="true">
            {currencySymbol}
          </span>
          <input
            id={inputId}
            name={shell.name}
            className="input"
            inputMode="decimal"
            autoComplete="off"
            value={text}
            placeholder="0.00"
            disabled={shell.disabled}
            aria-invalid={shell.error ? true : undefined}
            aria-describedby={describedBy}
            aria-required={shell.required || undefined}
            onChange={(e) => {
              setText(e.target.value);
              onChange(e.target.value, parseMoney(e.target.value));
            }}
          />
        </div>
      )}
    </Field>
  );
}

export function DateInput({ value, onChange, ...shell }: BaseInputProps & { value: string | null; onChange: (value: string) => void }) {
  return (
    <Field {...shell}>
      {({ inputId, describedBy }) => (
        <input
          id={inputId}
          name={shell.name}
          className="input"
          type="date"
          value={value ?? ''}
          disabled={shell.disabled}
          aria-invalid={shell.error ? true : undefined}
          aria-describedby={describedBy}
          aria-required={shell.required || undefined}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </Field>
  );
}

export interface SelectOption {
  value: string;
  label: string;
}

export function Select({ value, onChange, options, placeholder, ...shell }: BaseInputProps & {
  value: string | null;
  onChange: (value: string) => void;
  options: SelectOption[];
  /** Adds an empty first choice, e.g. "None". */
  placeholder?: string;
}) {
  return (
    <Field {...shell}>
      {({ inputId, describedBy }) => (
        <select
          id={inputId}
          name={shell.name}
          className="input select"
          value={value ?? ''}
          disabled={shell.disabled}
          aria-invalid={shell.error ? true : undefined}
          aria-describedby={describedBy}
          aria-required={shell.required || undefined}
          onChange={(e) => onChange(e.target.value)}
        >
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** On/off switch. The label says what "on" means. */
export function Toggle({ checked, onChange, label, help, disabled, name }: { checked: boolean; onChange: (value: boolean) => void; label: ReactNode; help?: ReactNode; disabled?: boolean; name?: string }) {
  const id = useId();
  const helpId = useId();
  return (
    <div className="toggle-field">
      <button
        id={id}
        type="button"
        role="switch"
        name={name}
        aria-checked={checked}
        aria-describedby={help ? helpId : undefined}
        className="switch"
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="switch-thumb" />
      </button>
      <div className="toggle-text">
        <label htmlFor={id} className="toggle-label">
          {label}
        </label>
        {help && (
          <p id={helpId} className="field-help">
            {help}
          </p>
        )}
      </div>
    </div>
  );
}

/** A small set of mutually exclusive choices shown as buttons (e.g. Light / Dark / System). */
export function SegmentedControl<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (value: T) => void }) {
  const id = useId();
  return (
    <div className="field">
      <span id={id} className="field-label">
        {label}
      </span>
      <div className="segmented" role="radiogroup" aria-labelledby={id}>
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={value === option.value}
            className="segment"
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}
