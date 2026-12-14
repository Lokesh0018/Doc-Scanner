/**
 * Lazy, shared PDF.js loader (thumbnails + full-screen viewer).
 * The worker is a same-origin hashed asset emitted by Vite (`?url`), so it satisfies the
 * CSP (`script-src 'self'`, no worker-src override) — never point it at a CDN or a blob URL.
 */
type PdfJs = typeof import('pdfjs-dist');

let loading: Promise<PdfJs> | null = null;

export function loadPdfjs(): Promise<PdfJs> {
  loading ??= (async () => {
    const pdfjs = await import('pdfjs-dist');
    const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
    return pdfjs;
  })().catch(e => {
    // A failed chunk load (offline, new deploy) must be retryable.
    loading = null;
    throw e;
  });
  return loading;
}
