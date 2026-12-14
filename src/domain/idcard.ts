import type { PageSize, ScanSession } from './types';

/**
 * ID card scan mode: front + back of an ID-1 card (ISO/IEC 7810: 85.6 × 54 mm) printed on one
 * page at true size. Pure layout maths — the native side only draws the rectangles computed here.
 */
export const ID1_WIDTH_MM = 85.6;
export const ID1_HEIGHT_MM = 54;
/** ≈ 1.585 — landscape width / height of an ID-1 card. */
export const ID1_ASPECT = ID1_WIDTH_MM / ID1_HEIGHT_MM;

/** Vertical gap between the front and back card on the page. */
export const ID_CARD_GAP_MM = 30;

const MM_PER_INCH = 25.4;

/**
 * Must equal `PdfComposer.ORIGINAL_DPI` (Kotlin): for the "Original" page size the PDF page is sized
 * as if the image were at this DPI, so rendering the sheet at this DPI keeps cards at true size.
 */
export const ORIGINAL_PAGE_DPI = 200;

export type IdCardPaper = { widthMm: number; heightMm: number; dpi: number };

/** Paper the ID sheet is drawn on for the chosen export page size (always portrait). */
export function idCardPaper(pageSize: PageSize): IdCardPaper {
  switch (pageSize) {
    case 'LETTER':
      return { widthMm: 215.9, heightMm: 279.4, dpi: 300 };
    case 'ORIGINAL':
      return { widthMm: 210, heightMm: 297, dpi: ORIGINAL_PAGE_DPI };
    case 'A4':
    default:
      return { widthMm: 210, heightMm: 297, dpi: 300 };
  }
}

export const mmToPx = (mm: number, dpi: number) => Math.round((mm / MM_PER_INCH) * dpi);

/** Pixel geometry of the composed sheet; passed verbatim to `composeIdCardPage`. */
export type IdCardSheetGeometry = {
  pageWidth: number;
  pageHeight: number;
  cardWidth: number;
  cardHeight: number;
  /** Left edge shared by both cards (horizontally centred). */
  left: number;
  /** Top edge of each card box, in input order (front, back). */
  tops: number[];
};

/**
 * Card boxes on the sheet. Two cards: front in the upper half, back in the lower half, the pair
 * centred vertically with `ID_CARD_GAP_MM` between them. One card: same place as a front.
 */
export function idCardSheetGeometry(paper: IdCardPaper, cardCount: 1 | 2): IdCardSheetGeometry {
  const { dpi } = paper;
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

/**
 * The combined ID sheet is used only for an ID session holding one (single-sided card) or two
 * (front + back) pages. Anything more falls back to the normal one-image-per-page document.
 */
export function usesIdCardLayout(session: Pick<ScanSession, 'kind' | 'pages'> | null): boolean {
  return (
    !!session && session.kind === 'idcard' && session.pages.length >= 1 && session.pages.length <= 2
  );
}

/** Default title for an ID scan: "ID card 2026-12-14". */
export function defaultIdCardTitle(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `ID card ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Camera step label for the number of sides captured so far in this ID scan. */
export function idCardStep(capturedCount: number): 'front' | 'back' | 'done' {
  return capturedCount <= 0 ? 'front' : capturedCount === 1 ? 'back' : 'done';
}
