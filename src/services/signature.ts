import NativeImaging from '../native/specs/NativeFolioImaging';
import { signatureFileName } from '../domain/signatures';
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
export const extractSignature = (uri: string, o: ExtractOptions): Promise<ImageFile> =>
  NativeImaging.extractSignature(uri, o);

/** True when the native module reported that no ink was found. */
export const isNoInkError = (e: unknown) => (e as { code?: string } | null)?.code === 'E_NO_INK';

export const shareSignaturePng = (uri: string, name: string) =>
  shareFile(uri, signatureFileName(name), 'image/png');

export const saveSignaturePng = (uri: string, name: string): Promise<SaveOutcome> =>
  saveFile(uri, signatureFileName(name), 'image/png');
