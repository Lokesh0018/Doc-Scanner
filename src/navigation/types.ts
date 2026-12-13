import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps, NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

export type TabParamList = {
  Home: undefined;
  Documents: undefined;
  Settings: undefined;
};

export type RootStackParamList = {
  Tabs: NavigatorScreenParams<TabParamList> | undefined;
  Camera: undefined;
  /** Photo Picker results awaiting validation. */
  ImportReview: { uris: string[] };
  /** Per-page review queue; `index` is the position within `pageIds`. */
  Crop: { pageIds: string[]; index: number };
  Enhance: { pageIds: string[]; index: number };
  Pages: undefined;
  PdfPreview: undefined;
  Export: undefined;
  ExportSuccess: {
    docId?: string;
    displayName: string;
    pageCount: number;
    byteSize: number;
    folder: 'saved' | 'cancelled' | 'none';
  };
  DocumentDetail: { id: string };
  /** Sign in / create account / reset password / pair (route name kept for compatibility). */
  Connect: undefined;
  ChangePassword: undefined;
  CloudDevices: undefined;
  AddDevice: undefined;
};

export type ScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<
  RootStackParamList,
  T
>;

export type TabProps<T extends keyof TabParamList> = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, T>,
  NativeStackScreenProps<RootStackParamList>
>;

/** Stack reset target that lands on a tab (used after finishing or discarding a scan). */
export const HOME_ROUTE = { name: 'Tabs' as const, params: { screen: 'Home' as const } };
