import NativePlatform from '../native/specs/NativeFolioPlatform';

/** Maximum photos per import. The Photo Picker may enforce a lower system limit. */
export const MAX_IMPORT = 50;

export async function pickImages(max = MAX_IMPORT): Promise<string[]> {
  return NativePlatform.pickImages(max);
}

export type SaveOutcome =
  | { status: 'saved'; uri: string; displayName: string }
  | { status: 'cancelled' };

export async function saveDocument(sourceUri: string, fileName: string): Promise<SaveOutcome> {
  const r = await NativePlatform.saveDocument(sourceUri, `${fileName}.pdf`, 'application/pdf');
  if (r.status === 'saved') {
    return { status: 'saved', uri: r.uri, displayName: r.displayName || `${fileName}.pdf` };
  }
  return { status: 'cancelled' };
}

export const getTempUsage = () => NativePlatform.getTempUsage();
export const clearTemp = (keepUris: string[] = []) => NativePlatform.clearTemp(keepUris);

export const readPreferences = () => NativePlatform.readPreferences();
export const readState = (key: string) => NativePlatform.readState(key);
export const writeState = (key: string, json: string) => NativePlatform.writeState(key, json);
export const importImage = (uri: string) => NativePlatform.importImage(uri);
export const fileExists = (uri: string) => NativePlatform.fileExists(uri);
export const writePreferences = (json: string) => NativePlatform.writePreferences(json);

export const addToLibrary = (stagedUri: string) => NativePlatform.addToLibrary(stagedUri);
export const deleteLibraryFile = (uri: string) => NativePlatform.deleteLibraryFile(uri);
export const getLibraryUsage = () => NativePlatform.getLibraryUsage();
export const sharePdf = (uri: string, title: string) => NativePlatform.sharePdf(uri, title);
export const openPdf = (uri: string) => NativePlatform.openPdf(uri);
export const shareFile = (uri: string, title: string, mimeType: string) =>
  NativePlatform.shareFile(uri, title, mimeType);
export const openFile = (uri: string, mimeType: string) => NativePlatform.openFile(uri, mimeType);

/** SAF "save as" for any app-private file (e.g. a PNG); `fileName` includes the extension. */
export async function saveFile(
  sourceUri: string,
  fileName: string,
  mimeType: string,
): Promise<SaveOutcome> {
  const r = await NativePlatform.saveDocument(sourceUri, fileName, mimeType);
  if (r.status === 'saved') {
    return { status: 'saved', uri: r.uri, displayName: r.displayName || fileName };
  }
  return { status: 'cancelled' };
}

/** Clipboard (RN core's Clipboard is deprecated). `sensitive` hides it from Android 13+ previews. */
export const copyText = (text: string, sensitive = false) =>
  NativePlatform.copyText(text, sensitive);

/** Light confirmation haptic; silently does nothing where unsupported. */
export function haptic() {
  try {
    NativePlatform.haptic();
  } catch {
    // best-effort
  }
}
