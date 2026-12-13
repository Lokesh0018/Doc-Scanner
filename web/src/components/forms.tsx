import { Check, Circle, Eye, EyeOff } from 'lucide-react';
import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react';

// 16px text on phones (prevents iOS zoom-on-focus), 44px tall touch target.
const INPUT =
  'h-11 w-full rounded-lg border bg-surface px-3.5 text-base text-ink outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-ink-disabled hover:border-ink-disabled focus:border-blue focus:ring-4 focus:ring-blue/15 aria-[invalid=true]:border-danger aria-[invalid=true]:focus:ring-danger/15 sm:text-[15px]';

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> & {
  label: string;
  /** Shown under the input in red; marks the input invalid. */
  error?: string | null;
  /** Shown under the input when there is no error. */
  hint?: ReactNode;
  /** Small action placed at the right of the label row (e.g. "Forgot password?"). */
  labelAction?: ReactNode;
  /** Decorative leading icon (lucide, size-[18px]). */
  icon?: ReactNode;
};

const LABEL = 'block text-[13px] font-medium text-ink';
const LeadIcon = ({ icon }: { icon?: ReactNode }) =>
  icon ? <span className="pointer-events-none absolute inset-y-0 left-0 flex w-11 items-center justify-center text-ink-disabled" aria-hidden>{icon}</span> : null;

/** Labelled text input with an inline, announced error. */
export function TextField({ label, error, hint, labelAction, icon, className = '', ...rest }: FieldProps) {
  const id = useId();
  const msg = `${id}-msg`;
  return (
    <div className={className}>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <label htmlFor={id} className={LABEL}>
          {label}
        </label>
        {labelAction}
      </div>
      <div className="relative">
        <LeadIcon icon={icon} />
        <input
          {...rest}
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? msg : undefined}
          className={`${INPUT} ${icon ? 'pl-11' : ''} ${error ? 'border-danger' : 'border-line-strong'}`}
        />
      </div>
      <FieldMessage id={msg} error={error} hint={hint} />
    </div>
  );
}

/** Password input with a show/hide toggle. */
export function PasswordField({ label, error, hint, labelAction, icon, className = '', ...rest }: FieldProps) {
  const id = useId();
  const msg = `${id}-msg`;
  const [shown, setShown] = useState(false);
  return (
    <div className={className}>
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <label htmlFor={id} className={LABEL}>
          {label}
        </label>
        {labelAction}
      </div>
      <div className="relative">
        <LeadIcon icon={icon} />
        <input
          {...rest}
          id={id}
          type={shown ? 'text' : 'password'}
          spellCheck={false}
          autoCapitalize="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? msg : undefined}
          className={`${INPUT} pr-12 ${icon ? 'pl-11' : ''} ${error ? 'border-danger' : 'border-line-strong'}`}
        />
        <button
          type="button"
          onClick={() => setShown(s => !s)}
          aria-label={shown ? 'Hide password' : 'Show password'}
          aria-pressed={shown}
          aria-controls={id}
          className="absolute inset-y-0 right-0 flex w-11 cursor-pointer items-center justify-center rounded-r-lg text-ink-2 transition-colors hover:text-ink">
          {shown ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
        </button>
      </div>
      <FieldMessage id={msg} error={error} hint={hint} />
    </div>
  );
}

function FieldMessage({ id, error, hint }: { id: string; error?: string | null; hint?: ReactNode }) {
  if (error) {
    return (
      <p id={id} role="alert" className="mt-1.5 text-xs text-danger">
        {error}
      </p>
    );
  }
  return hint ? (
    <p id={id} className="mt-1.5 text-xs text-ink-2">
      {hint}
    </p>
  ) : null;
}

/** Inline text button used for secondary links on forms. */
export function LinkButton({ children, onClick, className = '' }: { children: ReactNode; onClick: () => void; className?: string }) {
  return (
    <button type="button" onClick={onClick} className={`cursor-pointer rounded-sm text-[13px] font-medium text-blue-text underline-offset-2 transition-colors hover:text-blue-pressed hover:underline ${className}`}>
      {children}
    </button>
  );
}

/** Live password rules (mirrors the server: 8–128 characters, letters and a number). Not color-only: icon + text. */
export function PasswordChecklist({ password, id }: { password: string; id?: string }) {
  const rules = [
    { ok: password.length >= 8 && password.length <= 128, text: '8 or more characters' },
    { ok: /[A-Za-z]/.test(password), text: 'A letter' },
    { ok: /[0-9]/.test(password), text: 'A number' },
  ];
  const met = rules.filter(r => r.ok).length;
  return (
    <div id={id} className="mt-2" aria-live="polite">
      <div className="mb-1.5 flex gap-1" aria-hidden>
        {rules.map((_, i) => (
          <span key={i} className={`h-[3px] flex-1 rounded-full transition-colors duration-300 ${i < met ? (met === 3 ? 'bg-success' : 'bg-blue') : 'bg-line'}`} />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {rules.map(r => (
          <li key={r.text} className={`flex items-center gap-1.5 ${r.ok ? 'text-success' : 'text-ink-2'}`}>
            {r.ok ? <Check className="size-3.5" strokeWidth={2.5} aria-hidden /> : <Circle className="size-3" aria-hidden />}
            {r.text}
            <span className="sr-only">{r.ok ? ' (done)' : ' (needed)'}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
