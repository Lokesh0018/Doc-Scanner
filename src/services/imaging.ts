import NativeImaging from '../native/specs/NativeFolioImaging';
import { quadFromArray, quadToArray } from '../domain/geometry';
import type { IdCardSheetGeometry } from '../domain/idcard';
import type { PageFilter, Quad, Rotation } from '../domain/types';

export type ImageInfo = { width: number; height: number; mimeType: string };

export const getImageInfo = (uri: string): Promise<ImageInfo> => NativeImaging.getImageInfo(uri);

export type Detection = { quad: Quad | null; confidence: number };

export type ImageFile = { uri: string; width: number; height: number };

export const processPage = (
  uri: string,
  filter: PageFilter,
  rotation: Rotation,
  maxEdge: number,
  preview = false,
): Promise<ImageFile> => NativeImaging.processPage(uri, filter, rotation, maxEdge, preview);

export const createPreview = (uri: string, maxEdge: number): Promise<ImageFile> =>
  NativeImaging.createPreview(uri, maxEdge);

/** Combines front (+ back) card images into one true-size sheet image in the work cache. */
export const composeIdCardPage = (
  imageUris: string[],
  geometry: IdCardSheetGeometry,
): Promise<ImageFile> => NativeImaging.composeIdCardPage(imageUris, geometry);

/** Perspective-corrects `uri` (source pixel space corners) into a new app-private JPEG. */
export const warpPerspective = (uri: string, q: Quad, maxOutputEdge = 3508): Promise<ImageFile> =>
  NativeImaging.warpPerspective(uri, quadToArray(q), maxOutputEdge);

export async function detectDocument(uri: string): Promise<Detection> {
  const r = await NativeImaging.detectDocument(uri);
  return { quad: r.found ? quadFromArray(r.corners) : null, confidence: r.confidence };
}

/** Error codes raised by the native imaging/PDF modules, mapped to user-facing copy. */
export function describeNativeError(e: unknown, fallback: string): string {
  const code = (e as { code?: string } | null)?.code;
  switch (code) {
    case 'E_DECODE':
      return 'This image format isn’t supported or the file is damaged.';
    case 'E_MEMORY':
      return 'This image is too large to process on this device.';
    case 'E_WRITE':
      return 'The file couldn’t be written to the chosen location. Try another folder.';
    case 'E_SAVE_UI':
      return 'No file manager is available to choose a save location.';
    case 'E_PERMISSION':
      return 'Access to this photo has expired. Pick it again.';
    case 'E_IMPORT':
      return 'This photo couldn’t be copied into the app.';
    case 'E_CAPTURE':
      return 'The photo couldn’t be taken. Try again.';
    case 'E_NOT_READY':
      return 'The camera isn’t ready yet.';
    case 'E_PICKER':
      return 'The photo picker isn’t available on this device.';
    default:
      return fallback;
  }
}
