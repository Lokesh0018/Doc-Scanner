/**
 * Signatures: the saved-signature index (stored on this phone only) and the placement maths for
 * signing a PDF. All placement rectangles are fractions (0–1) of the page, origin top-left — the
 * same space as `ToolStamp` (see pdfTools.ts), so they go to the native `editPdf` job unchanged.
 */
import { allPages, clampTitle, withStamps, type ToolSource, type ToolStamp } from './pdfTools';

export const signedTitle = (title: string) => clampTitle(`${title} (signed)`);

// ---------- saved signatures ----------

export type Signature = {
  id: string;
  name: string;
  /** file:// PNG in app storage (files/folio/signatures). */
  uri: string;
  /** PNG size in pixels (aspect ratio for placement). */
  width: number;
  height: number;
  createdAt: number;
};

/** `readState` / `writeState` key. */
export const SIGNATURES_KEY = 'signatures';
export const MAX_SIGNATURE_NAME = 60;
const INDEX_VERSION = 1;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const posNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

export const clampSignatureName = (s: string) => {
  const t = s.trim().replace(/\s+/g, ' ');
  return t.length <= MAX_SIGNATURE_NAME ? t : t.slice(0, MAX_SIGNATURE_NAME).trimEnd();
};

/** Tolerant parse of the stored index: bad JSON → [], invalid entries dropped, ids de-duplicated. */
export function parseSignatures(json: string | null | undefined): Signature[] {
  if (!json) {
    return [];
  }
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  const list = Array.isArray(raw) ? raw : isObj(raw) && Array.isArray(raw.items) ? raw.items : [];
  const seen = new Set<string>();
  const out: Signature[] = [];
  for (const e of list) {
    if (!isObj(e)) {
      continue;
    }
    const { id, uri, width, height } = e;
    if (typeof id !== 'string' || !id || seen.has(id)) {
      continue;
    }
    if (typeof uri !== 'string' || !uri.startsWith('file://')) {
      continue;
    }
    if (!posNum(width) || !posNum(height)) {
      continue;
    }
    seen.add(id);
    const name = typeof e.name === 'string' ? clampSignatureName(e.name) : '';
    out.push({
      id,
      uri,
      width,
      height,
      name: name || 'Signature',
      createdAt: typeof e.createdAt === 'number' && Number.isFinite(e.createdAt) ? e.createdAt : 0,
    });
  }
  return out;
}

export const serializeSignatures = (items: Signature[]) =>
  JSON.stringify({ version: INDEX_VERSION, items });

/** "Signature", then "Signature 2", "Signature 3"… — the first name not already used. */
export function nextSignatureName(existing: Pick<Signature, 'name'>[]): string {
  const used = new Set(existing.map(s => s.name.toLowerCase()));
  if (!used.has('signature')) {
    return 'Signature';
  }
  let n = 2;
  while (used.has(`signature ${n}`)) {
    n++;
  }
  return `Signature ${n}`;
}

/** Newest first. */
export const addSignature = (list: Signature[], s: Signature) => [
  s,
  ...list.filter(x => x.id !== s.id),
];

export function renameSignature(list: Signature[], id: string, name: string): Signature[] {
  const n = clampSignatureName(name);
  return n ? list.map(s => (s.id === id ? { ...s, name: n } : s)) : list;
}

export const removeSignature = (list: Signature[], id: string) => list.filter(s => s.id !== id);

/** File name for an exported PNG (no path separators or characters folders reject). */
export function signatureFileName(name: string): string {
  const safe = [...name].map(c => (c < ' ' || '\\/:*?"<>|'.includes(c) ? ' ' : c)).join('');
  const base = clampSignatureName(safe).replace(/^\.+/, '');
  return `${base || 'Signature'}.png`;
}

// ---------- extraction options ----------

export type InkChoice = 'black' | 'blue' | 'original';
export const INK_COLORS: Record<InkChoice, { label: string; value: string }> = {
  black: { label: 'Black', value: '#111827' },
  blue: { label: 'Blue', value: '#1D4ED8' },
  original: { label: 'Original', value: 'original' },
};

export const DEFAULT_SENSITIVITY = 0.5;
export const SENSITIVITY_STEP = 0.1;
/** 0–1, rounded to 0.05 so repeated nudges don't drift. */
export const clampSensitivity = (v: number) =>
  Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, v)) * 20) / 20 : DEFAULT_SENSITIVITY;

// ---------- placement maths ----------

export type Rect = { x: number; y: number; width: number; height: number };

/** A signature placed on one page of the PDF being signed. */
export type Placement = Rect & { key: string; page: number; signatureId: string; uri: string };

/** Smallest placement width (fraction of page width). */
export const MIN_STAMP_WIDTH = 0.04;
/** Default width of a new placement (fraction of page width). */
export const DEFAULT_STAMP_WIDTH = 0.35;
export const NUDGE_STEP = 0.01;
export const SIZE_STEP = 1.1;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Height fraction for a stamp of pixel aspect `imageAspect` (w/h) that is `width` of a page of
 * aspect `pageAspect` (w/h): keeps the image undistorted on the page.
 */
export const heightFor = (width: number, imageAspect: number, pageAspect: number) =>
  (width * pageAspect) / imageAspect;

/** Moves a rectangle so it lies inside the page (size unchanged; shrunk only if larger than it). */
export function clampRect(r: Rect): Rect {
  const width = Math.min(1, Math.max(0, r.width));
  const height = Math.min(1, Math.max(0, r.height));
  return {
    width,
    height,
    x: clamp(r.x, 0, 1 - width),
    y: clamp(r.y, 0, 1 - height),
  };
}

/**
 * New placement for an image of `imageAspect` on a page of `pageAspect`: DEFAULT_STAMP_WIDTH wide
 * (smaller when it would be taller than half the page), centred horizontally, in the lower part.
 */
export function initialRect(imageAspect: number, pageAspect: number): Rect {
  const ia = posNum(imageAspect) ? imageAspect : 3;
  const pa = posNum(pageAspect) ? pageAspect : 210 / 297;
  let width = DEFAULT_STAMP_WIDTH;
  let height = heightFor(width, ia, pa);
  if (height > 0.5) {
    width *= 0.5 / height;
    height = 0.5;
  }
  return clampRect({ x: (1 - width) / 2, y: 0.72 - height / 2, width, height });
}

/** Drag by a fraction of the page; stays inside the page. */
export const moveRect = (r: Rect, dx: number, dy: number): Rect =>
  clampRect({ ...r, x: r.x + dx, y: r.y + dy });

/** Allowed scale factors so the rectangle stays ≥ MIN_STAMP_WIDTH wide and fits the page. */
function scaleBounds(r: Rect): { min: number; max: number } {
  const min = r.width > 0 ? MIN_STAMP_WIDTH / r.width : 1;
  const max = Math.min(r.width > 0 ? 1 / r.width : 1, r.height > 0 ? 1 / r.height : 1);
  return { min: Math.min(min, max), max };
}

/**
 * Resize around the centre by `factor` (pinch, size +/−), keeping the aspect ratio. The size is
 * clamped (min width, fits the page) and the result moved back inside the page.
 */
export function scaleRect(r: Rect, factor: number): Rect {
  if (!Number.isFinite(factor) || factor <= 0) {
    return r;
  }
  const b = scaleBounds(r);
  const k = clamp(factor, b.min, b.max);
  const width = r.width * k;
  const height = r.height * k;
  const cx = r.x + r.width / 2;
  const cy = r.y + r.height / 2;
  return clampRect({ x: cx - width / 2, y: cy - height / 2, width, height });
}

/**
 * Bottom-right corner handle dragged by (dx, dy) page fractions: the top-left stays put and the
 * aspect ratio is kept (the larger relative change wins). Never grows past the page edge.
 */
export function resizeFromCorner(r: Rect, dx: number, dy: number): Rect {
  if (r.width <= 0 || r.height <= 0) {
    return r;
  }
  const kx = (r.width + dx) / r.width;
  const ky = (r.height + dy) / r.height;
  const want = Math.abs(kx - 1) >= Math.abs(ky - 1) ? kx : ky;
  const b = scaleBounds(r);
  const fit = Math.min((1 - r.x) / r.width, (1 - r.y) / r.height);
  const k = clamp(want, b.min, Math.max(b.min, Math.min(b.max, fit)));
  return clampRect({ x: r.x, y: r.y, width: r.width * k, height: r.height * k });
}

/** Pixel rectangle in a page box of boxW×boxH → page fractions. */
export const toFractions = (px: Rect, boxW: number, boxH: number): Rect =>
  boxW > 0 && boxH > 0
    ? { x: px.x / boxW, y: px.y / boxH, width: px.width / boxW, height: px.height / boxH }
    : { x: 0, y: 0, width: 0, height: 0 };

/** Page fractions → pixels in a page box of boxW×boxH. */
export const toPixels = (r: Rect, boxW: number, boxH: number): Rect => ({
  x: r.x * boxW,
  y: r.y * boxH,
  width: r.width * boxW,
  height: r.height * boxH,
});

export type Nudge = 'left' | 'right' | 'up' | 'down';
export function nudgeRect(r: Rect, dir: Nudge, step = NUDGE_STEP): Rect {
  const dx = dir === 'left' ? -step : dir === 'right' ? step : 0;
  const dy = dir === 'up' ? -step : dir === 'down' ? step : 0;
  return moveRect(r, dx, dy);
}

/** Distance between two touch points (pinch). */
export const touchDistance = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y);

export const countByPage = (placements: Placement[]): Record<number, number> =>
  placements.reduce<Record<number, number>>((m, p) => {
    m[p.page] = (m[p.page] ?? 0) + 1;
    return m;
  }, {});

/** Every page of the PDF, unchanged, with the placements as stamps on their pages. */
export function signSources(uri: string, pageCount: number, placements: Placement[]): ToolSource[] {
  if (pageCount <= 0) {
    return [];
  }
  const byPage: Record<number, ToolStamp[]> = {};
  for (const p of placements) {
    if (p.page < 0 || p.page >= pageCount) {
      continue;
    }
    (byPage[p.page] ??= []).push({
      uri: p.uri,
      x: p.x,
      y: p.y,
      width: p.width,
      height: p.height,
    });
  }
  return withStamps(
    [{ uri, pages: allPages(pageCount).map(index => ({ index, rotation: 0 })) }],
    byPage,
  );
}
