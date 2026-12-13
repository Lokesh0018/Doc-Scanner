import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export type CaptureResult = {
  /** file:// URI of the full-quality JPEG in app-private storage (EXIF orientation preserved). */
  uri: string;
  /** EXIF-corrected dimensions. */
  width: number;
  height: number;
};

/** Commands for the currently mounted FolioCameraView. */
export interface Spec extends TurboModule {
  capture(): Promise<CaptureResult>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('FolioCamera');
