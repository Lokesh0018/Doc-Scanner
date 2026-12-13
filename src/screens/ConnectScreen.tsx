import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import {
  authErrorText,
  cleanResetCode,
  looksLikeEmail,
  normalizeEmail,
  passwordProblem,
} from '../domain/account';
import { normalizeServerUrl, parsePairingQr } from '../domain/sync';
import FolioCameraView from '../native/specs/FolioCameraViewNativeComponent';
import type { ScreenProps } from '../navigation/types';
import { checkCameraPermission, requestCameraPermission } from '../services/camera';
import { CloudError, type AuthStatus } from '../services/cloud';
import { immersive, layout, paper, radius, space } from '../theme';

/** This deployment's server (DEPLOYMENT_GUIDE §1); editable for self-hosters. */
export const DEFAULT_SERVER = 'https://docs.shmtech.in';

type Mode =
  | 'signin'
  | 'register'
  | 'registered'
  | 'forgot'
  | 'reset'
  | 'setup'
  | 'scan'
  | 'code'
  | 'done';

const defaultName = () => {
  const c = (Platform.constants ?? {}) as { Model?: string; Brand?: string };
  const model = c.Model?.trim();
  return model ? model.slice(0, 80) : 'Android phone';
};

const friendly = (e: unknown) =>
  e instanceof CloudError ? authErrorText(e.code, e.message) : 'Something went wrong. Try again.';

const TITLES: Record<Mode, string> = {
  signin: 'Sign in',
  register: 'Create account',
  registered: 'Request sent',
  forgot: 'Reset password',
  reset: 'Reset password',
  setup: 'Create administrator',
  scan: 'Scan QR code',
  code: 'Enter pairing code',
  done: 'Signed in',
};

/**
 * Sign in to the user's account on their server (email + password), create the first administrator,
 * request an account, reset a forgotten password, or pair from a laptop with a QR / short code.
 */
export function ConnectScreen({ navigation }: ScreenProps<'Connect'>) {
  const cloud = useCloud();
  const library = useLibrary();
  const [mode, setMode] = useState<Mode>('signin');
  const [server, setServer] = useState(DEFAULT_SERVER);
  const [activeServer, setActiveServer] = useState(DEFAULT_SERVER);
  const [advanced, setAdvanced] = useState(false);
  const [phoneName, setPhoneName] = useState(defaultName);
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [setupKey, setSetupKey] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [signedInAs, setSignedInAs] = useState('');

  const serverUrl = normalizeServerUrl(server);
  const cleanPair = pairCode
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 8);
  const localOnly = library.docs.filter(d => d.fileUri && !d.remoteId).length;
  const deviceName = phoneName.trim() || 'Android phone';
  const rootMode: Mode = status && !status.hasAdmin ? 'setup' : 'signin';

  const loadStatus = useCallback(
    async (url: string) => {
      setStatus(null);
      setStatusError(null);
      try {
        const s = await cloud.authStatus(url);
        setStatus(s);
        setMode(m =>
          !s.hasAdmin && m === 'signin' ? 'setup' : s.hasAdmin && m === 'setup' ? 'signin' : m,
        );
      } catch (e) {
        setStatusError(friendly(e));
      }
    },
    [cloud],
  );
  useEffect(() => {
    loadStatus(activeServer);
  }, [activeServer, loadStatus]);

  /** Switch screens; passwords and codes never outlive the form they were typed into. */
  const go = (next: Mode) => {
    setError(null);
    setPassword('');
    setConfirm('');
    setResetCode('');
    setShowPassword(false);
    if (next !== 'signin') {
      setInfo(null);
    }
    setMode(next);
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(friendly(e));
      if (e instanceof CloudError && e.code === 'ALREADY_BOOTSTRAPPED') {
        loadStatus(activeServer);
      }
    } finally {
      setBusy(false);
    }
  };

  const signIn = (how: Parameters<typeof cloud.connect>[1], url: string) =>
    run(async () => {
      try {
        const conn = await cloud.connect(url, how, deviceName);
        setSignedInAs(conn.user?.email ?? conn.workspaceName);
        setPassword('');
        setConfirm('');
        setSetupKey('');
        setMode('done');
      } catch (e) {
        if (mode === 'scan') {
          setMode(rootMode);
        }
        throw e;
      }
    });

  const back = () => {
    if (mode === 'done' || mode === rootMode) {
      navigation.goBack();
    } else if (mode === 'reset') {
      go('forgot');
    } else {
      go(rootMode);
    }
  };

  if (mode === 'scan') {
    return (
      <QrScanner
        onClose={() => setMode(rootMode)}
        onCode={value => {
          const q = parsePairingQr(value);
          if (!q) {
            return false;
          }
          signIn({ sessionId: q.sessionId, secret: q.secret }, q.serverUrl);
          return true;
        }}
        busy={busy}
      />
    );
  }

  const emailOk = looksLikeEmail(email);
  const newPasswordProblem = password ? passwordProblem(password) : null;
  const confirmProblem = confirm && confirm !== password ? 'Passwords don’t match.' : null;
  const newPasswordReady = !!password && !newPasswordProblem && confirm === password;
  const ready = !!status && !statusError;

  const passwordToggle = (
    <Pressable
      onPress={() => setShowPassword(v => !v)}
      accessibilityRole="button"
      accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
      hitSlop={12}
      style={styles.toggle}
    >
      <Text variant="label" color={paper.accentText}>
        {showPassword ? 'Hide' : 'Show'}
      </Text>
    </Pressable>
  );

  const emailField = (autoFocus?: boolean) => (
    <TextField
      label="Email"
      value={email}
      onChangeText={setEmail}
      autoCapitalize="none"
      autoCorrect={false}
      autoComplete="email"
      textContentType="emailAddress"
      keyboardType="email-address"
      autoFocus={autoFocus}
      returnKeyType="next"
    />
  );

  const newPasswordFields = (label = 'Password') => (
    <>
      <TextField
        label={label}
        value={password}
        onChangeText={setPassword}
        secureTextEntry={!showPassword}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        accessory={passwordToggle}
        error={newPasswordProblem ?? undefined}
      />
      {!password ? (
        <Text variant="caption" color={paper.textSecondary}>
          8–128 characters, with letters and at least one number.
        </Text>
      ) : null}
      <TextField
        label="Confirm password"
        value={confirm}
        onChangeText={setConfirm}
        secureTextEntry={!showPassword}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        error={confirmProblem ?? undefined}
      />
    </>
  );

  return (
    <Screen scroll header={<Header title={TITLES[mode]} onBack={back} />}>
      <View style={styles.body}>
        {mode === 'done' ? (
          <View style={styles.done}>
            <View style={styles.okBadge}>
              <Icon name="check" size={32} color={paper.success} strokeWidth={2.25} />
            </View>
            <Text variant="title" align="center">
              Signed in as {signedInAs}
            </Text>
            <Text variant="callout" color={paper.textSecondary} align="center">
              New scans you save upload automatically, and documents you add in the web app appear
              in Documents → In cloud.
            </Text>
            {localOnly > 0 ? (
              <Banner
                tone="info"
                title={`${localOnly} ${
                  localOnly === 1 ? 'document is' : 'documents are'
                } only on this phone`}
                message="Upload them so they’re in your account on every device. You can also do this later from Documents."
                actionLabel="Upload all"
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

        {mode === 'registered' ? (
          <View style={styles.done}>
            <View style={styles.okBadge}>
              <Icon name="check" size={32} color={paper.success} strokeWidth={2.25} />
            </View>
            <Text variant="title" align="center" accessibilityLiveRegion="polite">
              Request sent
            </Text>
            <Text variant="callout" color={paper.textSecondary} align="center">
              You can sign in once an administrator approves your account.
            </Text>
            <Button
              label="Back to sign in"
              size="lg"
              onPress={() => go('signin')}
              style={styles.stretch}
            />
          </View>
        ) : null}

        {(mode === 'signin' || mode === 'setup') && !ready ? (
          statusError ? (
            <Banner
              tone="danger"
              title="Can’t reach the server"
              message={statusError}
              actionLabel="Try again"
              onAction={() => loadStatus(activeServer)}
            />
          ) : (
            <View style={styles.loading} accessibilityLabel="Checking the server">
              <ActivityIndicator color={paper.accent} />
            </View>
          )
        ) : null}

        {mode === 'signin' && ready ? (
          <>
            <Text variant="callout" color={paper.textSecondary}>
              Sign in to sync scans with your private workspace. The same account works in the web
              app.
            </Text>
            {info ? <Banner tone="success" message={info} /> : null}
            {emailField()}
            <TextField
              label="Password"
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!showPassword}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="password"
              textContentType="password"
              accessory={passwordToggle}
              returnKeyType="go"
              onSubmitEditing={() =>
                emailOk &&
                password &&
                signIn({ email: normalizeEmail(email), password }, activeServer)
              }
            />
            {error ? <Banner tone="danger" message={error} /> : null}
            <Button
              label="Sign in"
              size="lg"
              loading={busy}
              disabled={!emailOk || !password}
              onPress={() => signIn({ email: normalizeEmail(email), password }, activeServer)}
            />
            <View style={styles.links}>
              <Button
                label="Forgot password?"
                variant="ghost"
                size="sm"
                onPress={() => go('forgot')}
              />
              <Button
                label="Create account"
                variant="ghost"
                size="sm"
                onPress={() => go('register')}
              />
            </View>
          </>
        ) : null}

        {mode === 'setup' && ready ? (
          <>
            <Text variant="callout" color={paper.textSecondary}>
              This server has no administrator yet. Use its one-time setup key to create the first
              administrator account.
            </Text>
            <TextField
              label="Setup key"
              value={setupKey}
              onChangeText={setSetupKey}
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
            />
            <TextField
              label="Your name"
              value={name}
              onChangeText={v => setName(v.slice(0, 80))}
              autoComplete="name"
              textContentType="name"
              autoCapitalize="words"
            />
            {emailField()}
            {newPasswordFields()}
            {error ? <Banner tone="danger" message={error} /> : null}
            <Button
              label="Create administrator"
              size="lg"
              loading={busy}
              disabled={
                setupKey.trim().length < 16 || !name.trim() || !emailOk || !newPasswordReady
              }
              onPress={() =>
                signIn(
                  {
                    setupKey: setupKey.trim(),
                    name: name.trim(),
                    email: normalizeEmail(email),
                    password,
                  },
                  activeServer,
                )
              }
            />
          </>
        ) : null}

        {mode === 'register' ? (
          <>
            <Text variant="callout" color={paper.textSecondary}>
              An administrator approves new accounts. You’ll get your own private workspace.
            </Text>
            <TextField
              label="Your name"
              value={name}
              onChangeText={v => setName(v.slice(0, 80))}
              autoComplete="name"
              textContentType="name"
              autoCapitalize="words"
              autoFocus
            />
            {emailField()}
            {newPasswordFields()}
            {error ? <Banner tone="danger" message={error} /> : null}
            <Button
              label="Request account"
              size="lg"
              loading={busy}
              disabled={!name.trim() || !emailOk || !newPasswordReady}
              onPress={() =>
                run(async () => {
                  await cloud.register(activeServer, {
                    name: name.trim(),
                    email: normalizeEmail(email),
                    password,
                  });
                  go('registered');
                })
              }
            />
          </>
        ) : null}

        {mode === 'forgot' ? (
          status && !status.passwordResetByEmail ? (
            <>
              <Banner
                tone="info"
                title="Ask your administrator"
                message="Password reset by email isn’t set up on this server. Your administrator can give you a temporary password."
              />
              <Button label="Back to sign in" variant="secondary" onPress={() => go('signin')} />
            </>
          ) : (
            <>
              <Text variant="callout" color={paper.textSecondary}>
                Enter your account’s email. If it’s registered, we’ll send a 6-digit code.
              </Text>
              {emailField(true)}
              {error ? <Banner tone="danger" message={error} /> : null}
              <Button
                label="Send code"
                size="lg"
                loading={busy}
                disabled={!emailOk}
                onPress={() =>
                  run(async () => {
                    await cloud.forgotPassword(activeServer, normalizeEmail(email));
                    go('reset');
                  })
                }
              />
            </>
          )
        ) : null}

        {mode === 'reset' ? (
          <>
            <Banner
              tone="info"
              message={`If ${normalizeEmail(
                email,
              )} has an account, a 6-digit code is on its way. It’s valid for 10 minutes.`}
            />
            <TextField
              label="Code"
              value={resetCode}
              onChangeText={v => setResetCode(cleanResetCode(v))}
              keyboardType="number-pad"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              maxLength={6}
              autoFocus
              placeholder="123456"
            />
            {newPasswordFields('New password')}
            {error ? <Banner tone="danger" message={error} /> : null}
            <Button
              label="Set new password"
              size="lg"
              loading={busy}
              disabled={resetCode.length !== 6 || !newPasswordReady}
              onPress={() =>
                run(async () => {
                  await cloud.resetPassword(
                    activeServer,
                    normalizeEmail(email),
                    resetCode,
                    password,
                  );
                  go('signin');
                  setInfo('Password changed. Sign in with your new password.');
                })
              }
            />
            <Button
              label="Send a new code"
              variant="ghost"
              size="sm"
              disabled={busy}
              onPress={() =>
                run(async () => {
                  await cloud.forgotPassword(activeServer, normalizeEmail(email));
                  setResetCode('');
                })
              }
            />
          </>
        ) : null}

        {mode === 'code' ? (
          <>
            <TextField
              label="Pairing code"
              value={
                cleanPair.length > 4 ? `${cleanPair.slice(0, 4)}-${cleanPair.slice(4)}` : cleanPair
              }
              onChangeText={setPairCode}
              autoCapitalize="characters"
              autoCorrect={false}
              autoFocus
              placeholder="XXXX-XXXX"
            />
            {error ? <Banner tone="danger" message={error} /> : null}
            <Button
              label="Pair this phone"
              size="lg"
              loading={busy}
              disabled={cleanPair.length !== 8}
              onPress={() => signIn({ shortCode: cleanPair }, activeServer)}
            />
          </>
        ) : null}

        {mode === 'signin' || mode === 'setup' ? (
          <>
            <View style={styles.orRow}>
              <View style={styles.rule} />
              <Text variant="caption" color={paper.textTertiary}>
                OR
              </Text>
              <View style={styles.rule} />
            </View>
            <Choice
              icon="scan"
              title="Scan QR from laptop"
              body="In the web app: Devices → Add a device. Signs this phone in to the same account."
              onPress={() => go('scan')}
            />
            <Choice
              icon="edit"
              title="Enter pairing code"
              body="Type the 8-character code shown on your other device."
              onPress={() => go('code')}
            />
          </>
        ) : null}

        {mode !== 'done' && mode !== 'registered' ? (
          <>
            <Pressable
              onPress={() => setAdvanced(v => !v)}
              accessibilityRole="button"
              accessibilityState={{ expanded: advanced }}
              accessibilityLabel="Advanced: server address"
              hitSlop={8}
              style={styles.disclosure}
            >
              <Text variant="label" color={paper.textSecondary} style={styles.flex}>
                Advanced: server address
              </Text>
              <View style={advanced ? styles.chevronOpen : null}>
                <Icon name="chevronRight" size={20} color={paper.textSecondary} />
              </View>
            </Pressable>
            {advanced ? (
              <>
                <TextField
                  label="Server address"
                  value={server}
                  onChangeText={setServer}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  autoComplete="url"
                  textContentType="URL"
                  error={server && !serverUrl ? 'Enter an https:// address' : undefined}
                />
                {serverUrl && serverUrl !== activeServer ? (
                  <Button
                    label="Use this server"
                    variant="secondary"
                    size="sm"
                    onPress={() => {
                      go('signin');
                      setActiveServer(serverUrl);
                    }}
                  />
                ) : null}
                <TextField
                  label="Name for this phone"
                  value={phoneName}
                  onChangeText={v => setPhoneName(v.slice(0, 80))}
                />
              </>
            ) : null}
            <View style={styles.privacy}>
              <Icon name="lock" size={18} color={paper.textSecondary} />
              <Text variant="caption" color={paper.textSecondary} style={styles.flex}>
                Your password is never stored on this phone. The phone keeps only its own sign-in
                key, encrypted by Android. You can sign it out any time from the web app or here.
              </Text>
            </View>
          </>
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
  toggle: { paddingLeft: space.sm, paddingVertical: space.xs },
  links: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap' },
  loading: { paddingVertical: space.xxl, alignItems: 'center' },
  orRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.sm },
  rule: { flex: 1, height: StyleSheet.hairlineWidth * 2, backgroundColor: paper.border },
  disclosure: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    marginTop: space.sm,
  },
  chevronOpen: { transform: [{ rotate: '90deg' }] },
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
