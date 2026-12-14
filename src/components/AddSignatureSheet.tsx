import React from 'react';
import { StyleSheet, View } from 'react-native';
import { describeNativeError } from '../services/imaging';
import { pickImages } from '../services/platform';
import { layout, paper, space } from '../theme';
import { BottomSheet, SheetAction } from './BottomSheet';
import { useSnackbar } from './Snackbar';
import { Text } from './Text';

type Props = {
  visible: boolean;
  onClose: () => void;
  /** Open the signature camera. */
  onCamera: () => void;
  /** A photo was picked from the gallery: open the editor with it. */
  onPicked: (uri: string) => void;
};

/** "Add a signature": scan with the camera or import a photo from the gallery. */
export function AddSignatureSheet({ visible, onClose, onCamera, onPicked }: Props) {
  const snackbar = useSnackbar();
  const pick = async () => {
    onClose();
    try {
      const [uri] = await pickImages(1);
      if (uri) {
        onPicked(uri);
      }
    } catch (e) {
      snackbar.show({ message: describeNativeError(e, 'The photo couldn’t be opened.') });
    }
  };
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Add a signature">
      <View style={styles.note}>
        <Text variant="callout" color={paper.textSecondary}>
          Sign on plain white paper with a dark pen. The background is removed automatically.
        </Text>
      </View>
      <SheetAction
        icon="camera"
        label="Scan with camera"
        onPress={() => {
          onClose();
          onCamera();
        }}
      />
      <SheetAction icon="image" label="Import from gallery" onPress={pick} />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  note: { paddingHorizontal: layout.gutter, paddingBottom: space.sm },
});
