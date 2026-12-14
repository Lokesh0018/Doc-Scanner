import { CheckCircle2, Download, FileText, HardDrive, Laptop, Save, Search, Star, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Api, errorText } from '../api/client';
import type { Doc } from '../api/types';
import { formatBytes, pages } from '../lib/format';
import { docSource, fileSource, type PdfSource } from '../lib/pdfraster';
import { IMAGE_PAGES_NOTICE, pdfFileName } from '../lib/pdftools';
import { useToast, useUploads } from '../state/app';
import { Banner, Button, Dialog, IconButton, ProgressBar, Spinner } from './ui';
import { Thumb } from './docs';

export const isPdfDoc = (d: Doc) => !d.deletedAt && d.current?.mimeType === 'application/pdf';
const isPdfFile = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);

/** Triggers a browser download of `blob` as `name`. */
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Queues a generated PDF in the resumable upload queue, so it syncs to the phone like any upload. */
export function useSaveToDocuments() {
  const { queue } = useUploads();
  const toast = useToast();
  return (blob: Blob, title: string) => {
    void queue.add([new File([blob], pdfFileName(title), { type: 'application/pdf' })]);
    toast({ message: `Saving “${pdfFileName(title).replace(/\.pdf$/, '')}” to your documents` });
  };
}

export function ImageNotice() {
  return <Banner tone="info">{IMAGE_PAGES_NOTICE}</Banner>;
}

export function JobProgress({ label, done, total, onCancel }: { label: string; done: number; total: number; onCancel: () => void }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-4" aria-live="polite">
      <div className="mb-2 flex items-center gap-3 text-sm">
        <span className="min-w-0 flex-1 truncate font-medium">{label}</span>
        <span className="text-ink-2 tabular">
          {total ? `Page ${Math.min(done, total)} of ${total}` : 'Starting…'}
        </span>
        <Button size="sm" variant="secondary" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <ProgressBar value={total ? done / total : 0} label={label} />
    </div>
  );
}

/** "From your documents" + "From this computer". Files are checked to be PDFs. */
export function SourceButtons({ multiple, onPick, excludeIds, label = 'Choose a PDF' }: { multiple?: boolean; onPick: (s: PdfSource[]) => void; excludeIds?: string[]; label?: string }) {
  const [picker, setPicker] = useState(false);
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const fromFiles = (files: File[]) => {
    const ok = files.filter(isPdfFile);
    if (ok.length < files.length) toast({ message: 'Only PDF files can be used here.' });
    if (ok.length) onPick((multiple ? ok : ok.slice(0, 1)).map(fileSource));
  };
  return (
    <div
      data-local-drop
      onDragOver={e => e.preventDefault()}
      onDrop={e => {
        // preventDefault tells the app-wide drop handler not to upload these files.
        e.preventDefault();
        if (e.dataTransfer.files.length) fromFiles([...e.dataTransfer.files]);
      }}
      className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-line-strong bg-sunken px-4 py-6 text-center">
      <div className="text-[15px] font-semibold">{label}</div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button icon={<HardDrive className="size-4" aria-hidden />} onClick={() => setPicker(true)}>
          From your documents
        </Button>
        <Button variant="secondary" icon={<Laptop className="size-4" aria-hidden />} onClick={() => input.current?.click()}>
          From this computer
        </Button>
      </div>
      <div className="text-xs text-ink-2">or drop {multiple ? 'PDF files' : 'a PDF file'} here</div>
      <input
        ref={input}
        type="file"
        accept=".pdf,application/pdf"
        multiple={multiple}
        hidden
        onChange={e => {
          if (e.target.files?.length) fromFiles([...e.target.files]);
          e.target.value = '';
        }}
      />
      <DocPickerDialog open={picker} multiple={multiple} excludeIds={excludeIds} onClose={() => setPicker(false)} onPick={docs => onPick(docs.map(docSource))} />
    </div>
  );
}

/** Lists your PDF documents (favourites first) with title search. */
export function DocPickerDialog({
  open,
  multiple,
  excludeIds = [],
  onClose,
  onPick,
}: {
  open: boolean;
  multiple?: boolean;
  excludeIds?: string[];
  onClose: () => void;
  onPick: (docs: Doc[]) => void;
}) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [items, setItems] = useState<Doc[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Doc[]>([]);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!open) return;
    setSelected([]);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    setState('loading');
    Promise.all([
      Api.documents({ kind: 'pdf', favorite: true, q: debounced || undefined, limit: 50 }),
      Api.documents({ kind: 'pdf', q: debounced || undefined, limit: 50 }),
    ])
      .then(([fav, all]) => {
        if (stale) return;
        const seen = new Set(fav.items.map(d => d.id));
        setItems([...fav.items, ...all.items.filter(d => !seen.has(d.id))].filter(isPdfDoc));
        setCursor(all.nextCursor);
        setState('ready');
      })
      .catch(e => {
        if (stale) return;
        setError(errorText(e));
        setState('error');
      });
    return () => {
      stale = true;
    };
  }, [open, debounced]);

  const more = async () => {
    if (!cursor) return;
    try {
      const r = await Api.documents({ kind: 'pdf', q: debounced || undefined, cursor, limit: 50 });
      setItems(list => {
        const seen = new Set(list.map(d => d.id));
        return [...list, ...r.items.filter(d => !seen.has(d.id) && isPdfDoc(d))];
      });
      setCursor(r.nextCursor);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const toggle = (d: Doc) =>
    setSelected(sel => (multiple ? (sel.some(s => s.id === d.id) ? sel.filter(s => s.id !== d.id) : [...sel, d]) : [d]));
  const visible = items.filter(d => !excludeIds.includes(d.id));

  return (
    <Dialog
      open={open}
      title={multiple ? 'Choose documents' : 'Choose a document'}
      confirmLabel={multiple && selected.length > 1 ? `Add ${selected.length} documents` : multiple ? 'Add' : 'Choose'}
      confirmDisabled={!selected.length}
      onConfirm={() => {
        onPick(selected);
        onClose();
      }}
      onClose={onClose}>
      <label className="relative mt-2 block">
        <span className="sr-only">Search document titles</span>
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-2" aria-hidden />
        <input
          data-dialog-focus
          value={q}
          onChange={e => setQ(e.target.value)}
          placeholder="Search PDFs"
          className="h-9 w-full rounded-md border border-line-strong bg-surface pr-3 pl-9 text-sm text-ink outline-none focus:border-blue focus:ring-2 focus:ring-blue/20"
        />
      </label>
      <div className="mt-3 max-h-[50vh] overflow-y-auto rounded-md border border-line">
        {state === 'loading' ? (
          <div className="p-4">
            <Spinner />
          </div>
        ) : state === 'error' ? (
          <div className="p-3">
            <Banner tone="danger">{error}</Banner>
          </div>
        ) : !visible.length ? (
          <p className="p-4 text-center text-sm text-ink-2">{debounced ? 'No PDFs match this search.' : 'You have no PDF documents yet.'}</p>
        ) : (
          <ul className="divide-y divide-line" role="list">
            {visible.map(d => {
              const on = selected.some(s => s.id === d.id);
              return (
                <li key={d.id}>
                  <label className={`flex cursor-pointer items-center gap-3 px-3 py-2 ${on ? 'bg-blue-soft' : 'hover:bg-sunken'}`}>
                    <input
                      type={multiple ? 'checkbox' : 'radio'}
                      name="pick-doc"
                      checked={on}
                      onChange={() => toggle(d)}
                      className="size-4 shrink-0 accent-[var(--color-blue)]"
                    />
                    <Thumb doc={d} className="h-10 w-8 shrink-0 rounded-sm border border-line" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1 truncate text-sm font-medium text-ink">
                        {d.favorite ? <Star className="size-3.5 shrink-0 fill-star text-star" aria-label="Favourite" /> : null}
                        <span className="truncate">{d.title}</span>
                      </span>
                      <span className="block text-xs text-ink-2 tabular">
                        {[pages(d.pageCount), d.current ? formatBytes(d.current.byteSize) : null].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {state === 'ready' && cursor ? (
          <div className="border-t border-line p-2 text-center">
            <Button size="sm" variant="ghost" onClick={more}>
              Show more
            </Button>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

export type ToolResult = { key: string; title: string; blob: Blob; pageCount: number };

/** Result list: rename, download, save to documents (once). `extra` renders per-result actions. */
export function ResultList({
  results,
  onChange,
  onClear,
  extra,
  heading = 'Result',
}: {
  results: ToolResult[];
  onChange: (r: ToolResult[]) => void;
  onClear: () => void;
  extra?: (r: ToolResult) => ReactNode;
  heading?: string;
}) {
  const save = useSaveToDocuments();
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const saveOne = (r: ToolResult) => {
    save(r.blob, r.title);
    setSaved(s => new Set(s).add(r.key));
  };
  const unsaved = results.filter(r => !saved.has(r.key));
  return (
    <section aria-label={heading} className="rounded-xl border border-line bg-surface">
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <h2 className="flex-1 text-sm font-semibold">
          {heading}
          {results.length > 1 ? ` · ${results.length} PDFs` : ''}
        </h2>
        {results.length > 1 && unsaved.length ? (
          <Button size="sm" icon={<Save className="size-4" aria-hidden />} onClick={() => unsaved.forEach(saveOne)}>
            Save all to documents
          </Button>
        ) : null}
        <IconButton label="Close result" onClick={onClear}>
          <X className="size-4" />
        </IconButton>
      </header>
      <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto">
        {results.map(r => (
          <li key={r.key} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <FileText className="size-5 shrink-0 text-ink-2" aria-hidden />
            <div className="min-w-[10rem] flex-1">
              <input
                aria-label="Name of the new PDF"
                value={r.title}
                maxLength={120}
                onChange={e => onChange(results.map(x => (x.key === r.key ? { ...x, title: e.target.value } : x)))}
                className="h-8 w-full rounded-md border border-transparent bg-transparent px-2 text-sm font-medium text-ink outline-none hover:border-line focus:border-blue focus:ring-2 focus:ring-blue/20"
              />
              <div className="px-2 text-xs text-ink-2 tabular">
                {pages(r.pageCount)} · {formatBytes(r.blob.size)}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" icon={<Download className="size-4" aria-hidden />} onClick={() => downloadBlob(r.blob, pdfFileName(r.title))}>
                Download
              </Button>
              {saved.has(r.key) ? (
                <span className="inline-flex h-8 items-center gap-1.5 px-2 text-[13px] font-medium text-success">
                  <CheckCircle2 className="size-4" aria-hidden /> Added to uploads
                </span>
              ) : (
                <Button size="sm" icon={<Save className="size-4" aria-hidden />} disabled={!r.title.trim()} onClick={() => saveOne(r)}>
                  Save to documents
                </Button>
              )}
              {extra?.(r)}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
