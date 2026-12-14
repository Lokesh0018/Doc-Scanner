import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps, NavigatorScreenParams } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { SingleDocTool } from '../domain/pdfTools';

export type CameraMode = 'document' | 'idcard';

export type TabParamList = {
  Home: undefined;
  /** `{ scope: 'favorites' }` opens the list filtered to starred documents (Home → See all). */
  Documents: { scope?: 'favorites' } | undefined;
  /** Every tool in one place: scanning (incl. ID card), PDF tools, QR, signatures. */
  Tools: undefined;
  Settings: undefined;
};

export type RootStackParamList = {
  Tabs: NavigatorScreenParams<TabParamList> | undefined;
  /** `{ mode: 'idcard' }` starts an ID card scan (front + back on one true-size page). */
  Camera: { mode?: CameraMode } | undefined;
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
  /** Full-screen PDF viewer; `page` is 0-based. */
  PdfViewer: { id: string; page?: number };
  /** Merge library PDFs; `ids` preselects documents in order (e.g. "Merge with…" from a doc). */
  PdfMerge: { ids?: string[] } | undefined;
  /** Page tools for one PDF: extract/split, or edit (rotate, reorder, delete). */
  PdfPages: { id: string; mode: 'extract' | 'edit' };
  PdfCompress: { id: string };
  /** Choose a library PDF for a single-document tool, then continue to that tool. */
  PdfPicker: { tool: SingleDocTool };
  /** Place saved signatures on the pages of a PDF; `page` (0-based) opens that page first. */
  PdfSign: { id: string; page?: number };
  /** Saved signatures (stored on this phone only). */
  Signatures: undefined;
  /** Camera for photographing a signature on paper. */
  SignatureCapture: undefined;
  /** Background removal preview for a photo (`sourceUri`), then save as a signature. */
  SignatureEditor: { sourceUri: string; deleteSource?: boolean };
  /** Sign in / create account / reset password / pair (route name kept for compatibility). */
  Connect: undefined;
  ChangePassword: undefined;
  CloudDevices: undefined;
  AddDevice: undefined;
  /** Live QR scanner (camera + "scan from photo") with a typed result sheet. */
  QrScanner: undefined;
  /** Make a QR code (text, link, Wi-Fi, contact, email, phone) and save/share it as PNG. */
  QrGenerator: undefined;
  /** Last 50 QR scans, stored on this phone only. */
  QrHistory: undefined;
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
