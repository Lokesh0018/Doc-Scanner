import type { CodegenTypes, HostComponent, ViewProps } from 'react-native';
import { codegenNativeComponent } from 'react-native';

export type DetectionEvent = Readonly<{
  /** A plausible document outline is visible in the current frame. */
  found: boolean;
  /** The outline has stayed put for ~0.5 s (good moment to capture). */
  stable: boolean;
  confidence: CodegenTypes.Double;
}>;

export type CameraReadyEvent = Readonly<{ hasFlash: boolean }>;
export type CameraErrorEvent = Readonly<{ code: string; message: string }>;
export type QrCodeEvent = Readonly<{ value: string }>;

export interface NativeProps extends ViewProps {
  /** Camera session is bound only while true (screen focused + app in foreground). */
  active?: CodegenTypes.WithDefault<boolean, false>;
  /** 'off' | 'auto' | 'on' */
  flashMode?: CodegenTypes.WithDefault<string, 'off'>;
  /** Run live OpenCV edge detection and draw the outline overlay. */
  detectEdges?: CodegenTypes.WithDefault<boolean, true>;
  /** 'document' (edge overlay + capture) or 'qr' (decode pairing QR codes). */
  scanMode?: CodegenTypes.WithDefault<string, 'document'>;
  onQrCode?: CodegenTypes.DirectEventHandler<QrCodeEvent>;
  onCameraReady?: CodegenTypes.DirectEventHandler<CameraReadyEvent>;
  onDetection?: CodegenTypes.DirectEventHandler<DetectionEvent>;
  onCameraError?: CodegenTypes.DirectEventHandler<CameraErrorEvent>;
}

export default codegenNativeComponent<NativeProps>('FolioCameraView') as HostComponent<NativeProps>;
