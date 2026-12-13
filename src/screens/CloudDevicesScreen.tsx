import QRCode from 'qrcode';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { useCloud } from '../app/CloudProvider';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { EmptyState } from '../components/EmptyState';
import { Header } from '../components/Header';
import { Icon } from '../components/Icon';
import { Screen } from '../components/Screen';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import type { ScreenProps } from '../navigation/types';
import type { Device, PairingSession } from '../services/cloud';
import { CloudError } from '../services/cloud';
import { paper, radius, space } from '../theme';

const ago = (iso: string | null) => {
  if (!iso) return 'never';
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  return s < 60
    ? 'just now'
    : s < 3600
    ? `${Math.round(s / 60)} min ago`
    : s < 86400
    ? `${Math.round(s / 3600)} h ago`
    : new Date(iso).toLocaleDateString();
};

export function CloudDevicesScreen({ navigation }: ScreenProps<'CloudDevices'>) {
  const cloud = useCloud();
  const snackbar = useSnackbar();
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revoke, setRevoke] = useState<Device | null>(null);

  const load = useCallback(() => {
    const c = cloud.client();
    if (!c) return;
    c.devices()
      .then(d => {
        setDevices(d);
        setError(null);
      })
      .catch(e => setError(e instanceof CloudError ? e.message : 'Couldn’t load devices'));
  }, [cloud]);
  useEffect(load, [load]);

  return (
    <Screen
      header={
        <Header
          title="Devices"
          subtitle={cloud.connection?.workspaceName}
          onBack={() => navigation.goBack()}
          divider
        />
      }
      footer={
        <Button label="Add a device" icon="plus" onPress={() => navigation.navigate('AddDevice')} />
      }
    >
      {error ? (
        <View style={styles.pad}>
          <Banner tone="danger" message={error} actionLabel="Retry" onAction={load} />
        </View>
      ) : null}
      {!devices && !error ? (
        <ActivityIndicator style={styles.pad} color={paper.textSecondary} />
      ) : null}
      <FlatList
        data={(devices ?? []).filter(d => !d.revokedAt)}
        keyExtractor={d => d.id}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => (
          <View style={styles.row}>
            <View style={styles.iconWrap}>
              <Icon
                name={item.platform === 'android' ? 'camera' : 'pages'}
                color={paper.textSecondary}
              />
            </View>
            <View style={styles.flex}>
              <Text variant="bodyStrong" numberOfLines={1}>
                {item.name}
                {item.isCurrent ? '  · this phone' : ''}
              </Text>
              <Text variant="caption" color={paper.textSecondary}>
                {item.platform === 'android' ? 'Android app' : 'Web browser'} · last seen{' '}
                {ago(item.lastSeenAt)}
              </Text>
            </View>
            {!item.isCurrent ? (
              <Button label="Remove" variant="ghost" size="sm" onPress={() => setRevoke(item)} />
            ) : null}
          </View>
        )}
        ListEmptyComponent={
          devices ? (
            <EmptyState icon="pages" title="No devices" message="Pair a laptop or another phone." />
          ) : undefined
        }
      />
      <Dialog
        visible={!!revoke}
        title={`Remove ${revoke?.name ?? ''}?`}
        message="It will lose access to your documents immediately."
        confirmLabel="Remove"
        destructive
        onCancel={() => setRevoke(null)}
        onConfirm={async () => {
          const d = revoke!;
          setRevoke(null);
          try {
            await cloud.client()!.revokeDevice(d.id);
            snackbar.show({ message: `${d.name} removed` });
            load();
          } catch (e) {
            snackbar.show({
              message: e instanceof CloudError ? e.message : 'Couldn’t remove the device',
            });
          }
        }}
      />
    </Screen>
  );
}

/** QR (scanned by another phone) + short code (typed on a laptop), live status. */
export function AddDeviceScreen({ navigation }: ScreenProps<'AddDevice'>) {
  const cloud = useCloud();
  const [session, setSession] = useState<PairingSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(300);
  const [joined, setJoined] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let alive = true;
    setSession(null);
    setError(null);
    setJoined(null);
    cloud
      .client()
      ?.createPairing()
      .then(s => alive && setSession(s))
      .catch(
        e =>
          alive && setError(e instanceof CloudError ? e.message : 'Couldn’t create a pairing code'),
      );
    return () => {
      alive = false;
    };
  }, [cloud, nonce]);

  useEffect(() => {
    if (!session || joined) return;
    const tick = setInterval(
      () => setLeft(Math.max(0, Math.round((Date.parse(session.expiresAt) - Date.now()) / 1000))),
      1000,
    );
    const poll = setInterval(() => {
      cloud
        .client()
        ?.pairingStatus(session.sessionId)
        .then(s => s.status === 'consumed' && setJoined(s.device?.name ?? 'New device'))
        .catch(() => {});
    }, 2500);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, [cloud, session, joined]);

  const matrix = useMemo(
    () =>
      session ? QRCode.create(session.qrPayload, { errorCorrectionLevel: 'M' }).modules : null,
    [session],
  );
  const expired = !!session && left === 0 && !joined;

  return (
    <Screen scroll header={<Header title="Add a device" onBack={() => navigation.goBack()} />}>
      <View style={styles.addBody}>
        {joined ? (
          <EmptyState
            icon="check"
            title={`${joined} joined`}
            message="It can now see and add documents in your workspace."
          >
            <Button label="Done" onPress={() => navigation.goBack()} />
          </EmptyState>
        ) : error ? (
          <Banner
            tone="danger"
            message={error}
            actionLabel="Try again"
            onAction={() => setNonce(n => n + 1)}
          />
        ) : !session || !matrix ? (
          <ActivityIndicator color={paper.textSecondary} />
        ) : (
          <>
            <Text variant="callout" color={paper.textSecondary} align="center">
              On your laptop, open {cloud.connection?.serverUrl.replace(/^https?:\/\//, '')} and
              choose “Pair this browser”, then type the code. Another phone can scan the QR code.
            </Text>
            <View
              style={[styles.qrBox, expired && styles.dim]}
              accessible
              accessibilityLabel="Pairing QR code"
            >
              <Svg width={232} height={232} viewBox={`-4 -4 ${matrix.size + 8} ${matrix.size + 8}`}>
                <Rect
                  x={-4}
                  y={-4}
                  width={matrix.size + 8}
                  height={matrix.size + 8}
                  fill="#FFFFFF"
                />
                {Array.from({ length: matrix.size * matrix.size }, (_, i) => {
                  const x = i % matrix.size;
                  const y = Math.floor(i / matrix.size);
                  return matrix.get(y, x) ? (
                    <Rect key={i} x={x} y={y} width={1.02} height={1.02} fill="#071A35" />
                  ) : null;
                })}
              </Svg>
            </View>
            <Text
              variant="title"
              align="center"
              tabular
              style={expired ? styles.strike : undefined}
              accessibilityLabel={`Code ${session.shortCode.split('').join(' ')}`}
            >
              {session.shortCode}
            </Text>
            <Text
              variant="callout"
              color={paper.textSecondary}
              align="center"
              tabular
              accessibilityLiveRegion="polite"
            >
              {expired
                ? 'This code expired.'
                : `Expires in ${Math.floor(left / 60)}:${String(left % 60).padStart(
                    2,
                    '0',
                  )} · waiting for the other device…`}
            </Text>
            {expired ? <Button label="New code" onPress={() => setNonce(n => n + 1)} /> : null}
          </>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  pad: { padding: space.lg },
  list: { paddingVertical: space.lg, gap: space.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: paper.surface,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
  },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: paper.surfaceSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBody: { gap: space.lg, paddingTop: space.xl, alignItems: 'center' },
  qrBox: {
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: paper.border,
  },
  dim: { opacity: 0.3 },
  strike: { textDecorationLine: 'line-through', color: paper.textDisabled },
});
