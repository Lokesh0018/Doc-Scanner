import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Button } from '../components/Button';
import { Dialog } from '../components/Dialog';
import { EmptyState } from '../components/EmptyState';
import { Header } from '../components/Header';
import { Icon } from '../components/Icon';
import { IconButton } from '../components/IconButton';
import { QR_KIND_ICON, QrResultSheet } from '../components/QrResultSheet';
import { Screen } from '../components/Screen';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import {
  formatScanTime,
  parseQrPayload,
  QR_HISTORY_MAX,
  QR_KIND_LABEL,
  qrTitle,
  type QrHistoryEntry,
} from '../domain/qr';
import type { ScreenProps } from '../navigation/types';
import { clearQrHistory, deleteQrScan, loadQrHistory, restoreQrScan } from '../services/qr';
import { paper, radius, space } from '../theme';

/** The last 50 scans, kept only on this phone. Tap to see the result again. */
export function QrHistoryScreen({ navigation }: ScreenProps<'QrHistory'>) {
  const snackbar = useSnackbar();
  const [items, setItems] = useState<QrHistoryEntry[] | null>(null);
  const [open, setOpen] = useState<QrHistoryEntry | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      loadQrHistory()
        .then(list => alive && setItems(list))
        .catch(() => alive && setItems([]));
      return () => {
        alive = false;
      };
    }, []),
  );

  const rows = useMemo(
    () => (items ?? []).map(e => ({ entry: e, content: parseQrPayload(e.raw) })),
    [items],
  );
  const now = Date.now();

  const remove = async (entry: QrHistoryEntry) => {
    try {
      setItems(await deleteQrScan(entry.id));
      snackbar.show({
        message: 'Scan deleted',
        actionLabel: 'Undo',
        onAction: () => {
          restoreQrScan(entry)
            .then(setItems)
            .catch(() => {});
        },
      });
    } catch {
      snackbar.show({ message: 'Couldn’t delete that scan.' });
    }
  };

  const scanNow = () => {
    const routes = navigation.getState().routes;
    if (routes[routes.length - 2]?.name === 'QrScanner') {
      navigation.goBack();
    } else {
      navigation.navigate('QrScanner');
    }
  };

  return (
    <Screen
      header={
        <Header
          title="Scan history"
          subtitle={items?.length ? `Last ${QR_HISTORY_MAX} scans · on this phone only` : undefined}
          onBack={() => navigation.goBack()}
          divider
          actions={
            items?.length ? (
              <IconButton
                icon="trash"
                label="Clear history"
                onPress={() => setConfirmClear(true)}
              />
            ) : null
          }
        />
      }
    >
      {items === null ? (
        <ActivityIndicator style={styles.pad} color={paper.textSecondary} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={r => r.entry.id}
          contentContainerStyle={styles.list}
          renderItem={({ item: { entry, content } }) => {
            const title = qrTitle(content);
            const meta = `${QR_KIND_LABEL[content.kind]} · ${formatScanTime(entry.at, now)}${
              entry.source === 'image' ? ' · from photo' : ''
            }`;
            return (
              <View style={styles.row}>
                <Pressable
                  onPress={() => setOpen(entry)}
                  accessibilityRole="button"
                  accessibilityLabel={`${title}. ${meta}`}
                  accessibilityHint="Shows the scan result"
                  android_ripple={{ color: paper.ripple }}
                  style={styles.rowMain}
                >
                  <View style={styles.iconWrap}>
                    <Icon name={QR_KIND_ICON[content.kind]} color={paper.textSecondary} />
                  </View>
                  <View style={styles.flex}>
                    <Text variant="bodyStrong" numberOfLines={1}>
                      {title}
                    </Text>
                    <Text variant="caption" color={paper.textSecondary} numberOfLines={1}>
                      {meta}
                    </Text>
                  </View>
                </Pressable>
                <IconButton
                  icon="trash"
                  label={`Delete ${title}`}
                  color={paper.textSecondary}
                  onPress={() => remove(entry)}
                />
              </View>
            );
          }}
          ListEmptyComponent={
            <EmptyState
              icon="qr"
              title="No scans yet"
              message="QR codes you scan appear here. They stay on this phone."
            >
              <Button label="Scan a QR code" icon="scan" onPress={scanNow} />
            </EmptyState>
          }
        />
      )}
      <QrResultSheet raw={open?.raw ?? null} onClose={() => setOpen(null)} />
      <Dialog
        visible={confirmClear}
        title="Clear scan history?"
        message={`All ${
          items?.length ?? 0
        } saved scans will be removed from this phone. This can’t be undone.`}
        confirmLabel="Clear all"
        destructive
        onCancel={() => setConfirmClear(false)}
        onConfirm={async () => {
          setConfirmClear(false);
          try {
            setItems(await clearQrHistory());
            snackbar.show({ message: 'Scan history cleared' });
          } catch {
            snackbar.show({ message: 'Couldn’t clear the history.' });
          }
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  pad: { padding: space.lg },
  list: { paddingVertical: space.lg, gap: space.sm, flexGrow: 1 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: space.xs,
    borderRadius: radius.lg,
    backgroundColor: paper.surface,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
    overflow: 'hidden',
  },
  rowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    minHeight: 64,
  },
  iconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: paper.surfaceSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
