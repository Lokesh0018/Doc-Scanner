import React, { useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useCloud } from '../app/CloudProvider';
import { useLibrary } from '../app/LibraryProvider';
import { pageImageUri, useSession } from '../app/SessionProvider';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Header } from '../components/Header';
import { Icon } from '../components/Icon';
import { ProgressOverlay } from '../components/ProgressOverlay';
import { SegmentedControl } from '../components/SegmentedControl';
import { Screen } from '../components/Screen';
import { Text } from '../components/Text';
import { TextField } from '../components/TextField';
import { validateFileName } from '../domain/session';
import { HOME_ROUTE, type ScreenProps } from '../navigation/types';
import { describeNativeError } from '../services/imaging';
import { PdfCancelledError, type ComposeJob } from '../services/pdf';
import { fileSize } from '../services/cloud';
import { getImageInfo } from '../services/imaging';
import { addToLibrary, saveDocument, saveFile } from '../services/platform';
import { layout, paper, radius, space } from '../theme';
import { newId } from '../utils/format';
import { ID_CARD_LAYOUT_NOTE, PageSetupForm } from './PdfPreviewScreen';

type Phase =
  | { kind: 'idle' }
  | { kind: 'building'; done: number; total: number }
  | { kind: 'working'; step: 'library' | 'folder' }
  | { kind: 'error'; message: string };

export function ExportScreen({ navigation }: ScreenProps<'Export'>) {
  const { session, layout: pdfLayout, setLayout, buildPdf, idCardLayout } = useSession();
  const library = useLibrary();
  const cloud = useCloud();
  const [name, setName] = useState(session?.title ?? '');
  const [toLibrary, setToLibrary] = useState(true);
  const [toFolder, setToFolder] = useState(false);
  const [format, setFormat] = useState<'pdf' | 'image'>('pdf');
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const jobRef = useRef<ComposeJob | null>(null);
  const check = validateFileName(name);
  const canSave = check.ok && (toLibrary || toFolder);

  const save = async () => {
    if (!check.ok || !canSave) {
      return;
    }
    if (format === 'image') {
      await saveImages();
      return;
    }
    try {
      const job = buildPdf(); // reuses the preview's PDF when nothing changed
      jobRef.current = job;
      setPhase({ kind: 'building', done: 0, total: 0 });
      const unsubscribe = job.onProgress(p => setPhase({ kind: 'building', ...p }));
      let pdf;
      try {
        pdf = await job.promise;
      } finally {
        unsubscribe();
      }

      let docId: string | undefined;
      if (toLibrary) {
        setPhase({ kind: 'working', step: 'library' });
        const fileUri = await addToLibrary(pdf.uri);
        const now = Date.now();
        docId = newId();
        library.add({
          id: docId,
          title: check.value,
          kind: 'pdf',
          mimeType: 'application/pdf',
          fileUri,
          pageCount: pdf.pageCount,
          byteSize: pdf.byteSize,
          createdAt: now,
          updatedAt: now,
          sync: 'local',
        });
        // Connected: upload to the shared workspace in the background (resumes when online).
        cloud.queueUpload(docId);
      }

      let folder: 'saved' | 'cancelled' | 'none' = 'none';
      let displayName = `${check.value}.pdf`;
      if (toFolder) {
        setPhase({ kind: 'working', step: 'folder' });
        const r = await saveDocument(pdf.uri, check.value);
        if (r.status === 'saved') {
          folder = 'saved';
          displayName = r.displayName;
        } else if (!toLibrary) {
          setPhase({ kind: 'idle' }); // nothing saved anywhere: not an error, not a success
          return;
        } else {
          folder = 'cancelled';
        }
      }

      setPhase({ kind: 'idle' });
      navigation.reset({
        index: 1,
        routes: [
          HOME_ROUTE,
          {
            name: 'ExportSuccess',
            params: {
              docId,
              displayName,
              pageCount: pdf.pageCount,
              byteSize: pdf.byteSize,
              folder,
            },
          },
        ],
      });
    } catch (e) {
      if (e instanceof PdfCancelledError) {
        setPhase({ kind: 'idle' });
        return;
      }
      setPhase({ kind: 'error', message: describeNativeError(e, 'The PDF couldn’t be saved.') });
    }
  };

  /** Each page becomes its own image document (JPEG/PNG as processed), synced like PDFs. */
  const saveImages = async () => {
    if (!check.ok) {
      return;
    }
    const pages = session?.pages ?? [];
    try {
      let firstId: string | undefined;
      let total = 0;
      let folder: 'saved' | 'cancelled' | 'none' = 'none';
      let displayName = '';
      for (let i = 0; i < pages.length; i++) {
        setPhase({ kind: 'building', done: i, total: pages.length });
        const src = pageImageUri(pages[i]);
        const info = await getImageInfo(src);
        const mimeType = info.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
        const ext = mimeType === 'image/png' ? 'png' : 'jpg';
        const title =
          pages.length === 1 ? check.value : `${check.value} (${i + 1} of ${pages.length})`;
        if (toLibrary) {
          const fileUri = await addToLibrary(src);
          const byteSize = await fileSize(fileUri);
          total += byteSize;
          const now = Date.now();
          const id = newId();
          firstId ??= id;
          library.add({
            id,
            title,
            kind: 'image',
            mimeType,
            fileUri,
            pageCount: 1,
            byteSize,
            createdAt: now + i, // keep page order in "most recent first" lists
            updatedAt: now + i,
            sync: 'local',
          });
          cloud.queueUpload(id);
        }
        if (toFolder) {
          setPhase({ kind: 'working', step: 'folder' });
          const r = await saveFile(src, `${title}.${ext}`, mimeType);
          if (r.status === 'saved') {
            folder = 'saved';
            displayName = r.displayName;
          } else if (!toLibrary) {
            setPhase({ kind: 'idle' });
            return;
          } else {
            folder = 'cancelled';
            break;
          }
        }
      }
      setPhase({ kind: 'idle' });
      navigation.reset({
        index: 1,
        routes: [
          HOME_ROUTE,
          {
            name: 'ExportSuccess',
            params: {
              docId: pages.length === 1 ? firstId : undefined,
              displayName:
                displayName ||
                (pages.length === 1 ? `${check.value}.jpg` : `${pages.length} images`),
              pageCount: pages.length,
              byteSize: total,
              folder,
            },
          },
        ],
      });
    } catch (e) {
      setPhase({ kind: 'error', message: describeNativeError(e, 'The images couldn’t be saved.') });
    }
  };

  const working = phase.kind === 'working' || phase.kind === 'building';
  const overlayTitle =
    phase.kind === 'working'
      ? phase.step === 'library'
        ? 'Saving in My Doc Scanner…'
        : 'Saving to folder…'
      : format === 'image'
      ? 'Saving images…'
      : 'Building PDF…';

  return (
    <Screen
      scroll
      header={
        <Header
          title={format === 'image' ? 'Save images' : 'Save PDF'}
          onBack={() => navigation.goBack()}
          backIcon="close"
          backLabel="Close"
        />
      }
      footer={
        <Button
          label={
            format === 'image'
              ? `Save ${session?.pages.length === 1 ? 'image' : 'images'}`
              : 'Save PDF'
          }
          icon="download"
          size="lg"
          disabled={!canSave}
          loading={working}
          onPress={save}
          testID="export-save"
        />
      }
    >
      <View style={styles.body}>
        {phase.kind === 'error' ? (
          <Banner
            tone="danger"
            title="Not saved"
            message={phase.message}
            actionLabel="Try again"
            onAction={save}
          />
        ) : null}
        <SegmentedControl
          label="Save as"
          options={[
            { value: 'pdf', label: 'PDF document' },
            { value: 'image', label: 'Images (JPG)' },
          ]}
          value={format}
          onChange={setFormat}
        />
        {format === 'image' && (session?.pages.length ?? 0) > 1 ? (
          <Text variant="caption" color={paper.textSecondary}>
            Each of the {session?.pages.length} pages is saved as its own image, named “
            {check.ok ? check.value : 'Name'} (1 of {session?.pages.length})” and so on.
          </Text>
        ) : null}
        <TextField
          label="File name"
          value={name}
          onChangeText={setName}
          suffix={format === 'image' ? '.jpg' : '.pdf'}
          autoCapitalize="sentences"
          autoCorrect={false}
          returnKeyType="done"
          error={check.ok ? undefined : check.reason}
          testID="export-filename"
        />

        <View style={styles.group}>
          <Text variant="overline" color={paper.textSecondary}>
            Save to
          </Text>
          <Check
            checked={toLibrary}
            onToggle={() => setToLibrary(v => !v)}
            title="Keep in My Doc Scanner"
            subtitle={
              cloud.connection
                ? 'Also uploads to your workspace, so it appears on your laptop.'
                : 'Open, share or re-save it any time from Documents.'
            }
          />
          <Check
            checked={toFolder}
            onToggle={() => setToFolder(v => !v)}
            title="Also save a copy to a folder"
            subtitle="Choose any folder in the next step (Downloads, Drive, SD card…)."
          />
          {!toLibrary && !toFolder ? (
            <Text variant="caption" color={paper.danger}>
              Choose at least one place to save.
            </Text>
          ) : null}
        </View>

        {format === 'pdf' && idCardLayout ? (
          <Banner tone="info" title="ID card layout" message={ID_CARD_LAYOUT_NOTE} />
        ) : null}

        {format === 'pdf' ? (
          <View style={styles.setup}>
            <PageSetupForm value={pdfLayout} onChange={setLayout} idCard={idCardLayout} />
          </View>
        ) : null}
      </View>
      <ProgressOverlay
        visible={working}
        title={overlayTitle}
        detail={
          phase.kind === 'building' && phase.total > 0
            ? `Page ${Math.min(phase.done + 1, phase.total)} of ${phase.total}`
            : undefined
        }
        progress={
          phase.kind === 'building' && phase.total > 0 ? phase.done / phase.total : undefined
        }
        onCancel={phase.kind === 'building' ? () => jobRef.current?.cancel() : undefined}
      />
    </Screen>
  );
}

function Check({
  checked,
  onToggle,
  title,
  subtitle,
}: {
  checked: boolean;
  onToggle: () => void;
  title: string;
  subtitle: string;
}) {
  return (
    <Pressable
      onPress={onToggle}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={title}
      accessibilityHint={subtitle}
      android_ripple={{ color: paper.ripple }}
      style={styles.check}
    >
      <View style={[styles.box, checked && styles.boxOn]}>
        {checked ? <Icon name="check" size={16} color={paper.onAccent} strokeWidth={2.5} /> : null}
      </View>
      <View style={styles.flex}>
        <Text variant="bodyStrong">{title}</Text>
        <Text variant="callout" color={paper.textSecondary}>
          {subtitle}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  body: { gap: space.xxl, paddingTop: space.lg },
  group: { gap: space.sm },
  check: {
    flexDirection: 'row',
    gap: space.md,
    alignItems: 'flex-start',
    minHeight: 56,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: paper.surface,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
  },
  box: {
    width: 22,
    height: 22,
    marginTop: 1,
    borderRadius: radius.sm,
    borderWidth: 2,
    borderColor: paper.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: { backgroundColor: paper.accent, borderColor: paper.accent },
  setup: { marginHorizontal: -layout.gutter },
});
