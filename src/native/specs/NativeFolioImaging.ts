import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

/**
 * Imaging layer bridge. Backed by OpenCV in
 * android/app/src/main/java/com/folio/scanner/imaging. All coordinates are in source-image pixel
 * space AFTER EXIF orientation has been applied.
 */
export type ImageInfo = {
  /** EXIF-corrected width in pixels. */
  width: number;
  height: number;
  mimeType: string;
};

export type DetectionResult = {
  found: boolean;
  /** 0..1 — heuristic confidence; UI treats < 0.5 as "low confidence". */
  confidence: number;
  /** [tlx, tly, trx, try, brx, bry, blx, bly]; empty when not found. */
  corners: number[];
};

export type WarpResult = {
  uri: string;
  width: number;
  height: number;
};

/**
 * Pixel geometry of an ID card sheet (see `idCardSheetGeometry` in src/domain/idcard.ts).
 * Card boxes share `left`; `tops[i]` is the top edge of the box for `imageUris[i]`.
 */
export type IdCardSheetOptions = {
  pageWidth: number;
  pageHeight: number;
  cardWidth: number;
  cardHeight: number;
  left: number;
  tops: number[];
};

/** Options for `extractSignature`. */
export type SignatureOptions = {
  /** '#RRGGBB' ink colour, or 'original' to keep the photographed ink colour. */
  inkColor: string;
  /** 0–1 (0.5 default): higher keeps fainter strokes, lower drops more paper texture. */
  sensitivity: number;
  /** true → persistent signature storage (files/folio/signatures); false → share cache (preview). */
  persist: boolean;
};

/**
 * `extractSignature` result: the PNG plus where its (auto-cropped) box sits in the decoded source
 * photo, so a user crop can be carried across re-extractions.
 */
export type SignatureResult = {
  uri: string;
  width: number;
  height: number;
  /** Top-left of the PNG in decoded-source pixels. */
  offsetX: number;
  offsetY: number;
  /** Decoded source size (EXIF-corrected, long edge ≤ 2000 px). */
  sourceWidth: number;
  sourceHeight: number;
};

/** Options for `cropPng`: a rectangle in fractions (0–1) of the image, origin top-left. */
export type CropOptions = {
  x: number;
  y: number;
  width: number;
  height: number;
  /** true → persistent signature storage (files/folio/signatures); false → share cache (preview). */
  persist: boolean;
};

export interface Spec extends TurboModule {
  getImageInfo(uri: string): Promise<ImageInfo>;
  detectDocument(uri: string): Promise<DetectionResult>;
  /** Perspective-corrects `uri` using `corners` (8 numbers) and writes a JPEG to app-private storage. */
  warpPerspective(uri: string, corners: number[], maxOutputEdge: number): Promise<WarpResult>;
  /** EXIF-corrected, downscaled JPEG for on-screen editing (cache). Never the source itself. */
  createPreview(uri: string, maxEdge: number): Promise<WarpResult>;
  /**
   * Applies `filter` ('original' | 'enhanced' | 'grayscale' | 'blackWhite') then a clockwise `rotation`
   * (0/90/180/270) to `uri` (the cropped master — never a previous filter output). `preview` writes to
   * cache (chip thumbnails); otherwise to persistent page storage.
   */
  processPage(
    uri: string,
    filter: string,
    rotation: number,
    maxEdge: number,
    preview: boolean,
  ): Promise<WarpResult>;
  /**
   * Draws 1–2 card images onto one white sheet of `pageWidth`×`pageHeight` px: each image is turned
   * landscape if portrait, fitted (never stretched) and centred inside its card box, with a light
   * grey cutting outline around the box. Writes a JPEG to the short-lived work cache.
   */
  composeIdCardPage(imageUris: string[], options: IdCardSheetOptions): Promise<WarpResult>;
  /**
   * Decodes the first QR code in an image (content:// or file://) with OpenCV QRCodeDetector: tries the
   * EXIF-corrected image (long edge ≤ 2400 px) and downscaled copies, each also with an added white
   * quiet zone. Resolves null when no QR code could be read.
   */
  decodeQrFromImage(uri: string): Promise<string | null>;
  /**
   * Writes a black-on-white PNG of a QR module matrix to the short-lived share cache.
   * `modules` is `size`×`size` '0'/'1' characters, row-major; `scale` px per module (1–64);
   * `margin` quiet-zone modules (0–16). The output edge, (size + 2·margin)·scale, must be ≤ 2048.
   */
  renderQrPng(size: number, modules: string, scale: number, margin: number): Promise<WarpResult>;
  /**
   * Signature background removal: decodes `uri` (long edge ≤ 2000 px), evens out the lighting,
   * thresholds the ink (Otsu shifted by `sensitivity`), drops specks, feathers the edges and crops
   * to the ink. Writes a transparent PNG (alpha = ink strength). Rejects E_NO_INK when nothing
   * that looks like ink is found.
   */
  extractSignature(uri: string, options: SignatureOptions): Promise<SignatureResult>;
  /**
   * Crops a PNG (alpha kept) to `options` (fractions of the image; edges rounded outwards to whole
   * pixels, at least 1 px) and writes a new PNG. The source file is never changed.
   */
  cropPng(uri: string, options: CropOptions): Promise<WarpResult>;
  getOpenCvVersion(): string;
}

export default TurboModuleRegistry.getEnforcing<Spec>('FolioImaging');
