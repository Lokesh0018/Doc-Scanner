import QRCode from 'qrcode';
import { Star, CheckCircle2, IdCard, Wrench, Smartphone, CloudOff, FileText, Home, Library, Loader2, LogOut, Menu, MonitorSmartphone, RotateCcw, Settings, Trash2, Upload, Users, X, AlertTriangle } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet } from 'react-router';
import logo from '../assets/logo-mark.png';
import { Api } from '../api/client';
import { USERS_CHANGED_EVENT, initials } from '../lib/account';
import { formatBytes } from '../lib/format';
import { ACCEPT_ATTR, type UploadItem } from '../lib/upload';
import { useSession, useSignOut, useUploads, useUser } from '../state/app';
import { Button, Dialog, IconButton, ProgressBar } from './ui';

const NAV = [
  { to: '/', label: 'Home', Icon: Home, end: true },
  { to: '/library', label: 'Library', Icon: Library },
  { to: '/favorites', label: 'Favourites', Icon: Star },
  { to: '/id-card', label: 'ID card', Icon: IdCard },
  { to: '/tools', label: 'PDF tools', Icon: Wrench },
  { to: '/deleted', label: 'Recently deleted', Icon: Trash2 },
];
const NAV2 = [
  { to: '/devices', label: 'Devices', Icon: MonitorSmartphone },
  { to: '/settings', label: 'Settings', Icon: Settings },
];

/** Opens the file chooser and queues the picked files. Shared by the top bar and dropzones. */
export function useFilePicker() {
  const { queue } = useUploads();
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const el = document.createElement('input');
    el.type = 'file';
    el.multiple = true;
    el.accept = ACCEPT_ATTR;
    el.onchange = () => {
      if (el.files?.length) queue.add([...el.files]);
      el.value = '';
    };
    input.current = el;
  }, [queue]);
  return () => input.current?.click();
}

export function AppLayout() {
  const [navOpen, setNavOpen] = useState(false);
  const { queue } = useUploads();
  const [dragging, setDragging] = useState(false);
  // Over a page's own drop zone (ID card, PDF tools): no "Drop to upload" overlay.
  const [overLocal, setOverLocal] = useState(false);
  const depth = useRef(0);

  // Drop files anywhere on the app, unless a local drop zone already handled them (preventDefault).
  const onDrop = (e: React.DragEvent) => {
    const handled = e.defaultPrevented;
    e.preventDefault();
    depth.current = 0;
    setDragging(false);
    setOverLocal(false);
    if (!handled && e.dataTransfer.files.length) queue.add([...e.dataTransfer.files]);
  };

  return (
    <div
      className="flex min-h-screen"
      onDragEnter={e => {
        if (e.dataTransfer.types.includes('Files')) {
          depth.current++;
          setDragging(true);
        }
      }}
      onDragLeave={() => {
        if (--depth.current <= 0) setDragging(false);
      }}
      onDragOver={e => {
        e.preventDefault();
        const local = !!(e.target as Element).closest?.('[data-local-drop]');
        if (local !== overLocal) setOverLocal(local);
      }}
      onDrop={onDrop}>
      <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
      <div className="flex min-w-0 flex-1 flex-col lg:pl-64">
        <div className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-line bg-canvas/95 px-4 backdrop-blur lg:hidden">
          <IconButton label="Open menu" onClick={() => setNavOpen(true)}>
            <Menu className="size-5" />
          </IconButton>
          <img src={logo} alt="" className="size-7" />
          <span className="font-semibold">My Doc Scanner</span>
        </div>
        <main className="flex-1">
          <Outlet />
        </main>
      </div>
      <UploadDock />
      {dragging && !overLocal ? (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-navy/40 p-8">
          <div className="rounded-xl border-2 border-dashed border-blue-bright bg-surface px-10 py-8 text-center shadow-e3">
            <Upload className="mx-auto mb-2 size-8 text-blue" aria-hidden />
            <div className="text-lg font-semibold">Drop to upload</div>
            <div className="text-sm text-ink-2">PDF, JPG, PNG or WebP · up to 50 MB each</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { session } = useSession();
  const { online, items } = useUploads();
  const ws = session.state === 'paired' ? session.workspace : null;
  const user = useUser();
  const pendingUsers = usePendingCount(user?.role === 'admin');
  const signOut = useSignOutFlow();
  const [appOpen, setAppOpen] = useState(false);
  const pending = items.filter(i => ['queued', 'hashing', 'uploading', 'verifying', 'waiting'].includes(i.status)).length;
  const link = ({ isActive }: { isActive: boolean }) =>
    `relative flex h-10 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors ${
      isActive ? 'bg-side-active text-white before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[3px] before:rounded-full before:bg-blue-bright' : 'text-side-text hover:bg-white/5 hover:text-white'
    }`;
  return (
    <>
      {open ? <div className="fixed inset-0 z-30 bg-navy/40 lg:hidden" onClick={onClose} /> : null}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col overflow-y-auto bg-navy px-3 py-4 transition-transform duration-200 lg:translate-x-0 ${open ? 'translate-x-0' : '-translate-x-full'}`}
        aria-label="Main navigation">
        <div className="mb-6 flex items-center gap-3 px-2">
          <img src={logo} alt="" className="size-9 rounded-md" />
          <div className="leading-tight">
            <div className="text-[15px] font-semibold text-white">My Doc Scanner</div>
            <div className="text-xs text-side-muted">SHM Technologies</div>
          </div>
          <IconButton label="Close menu" onClick={onClose} className="ml-auto text-side-text hover:bg-white/10 hover:text-white lg:hidden">
            <X className="size-4" />
          </IconButton>
        </div>
        <nav className="flex flex-col gap-1">
          {NAV.map(({ to, label, Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={link} onClick={onClose}>
              <Icon className="size-[18px]" strokeWidth={1.75} aria-hidden /> {label}
            </NavLink>
          ))}
        </nav>
        <div className="my-4 h-px bg-white/10" />
        <nav className="flex flex-col gap-1">
          {NAV2.map(({ to, label, Icon }) => (
            <NavLink key={to} to={to} className={link} onClick={onClose}>
              <Icon className="size-[18px]" strokeWidth={1.75} aria-hidden /> {label}
            </NavLink>
          ))}
          {user?.role === 'admin' ? (
            <NavLink to="/users" className={link} onClick={onClose}>
              <Users className="size-[18px]" strokeWidth={1.75} aria-hidden /> Users
              {pendingUsers ? (
                <span className="ml-auto min-w-5 rounded-full bg-blue-bright px-1.5 text-center text-xs leading-5 font-semibold text-white tabular">
                  {pendingUsers}
                  <span className="sr-only"> pending {pendingUsers === 1 ? 'request' : 'requests'}</span>
                </span>
              ) : null}
            </NavLink>
          ) : null}
        </nav>
        <button
          type="button"
          onClick={() => setAppOpen(true)}
          className="mt-4 flex h-10 items-center gap-3 rounded-md border border-white/15 px-3 text-sm font-medium text-side-text transition-colors hover:bg-white/5 hover:text-white">
          <Smartphone className="size-[18px]" strokeWidth={1.75} aria-hidden /> Get the Android app
        </button>
        <div className="mt-auto space-y-4 px-2">
          {ws ? (
            <div>
              <div className="mb-1.5 flex justify-between text-xs text-side-muted">
                <span>Storage</span>
                <span className="tabular">
                  {formatBytes(ws.storageUsed)} of {formatBytes(ws.storageQuota)}
                </span>
              </div>
              <div className="h-1 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full bg-blue-bright" style={{ width: `${Math.min(100, (ws.storageUsed / ws.storageQuota) * 100)}%` }} />
              </div>
            </div>
          ) : null}
          <div className="flex items-center gap-2 text-xs text-side-text" aria-live="polite">
            {!online ? (
              <>
                <CloudOff className="size-4 text-[#F5B544]" aria-hidden /> Offline — uploads will resume
              </>
            ) : pending ? (
              <>
                <Loader2 className="size-4 animate-spin text-blue-bright" aria-hidden /> Uploading {pending} {pending === 1 ? 'file' : 'files'}
              </>
            ) : (
              <>
                <CheckCircle2 className="size-4 text-[#5CC28A]" aria-hidden /> Connected
              </>
            )}
          </div>
          {user ? (
            <div className="-mx-2 flex items-center gap-2.5 border-t border-white/10 px-2 pt-3">
              <div aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-side-active text-xs font-semibold text-white">
                {initials(user.name)}
              </div>
              <div className="min-w-0 flex-1 leading-tight">
                <div className="truncate text-[13px] font-medium text-white">{user.name}</div>
                <div className="truncate text-xs text-side-muted" title={user.email}>
                  {user.email}
                </div>
              </div>
              <IconButton label="Sign out" onClick={signOut.request} className="shrink-0 text-side-text hover:bg-white/10 hover:text-white">
                <LogOut className="size-4" />
              </IconButton>
            </div>
          ) : null}
        </div>
      </aside>
      {signOut.dialog}
      <AppDownloadDialog open={appOpen} onClose={() => setAppOpen(false)} />
    </>
  );
}

/** Admins only: number of pending account requests. Refreshes on focus, after admin changes, and at most once a minute. */
function usePendingCount(enabled: boolean): number {
  const [count, setCount] = useState(0);
  const load = useCallback(() => {
    if (!enabled || document.visibilityState === 'hidden') return;
    Api.adminUsers('pending')
      .then(rows => setCount(rows.length))
      .catch(() => {});
  }, [enabled]);
  useEffect(() => {
    if (!enabled) {
      setCount(0);
      return;
    }
    load();
    const onVisible = () => document.visibilityState === 'visible' && load();
    window.addEventListener('focus', load);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(USERS_CHANGED_EVENT, load);
    const timer = setInterval(load, 60_000);
    return () => {
      window.removeEventListener('focus', load);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(USERS_CHANGED_EVENT, load);
      clearInterval(timer);
    };
  }, [enabled, load]);
  return count;
}

/** Sign-out with a confirmation only when uploads would be cancelled. Render `dialog` somewhere in the tree. */
export function useSignOutFlow() {
  const { signOut, busy, uploading } = useSignOut();
  const [confirming, setConfirming] = useState(false);
  const request = () => (uploading ? setConfirming(true) : void signOut());
  const dialog = (
    <Dialog open={confirming} title="Sign out now?" confirmLabel="Sign out" destructive busy={busy} onConfirm={() => void signOut()} onClose={() => setConfirming(false)}>
      Files still uploading from this browser will be cancelled. Files that finished uploading are safe.
    </Dialog>
  );
  return { request, dialog, busy };
}

export function PageHeader({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children?: ReactNode }) {
  const pick = useFilePicker();
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-line px-6 py-5 lg:px-8">
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle ? <div className="mt-0.5 text-sm text-ink-2">{subtitle}</div> : null}
      </div>
      {children}
      <Button icon={<Upload className="size-4" aria-hidden />} onClick={pick}>
        Upload
      </Button>
    </div>
  );
}

const STATUS_TEXT: Record<UploadItem['status'], string> = {
  queued: 'Waiting…',
  hashing: 'Preparing…',
  uploading: 'Uploading',
  verifying: 'Verifying…',
  done: 'Synced',
  failed: 'Failed',
  rejected: 'Not uploaded',
  waiting: 'Offline — will resume',
};

function UploadDock() {
  const { items, queue } = useUploads();
  const [collapsed, setCollapsed] = useState(false);
  if (!items.length) return null;
  const active = items.filter(i => !['done', 'failed', 'rejected'].includes(i.status)).length;
  return (
    <section aria-label="Uploads" className="fixed right-4 bottom-4 z-30 w-[min(380px,calc(100vw-2rem))] overflow-hidden rounded-xl border border-line bg-surface shadow-e2">
      <header className="flex items-center gap-2 border-b border-line px-4 py-2.5">
        <div className="flex-1 text-sm font-semibold">{active ? `Uploading ${active} of ${items.length}` : 'Uploads'}</div>
        <button className="text-[13px] font-medium text-blue-text hover:underline" onClick={() => setCollapsed(c => !c)}>
          {collapsed ? 'Show' : 'Hide'}
        </button>
        {!active ? (
          <IconButton label="Clear finished uploads" onClick={() => items.forEach(i => queue.dismiss(i.key))}>
            <X className="size-4" />
          </IconButton>
        ) : null}
      </header>
      {!collapsed ? (
        <ul className="max-h-72 divide-y divide-line overflow-y-auto">
          {items.map(i => (
            <li key={i.key} className="px-4 py-3">
              <div className="flex items-center gap-3">
                <FileText className="size-4 shrink-0 text-ink-2" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{i.name}</div>
                  <div className={`text-xs ${i.status === 'failed' || i.status === 'rejected' ? 'text-danger' : i.status === 'done' ? 'text-success' : 'text-ink-2'} tabular`}>
                    {i.status === 'uploading'
                      ? `${Math.round((i.sent / i.size) * 100)}% · ${formatBytes(i.sent)} of ${formatBytes(i.size)}`
                      : i.error ?? STATUS_TEXT[i.status]}
                  </div>
                </div>
                {i.status === 'failed' ? (
                  <IconButton label="Retry upload" onClick={() => queue.retry(i.key)}>
                    <RotateCcw className="size-4" />
                  </IconButton>
                ) : null}
                {i.status === 'done' ? <CheckCircle2 className="size-4 text-success" aria-label="Synced" /> : null}
                {i.status === 'failed' || i.status === 'rejected' ? <AlertTriangle className="size-4 text-danger" aria-hidden /> : null}
                {!['done'].includes(i.status) ? (
                  <IconButton label={i.status === 'rejected' || i.status === 'failed' ? 'Dismiss' : 'Cancel upload'} onClick={() => (i.status === 'rejected' || i.status === 'failed' ? queue.dismiss(i.key) : queue.cancel(i.key))}>
                    <X className="size-4" />
                  </IconButton>
                ) : null}
              </div>
              {['uploading', 'verifying', 'hashing'].includes(i.status) ? (
                <div className="mt-2">
                  <ProgressBar value={i.status === 'uploading' ? i.sent / i.size : i.status === 'verifying' ? 1 : 0.02} label={`Upload progress for ${i.name}`} />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** Self-hosted Android app (DEPLOYMENT_GUIDE §8): QR for the phone's camera, or a direct download. */
function AppDownloadDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const url = `${window.location.origin}/download`;
  const [qr, setQr] = useState<string | null>(null);
  const [release, setRelease] = useState<{ versionName: string; byteSize: number } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open) return;
    QRCode.toDataURL(url, { margin: 4, width: 200, color: { dark: '#071A35', light: '#FFFFFF' }, errorCorrectionLevel: 'M' }).then(setQr);
    fetch('/api/app/android/latest', { headers: { Accept: 'application/json' } })
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(setRelease)
      .catch(() => setFailed(true));
  }, [open, url]);
  return (
    <Dialog
      open={open}
      title="Get the Android app"
      confirmLabel="Download APK"
      onConfirm={() => {
        window.location.href = '/download';
        onClose();
      }}
      onClose={onClose}>
      <div className="flex flex-col items-center gap-4 pt-2 text-center">
        {qr ? <img src={qr} alt="QR code linking to the Android app download" className="size-[200px] rounded-md border border-line" /> : <div className="size-[200px]" />}
        <p className="text-sm text-ink-2">
          Scan with your phone’s camera to download, or open <b className="font-medium text-ink">{url.replace(/^https?:\/\//, '')}</b> in the phone’s browser.
        </p>
        <p className="text-xs text-ink-2 tabular">
          {release ? `My Doc Scanner ${release.versionName} · ${formatBytes(release.byteSize)} · Android 7.0 or newer` : failed ? 'Couldn’t load the version details.' : ' '}
        </p>
        <p className="text-left text-xs text-ink-2">
          Android may ask you to allow installs from your browser and show a Play Protect notice, because the app isn’t from the Play Store. After installing, sign in with the same email and password, or scan a code from <b className="font-medium text-ink-2">Devices → Add a device</b>. Later updates install from inside the app.
        </p>
      </div>
    </Dialog>
  );
}
