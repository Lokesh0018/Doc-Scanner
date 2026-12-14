import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, FileText, GripVertical, Layers, Merge, Minimize2, RotateCcw, RotateCw, Scissors, Trash2, Upload } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Api, errorText } from '../api/client';
import { PageHeader } from '../components/layout';
import { ImageNotice, JobProgress, ResultList, SourceButtons, isPdfDoc, type ToolResult } from '../components/tools';
import { Banner, Button, Dialog, IconButton, Spinner } from '../components/ui';
import { formatBytes, pages as pagesLabel } from '../lib/format';
import { Cancelled, docSource, openPdf, renderPlan, renderThumb, yieldToBrowser, type PagePlan, type PdfSource } from '../lib/pdfraster';
import {
  COMPRESS_LEVELS,
  EDIT_OPTIONS,
  allPages,
  compressedTitle,
  compressionWorthwhile,
  editedTitle,
  estimatePdfBytes,
  extractTitle,
  formatPageRanges,
  initialEditPages,
  isUnchanged,
  mergeTitle,
  moveItem,
  parsePageRanges,
  pdfFileName,
  removePage,
  rotatePage,
  sizeChange,
  splitTitle,
  togglePage,
  type CompressLevel,
  type EditablePage,
  type RenderOptions,
} from '../lib/pdftools';
import { buildPdf } from '../lib/pdfwrite';
import { useToast, useUploads } from '../state/app';

type Tool = 'merge' | 'extract' | 'edit' | 'compress';
const TOOLS: { id: Tool; label: string; Icon: typeof Merge; blurb: string }[] = [
  { id: 'merge', label: 'Merge', Icon: Merge, blurb: 'Combine two or more PDFs into one.' },
  { id: 'extract', label: 'Extract / split', Icon: Scissors, blurb: 'Take some pages out as a new PDF, or one PDF per page.' },
  { id: 'edit', label: 'Edit pages', Icon: Layers, blurb: 'Rotate, delete and reorder pages.' },
  { id: 'compress', label: 'Compress', Icon: Minimize2, blurb: 'Make a PDF smaller for email and sharing.' },
];
const isTool = (s: string | null): s is Tool => !!s && TOOLS.some(t => t.id === s);

export function PdfToolsPage() {
  const [params, setParams] = useSearchParams();
  const docId = params.get('doc');
  const tool: Tool = isTool(params.get('tool')) ? (params.get('tool') as Tool) : docId ? 'edit' : 'merge';
  const [initial, setInitial] = useState<PdfSource | null>(null);
  const [initialError, setInitialError] = useState<string | null>(null);

  useEffect(() => {
    if (!docId) return;
    let stale = false;
    Api.document(docId)
      .then(r => {
        if (stale) return;
        if (isPdfDoc(r.document)) setInitial(docSource(r.document));
        else setInitialError('That document isn’t a PDF, so it can’t be used with the PDF tools.');
      })
      .catch(e => !stale && setInitialError(errorText(e)));
    return () => {
      stale = true;
    };
  }, [docId]);

  const select = (id: Tool) => {
    const next = new URLSearchParams(params);
    next.set('tool', id);
    setParams(next, { replace: true });
  };

  // Tab keyboard support: arrows move between tools.
  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const t = TOOLS[(i + d + TOOLS.length) % TOOLS.length]!;
    select(t.id);
    document.getElementById(`tool-tab-${t.id}`)?.focus();
  };

  const active = TOOLS.find(t => t.id === tool)!;
  return (
    <>
      <PageHeader title="PDF tools" subtitle="Merge, split, rearrange or compress PDFs in your browser. Nothing leaves this computer until you save." />
      <div className="space-y-5 px-4 py-5 sm:px-6 lg:px-8">
        <div role="tablist" aria-label="PDF tool" className="grid grid-cols-2 gap-1 rounded-lg bg-sunken p-1 sm:inline-grid sm:grid-cols-4">
          {TOOLS.map((t, i) => (
            <button
              key={t.id}
              id={`tool-tab-${t.id}`}
              role="tab"
              type="button"
              aria-selected={t.id === tool}
              aria-controls="tool-panel"
              tabIndex={t.id === tool ? 0 : -1}
              onKeyDown={e => onTabKey(e, i)}
              onClick={() => select(t.id)}
              className={`inline-flex h-9 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium transition-colors ${
                t.id === tool ? 'bg-surface text-ink shadow-e1' : 'text-ink-2 hover:text-ink'
              }`}>
              <t.Icon className="size-4" aria-hidden /> {t.label}
            </button>
          ))}
        </div>
        <div id="tool-panel" role="tabpanel" aria-labelledby={`tool-tab-${tool}`} className="space-y-5">
          <p className="text-sm text-ink-2">{active.blurb}</p>
          <ImageNotice />
          {initialError ? <Banner tone="warning">{initialError}</Banner> : null}
          {docId && !initial && !initialError ? <Spinner label="Opening document" /> : null}
          {tool === 'merge' ? <MergeTool key={`m${initial?.key}`} initial={initial} /> : null}
          {tool === 'extract' ? <ExtractTool key={`x${initial?.key}`} initial={initial} /> : null}
          {tool === 'edit' ? <EditTool key={`e${initial?.key}`} initial={initial} /> : null}
          {tool === 'compress' ? <CompressTool key={`c${initial?.key}`} initial={initial} /> : null}
        </div>
      </div>
    </>
  );
}

// ---------- shared hooks ----------

/** Runs a cancellable page job with progress; never throws (errors land in `error`). */
function useJob() {
  const [progress, setProgress] = useState<{ label: string; done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  const run = useCallback(async <T,>(label: string, fn: (progress: (done: number, total: number) => void, signal: AbortSignal) => Promise<T>): Promise<T | null> => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setError(null);
    setProgress({ label, done: 0, total: 0 });
    try {
      return await fn((done, total) => !c.signal.aborted && setProgress({ label, done, total }), c.signal);
    } catch (e) {
      if (!(e instanceof Cancelled) && !c.signal.aborted) {
        setError(e instanceof Error && e.message && !/^HTTP|fetch/i.test(e.message) ? e.message : errorText(e, 'The PDF couldn’t be processed. It may be damaged or password-protected.'));
      }
      return null;
    } finally {
      if (ctrl.current === c) {
        ctrl.current = null;
        setProgress(null);
      }
    }
  }, []);
  const cancel = () => ctrl.current?.abort();
  const view = progress ? <JobProgress {...progress} onCancel={cancel} /> : error ? <Banner tone="danger">{error}</Banner> : null;
  return { run, busy: !!progress, view };
}

/** Renders a plan to a single PDF. */
async function planToPdf(plan: PagePlan[], o: RenderOptions, progress: (d: number, t: number) => void, signal: AbortSignal) {
  const rendered = await renderPlan(plan, o, progress, signal);
  await yieldToBrowser();
  return { blob: buildPdf(rendered), pageCount: rendered.length };
}

type Thumb = { url: string; w: number; h: number };

/** Opens a source, reports its page count, and (optionally) renders small thumbnails one at a time. */
function usePdfPages(source: PdfSource | null, withThumbs: boolean) {
  const [count, setCount] = useState<number | null>(null);
  const [thumbs, setThumbs] = useState<(Thumb | undefined)[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setCount(null);
    setThumbs([]);
    setError(null);
    if (!source) return;
    let stale = false;
    const urls: string[] = [];
    (async () => {
      const open = await openPdf(source);
      try {
        if (stale) return;
        const n = open.pdf.numPages;
        setCount(n);
        if (!withThumbs) return;
        for (let i = 0; i < n && !stale; i++) {
          const t = await renderThumb(open.pdf, i).catch(() => undefined);
          if (stale) {
            if (t) URL.revokeObjectURL(t.url);
            break;
          }
          if (t) urls.push(t.url);
          setThumbs(list => {
            const next = [...list];
            next[i] = t;
            return next;
          });
          await yieldToBrowser();
        }
      } finally {
        await open.close();
      }
    })().catch(() => !stale && setError('This PDF couldn’t be opened. It may be damaged or password-protected.'));
    return () => {
      stale = true;
      urls.forEach(u => URL.revokeObjectURL(u));
    };
  }, [source, withThumbs]);
  return { count, thumbs, error };
}

function SourceHeader({ source, count, onChange }: { source: PdfSource; count: number | null; onChange: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface px-4 py-3">
      <FileText className="size-5 shrink-0 text-ink-2" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{source.title}</div>
        <div className="text-xs text-ink-2 tabular">
          {[count != null ? pagesLabel(count) : 'Counting pages…', formatBytes(source.byteSize), source.kind === 'doc' ? 'Your documents' : 'From this computer'].filter(Boolean).join(' · ')}
        </div>
      </div>
      <Button size="sm" variant="secondary" onClick={onChange}>
        Choose another
      </Button>
    </div>
  );
}

function PageThumb({ thumb, n, rotation = 0, className = '' }: { thumb?: Thumb; n: number; rotation?: number; className?: string }) {
  return (
    <div className={`flex aspect-square items-center justify-center overflow-hidden rounded-md border border-line bg-sunken ${className}`}>
      {thumb ? (
        <img
          src={thumb.url}
          alt={`Page ${n}`}
          draggable={false}
          className="max-h-full max-w-full bg-surface object-contain shadow-e1 transition-transform duration-150 motion-reduce:transition-none"
          style={{ transform: rotation ? `rotate(${rotation}deg)` : undefined }}
        />
      ) : (
        <span className="text-xs text-ink-2">Page {n}</span>
      )}
    </div>
  );
}

const keyOf = (() => {
  let n = 0;
  return () => `r${Date.now()}-${++n}`;
})();

// ---------- Merge ----------

function MergeTool({ initial }: { initial: PdfSource | null }) {
  const [list, setList] = useState<(PdfSource & { count?: number | null; failed?: boolean })[]>(initial ? [initial] : []);
  const [name, setName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [results, setResults] = useState<ToolResult[]>([]);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const job = useJob();

  // Page counts (needed for the plan and shown in the list).
  useEffect(() => {
    // One at a time: each resolved count re-runs this effect for the next PDF.
    const s = list.find(x => x.count === undefined);
    if (!s) return;
    let stale = false;
    (async () => {
      let count: number | null = null;
      let failed = false;
      try {
        const o = await openPdf(s);
        count = o.pdf.numPages;
        await o.close();
      } catch {
        failed = true;
      }
      if (!stale) setList(l => l.map(x => (x.key === s.key ? { ...x, count, failed } : x)));
    })();
    return () => {
      stale = true;
    };
  }, [list]);

  useEffect(() => {
    if (!nameTouched) setName(mergeTitle(list.map(s => s.title)));
  }, [list, nameTouched]);

  const ready = list.length >= 2 && list.every(s => typeof s.count === 'number' && s.count > 0);
  const totalPages = list.reduce((n, s) => n + (s.count ?? 0), 0);

  const merge = async () => {
    const plan: PagePlan[] = list.map(s => ({ source: s, pages: allPages(s.count ?? 0).map(index => ({ index, rotation: 0 as const })) }));
    const r = await job.run('Merging', (p, sig) => planToPdf(plan, EDIT_OPTIONS, p, sig));
    if (r) setResults([{ key: keyOf(), title: name.trim() || 'Merged PDF', blob: r.blob, pageCount: r.pageCount }]);
  };

  const move = (from: number, to: number) => setList(l => moveItem(l, from, to));

  return (
    <div className="space-y-4">
      {list.length ? (
        <ol className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface" aria-label="PDFs to merge, in order">
          {list.map((s, i) => (
            <li
              key={s.key}
              draggable
              onDragStart={e => {
                setDragFrom(i);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(i));
              }}
              onDragOver={e => dragFrom !== null && e.preventDefault()}
              onDrop={e => {
                e.preventDefault();
                if (dragFrom !== null) move(dragFrom, i);
                setDragFrom(null);
              }}
              onDragEnd={() => setDragFrom(null)}
              className={`flex items-center gap-2 px-2 py-2 sm:px-3 ${dragFrom === i ? 'opacity-50' : ''}`}>
              <GripVertical className="size-4 shrink-0 cursor-grab text-ink-2" aria-hidden />
              <span className="w-6 shrink-0 text-center text-sm text-ink-2 tabular">{i + 1}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{s.title}</div>
                <div className={`text-xs tabular ${s.failed ? 'text-danger' : 'text-ink-2'}`}>
                  {s.failed ? 'Couldn’t open this PDF — remove it to continue' : s.count == null ? 'Counting pages…' : `${pagesLabel(s.count)} · ${formatBytes(s.byteSize)}`}
                </div>
              </div>
              <IconButton label={`Move “${s.title}” up`} disabled={i === 0} onClick={() => move(i, i - 1)}>
                <ArrowUp className="size-4" />
              </IconButton>
              <IconButton label={`Move “${s.title}” down`} disabled={i === list.length - 1} onClick={() => move(i, i + 1)}>
                <ArrowDown className="size-4" />
              </IconButton>
              <IconButton label={`Remove “${s.title}” from the merge`} onClick={() => setList(l => l.filter(x => x.key !== s.key))}>
                <Trash2 className="size-4" />
              </IconButton>
            </li>
          ))}
        </ol>
      ) : null}
      <SourceButtons multiple label={list.length ? 'Add more PDFs' : 'Choose the PDFs to merge'} onPick={s => setList(l => [...l, ...s])} />
      {list.length ? (
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-[200px] flex-1">
            <span className="mb-1 block text-sm font-medium">Name of the merged PDF</span>
            <input
              value={name}
              maxLength={120}
              onChange={e => {
                setName(e.target.value);
                setNameTouched(true);
              }}
              className="h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm outline-none focus:border-blue focus:ring-2 focus:ring-blue/20"
            />
          </label>
          <Button icon={<Merge className="size-4" aria-hidden />} disabled={!ready || job.busy || !name.trim()} onClick={merge}>
            Merge {list.length >= 2 ? `${list.length} PDFs · ${pagesLabel(totalPages) ?? ''}` : ''}
          </Button>
        </div>
      ) : null}
      {list.length === 1 ? <p className="text-sm text-ink-2">Add at least one more PDF to merge.</p> : null}
      {job.view}
      {results.length ? <ResultList results={results} onChange={setResults} onClear={() => setResults([])} /> : null}
    </div>
  );
}

// ---------- Extract / split ----------

function ExtractTool({ initial }: { initial: PdfSource | null }) {
  const [source, setSource] = useState<PdfSource | null>(initial);
  const { count, thumbs, error } = usePdfPages(source, true);
  const [selected, setSelected] = useState<number[]>([]);
  const [rangeText, setRangeText] = useState('');
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [mode, setMode] = useState<'one' | 'each'>('one');
  const [results, setResults] = useState<ToolResult[]>([]);
  const job = useJob();

  useEffect(() => {
    setSelected([]);
    setRangeText('');
    setResults([]);
  }, [source]);

  const setSel = (s: number[]) => {
    setSelected(s);
    setRangeText(formatPageRanges(s));
    setRangeError(null);
  };

  const applyRange = (text: string) => {
    setRangeText(text);
    if (!count) return;
    if (!text.trim()) {
      setSelected([]);
      setRangeError(null);
      return;
    }
    const r = parsePageRanges(text, count);
    if (r.ok) {
      setSelected(r.pages);
      setRangeError(null);
    } else setRangeError(r.reason);
  };

  if (!source) return <SourceButtons onPick={s => setSource(s[0] ?? null)} />;

  const run = async () => {
    if (!selected.length) return;
    const title = source.title;
    if (mode === 'one') {
      const r = await job.run('Extracting pages', (p, sig) => planToPdf([{ source, pages: selected.map(index => ({ index, rotation: 0 })) }], EDIT_OPTIONS, p, sig));
      if (r) setResults([{ key: keyOf(), title: extractTitle(title, selected), blob: r.blob, pageCount: r.pageCount }]);
    } else {
      const out = await job.run('Splitting', async (p, sig) => {
        const rendered = await renderPlan([{ source, pages: selected.map(index => ({ index, rotation: 0 })) }], EDIT_OPTIONS, p, sig);
        return rendered.map((page, i) => ({ key: keyOf(), title: splitTitle(title, selected[i]!), blob: buildPdf([page]), pageCount: 1 }));
      });
      if (out) setResults(out);
    }
  };

  return (
    <div className="space-y-4">
      <SourceHeader source={source} count={count} onChange={() => setSource(null)} />
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {count ? (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <label className="min-w-[180px] flex-1">
              <span className="mb-1 block text-sm font-medium">Pages</span>
              <input
                value={rangeText}
                onChange={e => applyRange(e.target.value)}
                placeholder="For example 1-3, 5"
                aria-invalid={!!rangeError}
                aria-describedby="range-help"
                className={`h-9 w-full rounded-md border bg-surface px-3 text-sm outline-none focus:ring-2 ${rangeError ? 'border-danger focus:ring-danger/20' : 'border-line-strong focus:border-blue focus:ring-blue/20'}`}
              />
            </label>
            <Button variant="secondary" size="md" onClick={() => setSel(allPages(count))}>
              Select all
            </Button>
            <Button variant="ghost" size="md" disabled={!selected.length} onClick={() => setSel([])}>
              Clear
            </Button>
          </div>
          <p id="range-help" className={`text-xs ${rangeError ? 'text-danger' : 'text-ink-2'}`}>
            {rangeError ?? `${selected.length} of ${count} ${count === 1 ? 'page' : 'pages'} selected. Click pages or type ranges.`}
          </p>
          <ul className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6 xl:grid-cols-8" aria-label="Pages">
            {allPages(count).map(i => {
              const on = selected.includes(i);
              return (
                <li key={i}>
                  <label className={`block cursor-pointer rounded-lg p-1.5 ring-2 transition-colors ${on ? 'bg-blue-soft ring-blue' : 'ring-transparent hover:bg-sunken'}`}>
                    <PageThumb thumb={thumbs[i]} n={i + 1} />
                    <span className="mt-1 flex items-center justify-center gap-1.5 text-xs font-medium tabular">
                      <input type="checkbox" checked={on} onChange={() => setSel(togglePage(selected, i))} className="size-3.5 accent-[var(--color-blue)]" aria-label={`Page ${i + 1}`} />
                      {i + 1}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <fieldset className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <legend className="sr-only">Output</legend>
            {(
              [
                ['one', 'One PDF with the selected pages'],
                ['each', 'One PDF per selected page'],
              ] as const
            ).map(([v, l]) => (
              <label key={v} className="flex items-center gap-2 text-sm">
                <input type="radio" name="extract-mode" checked={mode === v} onChange={() => setMode(v)} className="accent-[var(--color-blue)]" /> {l}
              </label>
            ))}
            <Button className="ml-auto" icon={<Scissors className="size-4" aria-hidden />} disabled={!selected.length || job.busy || !!rangeError} onClick={run}>
              {mode === 'one' ? 'Extract' : `Split into ${selected.length || ''} PDFs`}
            </Button>
          </fieldset>
        </>
      ) : !error ? (
        <Spinner label="Reading pages" />
      ) : null}
      {job.view}
      {results.length ? <ResultList results={results} onChange={setResults} onClear={() => setResults([])} /> : null}
    </div>
  );
}

// ---------- Edit pages ----------

function EditTool({ initial }: { initial: PdfSource | null }) {
  const [source, setSource] = useState<PdfSource | null>(initial);
  const { count, thumbs, error } = usePdfPages(source, true);
  const [pages, setPages] = useState<EditablePage[]>([]);
  const [results, setResults] = useState<ToolResult[]>([]);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [versionOf, setVersionOf] = useState<ToolResult | null>(null);
  const [savingVersion, setSavingVersion] = useState(false);
  const [versionSaved, setVersionSaved] = useState<Set<string>>(new Set());
  const job = useJob();
  const { queue } = useUploads();
  const toast = useToast();

  useEffect(() => {
    setPages(count ? initialEditPages(count) : []);
    setResults([]);
  }, [count, source]);

  if (!source) return <SourceButtons onPick={s => setSource(s[0] ?? null)} />;
  const unchanged = count != null && isUnchanged(pages, count);

  const run = async () => {
    const r = await job.run('Applying page changes', (p, sig) => planToPdf([{ source, pages: pages.map(x => ({ index: x.index, rotation: x.rotation })) }], EDIT_OPTIONS, p, sig));
    if (r) setResults([{ key: keyOf(), title: editedTitle(source.title), blob: r.blob, pageCount: r.pageCount }]);
  };

  const saveVersion = async () => {
    if (!versionOf || source.kind !== 'doc') return;
    setSavingVersion(true);
    try {
      // Only replace the content we actually edited: if it changed on another device, keep both.
      const { document: fresh } = await Api.document(source.doc.id);
      if (fresh.deletedAt || fresh.current?.id !== source.doc.current?.id) {
        toast({ message: 'This document changed since you opened it. Save a copy instead.' });
        return;
      }
      await queue.addVersion(new File([versionOf.blob], pdfFileName(fresh.title), { type: 'application/pdf' }), fresh.id, fresh.revision);
      setVersionSaved(s => new Set(s).add(versionOf.key));
      toast({ message: `Saving a new version of “${fresh.title}”` });
    } catch (e) {
      toast({ message: errorText(e) });
    } finally {
      setSavingVersion(false);
      setVersionOf(null);
    }
  };

  const move = (from: number, to: number) => setPages(p => moveItem(p, from, to));

  return (
    <div className="space-y-4">
      <SourceHeader source={source} count={count} onChange={() => setSource(null)} />
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {count ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <p className="flex-1 text-sm text-ink-2">
              {pages.length} of {count} {count === 1 ? 'page' : 'pages'} · drag to reorder, or use the arrows.
            </p>
            <Button variant="ghost" disabled={unchanged} onClick={() => setConfirmReset(true)}>
              Reset
            </Button>
            <Button icon={<Layers className="size-4" aria-hidden />} disabled={unchanged || !pages.length || job.busy} onClick={run}>
              Apply changes
            </Button>
          </div>
          {!pages.length ? <Banner tone="warning">Every page is deleted. Reset to start again.</Banner> : null}
          <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6" aria-label="Pages in their new order">
            {pages.map((p, i) => (
              <li
                key={p.key}
                draggable
                onDragStart={e => {
                  setDragFrom(i);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', p.key);
                }}
                onDragOver={e => dragFrom !== null && e.preventDefault()}
                onDrop={e => {
                  e.preventDefault();
                  if (dragFrom !== null) move(dragFrom, i);
                  setDragFrom(null);
                }}
                onDragEnd={() => setDragFrom(null)}
                className={`rounded-lg border border-line bg-surface p-2 ${dragFrom === i ? 'opacity-50' : ''}`}>
                <div className="cursor-grab">
                  <PageThumb thumb={thumbs[p.index]} n={p.index + 1} rotation={p.rotation} />
                </div>
                <div className="mt-1 text-center text-xs text-ink-2 tabular">
                  {i + 1}
                  {p.index !== i ? ` (was ${p.index + 1})` : ''}
                  {p.rotation ? ` · ${p.rotation}°` : ''}
                </div>
                <div className="mt-1 flex flex-wrap justify-center">
                  <IconButton className="size-8" label={`Move page ${i + 1} earlier`} disabled={i === 0} onClick={() => move(i, i - 1)}>
                    <ArrowLeft className="size-4" />
                  </IconButton>
                  <IconButton className="size-8" label={`Rotate page ${i + 1} left`} onClick={() => setPages(ps => rotatePage(ps, p.key, -90))}>
                    <RotateCcw className="size-4" />
                  </IconButton>
                  <IconButton className="size-8" label={`Rotate page ${i + 1} right`} onClick={() => setPages(ps => rotatePage(ps, p.key, 90))}>
                    <RotateCw className="size-4" />
                  </IconButton>
                  <IconButton className="size-8 hover:text-danger" label={`Delete page ${i + 1}`} onClick={() => setPages(ps => removePage(ps, p.key))}>
                    <Trash2 className="size-4" />
                  </IconButton>
                  <IconButton className="size-8" label={`Move page ${i + 1} later`} disabled={i === pages.length - 1} onClick={() => move(i, i + 1)}>
                    <ArrowRight className="size-4" />
                  </IconButton>
                </div>
              </li>
            ))}
          </ol>
        </>
      ) : !error ? (
        <Spinner label="Reading pages" />
      ) : null}
      {job.view}
      {results.length ? (
        <ResultList
          results={results}
          onChange={setResults}
          onClear={() => setResults([])}
          extra={r =>
            source.kind === 'doc' ? (
              versionSaved.has(r.key) ? (
                <span className="inline-flex h-8 items-center px-2 text-[13px] font-medium text-success">New version queued</span>
              ) : (
                <Button size="sm" variant="secondary" icon={<Upload className="size-4" aria-hidden />} onClick={() => setVersionOf(r)}>
                  Save as new version
                </Button>
              )
            ) : null
          }
        />
      ) : null}
      <Dialog
        open={confirmReset}
        title="Undo all page changes?"
        confirmLabel="Reset"
        destructive
        onConfirm={() => {
          if (count) setPages(initialEditPages(count));
          setConfirmReset(false);
        }}
        onClose={() => setConfirmReset(false)}>
        Rotations, deletions and the new order will be lost.
      </Dialog>
      <Dialog
        open={!!versionOf}
        title="Replace the document’s content?"
        confirmLabel="Save as new version"
        busy={savingVersion}
        onConfirm={saveVersion}
        onClose={() => setVersionOf(null)}>
        “{source.title}” will show the edited pages on all your devices. The current content stays in its version history. Pages become images, so text won’t be selectable.
      </Dialog>
    </div>
  );
}

// ---------- Compress ----------

function CompressTool({ initial }: { initial: PdfSource | null }) {
  const [source, setSource] = useState<PdfSource | null>(initial);
  const { count, error } = usePdfPages(source, false);
  const [level, setLevel] = useState<CompressLevel>('balanced');
  const [results, setResults] = useState<ToolResult[]>([]);
  const job = useJob();

  useEffect(() => setResults([]), [source, level]);

  if (!source) return <SourceButtons onPick={s => setSource(s[0] ?? null)} />;
  const o = COMPRESS_LEVELS[level];
  const estimate = count ? estimatePdfBytes(count, o) : null;
  const result = results[0];

  const run = async () => {
    if (!count) return;
    const r = await job.run('Compressing', (p, sig) => planToPdf([{ source, pages: allPages(count).map(index => ({ index, rotation: 0 as const })) }], o, p, sig));
    if (r) setResults([{ key: keyOf(), title: compressedTitle(source.title), blob: r.blob, pageCount: r.pageCount }]);
  };

  return (
    <div className="space-y-4">
      <SourceHeader source={source} count={count} onChange={() => setSource(null)} />
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {count ? (
        <>
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-medium">Level</legend>
            {(Object.keys(COMPRESS_LEVELS) as CompressLevel[]).map(k => (
              <label key={k} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${level === k ? 'border-blue bg-blue-soft' : 'border-line bg-surface hover:bg-sunken'}`}>
                <input type="radio" name="compress-level" checked={level === k} onChange={() => setLevel(k)} className="mt-1 accent-[var(--color-blue)]" />
                <span>
                  <span className="block text-sm font-medium">{COMPRESS_LEVELS[k].label}</span>
                  <span className="block text-xs text-ink-2">{COMPRESS_LEVELS[k].hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <p className="flex-1 text-sm text-ink-2 tabular">
              Original {formatBytes(source.byteSize)}
              {estimate ? ` · estimated about ${formatBytes(estimate)}` : ''}
            </p>
            <Button icon={<Minimize2 className="size-4" aria-hidden />} disabled={job.busy} onClick={run}>
              Compress
            </Button>
          </div>
        </>
      ) : !error ? (
        <Spinner label="Reading pages" />
      ) : null}
      {job.view}
      {result ? (
        <>
          <dl className="grid grid-cols-2 gap-3 rounded-lg border border-line bg-surface p-4 text-sm sm:max-w-md">
            <div>
              <dt className="text-ink-2">Original</dt>
              <dd className="text-lg font-semibold tabular">{formatBytes(source.byteSize)}</dd>
            </div>
            <div>
              <dt className="text-ink-2">Compressed</dt>
              <dd className="text-lg font-semibold tabular">
                {formatBytes(result.blob.size)} <span className="text-sm font-normal text-ink-2">({sizeChange(source.byteSize, result.blob.size)})</span>
              </dd>
            </div>
          </dl>
          {!compressionWorthwhile(source.byteSize, result.blob.size) ? (
            <Banner tone="warning">This PDF is already compact — the result isn’t meaningfully smaller. Try “Smaller”, or keep the original.</Banner>
          ) : null}
          <ResultList results={results} onChange={setResults} onClear={() => setResults([])} />
        </>
      ) : null}
    </div>
  );
}

