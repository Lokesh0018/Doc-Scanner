/**
 * Domain models (plan §2 "Suggested data models").
 * URIs are platform references (content:// or file://), never assumed to be plain paths.
 */
export type Point = { x: number; y: number };

export type Quad = {
  topLeft: Point;
  topRight: Point;
  bottomRight: Point;
  bottomLeft: Point;
};

export type Rotation = 0 | 90 | 180 | 270;

export type PageFilter = 'original' | 'enhanced' | 'grayscale' | 'blackWhite';

export type PageStatus = 'imported' | 'detected' | 'edited' | 'ready' | 'error';

export type ScanPage = {
  id: string;
  /** Original image reference. Never modified. */
  sourceUri: string;
  /** Perspective-corrected master (Phase 3). Filters are always derived from this, never stacked. */
  croppedUri?: string;
  /** Final processed output in app-private storage (crop + rotation + filter). */
  processedUri?: string;
  /** Which master/filter/rotation produced `processedUri` (see outputKey). Stale when it differs. */
  processedKey?: string;
  /** Source dimensions in pixels, after EXIF orientation is applied. */
  width: number;
  height: number;
  rotation: Rotation;
  filter: PageFilter;
  /** Crop corners in source-image pixel space. */
  corners?: Quad;
  status: PageStatus;
  errorMessage?: string;
};

/** 'idcard': front/back of an ID card, exported as one true-size sheet (see domain/idcard.ts). */
export type SessionKind = 'document' | 'idcard';

export type ScanSession = {
  id: string;
  title: string;
  pages: ScanPage[];
  createdAt: number;
  /** Absent in sessions persisted before ID mode existed; treated as 'document'. */
  kind?: SessionKind;
};

export type PageSize = 'A4' | 'LETTER' | 'ORIGINAL';
export type ExportQuality = 'high' | 'balanced' | 'small';
export type PageOrientation = 'auto' | 'portrait' | 'landscape';

export type PdfExportOptions = {
  fileName: string;
  pageSize: PageSize;
  quality: ExportQuality;
  orientation: PageOrientation;
};

export type Preferences = {
  defaultPageSize: PageSize;
  defaultQuality: ExportQuality;
  defaultFilter: PageFilter;
};

export const DEFAULT_PREFERENCES: Preferences = {
  defaultPageSize: 'A4',
  defaultQuality: 'balanced',
  defaultFilter: 'enhanced',
};
