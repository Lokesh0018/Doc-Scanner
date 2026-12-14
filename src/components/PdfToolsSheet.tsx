import React from 'react';
import { StyleSheet, View } from 'react-native';
import type { LibraryDoc } from '../domain/library';
import { toolEligibility } from '../domain/pdfTools';
import { layout, paper, space } from '../theme';
import { BottomSheet, SheetAction } from './BottomSheet';
import { Text } from './Text';

export type PdfTool = 'merge' | 'extract' | 'edit' | 'compress' | 'sign';

type Props = {
  visible: boolean;
  doc: LibraryDoc;
  onClose: () => void;
  onPick: (tool: PdfTool) => void;
};

/** "Tools" sheet for one document (Document detail and the viewer). */
export function PdfToolsSheet({ visible, doc, onClose, onPick }: Props) {
  const eligibility = toolEligibility(doc);
  const ok = eligibility === 'ok';
  const pick = (t: PdfTool) => {
    onClose();
    onPick(t);
  };
  return (
    <BottomSheet visible={visible} onClose={onClose} title="PDF tools">
      {!ok ? (
        <View style={styles.note}>
          <Text variant="callout" color={paper.textSecondary}>
            {eligibility === 'cloudOnly'
              ? 'Download this document to this phone to use the tools.'
              : eligibility === 'notPdf'
              ? 'Tools work with PDF documents only.'
              : 'This PDF has no pages to work with.'}
          </Text>
        </View>
      ) : null}
      <SheetAction icon="signature" label="Sign" disabled={!ok} onPress={() => pick('sign')} />
      <SheetAction icon="merge" label="Merge with…" disabled={!ok} onPress={() => pick('merge')} />
      <SheetAction
        icon="extract"
        label="Extract pages"
        disabled={!ok}
        onPress={() => pick('extract')}
      />
      <SheetAction
        icon="pages"
        label="Edit pages (rotate, reorder, delete)"
        disabled={!ok}
        onPress={() => pick('edit')}
      />
      <SheetAction
        icon="compress"
        label="Compress"
        disabled={!ok}
        onPress={() => pick('compress')}
      />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  note: { paddingHorizontal: layout.gutter, paddingBottom: space.sm },
});
