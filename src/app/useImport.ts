import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { useCallback, useState } from 'react';
import { useSnackbar } from '../components/Snackbar';
import type { RootStackParamList } from '../navigation/types';
import { describeNativeError } from '../services/imaging';
import { pickImages } from '../services/platform';

/** Opens the system Photo Picker and routes the selection to ImportReview. Cancel = no-op. */
export function useImportFromGallery() {
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  const snackbar = useSnackbar();
  const [busy, setBusy] = useState(false);

  const start = useCallback(async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      const uris = await pickImages();
      if (uris.length > 0) {
        navigation.navigate('ImportReview', { uris });
      }
    } catch (e) {
      snackbar.show({ message: describeNativeError(e, 'Couldn’t open the photo picker.') });
    } finally {
      setBusy(false);
    }
  }, [busy, navigation, snackbar]);

  return { start, busy };
}
