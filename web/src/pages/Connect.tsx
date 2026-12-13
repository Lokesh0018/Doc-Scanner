import { KeyRound, Link2, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Api, errorText } from '../api/client';
import logo from '../assets/logo-mark.png';
import { Banner, Button } from '../components/ui';
import { useSession } from '../state/app';

function defaultBrowserName() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return `${browser}${os ? ` on ${os}` : ''}`;
}

/** Unauthenticated entry: pair this browser, or create the workspace (first device only). */
export function Connect({ bootstrapped, revoked }: { bootstrapped: boolean; revoked?: boolean }) {
  const { refresh } = useSession();
  const [mode, setMode] = useState<'pair' | 'setup'>(bootstrapped ? 'pair' : 'setup');
  const [code, setCode] = useState('');
  const [key, setKey] = useState('');
  const [name, setName] = useState(defaultBrowserName());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const formatted = code
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 8);
  const display = formatted.length > 4 ? `${formatted.slice(0, 4)}-${formatted.slice(4)}` : formatted;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'pair') {
        await Api.exchange(formatted, name.trim() || 'Browser');
      } else {
        await Api.bootstrap(key.trim(), name.trim() || 'Browser');
      }
      await refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas p-6">
      <div className="w-full max-w-[440px]">
        <div className="mb-8 flex items-center gap-3">
          <img src={logo} alt="" className="size-12 rounded-lg" />
          <div>
            <h1 className="text-xl font-semibold tracking-tight">My Doc Scanner</h1>
            <p className="text-sm text-ink-2">SHM Technologies · private document workspace</p>
          </div>
        </div>

        <div className="rounded-xl border border-line bg-surface p-6 shadow-e1">
          {revoked ? (
            <div className="mb-4">
              <Banner tone="warning" title="This browser was removed">
                It no longer has access to your documents. Pair it again with a code from another device.
              </Banner>
            </div>
          ) : null}

          {!bootstrapped ? (
            <div role="tablist" aria-label="Connection method" className="mb-5 grid grid-cols-2 rounded-md bg-sunken p-[3px] text-sm font-medium">
              {(['setup', 'pair'] as const).map(m => (
                <button
                  key={m}
                  role="tab"
                  aria-selected={mode === m}
                  onClick={() => {
                    setMode(m);
                    setError(null);
                  }}
                  className={`h-9 rounded-[5px] transition ${mode === m ? 'bg-surface text-ink shadow-e1' : 'text-ink-2 hover:text-ink'}`}>
                  {m === 'setup' ? 'First-time setup' : 'Pair this browser'}
                </button>
              ))}
            </div>
          ) : null}

          <form onSubmit={submit} className="space-y-5">
            {mode === 'pair' ? (
              <div>
                <div className="mb-3 flex items-start gap-3">
                  <Link2 className="mt-0.5 size-5 text-blue" aria-hidden />
                  <div>
                    <h2 className="font-semibold">Pair this browser</h2>
                    <p className="text-sm text-ink-2">
                      On a device that’s already connected, open <b className="font-medium text-ink">Devices → Add a device</b> and type the 8-character code here.
                    </p>
                  </div>
                </div>
                <label htmlFor="code" className="mb-1.5 block text-[13px] font-medium text-ink-2">
                  Pairing code
                </label>
                <input
                  id="code"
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
            ) : (
              <div>
                <div className="mb-3 flex items-start gap-3">
                  <KeyRound className="mt-0.5 size-5 text-blue" aria-hidden />
                  <div>
                    <h2 className="font-semibold">Create your private workspace</h2>
                    <p className="text-sm text-ink-2">Enter the one-time setup key from your server secrets. It works once; after that, devices join by pairing.</p>
                  </div>
                </div>
                <label htmlFor="key" className="mb-1.5 block text-[13px] font-medium text-ink-2">
                  Setup key
                </label>
                <input
                  id="key"
                  type="password"
                  value={key}
                  onChange={e => setKey(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                  className="h-11 w-full rounded-md border border-line-strong bg-surface px-3 font-mono outline-none focus:border-blue focus:ring-2 focus:ring-blue/20"
                />
              </div>
            )}

            <div>
              <label htmlFor="name" className="mb-1.5 block text-[13px] font-medium text-ink-2">
                Name for this browser
              </label>
              <input
                id="name"
                value={name}
                onChange={e => setName(e.target.value.slice(0, 80))}
                className="h-10 w-full rounded-md border border-line-strong bg-surface px-3 text-sm outline-none focus:border-blue focus:ring-2 focus:ring-blue/20"
              />
            </div>

            {error ? <Banner tone="danger">{error}</Banner> : null}

            <Button
              type="submit"
              size="lg"
              className="w-full"
              loading={busy}
              disabled={mode === 'pair' ? formatted.length !== 8 : key.trim().length < 16}>
              {mode === 'pair' ? 'Pair browser' : 'Create workspace'}
            </Button>
          </form>
        </div>

        <p className="mt-5 flex items-start gap-2 text-xs text-ink-2">
          <ShieldCheck className="mt-px size-4 shrink-0" aria-hidden />
          No account or password. This browser gets its own key, stored as a secure cookie that scripts can’t read, and you can remove it any time from Devices.
        </p>
      </div>
    </div>
  );
}
