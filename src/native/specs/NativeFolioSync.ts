import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export type HttpResult = { status: number; body: string };
export type DownloadResult = { uri: string; byteSize: number; sha256: string };
export type NetworkState = { online: boolean; metered: boolean };

/**
 * Cloud sync plumbing (Kotlin: com.folio.scanner.sync.FolioSyncModule). File bytes stay native:
 * uploads read chunks straight from disk, downloads stream to disk and are hashed on the way.
 *
 * Events (DeviceEventEmitter):
 *   FolioNetwork          {online, metered}
 *   FolioTransferProgress {jobId, done, total}
 */
export interface Spec extends TurboModule {
  /** Encrypted with an AES-256-GCM key held in the Android Keystore (never exportable). */
  secureSet(key: string, value: string): Promise<void>;
  /** '' when absent or undecryptable. */
  secureGet(key: string): Promise<string>;
  secureDelete(key: string): Promise<void>;

  sha256File(uri: string): Promise<string>;
  /** PUT bytes [offset, offset+length) of a local file with Content-Range. */
  uploadChunk(
    url: string,
    token: string,
    fileUri: string,
    offset: number,
    length: number,
    total: number,
  ): Promise<HttpResult>;
  /** PUT a whole small local file (thumbnails). */
  putFile(url: string, token: string, fileUri: string, contentType: string): Promise<HttpResult>;
  /**
   * Streams a GET to a new file in the app library, hashing as it goes. Rejects (and deletes the
   * partial file) on HTTP errors, size mismatch or checksum mismatch.
   */
  download(
    url: string,
    token: string,
    extension: string,
    expectedSize: number,
    expectedSha256: string,
    jobId: string,
  ): Promise<DownloadResult>;

  getNetworkState(): Promise<NetworkState>;
  /** Size in bytes of an app-private file (file:// URI). */
  fileSize(fileUri: string): Promise<number>;
  /** Installed app version (self-hosted updates). */
  getAppVersion(): Promise<{ versionCode: number; versionName: string }>;
  /** Downloads an update APK (no auth) to a private file; resolves only if size and SHA-256 match. */
  downloadUpdate(
    url: string,
    expectedSize: number,
    expectedSha256: string,
    jobId: string,
  ): Promise<string>;
  /** Opens the system installer for the downloaded update: 'started' | 'needs_permission'. */
  installUpdate(): Promise<string>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

export default TurboModuleRegistry.getEnforcing<Spec>('FolioSync');
