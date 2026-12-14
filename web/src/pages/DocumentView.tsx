import { ArrowLeft, Check, Download, FileText, Maximize2, Pencil, Trash2, Wrench, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Api, ApiError, downloadUrl, errorText, thumbnailUrl } from '../api/client';
import type { Doc, Version } from '../api/types';
import { FavoriteButton } from '../components/docs';
import { Banner, Button, Dialog, IconButton, Spinner } from '../components/ui';
import { formatBytes, formatDate, pages, typeLabel } from '../lib/format';
import { useSession, useToast } from '../state/app';

/** Lets the viewer's Close step back in history instead of pushing a new entry. */
const VIEWER_STATE = { fromDoc: true };

export function DocumentPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { bump } = useSession();
  const [doc, setDoc] = useState<Doc | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);

  const load = () =>
    Api.document(id)
      .then(r => {
        setDoc(r.document);
        setVersions(r.versions);
        setError(null);
      })
      .catch(e => setError(errorText(e)));

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const rename = async (e: FormEvent) => {
    e.preventDefault();
    if (!doc || !title.trim()) return;
    setSaving(true);
    try {
      const r = await Api.rename(doc.id, title.trim(), doc.revision);
      setDoc(r.document);
      setEditing(false);
      bump();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'REVISION_CONFLICT') {
        // Never overwrite silently: show the newer version and let the user decide.
        const newer = (err.body as { document?: Doc }).document;
        if (newer) setDoc(newer);
        toast({ message: 'This document was changed on another device. Showing the latest version.' });
        setEditing(false);
      } else {
        toast({ message: errorText(err) });
      }
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!doc) return;
    setDeleting(true);
    try {
      await Api.remove(doc.id, doc.revision);
      bump();
      toast({
        message: `“${doc.title}” deleted`,
        action: {
          label: 'Undo',
          run: () =>
            Api.restore(doc.id)
              .then(() => bump())
              .catch(() => {}),
        },
      });
      nav('/library');
    } catch (err) {
      toast({ message: errorText(err) });
      setDeleting(false);
      setConfirm(false);
      load();
    }
  };

  if (error) {
    return (
      <div className="p-8">
        <Banner tone="danger" action={<Button size="sm" variant="ghost" onClick={load}>Retry</Button>}>
          {error}
        </Banner>
      </div>
    );
  }
  if (!doc) {
    return (
      <div className="p-8">
        <Spinner />
      </div>
    );
  }

  const isPdf = doc.current?.mimeType === 'application/pdf';
  const viewerPath = `/documents/${doc.id}/view`;
  return (
    <div className="flex min-h-screen flex-col lg:h-screen">
      <div className="flex items-center gap-2 border-b border-line px-4 py-3 lg:px-6">
        <Link to="/library" aria-label="Back to library" className="inline-flex size-9 items-center justify-center rounded-md text-ink-2 hover:bg-sunken hover:text-ink">
          <ArrowLeft className="size-5" />
        </Link>
        {editing ? (
          <form onSubmit={rename} className="flex min-w-0 flex-1 items-center gap-2">
            <input
              value={title}
              onChange={e => setTitle(e.target.value.slice(0, 160))}
              autoFocus
              aria-label="Document name"
              className="h-9 min-w-0 flex-1 rounded-md border border-blue px-3 text-[15px] font-medium outline-none ring-2 ring-blue/20"
            />
            <IconButton label="Save name" type="submit" disabled={saving || !title.trim()}>
              <Check className="size-4" />
            </IconButton>
            <IconButton label="Cancel" type="button" onClick={() => setEditing(false)}>
              <X className="size-4" />
            </IconButton>
          </form>
        ) : (
          <>
            <h1 className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight">{doc.title}</h1>
            {doc.current ? (
              <Link
                to={viewerPath}
                state={VIEWER_STATE}
                aria-label="Open full-screen viewer"
                title="Open full-screen viewer"
                className="inline-flex size-9 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-sunken hover:text-ink">
                <Maximize2 className="size-[18px]" />
              </Link>
            ) : null}
            {/* Starring bumps the revision: keep the returned document so a later rename's If-Match is current. */}
            <FavoriteButton
              doc={doc}
              onChange={d => {
                setDoc(d);
                bump();
              }}
              className="size-9 hover:bg-sunken"
              iconClassName="size-[18px]"
            />
            <IconButton
              label="Rename"
              onClick={() => {
                setTitle(doc.title);
                setEditing(true);
              }}>
              <Pencil className="size-4" />
            </IconButton>
          </>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="flex min-h-[60vh] flex-1 items-center justify-center bg-sunken p-4 lg:min-h-0">
          {!doc.current ? (
            <Banner tone="warning">This document is still uploading from another device.</Banner>
          ) : previewFailed ? (
            <Banner tone="danger">The preview couldn’t be loaded. You can still download the file.</Banner>
          ) : (
            // The preview is a link into the full-screen viewer (PDF.js / zoomable image).
            <Link
              to={viewerPath}
              state={VIEWER_STATE}
              aria-label={`Open “${doc.title}” in the full-screen viewer`}
              className="group relative flex max-h-full max-w-full flex-col items-center justify-center rounded-lg p-2 lg:h-full">
              {isPdf ? (
                doc.current.hasThumbnail && !thumbFailed ? (
                  <img
                    key={doc.current.id}
                    src={thumbnailUrl(doc)}
                    alt=""
                    onError={() => setThumbFailed(true)}
                    className="max-h-[70vh] min-h-0 max-w-full rounded-sm bg-surface object-contain shadow-e2 lg:max-h-full"
                  />
                ) : (
                  <span className="flex h-64 w-48 items-center justify-center rounded-sm bg-surface text-ink-2 shadow-e2">
                    <FileText className="size-10" aria-hidden />
                  </span>
                )
              ) : (
                <img
                  key={doc.current.id}
                  src={`${downloadUrl(doc.id, true)}&v=${doc.current.id}`}
                  alt={doc.title}
                  onError={() => setPreviewFailed(true)}
                  className="max-h-[70vh] min-h-0 max-w-full rounded-sm bg-surface object-contain shadow-e2 lg:max-h-full"
                />
              )}
              <span className="pointer-events-none absolute bottom-5 inline-flex items-center gap-2 rounded-md bg-navy/85 px-3 py-1.5 text-sm font-medium text-white shadow-e2 transition-colors group-hover:bg-navy group-focus-visible:bg-navy motion-reduce:transition-none">
                <Maximize2 className="size-4" aria-hidden /> Open viewer
              </span>
            </Link>
          )}
        </div>

        <aside className="w-full shrink-0 space-y-6 border-line bg-surface p-6 lg:w-80 lg:overflow-y-auto lg:border-l" aria-label="Details">
          <div className="flex flex-col gap-2">
            {doc.current ? (
              <Link
                to={viewerPath}
                state={VIEWER_STATE}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink hover:bg-sunken">
                <Maximize2 className="size-4" /> Open viewer
              </Link>
            ) : null}
            <a
              href={downloadUrl(doc.id)}
              className={`inline-flex h-10 items-center justify-center gap-2 rounded-md bg-blue px-4 text-sm font-medium text-white hover:bg-blue-pressed ${doc.current ? '' : 'pointer-events-none opacity-40'}`}>
              <Download className="size-4" /> Download
            </a>
            {isPdf ? (
              <Link
                to={`/tools?doc=${doc.id}`}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink hover:bg-sunken">
                <Wrench className="size-4" aria-hidden /> Open in PDF tools
              </Link>
            ) : null}
            <Button variant="secondary" icon={<Trash2 className="size-4" />} onClick={() => setConfirm(true)}>
              Delete
            </Button>
          </div>

          <dl className="space-y-3 text-sm">
            {[
              ['Type', typeLabel(doc.current?.mimeType)],
              ['Pages', pages(doc.pageCount) ?? '—'],
              ['Size', doc.current ? formatBytes(doc.current.byteSize) : '—'],
              ['Added', formatDate(doc.createdAt)],
              ['Updated', formatDate(doc.updatedAt)],
            ].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4">
                <dt className="text-ink-2">{k}</dt>
                <dd className="text-right font-medium tabular">{v}</dd>
              </div>
            ))}
            {doc.current ? (
              <div className="flex justify-between gap-4">
                <dt className="text-ink-2">SHA-256</dt>
                <dd>
                  <button
                    className="font-mono text-xs text-blue-text hover:underline"
                    title="Copy full checksum"
                    onClick={() => navigator.clipboard?.writeText(doc.current!.sha256).then(() => toast({ message: 'Checksum copied' }))}>
                    {doc.current.sha256.slice(0, 12)}…
                  </button>
                </dd>
              </div>
            ) : null}
          </dl>

          {versions.length > 1 ? (
            <div>
              <h2 className="mb-2 text-xs font-semibold tracking-wider text-ink-2 uppercase">Versions</h2>
              <ul className="space-y-2 text-sm">
                {versions.map(v => (
                  <li key={v.id} className="flex justify-between">
                    <span>
                      Version {v.versionNo}
                      {v.id === doc.current?.id ? <span className="ml-2 rounded bg-blue-soft px-1.5 py-0.5 text-xs text-blue-text">current</span> : null}
                    </span>
                    <span className="text-ink-2 tabular">{v.status === 'committed' ? formatDate(v.committedAt) : v.status}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </aside>
      </div>

      <Dialog open={confirm} title="Delete this document?" confirmLabel="Delete" destructive busy={deleting} onConfirm={remove} onClose={() => setConfirm(false)}>
        It will be removed from all your devices. You can restore it from Recently deleted.
      </Dialog>
    </div>
  );
}
