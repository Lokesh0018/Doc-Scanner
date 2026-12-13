import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Image,
  Linking,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePreferences } from '../app/PreferencesProvider';
import { useSession } from '../app/SessionProvider';
import { useImportFromGallery } from '../app/useImport';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Header } from '../components/Header';
import { Icon } from '../components/Icon';
import { IconButton } from '../components/IconButton';
import { Screen } from '../components/Screen';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import type { ScanPage } from '../domain/types';
import FolioCameraView from '../native/specs/FolioCameraViewNativeComponent';
import { HOME_ROUTE, type ScreenProps } from '../navigation/types';
import {
  capturePhoto,
  checkCameraPermission,
  requestCameraPermission,
  type CameraPermission,
} from '../services/camera';
import { describeNativeError } from '../services/imaging';
import { immersive, radius, space } from '../theme';
import { newId } from '../utils/format';

type FlashMode = 'off' | 'auto' | 'on';
const FLASH_ORDER: FlashMode[] = ['off', 'auto', 'on'];
const FLASH_LABEL: Record<FlashMode, string> = {
  off: 'Flash off',
  auto: 'Flash auto',
  on: 'Flash on',
};

type Detection = { found: boolean; stable: boolean };

export function CameraScreen({ navigation }: ScreenProps<'Camera'>) {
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

  if (permission === 'granted') {
    return <LiveCamera navigation={navigation} />;
  }

  const ask = async () => setPermission(await requestCameraPermission());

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
              onPress={ask}
              style={styles.stretch}
            />
          </EmptyState>
        )}
      </View>
    </Screen>
  );
}

function LiveCamera({ navigation }: Pick<ScreenProps<'Camera'>, 'navigation'>) {
  const insets = useSafeAreaInsets();
  const isFocused = useIsFocused();
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const { ensureSession, addPages } = useSession();
  const { prefs } = usePreferences();
  const snackbar = useSnackbar();
  const gallery = useImportFromGallery();

  const [ready, setReady] = useState(false);
  const [hasFlash, setHasFlash] = useState(false);
  const [flash, setFlash] = useState<FlashMode>('off');
  const [detection, setDetection] = useState<Detection>({ found: false, stable: false });
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [captured, setCaptured] = useState<ScanPage[]>([]);
  const [restartKey, setRestartKey] = useState(0);
  const busy = useRef(false);

  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setAppActive(s === 'active'));
    return () => sub.remove();
  }, []);

  const active = isFocused && appActive && !error;

  const shoot = async () => {
    if (busy.current || !ready) {
      return;
    }
    busy.current = true;
    setCapturing(true);
    try {
      const photo = await capturePhoto();
      const page: ScanPage = {
        id: newId(),
        sourceUri: photo.uri,
        width: photo.width,
        height: photo.height,
        rotation: 0,
        filter: prefs.defaultFilter,
        status: 'imported',
      };
      ensureSession();
      addPages([page]);
      setCaptured(prev => [...prev, page]);
    } catch (e) {
      snackbar.show({ message: describeNativeError(e, 'The photo couldn’t be taken. Try again.') });
    } finally {
      busy.current = false;
      setCapturing(false);
    }
  };

  const review = () => {
    if (captured.length === 0) {
      return;
    }
    navigation.reset({
      index: 2,
      routes: [
        HOME_ROUTE,
        { name: 'Pages' },
        { name: 'Crop', params: { pageIds: captured.map(p => p.id), index: 0 } },
      ],
    });
  };

  const close = () => {
    if (captured.length > 0) {
      // Captures are already in the scan; land on the page manager instead of losing context.
      navigation.reset({ index: 1, routes: [HOME_ROUTE, { name: 'Pages' }] });
    } else {
      navigation.goBack();
    }
  };

  const caption = error
    ? null
    : !ready
    ? 'Starting camera…'
    : detection.stable
    ? 'Hold still · ready to capture'
    : detection.found
    ? 'Hold steady'
    : 'Point at a document';

  const last = captured[captured.length - 1];

  return (
    <View style={styles.root}>
      <FolioCameraView
        key={restartKey}
        style={StyleSheet.absoluteFill}
        active={active}
        flashMode={flash}
        detectEdges
        onCameraReady={e => {
          setReady(true);
          setError(null);
          setHasFlash(e.nativeEvent.hasFlash);
        }}
        onDetection={e =>
          setDetection({ found: e.nativeEvent.found, stable: e.nativeEvent.stable })
        }
        onCameraError={e => {
          setReady(false);
          setError({ code: e.nativeEvent.code, message: e.nativeEvent.message });
        }}
      />

      <View style={[styles.topBar, { paddingTop: insets.top }]}>
        <IconButton icon="close" label="Close camera" variant="immersive" onPress={close} />
        <View style={styles.flex} />
        {hasFlash ? (
          <Pressable
            onPress={() => setFlash(f => FLASH_ORDER[(FLASH_ORDER.indexOf(f) + 1) % 3])}
            accessibilityRole="button"
            accessibilityLabel={`${FLASH_LABEL[flash]}. Double tap to change`}
            style={styles.flashBtn}
          >
            <Icon name={flash === 'off' ? 'flashOff' : 'flash'} color={immersive.text} size={22} />
            <Text variant="caption" color={immersive.text}>
              {flash === 'auto' ? 'Auto' : flash === 'on' ? 'On' : 'Off'}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {error ? (
        <View style={styles.errorBox}>
          <EmptyState
            tone="immersive"
            icon="alert"
            title="Camera unavailable"
            message={error.message}
          >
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
      ) : caption ? (
        <View style={styles.captionWrap} pointerEvents="none">
          <View style={styles.caption} accessibilityLiveRegion="polite">
            <Text variant="label" color={immersive.text}>
              {caption}
            </Text>
          </View>
        </View>
      ) : null}

      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + space.lg }]}>
        <View style={styles.side}>
          {last ? (
            <Pressable
              onPress={review}
              accessibilityRole="button"
              accessibilityLabel={`Review ${captured.length} captured ${
                captured.length === 1 ? 'page' : 'pages'
              }`}
              style={styles.thumbBtn}
            >
              <Image source={{ uri: last.sourceUri }} style={styles.thumb} resizeMethod="resize" />
              <View style={styles.count}>
                <Text variant="caption" color="#FFFFFF" tabular>
                  {captured.length}
                </Text>
              </View>
            </Pressable>
          ) : null}
        </View>

        <Pressable
          onPress={shoot}
          disabled={!ready || capturing}
          accessibilityRole="button"
          accessibilityLabel="Capture page"
          accessibilityState={{ disabled: !ready || capturing, busy: capturing }}
          style={({ pressed }) => [styles.shutter, (pressed || capturing) && styles.shutterPressed]}
        >
          <View style={[styles.shutterInner, !ready && styles.shutterDisabled]}>
            {capturing ? <ActivityIndicator color={immersive.bg} /> : null}
          </View>
        </Pressable>

        <View style={[styles.side, styles.sideRight]}>
          {captured.length > 0 ? (
            <Pressable
              onPress={review}
              accessibilityRole="button"
              accessibilityLabel="Done, review pages"
              style={styles.doneBtn}
            >
              <Text variant="bodyStrong" color={immersive.text}>
                Done
              </Text>
            </Pressable>
          ) : (
            <IconButton
              icon="image"
              label="Import from gallery"
              variant="immersive"
              onPress={gallery.start}
            />
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: immersive.bg },
  flex: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', paddingBottom: space.giant },
  stretch: { alignSelf: 'stretch' },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.xs,
    paddingBottom: space.sm,
    backgroundColor: immersive.topScrim,
  },
  flashBtn: {
    minWidth: 56,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.sm,
  },
  captionWrap: { position: 'absolute', left: 0, right: 0, bottom: 172, alignItems: 'center' },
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
  thumbBtn: { width: 52, height: 64 },
  thumb: {
    width: 52,
    height: 64,
    borderRadius: radius.sm,
    borderWidth: 2,
    borderColor: immersive.text,
    backgroundColor: immersive.surfaceRaised,
  },
  count: {
    position: 'absolute',
    top: -8,
    right: -8,
    minWidth: 22,
    height: 22,
    paddingHorizontal: 5,
    borderRadius: 11,
    backgroundColor: '#087DBB',
    alignItems: 'center',
    justifyContent: 'center',
  },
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
  doneBtn: { minHeight: 48, justifyContent: 'center', paddingHorizontal: space.md },
});
