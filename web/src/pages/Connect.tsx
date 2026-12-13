import { ArrowLeft, KeyRound, Laptop, Link2, Lock, Mail, MailCheck, ScanLine, ShieldCheck, User } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Api, ApiError, errorText } from '../api/client';
import type { AuthStatus } from '../api/types';
import logo from '../assets/logo-mark.png';
import { LinkButton, PasswordChecklist, PasswordField, TextField } from '../components/forms';
import { Banner, Button } from '../components/ui';
import { PASSWORD_HINT, browserName, cleanCode, looksLikeEmail, passwordProblem } from '../lib/account';
import { useSession, type SignedOutNotice } from '../state/app';

type View = 'signin' | 'setup' | 'register' | 'registered' | 'forgot' | 'reset' | 'pair';

const deviceName = () => browserName(navigator.userAgent);

/** Unauthenticated entry: sign in, request an account, reset a password, create the first admin, or pair with a code. */
export function Connect({ auth, notice }: { auth: AuthStatus; notice?: SignedOutNotice }) {
  // `?view=register` opens "Create account" directly (a link the admin can share).
  const [view, setView] = useState<View>(() =>
    !auth.hasAdmin ? 'setup' : new URLSearchParams(window.location.search).get('view') === 'register' ? 'register' : 'signin',
  );
  const [email, setEmail] = useState('');
  const [flash, setFlash] = useState<SignedOutNotice | undefined>(notice);

  const go = (v: View, note?: SignedOutNotice) => {
    setFlash(note);
    setView(v);
  };

  const tabs = view === 'signin' || view === 'register';
  return (
    <div className="flex h-dvh overflow-hidden bg-surface">
      <BrandPanel />
      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]">
        <div className="flex flex-1 justify-center px-5 pb-8 pt-[clamp(24px,9vh,88px)] sm:px-8">
          <div className="w-full max-w-[400px]">
            {/* Compact brand on small screens (the panel is hidden there). */}
            <div className="mb-6 flex items-center gap-3 lg:hidden">
              <img src={logo} alt="" className="size-10 rounded-lg" />
              <div className="leading-tight">
                <div className="text-[15px] font-semibold">My Doc Scanner</div>
                <div className="text-xs text-ink-2">SHM Technologies</div>
              </div>
            </div>

            {tabs ? <AuthTabs view={view} onChange={v => go(v)} /> : null}

            {flash ? (
              <div className="mb-5">
                <Banner tone={flash.tone}>{flash.text}</Banner>
              </div>
            ) : null}

            <div key={view} className="view-in">
              {view === 'setup' ? <SetupForm onExists={() => go('signin', { tone: 'info', text: 'An administrator already exists. Sign in instead.' })} /> : null}
              {view === 'signin' ? (
                <SignInForm auth={auth} email={email} setEmail={setEmail} onRegister={() => go('register')} onForgot={() => go('forgot')} onPair={() => go('pair')} />
              ) : null}
              {view === 'register' ? <RegisterForm email={email} setEmail={setEmail} onDone={() => go('registered')} onBack={() => go('signin')} /> : null}
              {view === 'registered' ? <Registered onBack={() => go('signin')} /> : null}
              {view === 'forgot' ? <ForgotForm auth={auth} email={email} setEmail={setEmail} onSent={() => go('reset')} onBack={() => go('signin')} /> : null}
              {view === 'reset' ? (
                <ResetForm
                  email={email}
                  onDone={() => go('signin', { tone: 'success', text: 'Password changed. Sign in with your new password.' })}
                  onBack={() => go('signin')}
                  onResend={() => go('forgot')}
                />
              ) : null}
              {view === 'pair' ? <PairForm onBack={() => go(auth.hasAdmin ? 'signin' : 'setup')} /> : null}
            </div>
          </div>
        </div>
        <footer className="flex shrink-0 items-start justify-center gap-2 border-t border-line px-6 py-3 text-xs text-ink-2">
          <ShieldCheck className="mt-px size-4 shrink-0 text-success" aria-hidden />
          <span className="max-w-[420px]">Your session is kept in a secure cookie that scripts can’t read. Sign out or remove this browser any time from Devices.</span>
        </footer>
      </main>
    </div>
  );
}

/** Navy brand panel (desktop only): what the product does, in three lines, plus a flat illustration. */
function BrandPanel() {
  const points = [
    { Icon: ScanLine, title: 'Scan on your phone', text: 'Crisp, cropped PDFs in seconds — even offline.' },
    { Icon: Laptop, title: 'Open it on your laptop', text: 'Upload, preview and download from any browser.' },
    { Icon: Lock, title: 'Private by design', text: 'Encrypted on your own server. Only you see your files.' },
  ];
  return (
    <aside className="relative hidden h-dvh w-[44%] max-w-[620px] shrink-0 flex-col justify-between overflow-hidden bg-navy px-12 py-10 text-white lg:flex xl:px-16" aria-label="About My Doc Scanner">
      <div className="flex items-center gap-3">
        <img src={logo} alt="" className="size-10 rounded-lg" />
        <div className="leading-tight">
          <div className="text-[15px] font-semibold">My Doc Scanner</div>
          <div className="text-xs text-side-muted">SHM Technologies</div>
        </div>
      </div>

      <div className="relative z-10 max-w-[420px]">
        <h1 className="text-[34px] font-semibold leading-[1.15] tracking-tight">Your documents, on every device.</h1>
        <p className="mt-4 text-[15px] leading-relaxed text-side-text">One private workspace for the scans from your phone and the files from your laptop.</p>
        <ul className="mt-10 space-y-6">
          {points.map(({ Icon, title, text }) => (
            <li key={title} className="flex gap-4">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-white/[0.07] text-blue-bright ring-1 ring-white/10">
                <Icon className="size-5" strokeWidth={1.75} aria-hidden />
              </span>
              <div>
                <div className="text-[15px] font-medium">{title}</div>
                <div className="text-sm text-side-text">{text}</div>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <DocStack />
      <p className="relative z-10 text-xs text-side-muted">© {new Date().getFullYear()} SHM Technologies</p>
    </aside>
  );
}

/** Flat, decorative stack of document pages with a scan line (pure CSS, aria-hidden). */
function DocStack() {
  const lines = (n: number) =>
    Array.from({ length: n }, (_, i) => <span key={i} className="block h-1.5 rounded-full bg-white/15" style={{ width: `${90 - ((i * 17) % 40)}%` }} />);
  return (
    <div className="pointer-events-none absolute -right-12 top-20 hidden h-[260px] w-[230px] opacity-80 xl:block" aria-hidden>
      <div className="absolute right-12 top-6 h-[250px] w-[190px] rotate-[-8deg] rounded-xl bg-white/[0.04] ring-1 ring-white/10" />
      <div className="absolute right-4 top-0 flex h-[250px] w-[190px] rotate-[4deg] flex-col gap-2.5 rounded-xl bg-white/[0.08] p-5 ring-1 ring-white/15">
        <span className="mb-2 block h-2.5 w-2/3 rounded-full bg-white/30" />
        {lines(7)}
        <span className="absolute inset-x-3 top-[44%] h-[2px] rounded-full bg-blue-bright shadow-[0_0_12px_2px_rgba(20,153,213,0.55)]" />
      </div>
    </div>
  );
}

/** Sign in ⇄ Create account switch with a sliding indicator (the buttons themselves never move). */
function AuthTabs({ view, onChange }: { view: View; onChange: (v: View) => void }) {
  const onRegister = view === 'register';
  const tab = (v: View, label: string) => (
    <button
      type="button"
      onClick={() => view !== v && onChange(v)}
      aria-current={view === v ? 'page' : undefined}
      className={`relative z-10 h-9 flex-1 rounded-md text-sm font-medium transition-colors duration-200 ${view === v ? 'text-ink' : 'text-ink-2 hover:text-ink'}`}>
      {label}
    </button>
  );
  return (
    <nav className="relative mb-7 flex rounded-lg bg-sunken p-1" aria-label="Account">
      <span
        aria-hidden
        className={`absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-md bg-surface shadow-e1 ring-1 ring-line transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${onRegister ? 'translate-x-full' : 'translate-x-0'}`}
      />
      {tab('signin', 'Sign in')}
      {tab('register', 'Create account')}
    </nav>
  );
}

// ---------- shared bits ----------

function Heading({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="mb-6">
      {icon ? (
        <span className="mb-4 flex size-11 items-center justify-center rounded-xl bg-blue-soft text-blue-text" aria-hidden>
          {icon}
        </span>
      ) : null}
      <h2 className="text-2xl font-semibold leading-tight tracking-tight">{title}</h2>
      {children ? <p className="mt-1.5 text-[15px] leading-normal text-ink-2">{children}</p> : null}
    </div>
  );
}

function OrDivider() {
  return (
    <div className="flex items-center gap-3 text-xs font-medium uppercase tracking-wide text-ink-disabled" role="separator">
      <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
    </div>
  );
}

function BackLink({ onClick, children = 'Back to sign in' }: { onClick: () => void; children?: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="inline-flex items-center gap-1.5 rounded-sm text-[13px] font-medium text-blue-text underline-offset-2 transition-colors hover:text-blue-pressed hover:underline">
      <ArrowLeft className="size-3.5" aria-hidden /> {children}
    </button>
  );
}

/** Runs a submit handler with busy state and turns API errors into a message. */
function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ code: string; text: string } | null>(null);
  const run = async (fn: () => Promise<void>, describe: (e: unknown) => string = e => errorText(e)) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError({ code: e instanceof ApiError ? e.code : 'UNKNOWN', text: describe(e) });
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

function FormError({ error, title }: { error: { text: string } | null; title?: string }) {
  return error ? (
    <Banner tone="danger" title={title}>
      {error.text}
    </Banner>
  ) : null;
}

// ---------- sign in ----------

const SIGN_IN_TITLES: Record<string, string> = {
  INVALID_CREDENTIALS: 'Couldn’t sign in',
  ACCOUNT_PENDING: 'Waiting for approval',
  ACCOUNT_REJECTED: 'Request not approved',
  ACCOUNT_DISABLED: 'Account disabled',
  ACCOUNT_LOCKED: 'Account temporarily locked',
  RATE_LIMITED: 'Too many attempts',
};

function signInText(e: unknown): string {
  if (!(e instanceof ApiError)) return errorText(e);
  switch (e.code) {
    case 'INVALID_CREDENTIALS':
      return 'Email or password is incorrect.';
    case 'ACCOUNT_PENDING':
      return 'Your account is waiting for administrator approval. You can sign in once it’s approved.';
    case 'RATE_LIMITED':
      return 'Too many sign-in attempts from this network. Wait a few minutes and try again.';
    default:
      return e.message; // REJECTED / DISABLED / LOCKED: the server's message is already specific
  }
}

function SignInForm({
  auth,
  email,
  setEmail,
  onRegister,
  onForgot,
  onPair,
}: {
  auth: AuthStatus;
  email: string;
  setEmail: (s: string) => void;
  onRegister: () => void;
  onForgot: () => void;
  onPair: () => void;
}) {
  const { refresh } = useSession();
  const [password, setPassword] = useState('');
  const [askAdmin, setAskAdmin] = useState(false);
  const { busy, error, run } = useSubmit();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      await Api.login({ email: email.trim(), password, deviceName: deviceName() });
      setPassword('');
      await refresh();
    }, signInText);
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Heading title="Welcome back">Sign in to your documents.</Heading>
      <TextField label="Email" type="email" autoComplete="email" inputMode="email" autoFocus placeholder="you@example.com" icon={<Mail className="size-[18px]" />} value={email} onChange={e => setEmail(e.target.value)} required />
      <PasswordField
        label="Password"
        autoComplete="current-password"
        icon={<Lock className="size-[18px]" />}
        value={password}
        onChange={e => setPassword(e.target.value)}
        required
        labelAction={<LinkButton onClick={auth.passwordResetByEmail ? onForgot : () => setAskAdmin(a => !a)}>Forgot password?</LinkButton>}
        hint={askAdmin && !auth.passwordResetByEmail ? 'Ask your administrator to reset your password.' : undefined}
      />
      <FormError error={error} title={error ? SIGN_IN_TITLES[error.code] : undefined} />
      <Button type="submit" size="lg" className="w-full" loading={busy} disabled={!email.trim() || !password}>
        Sign in
      </Button>
      <OrDivider />
      <Button type="button" variant="secondary" size="lg" className="w-full" onClick={onPair}>
        <Link2 className="size-4" aria-hidden /> Use a pairing code
      </Button>
      <p className="pt-1 text-center text-[13px] text-ink-2">
        New here? <LinkButton onClick={onRegister}>Create an account</LinkButton>
      </p>
    </form>
  );
}

// ---------- first administrator ----------

function SetupForm({ onExists }: { onExists: () => void }) {
  const { refresh } = useSession();
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [tried, setTried] = useState(false);
  const { busy, error, run } = useSubmit();

  const problems = {
    key: key.trim().length < 16 ? 'Enter the setup key from your server configuration.' : null,
    name: !name.trim() ? 'Enter your name.' : null,
    email: !looksLikeEmail(email) ? 'Enter a valid email address.' : null,
    password: passwordProblem(password),
    confirm: confirm !== password ? 'Passwords don’t match.' : null,
  };
  const show = (k: keyof typeof problems) => (tried ? problems[k] : null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    run(async () => {
      try {
        await Api.setup({ setupKey: key.trim(), name: name.trim(), email: email.trim(), password, deviceName: deviceName() });
      } catch (err) {
        if (err instanceof ApiError && err.code === 'ALREADY_BOOTSTRAPPED') {
          onExists();
          return;
        }
        throw err;
      }
      await refresh();
    });
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Heading icon={<KeyRound className="size-5" />} title="Set up My Doc Scanner">
        First-time setup. Enter the one-time setup key from your server, then the details you’ll sign in with. Administrators approve everyone else.
      </Heading>
      <PasswordField label="Setup key" autoComplete="off" autoFocus value={key} onChange={e => setKey(e.target.value)} error={show('key')} />
      <TextField label="Full name" autoComplete="name" icon={<User className="size-[18px]" />} value={name} onChange={e => setName(e.target.value.slice(0, 80))} error={show('name')} />
      <TextField label="Email" type="email" inputMode="email" autoComplete="email" placeholder="you@example.com" icon={<Mail className="size-[18px]" />} value={email} onChange={e => setEmail(e.target.value)} error={show('email')} />
      <div>
        <PasswordField label="Password" autoComplete="new-password" icon={<Lock className="size-[18px]" />} value={password} onChange={e => setPassword(e.target.value)} error={show('password')} />
        <PasswordChecklist password={password} />
      </div>
      <PasswordField label="Confirm password" autoComplete="new-password" icon={<Lock className="size-[18px]" />} value={confirm} onChange={e => setConfirm(e.target.value)} error={show('confirm')} />
      <FormError error={error} />
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        Create administrator
      </Button>
    </form>
  );
}

// ---------- create account ----------

function RegisterForm({ email, setEmail, onDone, onBack }: { email: string; setEmail: (s: string) => void; onDone: () => void; onBack: () => void }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [tried, setTried] = useState(false);
  const { busy, error, run } = useSubmit();

  const problems = {
    name: !name.trim() ? 'Enter your name.' : null,
    email: !looksLikeEmail(email) ? 'Enter a valid email address.' : null,
    password: passwordProblem(password),
    confirm: confirm !== password ? 'Passwords don’t match.' : null,
  };
  const show = (k: keyof typeof problems) => (tried ? problems[k] : null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    run(async () => {
      await Api.register({ name: name.trim(), email: email.trim(), password });
      setPassword('');
      setConfirm('');
      onDone();
    });
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Heading title="Create your account">You can sign in once an administrator approves it.</Heading>
      <TextField label="Full name" autoComplete="name" autoFocus placeholder="Your name" icon={<User className="size-[18px]" />} value={name} onChange={e => setName(e.target.value.slice(0, 80))} error={show('name')} />
      <TextField label="Email" type="email" inputMode="email" autoComplete="email" placeholder="you@example.com" icon={<Mail className="size-[18px]" />} value={email} onChange={e => setEmail(e.target.value)} error={show('email')} />
      <div>
        <PasswordField label="Password" autoComplete="new-password" icon={<Lock className="size-[18px]" />} value={password} onChange={e => setPassword(e.target.value)} error={show('password')} />
        <PasswordChecklist password={password} />
      </div>
      <PasswordField label="Confirm password" autoComplete="new-password" icon={<Lock className="size-[18px]" />} value={confirm} onChange={e => setConfirm(e.target.value)} error={show('confirm')} />
      <FormError error={error} />
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        Request account
      </Button>
      <p className="text-center text-[13px] text-ink-2">
        Already have an account? <LinkButton onClick={onBack}>Sign in</LinkButton>
      </p>
    </form>
  );
}

function Registered({ onBack }: { onBack: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 py-4 text-center" role="status">
      <div className="flex size-14 items-center justify-center rounded-full bg-success-soft text-success">
        <MailCheck className="size-7" aria-hidden />
      </div>
      <h2 className="text-lg font-semibold tracking-tight">Request sent</h2>
      <p className="max-w-xs text-sm text-ink-2">You can sign in once an administrator approves your account.</p>
      <Button variant="secondary" className="mt-2" onClick={onBack} autoFocus>
        Back to sign in
      </Button>
    </div>
  );
}

// ---------- forgot / reset password ----------

function ForgotForm({
  auth,
  email,
  setEmail,
  onSent,
  onBack,
}: {
  auth: AuthStatus;
  email: string;
  setEmail: (s: string) => void;
  onSent: () => void;
  onBack: () => void;
}) {
  const [tried, setTried] = useState(false);
  const { busy, error, run } = useSubmit();
  const emailProblem = !looksLikeEmail(email) ? 'Enter a valid email address.' : null;

  if (!auth.passwordResetByEmail) {
    return (
      <div className="space-y-4">
        <Heading icon={<KeyRound className="size-5" />} title="Forgot your password?">
          Ask your administrator to reset your password. They can give you a temporary one.
        </Heading>
        <BackLink onClick={onBack} />
      </div>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (emailProblem) return;
    run(async () => {
      await Api.forgot(email.trim());
      onSent();
    });
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Heading icon={<KeyRound className="size-5" />} title="Reset your password">
        We’ll email a 6-digit code to the address on your account.
      </Heading>
      <TextField label="Email" type="email" inputMode="email" autoComplete="email" autoFocus value={email} onChange={e => setEmail(e.target.value)} error={tried ? emailProblem : null} />
      <FormError error={error} />
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        Send code
      </Button>
      <BackLink onClick={onBack} />
    </form>
  );
}

function ResetForm({ email, onDone, onBack, onResend }: { email: string; onDone: () => void; onBack: () => void; onResend: () => void }) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [tried, setTried] = useState(false);
  const { busy, error, run } = useSubmit();

  const problems = {
    code: code.length !== 6 ? 'Enter the 6-digit code from the email.' : null,
    password: passwordProblem(password),
    confirm: confirm !== password ? 'Passwords don’t match.' : null,
  };
  const show = (k: keyof typeof problems) => (tried ? problems[k] : null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.values(problems).some(Boolean)) return;
    run(async () => {
      await Api.reset({ email: email.trim(), code, password });
      setCode('');
      setPassword('');
      setConfirm('');
      onDone();
    });
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <Heading icon={<MailCheck className="size-5" />} title="Check your email">
        If <b className="font-medium text-ink">{email.trim()}</b> belongs to an account, a code is on its way. It expires in 10 minutes.
      </Heading>
      <TextField
        label="6-digit code"
        autoComplete="one-time-code"
        inputMode="numeric"
        autoFocus
        value={code}
        onChange={e => setCode(cleanCode(e.target.value))}
        error={show('code')}
        className="[&_input]:font-mono [&_input]:tracking-[0.3em]"
      />
      <PasswordField label="New password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} error={show('password')} hint={PASSWORD_HINT} />
      <PasswordField label="Confirm new password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} error={show('confirm')} />
      <FormError error={error} />
      <Button type="submit" size="lg" className="w-full" loading={busy}>
        Change password
      </Button>
      <p className="text-xs text-ink-2">Changing your password signs you out on every device.</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <BackLink onClick={onBack} />
        <LinkButton onClick={onResend}>Didn’t get it? Send a new code</LinkButton>
      </div>
    </form>
  );
}

// ---------- pairing code (secondary) ----------

function PairForm({ onBack }: { onBack: () => void }) {
  const { refresh } = useSession();
  const [code, setCode] = useState('');
  const [name, setName] = useState(deviceName());
  const { busy, error, run } = useSubmit();

  const formatted = code
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 8);
  const display = formatted.length > 4 ? `${formatted.slice(0, 4)}-${formatted.slice(4)}` : formatted;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      await Api.exchange(formatted, name.trim() || 'Browser');
      await refresh();
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Heading icon={<Link2 className="size-5" />} title="Pair with a code">
        On a device where you’re signed in, open <b className="font-medium text-ink">Devices → Add a device</b> and type the 8-character code here. This browser joins that account.
      </Heading>
      <div>
        <label htmlFor="pair-code" className="mb-1.5 block text-[13px] font-medium text-ink-2">
          Pairing code
        </label>
        <input
          id="pair-code"
          value={display}
          onChange={e => setCode(e.target.value)}
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          autoFocus
          placeholder="XXXX-XXXX"
          className="h-12 w-full rounded-md border border-line-strong bg-surface px-3 text-center font-mono text-xl tracking-[0.3em] outline-none focus:border-blue focus:ring-2 focus:ring-blue/20"
        />
      </div>
      <TextField label="Name for this browser" value={name} onChange={e => setName(e.target.value.slice(0, 80))} />
      <FormError error={error} />
      <Button type="submit" size="lg" className="w-full" loading={busy} disabled={formatted.length !== 8}>
        Pair browser
      </Button>
      <BackLink onClick={onBack}>Back</BackLink>
    </form>
  );
}
