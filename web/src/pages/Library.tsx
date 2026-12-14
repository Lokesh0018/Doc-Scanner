import { FolderOpen, Grid2x2, List, RotateCcw, Search, Star, Trash2, Upload } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Api, errorText } from '../api/client';
import type { Doc } from '../api/types';
import { DocCard, DocTable, Thumb, meta } from '../components/docs';
import { PageHeader, useFilePicker } from '../components/layout';
import { Banner, Button, Dialog, EmptyState, Spinner } from '../components/ui';
import { formatBytes, formatDate } from '../lib/format';
import { useSession, useToast } from '../state/app';

/** Paginated document list (keyset). Reloads when local changes bump the session version. */
function useDocs(opts: { kind?: string; q?: string; deleted?: boolean; favorite?: boolean; limit?: number }) {
  const { version } = useSession();
  const [docs, setDocs] = useState<Doc[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const key = JSON.stringify(opts);

  const load = useCallback(
    async (from: string | null) => {
      setState(s => (from ? s : 'loading'));
      try {
        const r = await Api.documents({ ...opts, cursor: from });
        setDocs(d => (from ? [...d, ...r.items] : r.items));
        setCursor(r.nextCursor);
        setState('ready');
      } catch (e) {
        setError(errorText(e));
        setState('error');
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  );

  useEffect(() => {
    load(null);
  }, [load, version]);

  /** Applies a server-confirmed change (e.g. a star) without reloading the list. */
  const patch = useCallback((d: Doc) => setDocs(list => list.map(x => (x.id === d.id ? d : x))), []);

  return { docs, state, error, more: cursor ? () => load(cursor) : null, reload: () => load(null), patch };
}

export function HomePage() {
  const { session } = useSession();
  const pick = useFilePicker();
  const { docs, state, error, reload, patch } = useDocs({ limit: 12 });
  const ws = session.state === 'paired' ? session.workspace : null;
  return (
    <>
      <PageHeader title="Home" subtitle={ws ? `${ws.documentCount} ${ws.documentCount === 1 ? 'document' : 'documents'} · ${formatBytes(ws.storageUsed)} used` : undefined} />
      <div className="space-y-8 px-6 py-6 lg:px-8">
        <button
          onClick={pick}
          className="flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-line-strong bg-sunken px-6 py-10 text-center transition-colors hover:border-blue hover:bg-blue-soft">
          <Upload className="size-7 text-blue" aria-hidden />
          <span className="text-[15px] font-semibold">Drop PDFs or images here, or click to browse</span>
          <span className="text-sm text-ink-2">PDF · JPG · PNG · WebP — up to 50 MB each. They appear on your phone after it syncs.</span>
        </button>

        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-xs font-semibold tracking-wider text-ink-2 uppercase">Recent</h2>
          </div>
          {state === 'loading' ? <Spinner /> : null}
          {state === 'error' ? (
            <Banner tone="danger" action={<Button size="sm" variant="ghost" onClick={reload}>Retry</Button>}>
              {error}
            </Banner>
          ) : null}
          {state === 'ready' && docs.length === 0 ? (
            <EmptyState icon={<FolderOpen className="size-7" />} title="No documents yet">
              Upload from this laptop, or scan with My Doc Scanner on your phone.
            </EmptyState>
          ) : null}
          {docs.length ? (
            <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
              {docs.map(d => (
                <DocCard key={d.id} doc={d} onChange={patch} />
              ))}
            </div>
          ) : null}
        </section>
      </div>
    </>
  );
}

export function FavoritesPage() {
  return <LibraryPage favorites />;
}

export function LibraryPage({ favorites = false }: { favorites?: boolean }) {
  const [kind, setKind] = useState<'' | 'pdf' | 'image'>('');
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [view, setView] = useState<'grid' | 'list'>(() => (localStorage.getItem('libraryView') as 'grid' | 'list') || 'grid');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => localStorage.setItem('libraryView', view), [view]);
  const { docs: all, state, error, more, reload, patch } = useDocs({ kind: kind || undefined, q: debounced || undefined, favorite: favorites || undefined });
  // In Favourites, an unstarred document leaves the list at once.
  const docs = favorites ? all.filter(d => d.favorite) : all;

  return (
    <>
      <PageHeader title={favorites ? 'Favourites' : 'Library'} subtitle={favorites ? 'Starred documents, on every device you use.' : undefined} />
      <div className="px-6 py-5 lg:px-8">
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <label className="relative min-w-[220px] flex-1">
            <span className="sr-only">Search titles</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-2" aria-hidden />
            <input
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder="Search titles"
              className="h-9 w-full rounded-md border border-line-strong bg-surface pr-3 pl-9 text-sm outline-none focus:border-blue focus:ring-2 focus:ring-blue/20"
            />
          </label>
          <div role="radiogroup" aria-label="Type" className="flex rounded-md bg-sunken p-[3px] text-[13px] font-medium">
            {[
              ['', 'All'],
              ['pdf', 'PDFs'],
              ['image', 'Images'],
            ].map(([v, l]) => (
              <button
                key={v}
                role="radio"
                aria-checked={kind === v}
                onClick={() => setKind(v as typeof kind)}
                className={`h-[30px] rounded-[5px] px-3 ${kind === v ? 'bg-surface text-ink shadow-e1' : 'text-ink-2 hover:text-ink'}`}>
                {l}
              </button>
            ))}
          </div>
          <div className="flex rounded-md border border-line-strong bg-surface">
            <button aria-label="Grid view" aria-pressed={view === 'grid'} onClick={() => setView('grid')} className={`flex size-9 items-center justify-center rounded-l-md ${view === 'grid' ? 'bg-sunken text-ink' : 'text-ink-2'}`}>
              <Grid2x2 className="size-4" />
            </button>
            <button aria-label="List view" aria-pressed={view === 'list'} onClick={() => setView('list')} className={`flex size-9 items-center justify-center rounded-r-md border-l border-line ${view === 'list' ? 'bg-sunken text-ink' : 'text-ink-2'}`}>
              <List className="size-4" />
            </button>
          </div>
        </div>

        {state === 'loading' ? <Spinner /> : null}
        {state === 'error' ? (
          <Banner tone="danger" action={<Button size="sm" variant="ghost" onClick={reload}>Retry</Button>}>
            {error}
          </Banner>
        ) : null}
        {state === 'ready' && docs.length === 0 ? (
          debounced || kind ? (
            <p className="py-10 text-center text-sm text-ink-2">No documents match these filters.</p>
          ) : favorites ? (
            <EmptyState icon={<Star className="size-7" />} title="No favourites yet">
              Star a document here or on your phone to keep it close at hand.
            </EmptyState>
          ) : (
            <EmptyState icon={<FolderOpen className="size-7" />} title="No documents yet">
              Upload from this laptop or scan on your phone.
            </EmptyState>
          )
        ) : null}
        {docs.length ? (
          view === 'grid' ? (
            <div className="grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6">
              {docs.map(d => (
                <DocCard key={d.id} doc={d} onChange={patch} />
              ))}
            </div>
          ) : (
            <DocTable docs={docs} onChange={patch} />
          )
        ) : null}
        {more ? (
          <div className="mt-6 flex justify-center">
            <Button variant="secondary" onClick={more}>
              Load more
            </Button>
          </div>
        ) : null}
      </div>
    </>
  );
}

export function DeletedPage() {
  const toast = useToast();
  const { bump } = useSession();
  const { docs, state, error, more, reload } = useDocs({ deleted: true });
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'one'; doc: Doc } | { kind: 'all' } | null>(null);
  const [working, setWorking] = useState(false);
  const destroy = async () => {
    if (!confirm) return;
    setWorking(true);
    try {
      if (confirm.kind === 'one') {
        await Api.deleteForever(confirm.doc.id);
        toast({ message: `“${confirm.doc.title}” deleted forever` });
      } else {
        const r = await Api.emptyDeleted();
        toast({ message: `${r.purged} ${r.purged === 1 ? 'document' : 'documents'} deleted forever · ${formatBytes(r.freedBytes)} freed` });
      }
      setConfirm(null);
      bump();
      reload();
    } catch (e) {
      toast({ message: errorText(e) });
    } finally {
      setWorking(false);
    }
  };
  const restore = async (d: Doc) => {
    setBusy(d.id);
    try {
      await Api.restore(d.id);
      toast({ message: `“${d.title}” restored` });
      bump();
    } catch (e) {
      toast({ message: errorText(e) });
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <PageHeader title="Recently deleted" subtitle="Deleted documents can be restored for 30 days, then they are permanently removed from the server.">
        {docs.length ? (
          <Button variant="secondary" icon={<Trash2 className="size-4" />} onClick={() => setConfirm({ kind: 'all' })}>
            Empty
          </Button>
        ) : null}
      </PageHeader>
      <div className="px-6 py-5 lg:px-8">
        {state === 'loading' ? <Spinner /> : null}
        {state === 'error' ? <Banner tone="danger" action={<Button size="sm" variant="ghost" onClick={reload}>Retry</Button>}>{error}</Banner> : null}
        {state === 'ready' && !docs.length ? (
          <EmptyState icon={<Trash2 className="size-7" />} title="Nothing deleted">
            Documents you delete on any device appear here.
          </EmptyState>
        ) : null}
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
          {docs.map(d => (
            <li key={d.id} className="flex items-center gap-4 px-4 py-3">
              <Thumb doc={d} className="size-12 rounded-sm border border-line" />
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{d.title}</div>
                <div className="text-xs text-ink-2 tabular">
                  {meta(d)} · deleted {formatDate(d.deletedAt)}
                </div>
              </div>
              <Button variant="secondary" size="sm" icon={<RotateCcw className="size-3.5" />} loading={busy === d.id} onClick={() => restore(d)}>
                Restore
              </Button>
              <Button variant="ghost" size="sm" icon={<Trash2 className="size-3.5" />} onClick={() => setConfirm({ kind: 'one', doc: d })} aria-label={`Delete “${d.title}” forever`}>
                Delete forever
              </Button>
            </li>
          ))}
        </ul>
        {more ? <div className="mt-4 flex justify-center"><Button variant="secondary" onClick={more}>Load more</Button></div> : null}
      </div>
      <Dialog
        open={!!confirm}
        title={confirm?.kind === 'all' ? 'Empty Recently deleted?' : 'Delete forever?'}
        confirmLabel={confirm?.kind === 'all' ? 'Delete all forever' : 'Delete forever'}
        destructive
        busy={working}
        onConfirm={destroy}
        onClose={() => !working && setConfirm(null)}>
        <p className="text-sm text-ink-2">
          {confirm?.kind === 'all'
            ? 'Every document here is permanently removed from the server and all your devices. This can’t be undone.'
            : `“${confirm?.kind === 'one' ? confirm.doc.title : ''}” is permanently removed from the server and all your devices. This can’t be undone.`}
        </p>
      </Dialog>
    </>
  );
}
