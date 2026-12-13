import { AlertTriangle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';

const VARIANT: Record<Variant, string> = {
  primary: 'bg-blue text-white hover:bg-blue-pressed active:bg-blue-pressed',
  secondary: 'bg-surface text-ink border border-line-strong hover:bg-sunken',
  ghost: 'text-blue-text hover:bg-sunken',
  danger: 'bg-danger text-white hover:bg-[#912018]',
};
const SIZE: Record<Size, string> = { sm: 'h-8 px-3 text-[13px]', md: 'h-9 px-4 text-sm', lg: 'h-10 px-5 text-sm' };

export function Button({
  variant = 'primary',
  size = 'md',
  icon,
  loading,
  className = '',
  children,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; icon?: ReactNode; loading?: boolean }) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`relative inline-flex items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap transition-colors duration-100 disabled:cursor-not-allowed disabled:opacity-40 ${VARIANT[variant]} ${SIZE[size]} ${className}`}>
      <span className={`inline-flex items-center gap-2 ${loading ? 'invisible' : ''}`}>
        {icon}
        {children}
      </span>
      {loading ? <Loader2 className="absolute size-4 animate-spin" aria-hidden /> : null}
    </button>
  );
}

export function IconButton({
  label,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      {...rest}
      aria-label={label}
      title={label}
      className={`inline-flex size-9 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-sunken hover:text-ink disabled:opacity-40 ${className}`}>
      {children}
    </button>
  );
}

export function Spinner({ label = 'Loading' }: { label?: string }) {
  return (
    <div role="status" className="flex items-center gap-2 text-sm text-ink-2">
      <Loader2 className="size-4 animate-spin" aria-hidden /> {label}
    </div>
  );
}

const BANNER = {
  info: { cls: 'bg-blue-soft border-blue/25 text-blue-text', Icon: Info },
  warning: { cls: 'bg-warning-soft border-warning/25 text-warning', Icon: AlertTriangle },
  danger: { cls: 'bg-danger-soft border-danger/25 text-danger', Icon: AlertTriangle },
  success: { cls: 'bg-success-soft border-success/25 text-success', Icon: CheckCircle2 },
};

export function Banner({
  tone = 'info',
  title,
  children,
  action,
}: {
  tone?: keyof typeof BANNER;
  title?: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  const { cls, Icon } = BANNER[tone];
  return (
    <div role={tone === 'danger' || tone === 'warning' ? 'alert' : undefined} className={`flex items-start gap-3 rounded-md border px-3.5 py-3 ${cls}`}>
      <Icon className="mt-0.5 size-[18px] shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 text-sm text-ink">
        {title ? <div className="font-medium">{title}</div> : null}
        <div className="text-ink">{children}</div>
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ icon, title, children, action }: { icon: ReactNode; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
      <div className="mb-2 flex size-16 items-center justify-center rounded-full bg-sunken text-ink-2">{icon}</div>
      <h2 className="text-[17px] font-semibold tracking-tight">{title}</h2>
      <p className="max-w-sm text-sm text-ink-2">{children}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function ProgressBar({ value, label }: { value: number; label: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} className="h-1 w-full overflow-hidden rounded-full bg-sunken">
      <div className="h-full rounded-full bg-blue-bright transition-[width] duration-200" style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Modal dialog for destructive confirmations. Esc and backdrop close it; focus moves inside. */
export function Dialog({
  open,
  title,
  children,
  confirmLabel,
  destructive,
  busy,
  onConfirm,
  onClose,
  hideCancel,
  confirmDisabled,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
  /** For information-only dialogs where the confirm button is the only way out besides Esc/close. */
  hideCancel?: boolean;
  confirmDisabled?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Latest onClose without re-running the focus effect on every render (that would steal focus from inputs).
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const root = ref.current;
    (root?.querySelector<HTMLElement>('[data-dialog-focus]') ?? root?.querySelector<HTMLButtonElement>('button[data-autofocus]'))?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeRef.current();
      } else if (e.key === 'Tab' && root) {
        // Keep keyboard focus inside the dialog.
        const items = [...root.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')];
        const first = items[0];
        const last = items[items.length - 1];
        if (!first || !last) return;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      if (previous?.isConnected) previous.focus();
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-navy/50 p-4 sm:p-6" onMouseDown={onClose}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dlg-title"
        className="max-h-[calc(100vh-2rem)] w-full max-w-md overflow-y-auto rounded-xl bg-surface p-6 shadow-e3"
        onMouseDown={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4">
          <h2 id="dlg-title" className="text-lg font-semibold tracking-tight">
            {title}
          </h2>
          <IconButton label="Close" onClick={onClose} className="-mr-2 -mt-1">
            <X className="size-4" />
          </IconButton>
        </div>
        <div className="mt-2 text-sm text-ink-2">{children}</div>
        <div className="mt-6 flex justify-end gap-2">
          {hideCancel ? null : (
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
          )}
          <Button data-autofocus variant={destructive ? 'danger' : 'primary'} loading={busy} disabled={confirmDisabled} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
