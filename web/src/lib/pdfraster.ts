import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import { downloadUrl } from '../api/client';
import type { Doc } from '../api/types';
import { loadPdfjs } from './pdfjs';
import type { PdfImagePage } from './pdfwrite';
import type { PageRotation, RenderOptions } from './pdftools';

/** A PDF the tools work on: one of your documents, or a file from this computer. */
export type PdfSource =
  | { kind: 'doc'; key: string; title: string; byteSize: number; pageCount: number | null; doc: Doc }
  | { kind: 'file'; key: string; title: string; byteSize: number; pageCount: number | null; file: File };

export const docSource = (doc: Doc): PdfSource => ({
  kind: 'doc',
  key: `doc:${doc.id}:${doc.current?.id ?? ''}`,
  title: doc.title,
  byteSize: doc.current?.byteSize ?? 0,
  pageCount: doc.pageCount,
  doc,
});

let fileSeq = 0;
export const fileSource = (file: File): PdfSource => ({
  kind: 'file',
  key: `file:${++fileSeq}:${file.name}`,
  title: file.name.replace(/\.pdf$/i, '').trim() || 'Untitled',
  byteSize: file.size,
  pageCount: null,
  file,
});

export type OpenPdf = { pdf: PDFDocumentProxy; close: () => Promise<void> };

/** Opens a source with PDF.js (same-origin worker, CSP-safe). Always call `close()`. */
export async function openPdf(src: PdfSource): Promise<OpenPdf> {
  const pdfjs = await loadPdfjs();
  let task: PDFDocumentLoadingTask;
  if (src.kind === 'doc') {
    // PDF.js fetches it itself (same-origin cookie), with Range requests when useful.
    task = pdfjs.getDocument({ url: `${downloadUrl(src.doc.id, true)}&v=${src.doc.current?.id ?? ''}` });
  } else {
    task = pdfjs.getDocument({ data: new Uint8Array(await src.file.arrayBuffer()) });
  }
  try {
    const pdf = await task.promise;
    return { pdf, close: () => task.destroy() };
  } catch (e) {
    void task.destroy();
    throw e;
  }
}

/** Backing-store cap per rendered page (≈ 64 MB RGBA); above it the dpi is lowered for that page. */
const MAX_PIXELS = 16_000_000;

export type RenderedPage = PdfImagePage & { jpeg: Blob };

export function canvasToBlob(c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob(b => (b ? resolve(b) : reject(new Error('Couldn’t encode the page'))), type, quality));
}

/** Frees a canvas' backing store right away instead of waiting for GC. */
export function releaseCanvas(c: HTMLCanvasElement) {
  c.width = 0;
  c.height = 0;
}

/**
 * Renders page `index` (0-based) at `dpi` to a JPEG, with an extra rotation on top of the page's own.
 * Returns the page size in points (after rotation) so the output page keeps the original size.
 */
export async function renderPageJpeg(pdf: PDFDocumentProxy, index: number, o: RenderOptions & { rotation?: PageRotation }): Promise<RenderedPage> {
  const page = await pdf.getPage(index + 1);
  const canvas = document.createElement('canvas');
  try {
    const rotation = (((page.rotate + (o.rotation ?? 0)) % 360) + 360) % 360;
    const pt = page.getViewport({ scale: 1, rotation });
    let scale = o.dpi / 72;
    const px = pt.width * scale * pt.height * scale;
    if (px > MAX_PIXELS) scale *= Math.sqrt(MAX_PIXELS / px);
    const vp = page.getViewport({ scale, rotation });
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    await page.render({ canvas, viewport: vp, background: '#ffffff' }).promise;
    const jpeg = await canvasToBlob(canvas, 'image/jpeg', o.quality);
    return { jpeg, pxWidth: canvas.width, pxHeight: canvas.height, pageWidth: pt.width, pageHeight: pt.height };
  } finally {
    releaseCanvas(canvas);
    page.cleanup();
  }
}

/** Small JPEG thumbnail (object URL — revoke it) and the page's aspect ratio. */
export async function renderThumb(pdf: PDFDocumentProxy, index: number, edge = 180): Promise<{ url: string; w: number; h: number }> {
  const page = await pdf.getPage(index + 1);
  const canvas = document.createElement('canvas');
  try {
    const base = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: edge / Math.max(base.width, base.height) });
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    await page.render({ canvas, viewport: vp, background: '#ffffff' }).promise;
    const blob = await canvasToBlob(canvas, 'image/jpeg', 0.7);
    return { url: URL.createObjectURL(blob), w: base.width, h: base.height };
  } finally {
    releaseCanvas(canvas);
    page.cleanup();
  }
}

/** Lets the browser paint and handle input between pages. */
export const yieldToBrowser = () => new Promise<void>(r => setTimeout(r, 0));

export class Cancelled extends Error {
  constructor() {
    super('Cancelled');
  }
}

export type PagePlan = { source: PdfSource; pages: { index: number; rotation: PageRotation }[] };

/**
 * Re-renders the planned pages (in order, opening one source at a time) into JPEG page images.
 * `onProgress(done, total)` after every page; throws `Cancelled` when the signal aborts.
 */
export async function renderPlan(
  plan: PagePlan[],
  o: RenderOptions,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<RenderedPage[]> {
  const total = plan.reduce((n, p) => n + p.pages.length, 0);
  const out: RenderedPage[] = [];
  for (const step of plan) {
    if (signal.aborted) throw new Cancelled();
    const open = await openPdf(step.source);
    try {
      for (const p of step.pages) {
        if (signal.aborted) throw new Cancelled();
        if (p.index < 0 || p.index >= open.pdf.numPages) throw new Error(`“${step.source.title}” has no page ${p.index + 1}.`);
        out.push(await renderPageJpeg(open.pdf, p.index, { ...o, rotation: p.rotation }));
        onProgress(out.length, total);
        await yieldToBrowser();
      }
    } finally {
      await open.close();
    }
  }
  return out;
}
