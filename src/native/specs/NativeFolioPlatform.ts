import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export type SaveResult = {
  /** 'saved' | 'cancelled' */
  status: string;
  /** content:// URI chosen by the user; empty when cancelled. */
  uri: string;
  displayName: string;
};

/**
 * Platform layer bridge (Kotlin: com.folio.scanner.platform.FolioPlatformModule).
 * Share / open / app-settings are added in Phases 2 and 6 alongside the screens that use them.
 */
export interface Spec extends TurboModule {
  /** Opens the Android Photo Picker (images only). Resolves [] when cancelled. */
  pickImages(maxItems: number): Promise<string[]>;
  /**
   * Opens the system "save as" dialog (SAF ACTION_CREATE_DOCUMENT) and copies `sourceUri`
   * (an app-private file) to the chosen destination. Resolves only after the stream is fully
   * written and closed. A failed write deletes the partially written document.
   */
  saveDocument(sourceUri: string, suggestedName: string, mimeType: string): Promise<SaveResult>;
  /** Bytes used by app-private temporary files (session images, renders, staged PDFs). */
  getTempUsage(): Promise<number>;
  /** Deletes app-private temporary files that are not part of `keepUris`. */
  clearTemp(keepUris: string[]): Promise<void>;
  /** Small settings blob persisted in app-private SharedPreferences. '' when unset. */
  readPreferences(): Promise<string>;
  writePreferences(json: string): Promise<void>;
  /** Small app-state blobs (e.g. the unfinished scan session) in app-private storage. */
  readState(key: string): Promise<string>;
  writeState(key: string, json: string): Promise<void>;
  /**
   * Copies a picked image (content:// with a temporary grant) byte-for-byte into app-private
   * storage so it survives after the grant ends. The source is never modified.
   */
  importImage(uri: string): Promise<string>;
  /** Copies a staged PDF into the persistent in-app library. Returns its file:// URI. */
  addToLibrary(stagedUri: string): Promise<string>;
  /** Deletes a library PDF (only files inside the library folder). */
  deleteLibraryFile(uri: string): Promise<void>;
  /** Bytes used by saved library PDFs. */
  getLibraryUsage(): Promise<number>;
  /** Android share sheet for a PDF (app file via FileProvider, or a content:// URI). */
  sharePdf(uri: string, title: string): Promise<void>;
  /** Opens a PDF in an installed viewer. Resolves false when no app can open PDFs. */
  openPdf(uri: string): Promise<boolean>;
  /** Generic share/open for any library file (PDF or image) with an explicit MIME type. */
  shareFile(uri: string, title: string, mimeType: string): Promise<void>;
  openFile(uri: string, mimeType: string): Promise<boolean>;
  /** Whether a file:// URI managed by the app still exists. */
  fileExists(uri: string): Promise<boolean>;
  /**
   * Puts plain text on the system clipboard. `sensitive` marks it as sensitive so Android 13+ hides
   * it from the clipboard preview (e.g. Wi-Fi passwords).
   */
  copyText(text: string, sensitive: boolean): Promise<void>;
  /** Light confirmation haptic (view haptic feedback: no VIBRATE permission). Best-effort no-op. */
  haptic(): void;
}

export default TurboModuleRegistry.getEnforcing<Spec>('FolioPlatform');
