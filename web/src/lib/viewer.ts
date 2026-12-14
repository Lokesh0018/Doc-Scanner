/** Pure helpers for the full-screen document viewer (zoom, fit, layout, page input). */

export type Size = { w: number; h: number };
export type Box = { top: number; left: number; w: number; h: number };
export type Layout = { boxes: Box[]; width: number; height: number };
export type ZoomMode = 'auto' | 'fit-width' | 'fit-page' | 'custom';

export const ZOOM_MIN = 0.25;
export const ZOOM_MAX = 5;
export const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5] as const;
/** "Auto" never enlarges a page beyond this on wide screens. */
export const AUTO_ZOOM_MAX = 1.25;
/** PDF points → CSS pixels at 100 % (96 dpi / 72 pt per inch), as in Firefox/Chrome viewers. */
export const CSS_UNITS = 96 / 72;
export const PAGE_GAP = 12;
export const PAGE_PAD = 16;
/** Backing-store budget per canvas (≈ 32 MB of RGBA). Above it we trade sharpness for memory. */
export const MAX_CANVAS_PIXELS = 8_000_000;

const EPS = 1e-3;

export function clampZoom(z: number): number {
  if (!Number.isFinite(z) || z <= 0) return 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
}

/** Next preset step strictly above `z` (so 1.07 → 1.1, 1.1 → 1.25). */
export function zoomIn(z: number): number {
  const c = clampZoom(z);
  for (const s of ZOOM_STEPS) if (s > c + EPS) return s;
  return ZOOM_MAX;
}

/** Next preset step strictly below `z`. */
export function zoomOut(z: number): number {
  const c = clampZoom(z);
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) {
    const s = ZOOM_STEPS[i]!;
    if (s < c - EPS) return s;
  }
  return ZOOM_MIN;
}

/** Smooth zoom for Ctrl/Cmd + wheel and trackpad pinch. deltaMode: 0 px, 1 lines, 2 pages. */
export function wheelZoom(z: number, deltaY: number, deltaMode = 0): number {
  const px = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  const step = Math.max(-120, Math.min(120, px));
  return clampZoom(clampZoom(z) * Math.exp(-step * 0.0025));
}

export function formatZoom(z: number): string {
  return `${Math.round(z * 100)}%`;
}

export function normalizeRotation(r: number): number {
  const q = Math.round((Number.isFinite(r) ? r : 0) / 90) * 90;
  return ((q % 360) + 360) % 360;
}

export function rotatedSize(s: Size, rotation: number): Size {
  return normalizeRotation(rotation) % 180 === 0 ? s : { w: s.h, h: s.w };
}

export function fitWidthZoom(page: Size, container: Size, pad = PAGE_PAD): number {
  const avail = container.w - 2 * pad;
  if (page.w <= 0 || avail <= 0) return 1;
  return clampZoom(avail / page.w);
}

export function fitPageZoom(page: Size, container: Size, pad = PAGE_PAD): number {
  const aw = container.w - 2 * pad;
  const ah = container.h - 2 * pad;
  if (page.w <= 0 || page.h <= 0 || aw <= 0 || ah <= 0) return 1;
  return clampZoom(Math.min(aw / page.w, ah / page.h));
}

/** Effective zoom for a mode. `page` is the reference size at zoom 1 (already rotated). */
export function resolveZoom(mode: ZoomMode, custom: number, page: Size, container: Size): number {
  switch (mode) {
    case 'fit-width':
      return fitWidthZoom(page, container);
    case 'fit-page':
      return fitPageZoom(page, container);
    case 'auto':
      return Math.min(fitWidthZoom(page, container), AUTO_ZOOM_MAX);
    default:
      return clampZoom(custom);
  }
}

/** Largest width and height over all pages: a stable reference for "fit" in mixed-size documents. */
export function referenceSize(sizes: Size[], rotation: number): Size {
  let w = 0;
  let h = 0;
  for (const s of sizes) {
    const r = rotatedSize(s, rotation);
    w = Math.max(w, r.w);
    h = Math.max(h, r.h);
  }
  return { w, h };
}

/** Vertical continuous layout, each page centred horizontally. Sizes are CSS px at zoom 1, unrotated. */
export function layoutPages(sizes: Size[], zoom: number, rotation: number, containerW: number, gap = PAGE_GAP, pad = PAGE_PAD): Layout {
  const dims = sizes.map(s => {
    const r = rotatedSize(s, rotation);
    return { w: Math.max(1, Math.round(r.w * zoom)), h: Math.max(1, Math.round(r.h * zoom)) };
  });
  const maxW = dims.reduce((m, d) => Math.max(m, d.w), 0);
  const width = Math.max(containerW, maxW + 2 * pad);
  let y = pad;
  const boxes = dims.map(d => {
    const box = { top: y, left: Math.round((width - d.w) / 2), w: d.w, h: d.h };
    y += d.h + gap;
    return box;
  });
  const height = boxes.length ? y - gap + pad : 2 * pad;
  return { boxes, width, height };
}

/** Index of the last box whose top is at or above `y` (0 when above the first page). */
export function pageAt(boxes: Box[], y: number): number {
  let lo = 0;
  let hi = boxes.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (boxes[mid]!.top <= y) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

/** The page the reader is on: the one crossing the upper third of the viewport; the last page at the very end. */
export function currentPageIndex(layout: Layout, scrollTop: number, viewportH: number): number {
  const n = layout.boxes.length;
  if (n === 0) return 0;
  if (scrollTop + viewportH >= layout.height - 2) return n - 1;
  return pageAt(layout.boxes, scrollTop + viewportH / 3);
}

/** A point in the document, independent of zoom: page index + fraction down that page. */
export type Anchor = { index: number; frac: number; fracX: number; viewportX: number; viewportY: number };

export function anchorAt(layout: Layout, scrollTop: number, scrollLeft: number, viewportX: number, viewportY: number): Anchor {
  const y = scrollTop + viewportY;
  const index = pageAt(layout.boxes, y);
  const b = layout.boxes[index];
  const frac = b ? Math.min(1, Math.max(0, (y - b.top) / b.h)) : 0;
  const fracX = layout.width > 0 ? (scrollLeft + viewportX) / layout.width : 0.5;
  return { index, frac, fracX, viewportX, viewportY };
}

/** Scroll position that puts `a` back under the same viewport point after a zoom/rotate/resize. */
export function scrollFor(layout: Layout, a: Anchor): { top: number; left: number } {
  const b = layout.boxes[Math.min(a.index, layout.boxes.length - 1)];
  const top = b ? b.top + a.frac * b.h - a.viewportY : 0;
  const left = a.fracX * layout.width - a.viewportX;
  return { top: Math.max(0, Math.round(top)), left: Math.max(0, Math.round(left)) };
}

/** Device-pixel ratio for a canvas of the given CSS size: HiDPI-sharp but capped to the pixel budget. */
export function outputScale(cssW: number, cssH: number, dpr: number, maxPixels = MAX_CANVAS_PIXELS): number {
  const ratio = Math.min(Number.isFinite(dpr) && dpr > 0 ? dpr : 1, 3);
  const area = Math.max(1, cssW * cssH);
  return Math.max(0.1, Math.min(ratio, Math.sqrt(maxPixels / area)));
}

/** Parses the jump-to-page box: whole numbers only, clamped to the document. Null = ignore. */
export function parsePageInput(input: string, pageCount: number): number | null {
  const t = input.trim();
  if (!/^\d{1,7}$/.test(t) || pageCount < 1) return null;
  const n = Number(t);
  return Math.min(pageCount, Math.max(1, n));
}

/** Runs at most `n` async jobs at once (keeps PDF.js renders progressive instead of all-at-once). */
export function createLimiter(n: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    if (active >= n) return;
    const job = queue.shift();
    if (!job) return;
    active++;
    job();
  };
  return function run<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      queue.push(() => {
        let p: Promise<T>;
        try {
          p = fn();
        } catch (e) {
          p = Promise.reject(e);
        }
        p.then(resolve, reject).finally(() => {
          active--;
          next();
        });
      });
      next();
    });
  };
}
export type Limiter = ReturnType<typeof createLimiter>;

/** User-facing text for a failed load (API, network, PDF.js exceptions). */
export function loadErrorText(e: unknown): string {
  const err = (e ?? {}) as { name?: string; status?: number; message?: string };
  if (err.name === 'PasswordException') return 'This PDF is password-protected and can’t be shown here. Download it to open it in a PDF app.';
  if (err.name === 'InvalidPDFException') return 'This file couldn’t be read as a PDF. You can still download it.';
  if (err.status === 401 || err.status === 403) return 'Your session has ended. Sign in again to view this document.';
  if (err.status === 404) return 'This document is no longer available.';
  return 'The document couldn’t be loaded. Check your connection and try again.';
}
