import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useLibrary } from '../app/LibraryProvider';
import { useImportFromGallery } from '../app/useImport';
import { Banner } from '../components/Banner';
import { Header } from '../components/Header';
import { ListGroup, ListRow } from '../components/ListGroup';
import { Screen } from '../components/Screen';
import { mergeCandidates, type SingleDocTool } from '../domain/pdfTools';
import type { TabProps } from '../navigation/types';
import { space } from '../theme';

/** Every tool in one place: scanning (incl. ID cards), PDF tools, QR codes and signatures. */
export function ToolsScreen({ navigation }: TabProps<'Tools'>) {
  const { docs } = useLibrary();
  const gallery = useImportFromGallery();
  const pdfCount = mergeCandidates(docs).length;
  const pick = (tool: SingleDocTool) => navigation.navigate('PdfPicker', { tool });

  return (
    <Screen scroll inTabs header={<Header title="Tools" large />}>
      <View style={styles.body}>
        <ListGroup title="Scan">
          <ListRow
            title="Scan ID card (front & back)"
            subtitle="Both sides on one true-size page."
            icon="user"
            chevron
            onPress={() => navigation.navigate('Camera', { mode: 'idcard' })}
          />
          <ListRow
            title="Scan document"
            subtitle="Photograph pages and save them as a PDF."
            icon="scan"
            chevron
            onPress={() => navigation.navigate('Camera')}
          />
          <ListRow
            title={gallery.busy ? 'Opening photos…' : 'Import from gallery'}
            subtitle="Turn photos you already have into a PDF."
            icon="image"
            chevron
            disabled={gallery.busy}
            onPress={gallery.start}
          />
        </ListGroup>

        <ListGroup title="PDF tools">
          {pdfCount === 0 ? (
            <View style={styles.note}>
              <Banner
                tone="info"
                title="No PDFs yet"
                message="PDF tools work on documents in your library. Scan a document to get started."
                actionLabel="Scan document"
                onAction={() => navigation.navigate('Camera')}
              />
            </View>
          ) : null}
          <ListRow
            title="Merge PDFs"
            subtitle="Combine several PDFs into one, in the order you choose."
            icon="merge"
            chevron
            onPress={() => navigation.navigate('PdfMerge')}
          />
          <ListRow
            title="Extract / split pages"
            subtitle="Save chosen pages as a new PDF, or one PDF per page."
            icon="extract"
            chevron
            onPress={() => pick('extract')}
          />
          <ListRow
            title="Edit pages"
            subtitle="Rotate, reorder or delete pages."
            icon="pages"
            chevron
            onPress={() => pick('edit')}
          />
          <ListRow
            title="Compress"
            subtitle="Make a PDF smaller to share or email."
            icon="compress"
            chevron
            onPress={() => pick('compress')}
          />
          <ListRow
            title="Sign a PDF"
            subtitle="Place a saved signature on any page."
            icon="signature"
            chevron
            onPress={() => pick('sign')}
          />
          <ListRow
            title="View"
            subtitle="Open a PDF full screen."
            icon="eye"
            chevron
            onPress={() => pick('view')}
          />
        </ListGroup>

        <ListGroup title="QR codes">
          <ListRow
            title="Scan QR"
            subtitle="Read a QR code with the camera or from a photo."
            icon="qr"
            chevron
            onPress={() => navigation.navigate('QrScanner')}
          />
          <ListRow
            title="Create QR"
            subtitle="Make a QR code for a link, Wi-Fi, contact and more."
            icon="plus"
            chevron
            onPress={() => navigation.navigate('QrGenerator')}
          />
          <ListRow
            title="Scan history"
            subtitle="Your last 50 scans, kept on this phone."
            icon="history"
            chevron
            onPress={() => navigation.navigate('QrHistory')}
          />
        </ListGroup>

        <ListGroup title="Signatures">
          <ListRow
            title="My signatures"
            subtitle="Add a signature from paper or a photo, or manage saved ones."
            icon="signature"
            chevron
            onPress={() => navigation.navigate('Signatures')}
          />
        </ListGroup>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.xl, paddingTop: space.sm, paddingBottom: space.xl },
  note: { padding: space.md },
});
