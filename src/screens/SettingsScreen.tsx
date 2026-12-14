import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useCloud } from '../app/CloudProvider';
import { usePreferences } from '../app/PreferencesProvider';
import { useAppUpdate } from '../app/useAppUpdate';
import { Switch } from 'react-native';
import { useSession, pageImageUri } from '../app/SessionProvider';
import { BottomSheet } from '../components/BottomSheet';
import { Dialog } from '../components/Dialog';
import { Header } from '../components/Header';
import { Icon } from '../components/Icon';
import { ListGroup, ListRow } from '../components/ListGroup';
import { Screen } from '../components/Screen';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import type { ExportQuality, PageFilter, PageSize } from '../domain/types';
import { FILTER_OPTIONS } from './EnhanceScreen';
import type { TabProps } from '../navigation/types';
import { clearTemp, getLibraryUsage, getTempUsage } from '../services/platform';
import { paper, space } from '../theme';
import { formatBytes } from '../utils/format';
import { PAGE_SIZE_OPTIONS, QUALITY_OPTIONS } from './PdfPreviewScreen';

type Picker = 'pageSize' | 'quality' | 'filter' | null;

/** Only essential local preferences (DESIGN_SPEC §8.13). */
export function SettingsScreen({ navigation }: TabProps<'Settings'>) {
  const cloud = useCloud();
  const appUpdate = useAppUpdate();
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const { prefs, update } = usePreferences();
  const { session } = useSession();
  const snackbar = useSnackbar();
  const [usage, setUsage] = useState<number | null>(null);
  const [picker, setPicker] = useState<Picker>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const [libraryUsage, setLibraryUsage] = useState<number | null>(null);
  const refreshUsage = useCallback(() => {
    getTempUsage()
      .then(setUsage)
      .catch(() => setUsage(null));
    getLibraryUsage()
      .then(setLibraryUsage)
      .catch(() => setLibraryUsage(null));
  }, []);
  useFocusEffect(refreshUsage);

  // Never delete files that the current unfinished scan still uses.
  const keep = (session?.pages ?? []).map(pageImageUri).filter(u => u.startsWith('file://'));

  const doClear = async () => {
    setConfirmClear(false);
    try {
      await clearTemp(keep);
      snackbar.show({ message: 'Temporary files cleared' });
    } catch {
      snackbar.show({ message: 'Couldn’t clear temporary files' });
    }
    refreshUsage();
  };

  return (
    <Screen scroll inTabs header={<Header title="Settings" large />}>
      <View style={styles.body}>
        <ListGroup title="Cloud sync">
          {cloud.connection ? (
            <>
              <ListRow
                title={
                  cloud.connection.user
                    ? `Signed in as ${cloud.connection.user.name}`
                    : cloud.connection.workspaceName
                }
                subtitle={`${
                  cloud.connection.user?.email ??
                  cloud.connection.serverUrl.replace(/^https?:\/\//, '')
                } · ${syncLine(cloud)}`}
                icon="lock"
              />
              {cloud.status === 'revoked' ? (
                <ListRow
                  title="Sign in again"
                  subtitle="Your documents on this phone are kept."
                  icon="lock"
                  chevron
                  onPress={() => navigation.navigate('Connect')}
                />
              ) : null}
              <ListRow
                title="Sync now"
                icon="reset"
                onPress={() => cloud.syncNow()}
                disabled={cloud.status === 'syncing' || cloud.status === 'revoked'}
              />
              <ListRow
                title="Devices"
                icon="pages"
                chevron
                onPress={() => navigation.navigate('CloudDevices')}
              />
              <ListRow
                title="Add a device"
                icon="plus"
                chevron
                onPress={() => navigation.navigate('AddDevice')}
              />
              <ListRow
                title="Upload over mobile data"
                subtitle={
                  cloud.uploadOnMobileData
                    ? 'Uploads use Wi-Fi or mobile data.'
                    : 'Uploads wait for Wi-Fi.'
                }
                accessory={
                  <Switch
                    value={cloud.uploadOnMobileData}
                    onValueChange={cloud.setUploadOnMobileData}
                    trackColor={{ true: paper.accent, false: paper.borderStrong }}
                    thumbColor="#FFFFFF"
                    accessibilityLabel="Upload over mobile data"
                  />
                }
              />
              {cloud.status !== 'revoked' ? (
                <ListRow
                  title="Change password"
                  icon="edit"
                  chevron
                  onPress={() => navigation.navigate('ChangePassword')}
                />
              ) : null}
              <ListRow
                title="Sign out"
                icon="close"
                destructive
                onPress={() => setConfirmSignOut(true)}
              />
            </>
          ) : (
            <ListRow
              title="Sign in"
              subtitle="Sync scans with your account on your own server and in the web app."
              icon="lock"
              chevron
              onPress={() => navigation.navigate('Connect')}
            />
          )}
        </ListGroup>

        <ListGroup title="Tools">
          <ListRow
            title="My signatures"
            icon="signature"
            chevron
            onPress={() => navigation.navigate('Signatures')}
          />
          <ListRow
            title="QR scan history"
            icon="history"
            chevron
            onPress={() => navigation.navigate('QrHistory')}
          />
        </ListGroup>

        <ListGroup title="PDF defaults">
          <ListRow
            title="Page size"
            value={PAGE_SIZE_OPTIONS.find(o => o.value === prefs.defaultPageSize)?.label}
            chevron
            onPress={() => setPicker('pageSize')}
          />
          <ListRow
            title="Quality"
            value={QUALITY_OPTIONS.find(o => o.value === prefs.defaultQuality)?.label}
            chevron
            onPress={() => setPicker('quality')}
          />
          <ListRow
            title="Default filter"
            value={FILTER_OPTIONS.find(o => o.value === prefs.defaultFilter)?.label}
            chevron
            onPress={() => setPicker('filter')}
          />
        </ListGroup>

        <ListGroup title="Storage">
          <ListRow
            title="Saved documents"
            subtitle="PDFs kept in My Doc Scanner. Manage them in Documents."
            value={libraryUsage == null ? '…' : formatBytes(libraryUsage)}
          />
          <ListRow
            title="Clear temporary files"
            subtitle={
              session?.pages.length
                ? 'Pages in your unfinished scan are kept.'
                : 'Working copies and previews stored inside My Doc Scanner.'
            }
            value={usage == null ? '…' : formatBytes(usage)}
            onPress={() => setConfirmClear(true)}
            disabled={usage === 0}
          />
        </ListGroup>

        <ListGroup title="About">
          <ListRow
            title="Version"
            value={appUpdate.current ? appUpdate.current.versionName : '…'}
          />
          <ListRow
            title={
              appUpdate.available && appUpdate.release
                ? `Install update ${appUpdate.release.versionName}`
                : 'Check for updates'
            }
            subtitle={
              appUpdate.phase.kind === 'downloading'
                ? `Downloading… ${Math.round(appUpdate.phase.progress * 100)}%`
                : appUpdate.phase.kind === 'needsPermission'
                ? 'Allow “Install unknown apps” for My Doc Scanner, then tap again.'
                : appUpdate.phase.kind === 'error'
                ? appUpdate.phase.message
                : appUpdate.checking
                ? 'Checking…'
                : appUpdate.available
                ? 'Downloads and verifies the update, then opens the Android installer.'
                : appUpdate.release
                ? 'You have the latest version.'
                : undefined
            }
            icon="download"
            disabled={appUpdate.checking || appUpdate.phase.kind === 'downloading'}
            onPress={() => (appUpdate.available ? appUpdate.install() : appUpdate.check(true))}
          />
          <ListRow title="Typeface" value="Inter · SIL OFL 1.1" />
        </ListGroup>

        <View style={styles.privacy}>
          <Icon name="lock" size={20} color={paper.textTertiary} />
          <Text variant="callout" color={paper.textSecondary} style={styles.flex}>
            {cloud.connection
              ? 'Documents sync only with your own server. No ads, no tracking.'
              : 'Everything stays on this device until you sign in to sync. No ads, no tracking.'}
          </Text>
        </View>
      </View>

      <BottomSheet
        visible={picker === 'pageSize'}
        onClose={() => setPicker(null)}
        title="Default page size"
      >
        {PAGE_SIZE_OPTIONS.map(o => (
          <ChoiceRow
            key={o.value}
            label={o.label}
            selected={prefs.defaultPageSize === o.value}
            onPress={() => {
              update({ defaultPageSize: o.value as PageSize });
              setPicker(null);
            }}
          />
        ))}
      </BottomSheet>
      <BottomSheet
        visible={picker === 'quality'}
        onClose={() => setPicker(null)}
        title="Default quality"
      >
        {QUALITY_OPTIONS.map(o => (
          <ChoiceRow
            key={o.value}
            label={o.label}
            selected={prefs.defaultQuality === o.value}
            onPress={() => {
              update({ defaultQuality: o.value as ExportQuality });
              setPicker(null);
            }}
          />
        ))}
      </BottomSheet>

      <BottomSheet
        visible={picker === 'filter'}
        onClose={() => setPicker(null)}
        title="Default filter for new pages"
      >
        {FILTER_OPTIONS.map(o => (
          <ChoiceRow
            key={o.value}
            label={o.label}
            selected={prefs.defaultFilter === o.value}
            onPress={() => {
              update({ defaultFilter: o.value as PageFilter });
              setPicker(null);
            }}
          />
        ))}
      </BottomSheet>

      <Dialog
        visible={confirmSignOut}
        title="Sign out?"
        message="Documents saved on this phone stay here. Documents that are only in the cloud disappear from this phone, and syncing stops until you sign in again."
        confirmLabel="Sign out"
        destructive
        onConfirm={async () => {
          setConfirmSignOut(false);
          await cloud.signOut();
          snackbar.show({ message: 'Signed out. Your documents on this phone are kept.' });
        }}
        onCancel={() => setConfirmSignOut(false)}
      />
      <Dialog
        visible={confirmClear}
        title="Clear temporary files?"
        message="Removes My Doc Scanner’s working copies and previews. PDFs you saved and your original photos are not affected."
        confirmLabel="Clear"
        destructive
        onConfirm={doClear}
        onCancel={() => setConfirmClear(false)}
      />
    </Screen>
  );
}

function ChoiceRow({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <View style={styles.choice}>
      <ListRow
        title={label}
        onPress={onPress}
        accessory={selected ? <Icon name="check" color={paper.accent} /> : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { gap: space.xxl, paddingTop: space.sm },
  privacy: {
    flexDirection: 'row',
    gap: space.md,
    alignItems: 'flex-start',
    paddingHorizontal: space.xs,
  },
  choice: { paddingHorizontal: space.xs },
});

function syncLine(cloud: ReturnType<typeof useCloud>): string {
  const pending = cloud.outbox.length;
  switch (cloud.status) {
    case 'syncing':
      return 'Syncing…';
    case 'offline':
      return pending ? `Offline · ${pending} waiting to upload` : 'Offline';
    case 'waitingWifi':
      return `${pending} waiting for Wi-Fi`;
    case 'revoked':
      return 'Signed out — sign in again to sync';
    case 'error':
      return cloud.lastError ?? 'Sync problem — will retry';
    default: {
      if (!cloud.lastSyncAt) return 'Not synced yet';
      const s = Math.round((Date.now() - cloud.lastSyncAt) / 1000);
      return `Synced ${
        s < 60
          ? 'just now'
          : s < 3600
          ? `${Math.round(s / 60)} min ago`
          : new Date(cloud.lastSyncAt).toLocaleString()
      }${pending ? ` · ${pending} pending` : ''}`;
    }
  }
}
