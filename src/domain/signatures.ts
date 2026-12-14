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

// ---------- cropping a signature PNG ----------
//
// A crop is a Rect in fractions (0–1) of the image it applies to, origin top-left. The native
// `cropPng` turns it into whole pixels with `cropToPixels` (same rounding on both sides).

export const FULL_CROP: Rect = { x: 0, y: 0, width: 1, height: 1 };
/** Smallest crop edge in image pixels. */
export const MIN_CROP_PX = 16;
/** Fraction of the image an inset stepper moves one edge by. */
export const CROP_STEP = 0.02;

export type CropMin = { width: number; height: number };

/** Minimum crop size as fractions of a w×h image (MIN_CROP_PX, never more than the image). */
export const cropMinSize = (w: number, h: number): CropMin => ({
  width: posNum(w) ? Math.min(1, MIN_CROP_PX / w) : 1,
  height: posNum(h) ? Math.min(1, MIN_CROP_PX / h) : 1,
});

const finiteOr = (v: number, d: number) => (Number.isFinite(v) ? v : d);

/** Inside the image and at least `min` in size (grown around its centre if smaller). */
export function clampCrop(r: Rect, min: CropMin): Rect {
  const mw = clamp(min.width, 0, 1);
  const mh = clamp(min.height, 0, 1);
  const width = clamp(finiteOr(r.width, 1), mw, 1);
  const height = clamp(finiteOr(r.height, 1), mh, 1);
  const cx = finiteOr(r.x, 0) + finiteOr(r.width, 1) / 2;
  const cy = finiteOr(r.y, 0) + finiteOr(r.height, 1) / 2;
  const x = width === finiteOr(r.width, 1) ? finiteOr(r.x, 0) : cx - width / 2;
  const y = height === finiteOr(r.height, 1) ? finiteOr(r.y, 0) : cy - height / 2;
  return { width, height, x: clamp(x, 0, 1 - width), y: clamp(y, 0, 1 - height) };
}

/** True when the crop (within `eps`) is the whole image, i.e. no crop. */
export const isFullCrop = (r: Rect, eps = 1e-3) =>
  r.x <= eps && r.y <= eps && r.x + r.width >= 1 - eps && r.y + r.height >= 1 - eps;

/** Corner (tl…bl), edge (top…left) or the whole box ('move'). */
export type CropHandle = 'tl' | 'tr' | 'br' | 'bl' | 'top' | 'right' | 'bottom' | 'left' | 'move';

/**
 * `start` dragged by (dx, dy) image fractions via `handle`. Corners and edges move only their own
 * edges (the opposite edge stays put), never past the image or closer than `min` to the opposite
 * edge; 'move' shifts the whole box and keeps its size.
 */
export function dragCrop(
  start: Rect,
  handle: CropHandle,
  dx: number,
  dy: number,
  min: CropMin,
): Rect {
  const s = clampCrop(start, min);
  const ddx = finiteOr(dx, 0);
  const ddy = finiteOr(dy, 0);
  if (handle === 'move') {
    return {
      ...s,
      x: clamp(s.x + ddx, 0, 1 - s.width),
      y: clamp(s.y + ddy, 0, 1 - s.height),
    };
  }
  let left = s.x;
  let top = s.y;
  let right = s.x + s.width;
  let bottom = s.y + s.height;
  const moveLeft = handle === 'tl' || handle === 'bl' || handle === 'left';
  const moveRight = handle === 'tr' || handle === 'br' || handle === 'right';
  const moveTop = handle === 'tl' || handle === 'tr' || handle === 'top';
  const moveBottom = handle === 'bl' || handle === 'br' || handle === 'bottom';
  if (moveLeft) {
    left = clamp(left + ddx, 0, right - min.width);
  }
  if (moveRight) {
    right = clamp(right + ddx, left + min.width, 1);
  }
  if (moveTop) {
    top = clamp(top + ddy, 0, bottom - min.height);
  }
  if (moveBottom) {
    bottom = clamp(bottom + ddy, top + min.height, 1);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export type CropEdge = 'left' | 'top' | 'right' | 'bottom';

/** Stepper: moves one edge inwards (`inward`) or outwards by `step` image fractions. */
export function stepCropEdge(
  r: Rect,
  edge: CropEdge,
  inward: boolean,
  min: CropMin,
  step = CROP_STEP,
): Rect {
  const d = inward ? step : -step;
  switch (edge) {
    case 'left':
      return dragCrop(r, 'left', d, 0, min);
    case 'right':
      return dragCrop(r, 'right', -d, 0, min);
    case 'top':
      return dragCrop(r, 'top', 0, d, min);
    case 'bottom':
      return dragCrop(r, 'bottom', 0, -d, min);
  }
}

/** Inset of each edge from the image border, in whole percent (for labels / screen readers). */
export const cropInsets = (r: Rect): Record<CropEdge, number> => ({
  left: Math.round(r.x * 100),
  top: Math.round(r.y * 100),
  right: Math.round((1 - r.x - r.width) * 100),
  bottom: Math.round((1 - r.y - r.height) * 100),
});

/**
 * Crop fractions → whole pixels of a w×h image: edges floor/ceil outwards, at least 1 px, inside
 * the image. Mirrors FolioImagingModule.cropPng.
 */
export function cropToPixels(r: Rect, w: number, h: number): Rect {
  const W = Math.max(1, Math.floor(w));
  const H = Math.max(1, Math.floor(h));
  const x0 = clamp(Math.floor(r.x * W), 0, W - 1);
  const y0 = clamp(Math.floor(r.y * H), 0, H - 1);
  const x1 = clamp(Math.ceil((r.x + r.width) * W), x0 + 1, W);
  const y1 = clamp(Math.ceil((r.y + r.height) * H), y0 + 1, H);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Where an extracted PNG sits in the (decoded) source photo: `extractSignature` auto-crops to the
 * ink, so each extraction has its own offset and size.
 */
export type ExtractionFrame = {
  width: number;
  height: number;
  offsetX: number;
  offsetY: number;
  sourceWidth: number;
  sourceHeight: number;
};

const validFrame = (f: ExtractionFrame) =>
  posNum(f.width) && posNum(f.height) && posNum(f.sourceWidth) && posNum(f.sourceHeight);

/** Crop in fractions of an extraction → the same area in fractions of the source photo. */
export function cropToSource(r: Rect, f: ExtractionFrame): Rect {
  if (!validFrame(f)) {
    return r;
  }
  return {
    x: (f.offsetX + r.x * f.width) / f.sourceWidth,
    y: (f.offsetY + r.y * f.height) / f.sourceHeight,
    width: (r.width * f.width) / f.sourceWidth,
    height: (r.height * f.height) / f.sourceHeight,
  };
}

/**
 * A crop remembered in source-photo fractions → fractions of a (new) extraction: the part of it
 * that overlaps the new ink box. Null when the overlap is smaller than `min` (the crop no longer
 * fits this extraction and should be reset).
 */
export function cropFromSource(src: Rect, f: ExtractionFrame, min: CropMin): Rect | null {
  if (!validFrame(f)) {
    return null;
  }
  const left = (src.x * f.sourceWidth - f.offsetX) / f.width;
  const top = (src.y * f.sourceHeight - f.offsetY) / f.height;
  const right = ((src.x + src.width) * f.sourceWidth - f.offsetX) / f.width;
  const bottom = ((src.y + src.height) * f.sourceHeight - f.offsetY) / f.height;
  const l = Math.max(0, left);
  const t = Math.max(0, top);
  const r = Math.min(1, right);
  const b = Math.min(1, bottom);
  if (!(r - l >= min.width - 1e-9) || !(b - t >= min.height - 1e-9)) {
    return null;
  }
  return { x: l, y: t, width: r - l, height: b - t };
}

/** Swaps a signature's PNG (after a crop); everything else, including its place, is kept. */
export function replaceSignatureImage(
  list: Signature[],
  id: string,
  png: { uri: string; width: number; height: number },
): Signature[] {
  if (!png.uri.startsWith('file://') || !posNum(png.width) || !posNum(png.height)) {
    return list;
  }
  return list.map(s =>
    s.id === id ? { ...s, uri: png.uri, width: png.width, height: png.height } : s,
  );
}
