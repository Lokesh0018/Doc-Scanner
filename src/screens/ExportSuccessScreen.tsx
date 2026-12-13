import { useFocusEffect } from '@react-navigation/native';
import React, { useCallback, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { useLibrary } from '../app/LibraryProvider';
import { useSession } from '../app/SessionProvider';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { Screen } from '../components/Screen';
import { useSnackbar } from '../components/Snackbar';
import { Text } from '../components/Text';
import { HOME_ROUTE, type ScreenProps } from '../navigation/types';
import { describeNativeError } from '../services/imaging';
import { openPdf, sharePdf } from '../services/platform';
import { paper, space } from '../theme';
import { formatBytes, pageCountLabel } from '../utils/format';

/** Shown only after the native side confirmed every requested write completed. */
export function ExportSuccessScreen({ navigation, route }: ScreenProps<'ExportSuccess'>) {
  const { discard } = useSession();
  const library = useLibrary();
  const snackbar = useSnackbar();
  const { docId, displayName, pageCount, byteSize, folder } = route.params;
  const doc = docId ? library.get(docId) : undefined;
  const fileUri = doc?.fileUri;
  const [notice, setNotice] = useState<string | null>(null);

  const finish = useCallback(() => {
    discard();
    navigation.reset({ index: 0, routes: [HOME_ROUTE] });
    return true;
  }, [discard, navigation]);

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', finish);
      return () => sub.remove();
    }, [finish]),
  );

  const where = [
    doc ? 'Saved in My Doc Scanner' : null,
    folder === 'saved' ? 'Copy saved to your folder' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <Screen
      footer={
        <View style={styles.footer}>
          {doc && fileUri ? (
            <View style={styles.row}>
              <Button
                label="Share"
                icon="share"
                variant="secondary"
                onPress={() =>
                  sharePdf(fileUri!, `${doc.title}.pdf`).catch(e =>
                    snackbar.show({ message: describeNativeError(e, 'Sharing isn’t available.') }),
                  )
                }
                style={styles.flex}
              />
              <Button
                label="Open"
                icon="open"
                onPress={async () => {
                  try {
                    if (!(await openPdf(fileUri!))) {
                      setNotice(
                        'No app on this phone can open PDFs. You can still share the file.',
                      );
                    }
                  } catch (e) {
                    snackbar.show({
                      message: describeNativeError(e, 'The PDF couldn’t be opened.'),
                    });
                  }
                }}
                style={styles.flex}
              />
            </View>
          ) : null}
          <Button
            label="Done"
            variant={doc ? 'ghost' : 'primary'}
            size="lg"
            onPress={finish}
            testID="success-done"
          />
        </View>
      }
    >
      <View style={styles.center} accessibilityLiveRegion="polite">
        <View style={styles.badge}>
          <Icon name="check" size={32} color={paper.success} strokeWidth={2.25} />
        </View>
        <Text variant="title" align="center" accessibilityRole="header">
          PDF saved
        </Text>
        <Text variant="bodyStrong" align="center" numberOfLines={2}>
          {displayName}
        </Text>
        <Text variant="callout" color={paper.textSecondary} align="center" tabular>
          {pageCountLabel(pageCount)} · {formatBytes(byteSize)}
        </Text>
        {where ? (
          <Text variant="caption" color={paper.textSecondary} align="center">
            {where}
          </Text>
        ) : null}
        {folder === 'cancelled' ? (
          <View style={styles.notice}>
            <Banner
              tone="info"
              message="The folder copy was cancelled. The PDF is saved in My Doc Scanner, where you can save a copy later."
            />
          </View>
        ) : null}
        {notice ? (
          <View style={styles.notice}>
            <Banner tone="warning" message={notice} />
          </View>
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  footer: { gap: space.sm },
  row: { flexDirection: 'row', gap: space.md },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingBottom: space.xxl,
  },
  badge: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: paper.successSoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: space.md,
  },
  notice: { alignSelf: 'stretch', marginTop: space.md },
});
