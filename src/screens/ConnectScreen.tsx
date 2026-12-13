import { useIsFocused } from '@react-navigation/native';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useCloud } from '../app/CloudProvider';
import { useLibrary } from '../app/LibraryProvider';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Header } from '../components/Header';
import { Icon, type IconName } from '../components/Icon';
import { IconButton } from '../components/IconButton';
import { Screen } from '../components/Screen';
import { Text } from '../components/Text';
import { TextField } from '../components/TextField';
import { normalizeServerUrl, parsePairingQr } from '../domain/sync';
import FolioCameraView from '../native/specs/FolioCameraViewNativeComponent';
import type { ScreenProps } from '../navigation/types';
import { checkCameraPermission, requestCameraPermission } from '../services/camera';
import { CloudError } from '../services/cloud';
import { immersive, layout, paper, radius, space } from '../theme';

/** This deployment's server (DEPLOYMENT_GUIDE §1); editable for self-hosters. */
export const DEFAULT_SERVER = 'https://docs.shmtech.in';

type Mode = 'choose' | 'scan' | 'code' | 'setup' | 'done';

const defaultName = () => {
  const c = (Platform.constants ?? {}) as { Model?: string; Brand?: string };
  const model = c.Model?.trim();
  return model ? model.slice(0, 80) : 'Android phone';
};

function friendly(e: unknown): string {
  if (e instanceof CloudError) {
    switch (e.code) {
      case 'OFFLINE':
        return 'Can’t reach the server. Check the address and your internet connection.';
      case 'PAIRING_EXPIRED':
        return 'That code has expired or was already used. Create a new one on your other device.';
      case 'UNAUTHENTICATED':
        return e.message || 'That code isn’t valid.';
      case 'RATE_LIMITED':
        return 'Too many attempts. Wait a few minutes and try again.';
      case 'ALREADY_BOOTSTRAPPED':
        return 'This server already has a workspace. Pair this phone with a code from your laptop instead.';
      default:
        return e.message;
    }
  }
  return 'Something went wrong. Try again.';
}

export function ConnectScreen({ navigation }: ScreenProps<'Connect'>) {
  const cloud = useCloud();
  const library = useLibrary();
  const [mode, setMode] = useState<Mode>('choose');
  const [server, setServer] = useState(DEFAULT_SERVER);
  const [code, setCode] = useState('');
  const [key, setKey] = useState('');
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState('');

  const serverUrl = normalizeServerUrl(server);
  const cleanCode = code
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 8);
  const localOnly = library.docs.filter(d => d.fileUri && !d.remoteId).length;

  const submit = async (how: Parameters<typeof cloud.connect>[1], url: string) => {
    setBusy(true);
    setError(null);
    try {
      const conn = await cloud.connect(url, how, name.trim() || 'Android phone');
      setWorkspace(conn.workspaceName);
      setMode('done');
    } catch (e) {
      setError(friendly(e));
      if (mode === 'scan') {
        setMode('choose');
      }
    } finally {
      setBusy(false);
    }
  };

  if (mode === 'scan') {
    return (
      <QrScanner
        onClose={() => setMode('choose')}
        onCode={value => {
          const q = parsePairingQr(value);
          if (!q) {
            return false;
          }
          submit({ sessionId: q.sessionId, secret: q.secret }, q.serverUrl);
          return true;
        }}
        busy={busy}
      />
    );
  }

  return (
    <Screen
      scroll
      header={
        <Header
          title={mode === 'done' ? 'Connected' : 'Connect to your workspace'}
          onBack={() =>
            mode === 'choose' || mode === 'done' ? navigation.goBack() : setMode('choose')
          }
        />
      }
    >
      <View style={styles.body}>
        {mode === 'done' ? (
          <View style={styles.done}>
            <View style={styles.okBadge}>
              <Icon name="check" size={32} color={paper.success} strokeWidth={2.25} />
            </View>
            <Text variant="title" align="center">
              Connected to {workspace}
            </Text>
            <Text variant="callout" color={paper.textSecondary} align="center">
              New scans you save upload automatically, and documents from your laptop appear in
              Documents → In cloud.
            </Text>
            {localOnly > 0 ? (
              <Banner
                tone="info"
                title={`${localOnly} ${
                  localOnly === 1 ? 'document is' : 'documents are'
                } only on this phone`}
                message="Upload them so they’re on your laptop too. You can also do this later from Documents."
                actionLabel="Upload all now"
                onAction={() => {
                  library.docs
                    .filter(d => d.fileUri && !d.remoteId)
                    .forEach(d => cloud.queueUpload(d.id));
                  navigation.goBack();
                }}
              />
            ) : null}
            <Button
              label="Done"
              size="lg"
              onPress={() => navigation.goBack()}
              style={styles.stretch}
            />
          </View>
        ) : null}

        {mode === 'choose' ? (
          <>
            <Text variant="callout" color={paper.textSecondary}>
              Connect this phone to the private workspace on your server so scans and laptop uploads
              sync both ways. No account or password.
            </Text>
            {error ? <Banner tone="danger" message={error} /> : null}
            <Choice
              icon="scan"
              title="Scan QR code"
              body="On your laptop: Devices → Add a device. Point the camera at the code."
              onPress={() => {
                setError(null);
                setMode('scan');
              }}
              primary
            />
            <Choice
              icon="edit"
              title="Enter pairing code"
              body="Type the 8-character code shown on your other device."
              onPress={() => {
                setError(null);
                setMode('code');
              }}
            />
            <Choice
              icon="lock"
              title="First-time setup"
              body="Use the setup key to create the workspace if no device is connected yet."
              onPress={() => {
                setError(null);
                setMode('setup');
              }}
            />
          </>
        ) : null}

        {mode === 'code' || mode === 'setup' ? (
          <>
            {mode === 'code' ? (
              <TextField
                label="Pairing code"
                value={
                  cleanCode.length > 4
                    ? `${cleanCode.slice(0, 4)}-${cleanCode.slice(4)}`
                    : cleanCode
                }
                onChangeText={setCode}
                autoCapitalize="characters"
                autoCorrect={false}
                autoFocus
                placeholder="XXXX-XXXX"
              />
            ) : (
              <TextField
                label="Setup key"
                value={key}
                onChangeText={setKey}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                autoFocus
              />
            )}
            <TextField
              label="Server address"
              value={server}
              onChangeText={setServer}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              error={server && !serverUrl ? 'Enter an https:// address' : undefined}
            />
            <TextField
              label="Name for this phone"
              value={name}
              onChangeText={v => setName(v.slice(0, 80))}
            />
            {error ? <Banner tone="danger" message={error} /> : null}
            <Button
              label={mode === 'code' ? 'Pair this phone' : 'Create workspace'}
              size="lg"
              loading={busy}
              disabled={
                !serverUrl || (mode === 'code' ? cleanCode.length !== 8 : key.trim().length < 16)
              }
              onPress={() =>
                serverUrl &&
                submit(
                  mode === 'code' ? { shortCode: cleanCode } : { setupKey: key.trim() },
                  serverUrl,
                )
              }
            />
          </>
        ) : null}

        {mode !== 'done' ? (
          <View style={styles.privacy}>
            <Icon name="lock" size={18} color={paper.textSecondary} />
            <Text variant="caption" color={paper.textSecondary} style={styles.flex}>
              This phone gets its own key, stored encrypted by Android. You can remove it any time
              from your laptop or here.
            </Text>
          </View>
        ) : null}
      </View>
    </Screen>
  );
}

function Choice({
  icon,
  title,
  body,
  onPress,
  primary,
}: {
  icon: IconName;
  title: string;
  body: string;
  onPress: () => void;
  primary?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={body}
      android_ripple={{ color: paper.ripple }}
      style={[styles.choice, primary && styles.choicePrimary]}
    >
      <View style={[styles.choiceIcon, primary && styles.choiceIconPrimary]}>
        <Icon name={icon} color={primary ? paper.onAccent : paper.accentText} />
      </View>
      <View style={styles.flex}>
        <Text variant="bodyStrong">{title}</Text>
        <Text variant="callout" color={paper.textSecondary}>
          {body}
        </Text>
      </View>
      <Icon name="chevronRight" size={20} color={paper.textSecondary} />
    </Pressable>
  );
}

/** Live QR scanning with the same CameraX view (OpenCV QRCodeDetector), including permission flow. */
function QrScanner({
  onClose,
  onCode,
  busy,
}: {
  onClose: () => void;
  onCode: (v: string) => boolean;
  busy: boolean;
}) {
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const [perm, setPerm] = useState<'checking' | 'granted' | 'prompt' | 'denied' | 'blocked'>(
    'checking',
  );
  const [hint, setHint] = useState('Point the camera at the QR code on your laptop');
  const handled = useRef(false);

  useEffect(() => {
    checkCameraPermission().then(setPerm);
    const sub = AppState.addEventListener(
      'change',
      s =>
        s === 'active' && checkCameraPermission().then(p => p === 'granted' && setPerm('granted')),
    );
    return () => sub.remove();
  }, []);

  return (
    <View style={[styles.scanRoot]}>
      {perm === 'granted' ? (
        <FolioCameraView
          style={StyleSheet.absoluteFill}
          active={focused && !busy}
          scanMode="qr"
          detectEdges={false}
          onQrCode={e => {
            if (handled.current) {
              return;
            }
            if (onCode(e.nativeEvent.value)) {
              handled.current = true;
              setHint('Connecting…');
            } else {
              setHint('That QR code isn’t a My Doc Scanner pairing code');
            }
          }}
        />
      ) : (
        <View style={styles.scanPerm}>
          <Text variant="headline" color={immersive.text} align="center">
            {perm === 'blocked' ? 'Camera access is turned off' : 'Allow camera to scan the code'}
          </Text>
          <Button
            label={perm === 'blocked' ? 'Open settings' : 'Allow camera'}
            variant="immersive"
            onPress={async () =>
              perm === 'blocked' ? Linking.openSettings() : setPerm(await requestCameraPermission())
            }
          />
        </View>
      )}
      <View style={[styles.scanTop, { paddingTop: insets.top }]}>
        <IconButton icon="close" label="Close scanner" variant="immersive" onPress={onClose} />
      </View>
      {perm === 'granted' ? <View style={styles.frame} pointerEvents="none" /> : null}
      <View
        style={[styles.scanHint, { paddingBottom: insets.bottom + space.xxl }]}
        pointerEvents="none"
      >
        {busy ? <ActivityIndicator color={immersive.text} /> : null}
        <Text variant="label" color={immersive.text} align="center">
          {hint}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  stretch: { alignSelf: 'stretch' },
  body: { gap: space.lg, paddingTop: space.lg },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    backgroundColor: paper.surface,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
  },
  choicePrimary: { borderColor: paper.accent },
  choiceIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: paper.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceIconPrimary: { backgroundColor: paper.accent },
  privacy: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start', marginTop: space.sm },
  done: { alignItems: 'center', gap: space.md, paddingTop: space.xxl },
  okBadge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: paper.successSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanRoot: { flex: 1, backgroundColor: immersive.bg },
  scanTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: space.xs,
    backgroundColor: immersive.topScrim,
  },
  scanPerm: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.lg,
    padding: layout.gutter,
  },
  frame: {
    position: 'absolute',
    alignSelf: 'center',
    top: '30%',
    width: 240,
    height: 240,
    borderRadius: radius.lg,
    borderWidth: 3,
    borderColor: immersive.detect,
  },
  scanHint: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: layout.gutter,
    paddingTop: space.lg,
    backgroundColor: immersive.topScrim,
  },
});
