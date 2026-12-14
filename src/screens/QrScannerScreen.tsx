import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, StatusBar, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Header } from '../components/Header';
import { IconButton } from '../components/IconButton';
import { QrResultSheet } from '../components/QrResultSheet';
import { Screen } from '../components/Screen';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import FolioCameraView from '../native/specs/FolioCameraViewNativeComponent';
import type { ScreenProps } from '../navigation/types';
import {
  checkCameraPermission,
  requestCameraPermission,
  type CameraPermission,
} from '../services/camera';
import { describeNativeError } from '../services/imaging';
import { haptic, pickImages } from '../services/platform';
import { decodeQrFromImage, recordQrScan } from '../services/qr';
import { immersive, layout, radius, space } from '../theme';
import { newId } from '../utils/format';

/** Full-screen QR scanner (OpenCV in the camera view) + "scan from photo", with a typed result sheet. */
export function QrScannerScreen({ navigation }: ScreenProps<'QrScanner'>) {
  const [permission, setPermission] = useState<CameraPermission | 'checking'>('checking');

  const recheck = useCallback(() => {
    checkCameraPermission()
      .then(p =>
        setPermission(prev => (p === 'granted' ? 'granted' : prev === 'checking' ? p : prev)),
      )
      .catch(() => setPermission('prompt'));
  }, []);
  useEffect(recheck, [recheck]);
  // Coming back from system Settings: re-check so "Open settings" → allow → return just works.
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => s === 'active' && recheck());
    return () => sub.remove();
  }, [recheck]);

  return (
    <LiveScanner navigation={navigation} permission={permission} setPermission={setPermission} />
  );
}

type Result = { raw: string; source: 'camera' | 'image' };

function LiveScanner({
  navigation,
  permission,
  setPermission,
}: Pick<ScreenProps<'QrScanner'>, 'navigation'> & {
  permission: CameraPermission | 'checking';
  setPermission: (p: CameraPermission) => void;
}) {
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const snackbar = useSnackbar();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [result, setResult] = useState<Result | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  // Remounting the camera view clears its "same code as last time" filter, so Scan again
  // can read the very same code again.
  const [scanKey, setScanKey] = useState(0);
  const handled = useRef(false);

  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setAppActive(s === 'active'));
    return () => sub.remove();
  }, []);

  const show = useCallback((raw: string, source: Result['source']) => {
    if (handled.current) {
      return;
    }
    handled.current = true;
    haptic();
    setResult({ raw, source });
    recordQrScan({ id: newId(), raw, at: Date.now(), source }).catch(() => {});
  }, []);

  const scanAgain = () => {
    handled.current = false;
    setResult(null);
    setCameraError(null);
    setScanKey(k => k + 1);
  };

  const fromPhoto = async () => {
    if (picking) {
      return;
    }
    setPicking(true);
    try {
      const [uri] = await pickImages(1);
      if (!uri) {
        return;
      }
      const raw = await decodeQrFromImage(uri);
      if (raw) {
        show(raw, 'image');
      } else {
        snackbar.show({
          message: 'No QR code found in that photo. Try a sharper, closer picture.',
          bottomOffset: 120,
        });
      }
    } catch (e) {
      snackbar.show({
        message: describeNativeError(e, 'Couldn’t read that photo.'),
        bottomOffset: 120,
      });
    } finally {
      setPicking(false);
    }
  };

  const granted = permission === 'granted';
  const bottomBar = (
    <View style={[styles.bottomBar, { paddingBottom: insets.bottom + space.lg }]}>
      <Text variant="label" color={immersive.text} align="center" accessibilityLiveRegion="polite">
        {!granted
          ? 'You can still read a QR code from a photo.'
          : result
          ? 'Code found'
          : 'Point the camera at a QR code'}
      </Text>
      <View style={styles.bottomRow}>
        <Button
          label="Scan from photo"
          icon="image"
          variant="immersive"
          loading={picking}
          disabled={!!result}
          onPress={fromPhoto}
          style={styles.flex}
        />
        <Button
          label="Create"
          icon="qr"
          variant="immersive"
          onPress={() => navigation.navigate('QrGenerator')}
          style={styles.flex}
        />
      </View>
    </View>
  );

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" />
      {granted ? (
        <FolioCameraView
          key={scanKey}
          style={StyleSheet.absoluteFill}
          active={focused && appActive && !result}
          scanMode="qr"
          detectEdges={false}
          onQrCode={e => show(e.nativeEvent.value, 'camera')}
          onCameraError={e => setCameraError(e.nativeEvent.message)}
        />
      ) : (
        <Screen tone="immersive" header={<View style={{ height: insets.top + 56 }} />}>
          <View style={styles.center}>
            {permission === 'checking' ? (
              <ActivityIndicator color={immersive.textSecondary} />
            ) : permission === 'blocked' ? (
              <EmptyState
                tone="immersive"
                icon="lock"
                title="Camera access is turned off"
                message="Allow the camera for My Doc Scanner in Settings → Permissions, then come back here."
              >
                <Button
                  label="Open settings"
                  variant="immersive"
                  onPress={() => Linking.openSettings()}
                  style={styles.stretch}
                />
              </EmptyState>
            ) : (
              <EmptyState
                tone="immersive"
                icon="qr"
                title={permission === 'denied' ? 'Camera access was denied' : 'Allow camera access'}
                message="The camera is used only while this screen is open. Nothing is recorded or uploaded."
              >
                <Button
                  label={permission === 'denied' ? 'Try again' : 'Allow camera'}
                  onPress={async () => setPermission(await requestCameraPermission())}
                  style={styles.stretch}
                />
              </EmptyState>
            )}
          </View>
        </Screen>
      )}

      {granted ? (
        <View style={styles.frameWrap} pointerEvents="none">
          <View
            style={[styles.frame, result ? styles.frameFound : null]}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
        </View>
      ) : null}

      {cameraError && granted ? (
        <View style={styles.errorBox}>
          <EmptyState
            tone="immersive"
            icon="alert"
            title="Camera unavailable"
            message={cameraError}
          >
            <Button label="Try again" variant="immersive" onPress={scanAgain} />
          </EmptyState>
        </View>
      ) : null}

      <View style={styles.topBar}>
        <Header
          tone="immersive"
          title="Scan QR code"
          onBack={() => navigation.goBack()}
          backIcon="close"
          backLabel="Close scanner"
          actions={
            <IconButton
              icon="history"
              label="Scan history"
              variant="immersive"
              onPress={() => navigation.navigate('QrHistory')}
            />
          }
        />
      </View>

      {bottomBar}

      <QrResultSheet raw={result?.raw ?? null} onClose={scanAgain} onScanAgain={scanAgain} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: immersive.bg },
  flex: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', paddingBottom: 160 },
  stretch: { alignSelf: 'stretch' },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: immersive.topScrim,
  },
  frameWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 120,
  },
  frame: {
    width: 248,
    height: 248,
    borderRadius: radius.lg,
    borderWidth: 3,
    borderColor: 'rgba(242,245,249,0.85)',
  },
  frameFound: { borderColor: immersive.detect },
  errorBox: {
    position: 'absolute',
    left: space.xl,
    right: space.xl,
    top: '25%',
    backgroundColor: immersive.surface,
    borderRadius: radius.lg,
  },
  bottomBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    gap: space.md,
    paddingTop: space.lg,
    paddingHorizontal: layout.gutter,
    backgroundColor: immersive.surface,
  },
  bottomRow: { flexDirection: 'row', gap: space.sm },
});
