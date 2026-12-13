import { Check, Copy, ShieldCheck, Users as UsersIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Api, errorText } from '../api/client';
import type { AdminUser, UserStatus } from '../api/types';
import { PageHeader } from '../components/layout';
import { Banner, Button, Dialog, EmptyState, ProgressBar, Spinner } from '../components/ui';
import { DEFAULT_QUOTA, QUOTA_CHOICES, initials, notifyUsersChanged, quotaLabel, usageFraction } from '../lib/account';
import { formatBytes, formatDate, relativeTime } from '../lib/format';
import { useToast, useUser } from '../state/app';

type Tab = 'pending' | 'approved' | 'disabled' | 'rejected' | 'all';
const TABS: { id: Tab; label: string }[] = [
  { id: 'pending', label: 'Pending' },
  { id: 'approved', label: 'Active' },
  { id: 'disabled', label: 'Disabled' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'all', label: 'All' },
];

const STATUS: Record<UserStatus, { label: string; cls: string }> = {
  pending: { label: 'Pending', cls: 'bg-warning-soft text-warning' },
  approved: { label: 'Active', cls: 'bg-success-soft text-success' },
  disabled: { label: 'Disabled', cls: 'bg-sunken text-ink-2' },
  rejected: { label: 'Rejected', cls: 'bg-danger-soft text-danger' },
};

type ActionKind = 'approve' | 'reject' | 'disable' | 'enable' | 'quota' | 'promote' | 'demote' | 'reset' | 'delete';
type Action = { kind: ActionKind; user: AdminUser };

export function UsersPage() {
  const me = useUser();
  if (me?.role !== 'admin') {
    return (
      <>
        <PageHeader title="Users" />
        <EmptyState icon={<UsersIcon className="size-7" aria-hidden />} title="Not available">
          Only administrators can manage user accounts. Ask your administrator if you need help with your account.
        </EmptyState>
      </>
    );
  }
  return <UsersAdmin myId={me.id} />;
}

function UsersAdmin({ myId }: { myId: string }) {
  const toast = useToast();
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [tempPassword, setTempPassword] = useState<{ user: AdminUser; password: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const rows = await Api.adminUsers();
      setUsers(rows);
      setError(null);
      setTab(t => t ?? (rows.some(u => u.status === 'pending') ? 'pending' : 'approved'));
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { pending: 0, approved: 0, disabled: 0, rejected: 0, all: users?.length ?? 0 };
    users?.forEach(u => c[u.status]++);
    return c;
  }, [users]);
  const shown = users?.filter(u => tab === 'all' || u.status === tab) ?? [];

  const done = async (message: string) => {
    setAction(null);
    toast({ message });
    notifyUsersChanged();
    await load();
  };

  return (
    <>
      <PageHeader title="Users" subtitle="Approve account requests and manage who can use this server." />
      <div className="space-y-5 px-4 py-6 sm:px-6 lg:px-8">
        <div role="tablist" aria-label="Filter users by status" className="flex flex-wrap gap-1 rounded-md bg-sunken p-[3px] text-sm font-medium sm:w-fit">
          {TABS.map(t => (
            <button
              key={t.id}
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={`flex h-8 items-center gap-1.5 rounded-[5px] px-3 transition ${tab === t.id ? 'bg-surface text-ink shadow-e1' : 'text-ink-2 hover:text-ink'}`}>
              {t.label}
              {users ? (
                <span className={`rounded-full px-1.5 text-xs tabular ${t.id === 'pending' && counts.pending ? 'bg-blue text-white' : 'text-ink-2'}`}>{counts[t.id]}</span>
              ) : null}
            </button>
          ))}
        </div>

        {error ? (
          <Banner tone="danger" action={<Button size="sm" variant="ghost" onClick={() => void load()}>Retry</Button>}>
            {error}
          </Banner>
        ) : null}
        {!users && !error ? <Spinner label="Loading users" /> : null}

        {users && !shown.length ? (
          <div className="rounded-lg border border-line bg-surface">
            <EmptyState icon={<UsersIcon className="size-7" aria-hidden />} title={tab === 'pending' ? 'No pending requests' : 'Nobody here'}>
              {tab === 'pending' ? 'New account requests will appear here for you to approve.' : 'No accounts match this filter.'}
            </EmptyState>
          </div>
        ) : null}

        {shown.length ? (
          <ul role="tabpanel" aria-label={`${TABS.find(t => t.id === tab)?.label ?? ''} users`} className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {shown.map(u => (
              <UserRow key={u.id} user={u} isMe={u.id === myId} onAction={kind => setAction({ kind, user: u })} />
            ))}
          </ul>
        ) : null}

        <p className="flex items-start gap-2 text-xs text-ink-2">
          <ShieldCheck className="mt-px size-4 shrink-0" aria-hidden />
          Administrators manage accounts but can’t open other people’s documents.
        </p>
      </div>

      {action ? (
        <ActionDialog
          key={`${action.kind}-${action.user.id}`}
          action={action}
          onClose={() => setAction(null)}
          onDone={done}
          onTempPassword={(user, password) => {
            setAction(null);
            setTempPassword({ user, password });
            notifyUsersChanged();
            void load();
          }}
        />
      ) : null}

      <TempPasswordDialog value={tempPassword} onClose={() => setTempPassword(null)} />
    </>
  );
}

function UserRow({ user: u, isMe, onAction }: { user: AdminUser; isMe: boolean; onAction: (k: ActionKind) => void }) {
  const st = STATUS[u.status];
  const hasWorkspace = u.status === 'approved' || u.status === 'disabled';
  const selfNote = 'You can’t do this to your own account';
  return (
    <li className="flex flex-col gap-3 px-4 py-4 lg:flex-row lg:items-center lg:gap-6">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <div aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-full bg-blue-soft text-sm font-semibold text-blue-text">
          {initials(u.name)}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate font-medium">{u.name}</span>
            {isMe ? <span className="rounded bg-blue-soft px-1.5 py-0.5 text-xs text-blue-text">You</span> : null}
            {u.role === 'admin' ? <span className="rounded bg-navy px-1.5 py-0.5 text-xs font-medium text-white">Admin</span> : null}
            <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${st.cls}`}>{st.label}</span>
          </div>
          <div className="truncate text-sm text-ink-2">{u.email}</div>
          <div className="mt-0.5 text-xs text-ink-2">
            {u.status === 'pending' ? `Requested ${formatDate(u.createdAt)}` : `Joined ${formatDate(u.createdAt)} · last sign-in ${relativeTime(u.lastLoginAt)}`}
          </div>
        </div>
      </div>

      {hasWorkspace ? (
        <div className="w-full text-xs text-ink-2 lg:w-56">
          <div className="mb-1 flex justify-between tabular">
            <span>{formatBytes(u.storageUsed)}</span>
            <span>of {quotaLabel(u.storageQuota)}</span>
          </div>
          <ProgressBar value={usageFraction(u.storageUsed, u.storageQuota)} label={`Storage used by ${u.name}`} />
          <div className="mt-1 tabular">
            {u.documentCount} {u.documentCount === 1 ? 'document' : 'documents'} · {u.activeDevices} {u.activeDevices === 1 ? 'device' : 'devices'} signed in
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-1.5 lg:max-w-[340px] lg:justify-end">
        {u.status === 'pending' || u.status === 'rejected' ? (
          <>
            <Button size="sm" onClick={() => onAction('approve')}>
              Approve
            </Button>
            {u.status === 'pending' ? (
              <Button size="sm" variant="secondary" onClick={() => onAction('reject')}>
                Reject
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" className="text-danger hover:bg-danger-soft" onClick={() => onAction('delete')}>
              Delete request
            </Button>
          </>
        ) : null}
        {u.status === 'approved' ? (
          <>
            <Button size="sm" variant="secondary" onClick={() => onAction('quota')}>
              Storage limit
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={isMe}
              title={isMe ? selfNote : undefined}
              onClick={() => onAction(u.role === 'admin' ? 'demote' : 'promote')}>
              {u.role === 'admin' ? 'Remove admin' : 'Make admin'}
            </Button>
            <Button size="sm" variant="secondary" disabled={isMe} title={isMe ? 'Change your own password in Settings' : undefined} onClick={() => onAction('reset')}>
              Reset password
            </Button>
            <Button size="sm" variant="ghost" className="text-danger hover:bg-danger-soft" disabled={isMe} title={isMe ? selfNote : undefined} onClick={() => onAction('disable')}>
              Disable
            </Button>
          </>
        ) : null}
        {u.status === 'disabled' ? (
          <>
            <Button size="sm" onClick={() => onAction('enable')}>
              Enable
            </Button>
            <Button size="sm" variant="secondary" onClick={() => onAction('quota')}>
              Storage limit
            </Button>
            <Button size="sm" variant="secondary" onClick={() => onAction('reset')}>
              Reset password
            </Button>
          </>
        ) : null}
      </div>
    </li>
  );
}

function QuotaPicker({ value, onChange, current }: { value: number; onChange: (b: number) => void; current?: number }) {
  return (
    <fieldset className="mt-4">
      <legend className="mb-2 text-[13px] font-medium text-ink">Storage limit</legend>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {QUOTA_CHOICES.map(c => (
          <label
            key={c.bytes}
            className={`flex h-10 cursor-pointer items-center justify-center rounded-md border text-sm font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-blue/40 ${
              value === c.bytes ? 'border-blue bg-blue-soft text-blue-text' : 'border-line-strong text-ink hover:bg-sunken'
            }`}>
            <input type="radio" name="quota" className="sr-only" checked={value === c.bytes} onChange={() => onChange(c.bytes)} {...(value === c.bytes ? { 'data-dialog-focus': '' } : {})} />
            {c.label}
          </label>
        ))}
      </div>
      {current != null ? <p className="mt-2 text-xs text-ink-2">Currently {quotaLabel(current)}.</p> : null}
    </fieldset>
  );
}

const COPY: Record<ActionKind, { title: (u: AdminUser) => string; confirm: string; destructive?: boolean; done: (u: AdminUser) => string }> = {
  approve: { title: u => `Approve ${u.name}?`, confirm: 'Approve', done: u => `${u.name} can now sign in` },
  reject: { title: u => `Reject ${u.name}’s request?`, confirm: 'Reject request', destructive: true, done: u => `${u.name}’s request was rejected` },
  disable: { title: u => `Disable ${u.name}?`, confirm: 'Disable account', destructive: true, done: u => `${u.name} was disabled and signed out` },
  enable: { title: u => `Enable ${u.name}?`, confirm: 'Enable account', done: u => `${u.name} can sign in again` },
  quota: { title: u => `Storage limit for ${u.name}`, confirm: 'Save limit', done: u => `Storage limit updated for ${u.name}` },
  promote: { title: u => `Make ${u.name} an administrator?`, confirm: 'Make admin', done: u => `${u.name} is now an administrator` },
  demote: { title: u => `Remove ${u.name} as administrator?`, confirm: 'Remove admin', destructive: true, done: u => `${u.name} is no longer an administrator` },
  reset: { title: u => `Reset ${u.name}’s password?`, confirm: 'Reset password', destructive: true, done: u => `Password reset for ${u.name}` },
  delete: { title: () => 'Delete this request?', confirm: 'Delete request', destructive: true, done: u => `Request from ${u.email} deleted` },
};

function ActionDialog({
  action,
  onClose,
  onDone,
  onTempPassword,
}: {
  action: Action;
  onClose: () => void;
  onDone: (message: string) => void;
  onTempPassword: (u: AdminUser, password: string) => void;
}) {
  const { kind, user: u } = action;
  const copy = COPY[kind];
  const initialQuota = kind === 'quota' && QUOTA_CHOICES.some(c => c.bytes === u.storageQuota) ? u.storageQuota : DEFAULT_QUOTA;
  const [quota, setQuota] = useState(initialQuota);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      switch (kind) {
        case 'approve':
          await Api.approveUser(u.id, quota);
          break;
        case 'reject':
          await Api.rejectUser(u.id);
          break;
        case 'disable':
          await Api.disableUser(u.id);
          break;
        case 'enable':
          await Api.enableUser(u.id);
          break;
        case 'quota':
          await Api.updateUser(u.id, { storageQuota: quota });
          break;
        case 'promote':
          await Api.updateUser(u.id, { role: 'admin' });
          break;
        case 'demote':
          await Api.updateUser(u.id, { role: 'user' });
          break;
        case 'reset': {
          const { temporaryPassword } = await Api.resetUserPassword(u.id);
          onTempPassword(u, temporaryPassword);
          return;
        }
        case 'delete':
          await Api.deleteUser(u.id);
          break;
      }
      onDone(copy.done(u));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title={copy.title(u)}
      confirmLabel={copy.confirm}
      destructive={copy.destructive}
      busy={busy}
      confirmDisabled={kind === 'quota' && quota === u.storageQuota}
      onConfirm={() => void confirm()}
      onClose={onClose}>
      <div className="space-y-2">
        <p className="text-ink-2">
          <span className="font-medium text-ink">{u.name}</span> · {u.email}
        </p>
        {kind === 'approve' ? <p>They get their own private workspace and can sign in on the web and in the Android app.</p> : null}
        {kind === 'reject' ? <p>They won’t be able to sign in. You can still approve or delete the request later.</p> : null}
        {kind === 'disable' ? <p>They’ll be signed out on every device right away. Their documents are kept, and enabling the account restores access.</p> : null}
        {kind === 'enable' ? <p>They can sign in again and will find the same workspace and files.</p> : null}
        {kind === 'promote' ? <p>Administrators can approve, disable and reset accounts. They still can’t open other people’s documents.</p> : null}
        {kind === 'demote' ? <p>They keep their account and documents but lose access to user management.</p> : null}
        {kind === 'reset' ? <p>Their current password stops working and they’re signed out everywhere. You’ll see a temporary password once, to give to them privately.</p> : null}
        {kind === 'delete' ? <p>The request is removed permanently. They can register again with the same email.</p> : null}
        {kind === 'approve' || kind === 'quota' ? (
          <QuotaPicker value={quota} onChange={setQuota} current={kind === 'quota' ? u.storageQuota : undefined} />
        ) : null}
        {kind === 'quota' && u.storageUsed > quota ? (
          <p className="text-xs text-warning">They already use {formatBytes(u.storageUsed)}; new uploads will be refused until they free up space.</p>
        ) : null}
        {error ? (
          <div className="pt-2">
            <Banner tone="danger">{error}</Banner>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

/** Shows a temporary password exactly once. It lives only in this component's state. */
function TempPasswordDialog({ value, onClose }: { value: { user: AdminUser; password: string } | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [value]);
  const copy = async () => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value.password);
      setCopied(true);
    } catch {
      (document.getElementById('temp-password') as HTMLInputElement | null)?.select();
    }
  };
  return (
    <Dialog open={!!value} title="Temporary password" confirmLabel="Done" hideCancel onConfirm={onClose} onClose={onClose}>
      {value ? (
        <div className="space-y-3">
          <p>
            Give this password to <span className="font-medium text-ink">{value.user.name}</span> privately (in person or by phone). It won’t be shown again.
          </p>
          <div className="flex gap-2">
            <label htmlFor="temp-password" className="sr-only">
              Temporary password
            </label>
            <input
              id="temp-password"
              readOnly
              value={value.password}
              onFocus={e => e.currentTarget.select()}
              className="h-10 min-w-0 flex-1 rounded-md border border-line-strong bg-sunken px-3 font-mono text-[15px] text-ink outline-none focus:border-blue"
            />
            <Button variant="secondary" icon={copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />} onClick={() => void copy()}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <p className="text-xs" aria-live="polite">
            {copied ? 'Copied to the clipboard.' : 'They should change it in Settings after signing in.'}
          </p>
        </div>
      ) : null}
    </Dialog>
  );
}
