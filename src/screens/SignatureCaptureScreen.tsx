import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Header } from '../components/Header';
import { IconButton } from '../components/IconButton';
import { Screen } from '../components/Screen';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import FolioCameraView from '../native/specs/FolioCameraViewNativeComponent';
import type { ScreenProps } from '../navigation/types';
import {
  capturePhoto,
  checkCameraPermission,
  requestCameraPermission,
  type CameraPermission,
} from '../services/camera';
import { describeNativeError } from '../services/imaging';
import { pickImages } from '../services/platform';
import { immersive, radius, space } from '../theme';

/** Photograph a signature on paper, then hand it to the background-removal editor. */
export function SignatureCaptureScreen({ navigation }: ScreenProps<'SignatureCapture'>) {
  const [permission, setPermission] = useState<CameraPermission | 'checking'>('checking');

  const recheck = useCallback(() => {
    checkCameraPermission()
      .then(p =>
        setPermission(prev => (p === 'granted' ? 'granted' : prev === 'checking' ? p : prev)),
      )
      .catch(() => setPermission('prompt'));
  }, []);

  useEffect(recheck, [recheck]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', s => s === 'active' && recheck());
    return () => sub.remove();
  }, [recheck]);

  if (permission === 'granted') {
    return <LiveSignatureCamera navigation={navigation} />;
  }

  return (
    <Screen
      tone="immersive"
      header={
        <Header
          tone="immersive"
          onBack={() => navigation.goBack()}
          backIcon="close"
          backLabel="Close camera"
        />
      }
    >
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
            icon="camera"
            title={permission === 'denied' ? 'Camera access was denied' : 'Allow camera access'}
            message="The camera is used only while this screen is open. Photos stay on your phone."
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
  );
}

function LiveSignatureCamera({ navigation }: Pick<ScreenProps<'SignatureCapture'>, 'navigation'>) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const isFocused = useIsFocused();
  const snackbar = useSnackbar();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [restartKey, setRestartKey] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setAppActive(s === 'active'));
    return () => sub.remove();
  }, []);

  const active = isFocused && appActive && !error;
  const disabled = !ready || capturing;

  const shoot = async () => {
    if (busy.current || disabled) {
      return;
    }
    busy.current = true;
    setCapturing(true);
    try {
      const photo = await capturePhoto();
      navigation.replace('SignatureEditor', { sourceUri: photo.uri, deleteSource: true });
    } catch (e) {
      snackbar.show({ message: describeNativeError(e, 'The photo couldn’t be taken. Try again.') });
    } finally {
      busy.current = false;
      setCapturing(false);
    }
  };

  const gallery = async () => {
    try {
      const [uri] = await pickImages(1);
      if (uri) {
        navigation.replace('SignatureEditor', { sourceUri: uri });
      }
    } catch (e) {
      snackbar.show({ message: describeNativeError(e, 'The photo couldn’t be opened.') });
    }
  };

  // Wide guide frame (signatures are wider than tall).
  const frameW = Math.min(width - 2 * space.xxl, 520);
  const frameH = frameW / 2.2;

  return (
    <View style={styles.root}>
      <FolioCameraView
        key={restartKey}
        style={StyleSheet.absoluteFill}
        active={active}
        flashMode="off"
        detectEdges={false}
        onCameraReady={() => {
          setReady(true);
          setError(null);
        }}
        onCameraError={e => {
          setReady(false);
          setError(e.nativeEvent.message);
        }}
      />

      {!error ? (
        <View style={styles.guideWrap} pointerEvents="none">
          <View style={[styles.guide, { width: frameW, height: frameH }]} />
          <View style={styles.caption} accessibilityLiveRegion="polite">
            <Text variant="label" color={immersive.text} align="center">
              {ready ? 'Sign on white paper, fill the frame' : 'Starting camera…'}
            </Text>
          </View>
        </View>
      ) : (
        <View style={styles.errorBox}>
          <EmptyState tone="immersive" icon="alert" title="Camera unavailable" message={error}>
            <Button
              label="Try again"
              variant="immersive"
              onPress={() => {
                setError(null);
                setRestartKey(k => k + 1);
              }}
              style={styles.stretch}
            />
          </EmptyState>
        </View>
      )}

      <View style={[styles.topBar, { paddingTop: insets.top }]}>
        <IconButton
          icon="close"
          label="Close camera"
          variant="immersive"
          onPress={() => navigation.goBack()}
        />
        <Text variant="headline" color={immersive.text}>
          Scan signature
        </Text>
      </View>

      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + space.lg }]}>
        <View style={styles.side} />
        <Pressable
          onPress={shoot}
          disabled={disabled}
          accessibilityRole="button"
          accessibilityLabel="Capture signature"
          accessibilityState={{ disabled, busy: capturing }}
          style={({ pressed }) => [styles.shutter, (pressed || capturing) && styles.shutterPressed]}
        >
          <View style={[styles.shutterInner, disabled && !capturing && styles.shutterDisabled]}>
            {capturing ? <ActivityIndicator color={immersive.bg} /> : null}
          </View>
        </Pressable>
        <View style={[styles.side, styles.sideRight]}>
          <IconButton
            icon="image"
            label="Import from gallery"
            variant="immersive"
            onPress={gallery}
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: immersive.bg },
  center: { flex: 1, justifyContent: 'center', paddingBottom: space.giant },
  stretch: { alignSelf: 'stretch' },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.xs,
    paddingBottom: space.sm,
    backgroundColor: immersive.topScrim,
  },
  guideWrap: {
    position: 'absolute',
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.lg,
    paddingBottom: 120,
  },
  guide: {
    borderWidth: 2,
    borderRadius: radius.lg,
    borderColor: 'rgba(242,245,249,0.85)',
    borderStyle: 'dashed',
  },
  caption: {
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.full,
    backgroundColor: 'rgba(5,14,28,0.72)',
  },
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
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: space.lg,
    paddingHorizontal: space.xl,
    backgroundColor: immersive.surface,
  },
  side: { flex: 1, alignItems: 'flex-start' },
  sideRight: { alignItems: 'flex-end' },
  shutter: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    borderColor: immersive.text,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterPressed: { transform: [{ scale: 0.94 }] },
  shutterInner: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: immersive.text,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterDisabled: { opacity: 0.4 },
});
