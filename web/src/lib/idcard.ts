/**
 * ID card sheet: front + back of an ID-1 card (ISO/IEC 7810: 85.6 × 54 mm) at true size on one A4
 * page. Same layout maths as the phone (src/domain/idcard.ts).
 */
export const ID1_WIDTH_MM = 85.6;
export const ID1_HEIGHT_MM = 54;
export const ID1_ASPECT = ID1_WIDTH_MM / ID1_HEIGHT_MM;
/** Vertical gap between the front and the back card. */
export const ID_CARD_GAP_MM = 30;
export const A4_MM = { widthMm: 210, heightMm: 297 } as const;
/** Final sheet resolution. */
export const ID_SHEET_DPI = 300;

export const mmToPx = (mm: number, dpi: number) => Math.round((mm / 25.4) * dpi);

export type IdCardSheetGeometry = {
  pageWidth: number;
  pageHeight: number;
  cardWidth: number;
  cardHeight: number;
  /** Left edge shared by both cards (horizontally centred). */
  left: number;
  /** Top of each card box: front, back. */
  tops: number[];
};

/** Pixel geometry of the A4 sheet at `dpi`: front in the upper half, back in the lower, the pair centred. */
export function idCardSheetGeometry(dpi: number, cardCount: 1 | 2 = 2, paper = A4_MM): IdCardSheetGeometry {
  const pageWidth = mmToPx(paper.widthMm, dpi);
  const pageHeight = mmToPx(paper.heightMm, dpi);
  const cardWidth = mmToPx(ID1_WIDTH_MM, dpi);
  const cardHeight = mmToPx(ID1_HEIGHT_MM, dpi);
  const gap = mmToPx(ID_CARD_GAP_MM, dpi);
  const left = Math.round((pageWidth - cardWidth) / 2);
  const frontTop = Math.round((pageHeight - (2 * cardHeight + gap)) / 2);
  const tops = cardCount === 2 ? [frontTop, frontTop + cardHeight + gap] : [frontTop];
  return { pageWidth, pageHeight, cardWidth, cardHeight, left, tops };
}

export type FitMode = 'fit' | 'fill';

/**
 * Where to draw an image of `img` size (already rotated) inside `box`: "fit" shows the whole image
 * (letterboxed on white), "fill" covers the card and crops the overflow, centred.
 */
export function placeImage(img: { w: number; h: number }, box: { w: number; h: number }, mode: FitMode) {
  const s = mode === 'fill' ? Math.max(box.w / img.w, box.h / img.h) : Math.min(box.w / img.w, box.h / img.h);
  const w = img.w * s;
  const h = img.h * s;
  return { x: (box.w - w) / 2, y: (box.h - h) / 2, w, h };
}

/** "ID card 2026-12-14". */
export function defaultIdCardTitle(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `ID card ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
