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
  getOpenCvVersion(): string;
}

export default TurboModuleRegistry.getEnforcing<Spec>('FolioImaging');
