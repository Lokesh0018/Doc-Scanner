import { CheckCircle2, Laptop, Plus, ShieldCheck, Smartphone } from 'lucide-react';
import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';
import { Api, errorText } from '../api/client';
import type { Device, PairingSession } from '../api/types';
import { PageHeader } from '../components/layout';
import { Banner, Button, Dialog, Spinner } from '../components/ui';
import { formatBytes, relativeTime } from '../lib/format';
import { useSession, useToast } from '../state/app';

export function DevicesPage() {
  const toast = useToast();
  const { refresh } = useSession();
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [revoke, setRevoke] = useState<Device | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    Api.devices()
      .then(d => {
        setDevices(d);
        setError(null);
      })
      .catch(e => setError(errorText(e)));
  }, []);
  useEffect(load, [load]);

  const doRevoke = async () => {
    if (!revoke) return;
    setBusy(true);
    try {
      await Api.revokeDevice(revoke.id);
      toast({ message: `${revoke.name} can no longer access your documents` });
      setRevoke(null);
      if (revoke.isCurrent) {
        await refresh();
      } else {
        load();
      }
    } catch (e) {
      toast({ message: errorText(e) });
    } finally {
      setBusy(false);
    }
  };

  const active = devices?.filter(d => !d.revokedAt) ?? [];
  const removed = devices?.filter(d => d.revokedAt) ?? [];

  return (
    <>
      <PageHeader title="Devices" subtitle="Phones and browsers that can open your documents.">
        <Button variant="secondary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>
          Add a device
        </Button>
      </PageHeader>
      <div className="space-y-6 px-6 py-6 lg:px-8">
        {error ? <Banner tone="danger">{error}</Banner> : null}
        {!devices && !error ? <Spinner /> : null}
        {active.length ? (
          <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {active.map(d => (
              <li key={d.id} className="flex items-center gap-4 px-4 py-3.5">
                <div className="flex size-10 items-center justify-center rounded-full bg-sunken text-ink-2">
                  {d.platform === 'android' ? <Smartphone className="size-5" /> : <Laptop className="size-5" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-medium">
                    <span className="truncate">{d.name}</span>
                    {d.isCurrent ? <span className="rounded bg-blue-soft px-1.5 py-0.5 text-xs text-blue-text">This browser</span> : null}
                  </div>
                  <div className="text-xs text-ink-2">
                    {d.platform === 'android' ? 'Android app' : 'Web browser'} · last seen {relativeTime(d.lastSeenAt)}
                    {d.lastSyncAt ? ` · synced ${relativeTime(d.lastSyncAt)}` : ''}
                  </div>
                </div>
                <Button variant="ghost" size="sm" className="text-danger hover:bg-danger-soft" onClick={() => setRevoke(d)}>
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        {removed.length ? (
          <details className="text-sm">
            <summary className="cursor-pointer text-ink-2">Removed devices ({removed.length})</summary>
            <ul className="mt-2 space-y-1 text-ink-2">
              {removed.map(d => (
                <li key={d.id}>
                  {d.name} · removed {relativeTime(d.revokedAt)}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        <p className="flex items-start gap-2 text-xs text-ink-2">
          <ShieldCheck className="mt-px size-4 shrink-0" />
          Removing a device takes effect immediately. Files already saved on that device stay there.
        </p>
      </div>

      {adding ? <AddDevice onClose={() => { setAdding(false); load(); }} /> : null}

      <Dialog
        open={!!revoke}
        title={`Remove ${revoke?.name ?? ''}?`}
        confirmLabel="Remove device"
        destructive
        busy={busy}
        onConfirm={doRevoke}
        onClose={() => setRevoke(null)}>
        {revoke?.isCurrent
          ? 'This browser will lose access right away. You can pair it again later with a code from another device.'
          : 'It will lose access to your documents immediately.'}
      </Dialog>
    </>
  );
}

/** Pairing modal: QR (for the phone camera) + short code (for typing on a laptop), live status. */
function AddDevice({ onClose }: { onClose: () => void }) {
  const [session, setSession] = useState<PairingSession | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  const [joined, setJoined] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let alive = true;
    setSession(null);
    setQr(null);
    setError(null);
    setJoined(null);
    Api.createPairing()
      .then(async s => {
        if (!alive) return;
        setSession(s);
        setQr(await QRCode.toDataURL(s.qrPayload, { margin: 4, width: 240, color: { dark: '#071A35', light: '#FFFFFF' }, errorCorrectionLevel: 'M' }));
      })
      .catch(e => alive && setError(errorText(e)));
    return () => {
      alive = false;
    };
  }, [nonce]);

  useEffect(() => {
    if (!session || joined) return;
    const tick = setInterval(() => setLeft(Math.max(0, Math.round((new Date(session.expiresAt).getTime() - Date.now()) / 1000))), 1000);
    const poll = setInterval(() => {
      Api.pairingStatus(session.sessionId)
        .then(s => s.status === 'consumed' && setJoined(s.device?.name ?? 'New device'))
        .catch(() => {});
    }, 2500);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [session, joined]);

  const close = () => {
    if (session && !joined) Api.cancelPairing(session.sessionId).catch(() => {});
    onClose();
  };
  const expired = !!session && left === 0 && !joined;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-navy/50 p-6" onMouseDown={close}>
      <div role="dialog" aria-modal="true" aria-labelledby="add-title" className="w-full max-w-md rounded-xl bg-surface p-6 shadow-e3" onMouseDown={e => e.stopPropagation()}>
        <h2 id="add-title" className="text-lg font-semibold tracking-tight">
          Add a device
        </h2>
        {joined ? (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <CheckCircle2 className="size-12 text-success" />
            <div className="font-semibold">{joined} joined your workspace</div>
            <Button onClick={onClose}>Done</Button>
          </div>
        ) : error ? (
          <div className="mt-4 space-y-4">
            <Banner tone="danger">{error}</Banner>
            <Button variant="secondary" onClick={() => setNonce(n => n + 1)}>Try again</Button>
          </div>
        ) : !session ? (
          <div className="py-10"><Spinner label="Creating a pairing code" /></div>
        ) : (
          <div className="mt-4 space-y-5">
            <p className="text-sm text-ink-2">
              On your phone: <b className="font-medium text-ink">My Doc Scanner → Settings → Connect → Scan QR code</b>. On another computer, open this site and type the code.
            </p>
            <div className={`mx-auto w-fit rounded-lg border border-line p-2 ${expired ? 'opacity-30' : ''}`}>
              {qr ? <img src={qr} alt="Pairing QR code" width={240} height={240} /> : <div className="size-60" />}
            </div>
            <div className="text-center">
              <div className={`font-mono text-3xl font-semibold tracking-[0.25em] ${expired ? 'text-ink-disabled line-through' : ''}`} aria-label={`Pairing code ${session.shortCode.split('').join(' ')}`}>
                {session.shortCode}
              </div>
              <div className="mt-1 text-sm text-ink-2 tabular" aria-live="polite">
                {expired ? 'This code expired.' : `Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} · waiting for the other device…`}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={close}>Cancel</Button>
              {expired ? <Button onClick={() => setNonce(n => n + 1)}>New code</Button> : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function SettingsPage() {
  const { session, refresh } = useSession();
  const toast = useToast();
  const ws = session.state === 'paired' ? session.workspace : null;
  const [name, setName] = useState(ws?.name ?? '');
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      await Api.renameWorkspace(name.trim());
      await refresh();
      toast({ message: 'Workspace name saved' });
    } catch (e) {
      toast({ message: errorText(e) });
    } finally {
      setSaving(false);
    }
  };
  if (!ws) return null;
  const pct = Math.min(100, (ws.storageUsed / ws.storageQuota) * 100);
  return (
    <>
      <PageHeader title="Settings" />
      <div className="max-w-2xl space-y-8 px-6 py-6 lg:px-8">
        <section className="space-y-3">
          <h2 className="text-xs font-semibold tracking-wider text-ink-2 uppercase">Workspace</h2>
          <div className="flex gap-2">
            <input value={name} onChange={e => setName(e.target.value.slice(0, 120))} aria-label="Workspace name" className="h-9 flex-1 rounded-md border border-line-strong bg-surface px-3 text-sm outline-none focus:border-blue focus:ring-2 focus:ring-blue/20" />
            <Button variant="secondary" loading={saving} disabled={!name.trim() || name.trim() === ws.name} onClick={save}>Save</Button>
          </div>
        </section>
        <section className="space-y-3">
          <h2 className="text-xs font-semibold tracking-wider text-ink-2 uppercase">Storage</h2>
          <div className="rounded-lg border border-line bg-surface p-4">
            <div className="mb-2 flex justify-between text-sm">
              <span className="font-medium">{formatBytes(ws.storageUsed)} used</span>
              <span className="text-ink-2 tabular">{formatBytes(ws.storageQuota)} available to this workspace</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-sunken">
              <div className="h-full rounded-full bg-blue" style={{ width: `${pct}%` }} />
            </div>
            <div className="mt-2 text-xs text-ink-2">{ws.documentCount} documents</div>
          </div>
        </section>
        <section className="space-y-3">
          <h2 className="text-xs font-semibold tracking-wider text-ink-2 uppercase">Privacy</h2>
          <div className="space-y-2 rounded-lg border border-line bg-surface p-4 text-sm text-ink-2">
            <p>Your documents are stored on your own server and encrypted on disk. There is no account, no tracking and no text recognition.</p>
            <p>To sign this browser out, remove it under <b className="font-medium text-ink">Devices</b>.</p>
          </div>
        </section>
        <p className="text-xs text-ink-2">My Doc Scanner web 0.1.0 · SHM Technologies</p>
      </div>
    </>
  );
}
