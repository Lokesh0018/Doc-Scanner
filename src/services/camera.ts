import { PermissionsAndroid } from 'react-native';
import NativeCamera, { type CaptureResult } from '../native/specs/NativeFolioCamera';

export type CameraPermission = 'granted' | 'prompt' | 'denied' | 'blocked';

export async function checkCameraPermission(): Promise<'granted' | 'prompt'> {
  const ok = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CAMERA);
  return ok ? 'granted' : 'prompt';
}

/** Shows the system dialog. 'blocked' = "Don't ask again" / permanently denied → only Settings can fix it. */
export async function requestCameraPermission(): Promise<CameraPermission> {
  const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA);
  if (r === PermissionsAndroid.RESULTS.GRANTED) {
    return 'granted';
  }
  return r === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN ? 'blocked' : 'denied';
}

export const capturePhoto = (): Promise<CaptureResult> => NativeCamera.capture();
