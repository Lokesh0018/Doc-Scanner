import { Download, FileText, Loader2, MoveHorizontal, PanelLeft, PanelLeftClose, RotateCw, Scan, X, ZoomIn, ZoomOut } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ButtonHTMLAttributes, type FormEvent, type ReactNode, type RefObject } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { Api, ApiError, downloadUrl, errorText } from '../api/client';
import type { Doc } from '../api/types';
import { loadPdfjs } from '../lib/pdfjs';
import {
  anchorAt,
  createLimiter,
  CSS_UNITS,
  currentPageIndex,
  formatZoom,
  layoutPages,
  loadErrorText,
  normalizeRotation,
  outputScale,
  PAGE_PAD,
  parsePageInput,
  referenceSize,
  resolveZoom,
  scrollFor,
  wheelZoom,
  zoomIn,
  zoomOut,
  type Anchor,
  type Limiter,
  type Size,
  type ZoomMode,
} from '../lib/viewer';

/**
 * Full-screen viewer at /documents/:id/view. A real route, so the browser Back button closes it.
 * The file is read straight from the same-origin, cookie-authenticated download URL (PDF.js
 * range-fetches it); no blob URLs are created, so nothing can be revoked under us.
 */

type Source =
  | { kind: 'pdf'; pdf: PDFDocumentProxy; sizes: Size[]; rotations: number[] }
  | { kind: 'image'; url: string; sizes: Size[]; rotations: number[] };

const THUMB_W = 112;

export function DocumentViewerPage() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const location = useLocation();
  const fromDoc = Boolean((location.state as { fromDoc?: boolean } | null)?.fromDoc);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);

  const close = useCallback(() => {
    // Opened from the document page: step back so history stays clean. Deep link: go to the page.
    if (fromDoc) nav(-1);
    else nav(`/documents/${id}`, { replace: true });
  }, [fromDoc, id, nav]);

  useEffect(() => {
    let cancelled = false;
    let task: PDFDocumentLoadingTask | null = null;
    setError(null);
    setSource(null);
    setProgress(null);
    (async () => {
      const r = await Api.document(id);
      if (cancelled) return;
      const d = r.document;
      setDoc(d);
      if (!d.current) {
        throw Object.assign(new Error('uploading'), { name: 'Uploading' });
      }
      const url = `${downloadUrl(d.id, true)}&v=${d.current.id}`;
      if (d.current.mimeType !== 'application/pdf') {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
        await img.decode();
        if (cancelled) return;
        setSource({ kind: 'image', url, sizes: [{ w: img.naturalWidth, h: img.naturalHeight }], rotations: [0] });
        return;
      }
      const pdfjs = await loadPdfjs();
      if (cancelled) return;
      // PDF.js fetches the URL itself (streamed, with Range requests when it needs a part early).
      task = pdfjs.getDocument({ url });
      task.onProgress = ({ loaded, total }: { loaded: number; total?: number }) => {
        if (!cancelled && total) setProgress(Math.min(1, loaded / total));
      };
      const pdf = await task.promise;
      if (cancelled) return;
      const first = await pdf.getPage(1);
      if (cancelled) return;
      const vp = first.getViewport({ scale: 1, rotation: 0 });
      const base = { w: vp.width * CSS_UNITS, h: vp.height * CSS_UNITS };
      let sizes: Size[] = Array.from({ length: pdf.numPages }, () => base);
      let rotations: number[] = Array.from({ length: pdf.numPages }, () => first.rotate);
      setSource({ kind: 'pdf', pdf, sizes, rotations });
      // Learn the real size of every page in small batches, yielding between them.
      for (let start = 2; start <= pdf.numPages; start += 24) {
        const end = Math.min(pdf.numPages, start + 23);
        const pages = await Promise.all(Array.from({ length: end - start + 1 }, (_, k) => pdf.getPage(start + k)));
        if (cancelled) return;
        let changed = false;
        const nextSizes = sizes.slice();
        const nextRot = rotations.slice();
        for (const p of pages) {
          const v = p.getViewport({ scale: 1, rotation: 0 });
          const s = { w: v.width * CSS_UNITS, h: v.height * CSS_UNITS };
          const i = p.pageNumber - 1;
          if (Math.abs(s.w - nextSizes[i]!.w) > 0.5 || Math.abs(s.h - nextSizes[i]!.h) > 0.5 || p.rotate !== nextRot[i]) {
            nextSizes[i] = s;
            nextRot[i] = p.rotate;
            changed = true;
          }
        }
        if (changed) {
          sizes = nextSizes;
          rotations = nextRot;
          setSource({ kind: 'pdf', pdf, sizes, rotations });
        }
        await new Promise(res => setTimeout(res, 0));
      }
    })().catch(e => {
      if (cancelled) return;
      if (e instanceof ApiError) setError(errorText(e));
      else if ((e as { name?: string })?.name === 'Uploading') setError('This document is still uploading from another device.');
      else setError(loadErrorText(e));
    });
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [id, attempt]);

  return (
    <Viewer
      key={id}
      doc={doc}
      source={source}
      error={error}
      progress={progress}
      onRetry={() => setAttempt(a => a + 1)}
      onClose={close}
    />
  );
}

function Viewer({
  doc,
  source,
  error,
  progress,
  onRetry,
  onClose,
}: {
  doc: Doc | null;
  source: Source | null;
  error: string | null;
  progress: number | null;
  onRetry: () => void;
  onClose: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const [container, setContainer] = useState<Size>({ w: 0, h: 0 });
  const [mode, setMode] = useState<ZoomMode>('auto');
  const [custom, setCustom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [current, setCurrent] = useState(0);
  const [sidebar, setSidebar] = useState<boolean | null>(null);
  const isPdf = source?.kind === 'pdf';
  const pageCount = source?.sizes.length ?? 0;

  // Sidebar: open by default only on wide screens, and only for PDFs.
  const sidebarOpen = isPdf && (sidebar ?? (typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches));

  // Images default to "fit page"; PDFs to "auto" (fit width, capped).
  useEffect(() => {
    if (source?.kind === 'image') setMode(m => (m === 'auto' ? 'fit-page' : m));
  }, [source?.kind]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setContainer({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const sizes = source?.sizes;
  const ref = useMemo(() => referenceSize(sizes ?? [], rotation), [sizes, rotation]);
  const zoom = resolveZoom(mode, custom, ref, container);
  const layout = useMemo(() => layoutPages(sizes ?? [], zoom, rotation, container.w), [sizes, zoom, rotation, container.w]);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const layoutRef = useRef(layout);

  // Keep the reader's place across zoom, rotation, resize and late page-size updates.
  const anchor = useRef<Anchor | null>(null);
  const captureAnchor = (vx?: number, vy?: number) => {
    const el = scroller.current;
    const l = layoutRef.current;
    if (!el || !l.boxes.length) return;
    if (el.scrollTop <= 1 && vy === undefined) {
      anchor.current = { index: 0, frac: 0, fracX: l.width ? (el.scrollLeft + el.clientWidth / 2) / l.width : 0.5, viewportX: el.clientWidth / 2, viewportY: 0 };
      return;
    }
    anchor.current = anchorAt(l, el.scrollTop, el.scrollLeft, vx ?? el.clientWidth / 2, vy ?? el.clientHeight / 2);
  };
  useLayoutEffect(() => {
    const prev = layoutRef.current;
    layoutRef.current = layout;
    const el = scroller.current;
    if (!el || prev === layout || !anchor.current || !layout.boxes.length) return;
    if (prev.width === layout.width && prev.height === layout.height) return;
    const { top, left } = scrollFor(layout, anchor.current);
    el.scrollTop = top;
    el.scrollLeft = left;
  }, [layout]);

  const onScroll = useRef<number | null>(null);
  const handleScroll = () => {
    if (onScroll.current !== null) return;
    onScroll.current = requestAnimationFrame(() => {
      onScroll.current = null;
      const el = scroller.current;
      if (!el) return;
      captureAnchor();
      setCurrent(currentPageIndex(layoutRef.current, el.scrollTop, el.clientHeight));
    });
  };
  useEffect(() => () => {
    if (onScroll.current !== null) cancelAnimationFrame(onScroll.current);
  }, []);

  const setZoom = useCallback((z: number) => {
    captureAnchor();
    setMode('custom');
    setCustom(z);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setFit = useCallback((m: ZoomMode) => {
    captureAnchor();
    setMode(m);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const rotate = () => {
    captureAnchor();
    setRotation(r => normalizeRotation(r + 90));
  };

  const goTo = useCallback((index: number) => {
    const el = scroller.current;
    const b = layoutRef.current.boxes[index];
    if (!el || !b) return;
    el.scrollTop = Math.max(0, b.top - PAGE_PAD / 2);
    setCurrent(index);
  }, []);

  // Ctrl/Cmd + wheel (and trackpad pinch) zooms the viewer, never the browser page.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (!layoutRef.current.boxes.length) return;
      const sc = scroller.current;
      let vx: number | undefined;
      let vy: number | undefined;
      if (sc && sc.contains(e.target as Node)) {
        const r = sc.getBoundingClientRect();
        vx = e.clientX - r.left;
        vy = e.clientY - r.top;
      }
      captureAnchor(vx, vy);
      const z = wheelZoom(zoomRef.current, e.deltaY, e.deltaMode);
      zoomRef.current = z;
      setMode('custom');
      setCustom(z);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keyboard: Esc closes; + / - / 0 zoom (also with Ctrl/Cmd, which would otherwise zoom the page).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      const t = e.target as HTMLElement | null;
      if (e.altKey || (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable))) return;
      if (!layoutRef.current.boxes.length) return;
      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoom(zoomIn(zoomRef.current));
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        setZoom(zoomOut(zoomRef.current));
      } else if (e.key === '0') {
        e.preventDefault();
        setFit('fit-width');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, setZoom, setFit]);

  // Focus the pages once loaded so PageUp/PageDown/arrows scroll immediately.
  useEffect(() => {
    if (source) scroller.current?.focus({ preventScroll: true });
  }, [source]);

  const limiter = useMemo(() => createLimiter(2), []);
  const thumbLimiter = useMemo(() => createLimiter(1), []);
  const pageObserver = useSharedObserver(scroller, '150% 0px');

  const ready = Boolean(source && container.w > 0);
  const title = doc?.title ?? 'Document';

  return (
    <main ref={root} className="fixed inset-0 z-50 flex flex-col bg-side-active text-white" aria-label={`Viewer: ${title}`}>
      <header className="flex h-14 shrink-0 items-center gap-1 border-b border-white/10 bg-navy px-2 sm:gap-2 sm:px-3">
        <ToolButton label="Close viewer (Esc)" onClick={onClose}>
          <X className="size-5" />
        </ToolButton>
        {isPdf ? (
          <ToolButton label={sidebarOpen ? 'Hide thumbnails' : 'Show thumbnails'} aria-pressed={sidebarOpen} onClick={() => setSidebar(!sidebarOpen)}>
            {sidebarOpen ? <PanelLeftClose className="size-5" /> : <PanelLeft className="size-5" />}
          </ToolButton>
        ) : null}
        <h1 className="min-w-0 flex-1 truncate px-1 text-[15px] font-semibold" title={title}>
          {title}
        </h1>
        {isPdf && pageCount > 0 ? <PageCounter current={current} count={pageCount} onJump={goTo} /> : null}
        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
          <ToolButton label="Zoom out (−)" disabled={!ready} onClick={() => setZoom(zoomOut(zoom))}>
            <ZoomOut className="size-5" />
          </ToolButton>
          <span className="hidden w-12 text-center text-sm text-side-text tabular sm:inline" aria-live="polite">
            {ready ? formatZoom(zoom) : ''}
          </span>
          <ToolButton label="Zoom in (+)" disabled={!ready} onClick={() => setZoom(zoomIn(zoom))}>
            <ZoomIn className="size-5" />
          </ToolButton>
          <ToolButton label="Fit width (0)" className="hidden sm:inline-flex" aria-pressed={mode === 'fit-width'} disabled={!ready} onClick={() => setFit('fit-width')}>
            <MoveHorizontal className="size-5" />
          </ToolButton>
          <ToolButton label="Fit page" className="hidden sm:inline-flex" aria-pressed={mode === 'fit-page'} disabled={!ready} onClick={() => setFit('fit-page')}>
            <Scan className="size-5" />
          </ToolButton>
          <ToolButton label="Rotate view" disabled={!ready} onClick={rotate}>
            <RotateCw className="size-5" />
          </ToolButton>
          {doc?.current ? (
            <a href={downloadUrl(doc.id)} aria-label="Download" title="Download" className={TOOL_CLS}>
              <Download className="size-5" />
            </a>
          ) : null}
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        {source?.kind === 'pdf' && sidebarOpen ? (
          <Thumbnails
            pdf={source.pdf}
            sizes={source.sizes}
            rotations={source.rotations}
            rotation={rotation}
            current={current}
            limiter={thumbLimiter}
            onPick={i => {
              goTo(i);
              if (!window.matchMedia('(min-width: 768px)').matches) setSidebar(false);
            }}
          />
        ) : null}

        <div
          ref={scroller}
          tabIndex={0}
          role="region"
          aria-label="Document pages"
          onScroll={handleScroll}
          className="relative min-w-0 flex-1 overflow-auto [scrollbar-gutter:stable] focus-visible:outline-white focus-visible:-outline-offset-2">
          {error ? (
            <Centered>
              <div className="max-w-sm rounded-lg bg-surface p-6 text-ink shadow-e3" role="alert">
                <p className="font-semibold">Can’t show this document</p>
                <p className="mt-1 text-sm text-ink-2">{error}</p>
                <div className="mt-5 flex flex-wrap gap-2">
                  <button onClick={onRetry} className="inline-flex h-9 items-center rounded-md bg-blue px-4 text-sm font-medium text-white hover:bg-blue-pressed">
                    Try again
                  </button>
                  {doc?.current ? (
                    <a href={downloadUrl(doc.id)} className="inline-flex h-9 items-center rounded-md border border-line-strong px-4 text-sm font-medium text-ink hover:bg-sunken">
                      Download
                    </a>
                  ) : null}
                  <button onClick={onClose} className="inline-flex h-9 items-center rounded-md px-4 text-sm font-medium text-blue-text hover:bg-sunken">
                    Close
                  </button>
                </div>
              </div>
            </Centered>
          ) : !ready || !source ? (
            <Centered>
              <div role="status" className="flex flex-col items-center gap-3 text-side-text">
                <Loader2 className="size-7 animate-spin motion-reduce:animate-none" aria-hidden />
                <span className="text-sm">Loading document{progress !== null ? ` · ${Math.round(progress * 100)}%` : '…'}</span>
              </div>
            </Centered>
          ) : (
            <div className="relative" style={{ width: layout.width, height: layout.height }}>
              {layout.boxes.map((b, i) =>
                source.kind === 'pdf' ? (
                  <PageFrame key={i} box={b} label={`Page ${i + 1} of ${pageCount}`}>
                    <PdfCanvas
                      pdf={source.pdf}
                      index={i}
                      scale={zoom * CSS_UNITS}
                      rotation={normalizeRotation((source.rotations[i] ?? 0) + rotation)}
                      cssW={b.w}
                      cssH={b.h}
                      observer={pageObserver}
                      limiter={limiter}
                      debounceMs={140}
                    />
                  </PageFrame>
                ) : (
                  <PageFrame key={i} box={b} label={title} plain>
                    <img
                      src={source.url}
                      alt={title}
                      draggable={false}
                      className="absolute top-1/2 left-1/2 max-w-none select-none"
                      style={{
                        width: rotation % 180 === 0 ? b.w : b.h,
                        height: rotation % 180 === 0 ? b.h : b.w,
                        transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
                      }}
                    />
                  </PageFrame>
                ),
              )}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

const TOOL_CLS =
  'inline-flex size-9 shrink-0 items-center justify-center rounded-md text-side-text transition-colors hover:bg-white/10 hover:text-white disabled:pointer-events-none disabled:opacity-40 aria-pressed:bg-white/15 aria-pressed:text-white focus-visible:outline-white motion-reduce:transition-none';

function ToolButton({ label, className = '', children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" {...rest} aria-label={label} title={label} className={`${TOOL_CLS} ${className}`}>
      {children}
    </button>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="flex h-full min-h-[50vh] items-center justify-center p-6">{children}</div>;
}

function PageCounter({ current, count, onJump }: { current: number; count: number; onJump: (i: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const n = parsePageInput(draft ?? '', count);
    if (n !== null) onJump(n - 1);
    setDraft(null);
    (document.activeElement as HTMLElement | null)?.blur();
  };
  return (
    <form onSubmit={submit} className="flex shrink-0 items-center gap-1.5 text-sm text-side-text tabular">
      <input
        value={draft ?? String(current + 1)}
        onChange={e => setDraft(e.target.value.replace(/[^\d]/g, '').slice(0, 7))}
        onFocus={e => {
          setDraft(String(current + 1));
          e.currentTarget.select();
        }}
        onBlur={() => setDraft(null)}
        inputMode="numeric"
        enterKeyHint="go"
        aria-label={`Page number, 1 to ${count}`}
        className="h-9 w-12 rounded-md border border-white/20 bg-white/10 text-center text-white outline-none focus-visible:border-white focus-visible:outline-white"
      />
      <span aria-hidden>/ {count}</span>
    </form>
  );
}

function PageFrame({ box, label, plain, children }: { box: { top: number; left: number; w: number; h: number }; label: string; plain?: boolean; children: ReactNode }) {
  return (
    <div
      role="img"
      aria-label={label}
      className={`absolute overflow-hidden ${plain ? '' : 'bg-white shadow-e2'}`}
      style={{ top: box.top, left: box.left, width: box.w, height: box.h }}>
      {children}
    </div>
  );
}

/** One IntersectionObserver for many elements (hundreds of pages), each with its own callback. */
type SharedObserver = { observe: (el: Element, cb: (near: boolean) => void) => () => void } | null;

function useSharedObserver(rootRef: RefObject<HTMLElement | null>, rootMargin: string): SharedObserver {
  const [obs, setObs] = useState<SharedObserver>(null);
  useEffect(() => {
    const rootEl = rootRef.current;
    if (!rootEl) return;
    const cbs = new Map<Element, (near: boolean) => void>();
    const io = new IntersectionObserver(
      entries => {
        for (const e of entries) cbs.get(e.target)?.(e.isIntersecting);
      },
      { root: rootEl, rootMargin },
    );
    setObs({
      observe(el, cb) {
        cbs.set(el, cb);
        io.observe(el);
        return () => {
          cbs.delete(el);
          io.unobserve(el);
        };
      },
    });
    return () => io.disconnect();
  }, [rootRef, rootMargin]);
  return obs;
}

function releaseCanvas(c: HTMLCanvasElement) {
  // Zero the backing store first: frees GPU/bitmap memory promptly (notably on iOS Safari).
  c.width = 0;
  c.height = 0;
  c.remove();
}

/**
 * Renders one PDF page into a canvas while it is near the viewport, and frees it when it scrolls away.
 * On zoom the old bitmap stays (stretched) until the sharper one is ready, then they swap.
 */
function PdfCanvas({
  pdf,
  index,
  scale,
  rotation,
  cssW,
  cssH,
  observer,
  limiter,
  debounceMs,
}: {
  pdf: PDFDocumentProxy;
  index: number;
  scale: number;
  rotation: number;
  cssW: number;
  cssH: number;
  observer: SharedObserver;
  limiter: Limiter;
  debounceMs: number;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const lastRotation = useRef(rotation);

  useEffect(() => {
    const el = holder.current;
    if (!el || !observer) return;
    return observer.observe(el, setNear);
  }, [observer]);

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const existing = () => el.querySelector('canvas');
    if (!near) {
      const c = existing();
      if (c) {
        releaseCanvas(c);
        setState('idle');
        pdf
          .getPage(index + 1)
          .then(p => p.cleanup())
          .catch(() => {});
      }
      return;
    }
    if (lastRotation.current !== rotation) {
      // A stretched bitmap in the wrong orientation looks broken: drop it right away.
      lastRotation.current = rotation;
      const c = existing();
      if (c) releaseCanvas(c);
    }
    let cancelled = false;
    let task: RenderTask | null = null;
    const timer = setTimeout(
      () => {
        limiter(async () => {
          if (cancelled) return;
          const page = await pdf.getPage(index + 1);
          if (cancelled) return;
          const vp = page.getViewport({ scale, rotation });
          const out = outputScale(vp.width, vp.height, window.devicePixelRatio || 1);
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.floor(vp.width * out));
          canvas.height = Math.max(1, Math.floor(vp.height * out));
          canvas.className = 'absolute inset-0 size-full';
          canvas.setAttribute('aria-hidden', 'true');
          task = page.render({ canvas, viewport: vp, transform: out !== 1 ? [out, 0, 0, out, 0, 0] : undefined, background: '#ffffff' });
          try {
            await task.promise;
          } catch (e) {
            releaseCanvas(canvas);
            throw e;
          }
          if (cancelled || !holder.current) {
            releaseCanvas(canvas);
            return;
          }
          const old = existing();
          holder.current.appendChild(canvas);
          if (old) releaseCanvas(old);
          setState('done');
        }).catch(e => {
          if (cancelled || (e as { name?: string })?.name === 'RenderingCancelledException') return;
          setState('failed');
        });
      },
      existing() ? debounceMs : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
      task?.cancel();
    };
  }, [near, pdf, index, scale, rotation, limiter, debounceMs]);

  useEffect(
    () => () => {
      const c = holder.current?.querySelector('canvas');
      if (c) releaseCanvas(c);
    },
    [],
  );

  return (
    <div ref={holder} className="absolute inset-0" style={{ width: cssW, height: cssH }}>
      {state === 'failed' ? (
        <div className="flex h-full flex-col items-center justify-center gap-1 p-2 text-center text-xs text-ink-2">
          <FileText className="size-5" aria-hidden />
          Couldn’t render this page
        </div>
      ) : state === 'idle' && near ? (
        <div className="flex h-full items-center justify-center text-ink-disabled">
          <Loader2 className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
        </div>
      ) : null}
    </div>
  );
}

function Thumbnails({
  pdf,
  sizes,
  rotations,
  rotation,
  current,
  limiter,
  onPick,
}: {
  pdf: PDFDocumentProxy;
  sizes: Size[];
  rotations: number[];
  rotation: number;
  current: number;
  limiter: Limiter;
  onPick: (i: number) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const observer = useSharedObserver(list, '200% 0px');

  // Keep the current page's thumbnail in view while reading.
  useEffect(() => {
    const el = list.current?.querySelector<HTMLElement>(`[data-thumb="${current}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  return (
    <nav
      ref={list}
      aria-label="Pages"
      className="absolute inset-y-0 left-0 z-10 w-40 shrink-0 overflow-y-auto border-r border-white/10 bg-navy px-3 py-3 shadow-e3 md:static md:shadow-none">
      <ol className="flex flex-col items-center gap-3">
        {sizes.map((s, i) => {
          const r = normalizeRotation((rotations[i] ?? 0) + rotation);
          const disp = r % 180 === 0 ? s : { w: s.h, h: s.w };
          const k = THUMB_W / disp.w;
          const h = Math.max(1, Math.round(disp.h * k));
          const active = i === current;
          return (
            <li key={i}>
              <button
                type="button"
                data-thumb={i}
                onClick={() => onPick(i)}
                aria-label={`Go to page ${i + 1}`}
                aria-current={active ? 'page' : undefined}
                className="group flex flex-col items-center gap-1 rounded-md p-1 focus-visible:outline-white">
                <span
                  className={`relative block overflow-hidden bg-white ring-offset-2 ring-offset-navy ${active ? 'ring-2 ring-blue-bright' : 'ring-1 ring-white/10 group-hover:ring-white/40'}`}
                  style={{ width: THUMB_W, height: h }}>
                  <PdfCanvas
                    pdf={pdf}
                    index={i}
                    scale={k * CSS_UNITS}
                    rotation={r}
                    cssW={THUMB_W}
                    cssH={h}
                    observer={observer}
                    limiter={limiter}
                    debounceMs={200}
                  />
                </span>
                <span className={`text-xs tabular ${active ? 'font-semibold text-white' : 'text-side-muted'}`}>{i + 1}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
