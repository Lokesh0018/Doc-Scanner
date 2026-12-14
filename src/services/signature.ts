import NativeImaging, { type SignatureResult } from '../native/specs/NativeFolioImaging';
import { signatureFileName, type Rect } from '../domain/signatures';
import type { ImageFile } from './imaging';
import { saveFile, shareFile, type SaveOutcome } from './platform';

export type ExtractOptions = {
  /** '#RRGGBB' or 'original'. */
  inkColor: string;
  sensitivity: number;
  /** true → persistent signature storage; false → preview in the share cache. */
  persist: boolean;
};

/** Background removal → transparent PNG (see NativeFolioImaging.extractSignature). */
export const extractSignature = (uri: string, o: ExtractOptions): Promise<SignatureResult> =>
  NativeImaging.extractSignature(uri, o);

export type { SignatureResult };

/** Crops a signature PNG (alpha kept) to `crop` (fractions of the image) → a new PNG. */
export const cropSignaturePng = (uri: string, crop: Rect, persist: boolean): Promise<ImageFile> =>
  NativeImaging.cropPng(uri, {
    x: crop.x,
    y: crop.y,
    width: crop.width,
    height: crop.height,
    persist,
  });

/** True when the native module reported that no ink was found. */
export const isNoInkError = (e: unknown) => (e as { code?: string } | null)?.code === 'E_NO_INK';

export const shareSignaturePng = (uri: string, name: string) =>
  shareFile(uri, signatureFileName(name), 'image/png');

export const saveSignaturePng = (uri: string, name: string): Promise<SaveOutcome> =>
  saveFile(uri, signatureFileName(name), 'image/png');
