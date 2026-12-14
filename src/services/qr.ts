import QRCode, { type QRCodeErrorCorrectionLevel } from 'qrcode';
import {
  addHistoryEntry,
  modulesToBits,
  parseStoredHistory,
  restoreHistoryEntry,
  pngScale,
  QR_HISTORY_KEY,
  serializeHistory,
  type QrHistoryEntry,
} from '../domain/qr';
import NativeImaging from '../native/specs/NativeFolioImaging';
import { readState, writeState } from './platform';

export type QrMatrix = { size: number; data: ArrayLike<number> };

/** Module matrix for `payload`; throws when it doesn't fit in a QR code at that level. */
export function qrMatrix(payload: string, level: QRCodeErrorCorrectionLevel = 'M'): QrMatrix {
  const m = QRCode.create(payload, { errorCorrectionLevel: level }).modules;
  return { size: m.size, data: m.data };
}

/** Quiet zone the spec requires around a code (4 modules). */
export const QR_MARGIN = 4;

/** Crisp black-on-white PNG (~1024 px) in the share cache, rendered natively from the matrix. */
export function renderQrPng(matrix: QrMatrix) {
  return NativeImaging.renderQrPng(
    matrix.size,
    modulesToBits(matrix.size, matrix.data),
    pngScale(matrix.size, QR_MARGIN),
    QR_MARGIN,
  );
}

/** Decodes the QR code in a picked photo. Null when none could be read. */
export const decodeQrFromImage = (uri: string): Promise<string | null> =>
  NativeImaging.decodeQrFromImage(uri);

// History is small JSON in app-private storage; writes are serialised so they never interleave.
let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
};

export const loadQrHistory = (): Promise<QrHistoryEntry[]> =>
  serial(async () => parseStoredHistory(await readState(QR_HISTORY_KEY)));

async function update(fn: (list: QrHistoryEntry[]) => QrHistoryEntry[]) {
  return serial(async () => {
    const next = fn(parseStoredHistory(await readState(QR_HISTORY_KEY)));
    await writeState(QR_HISTORY_KEY, next.length ? serializeHistory(next) : '');
    return next;
  });
}

export const recordQrScan = (entry: QrHistoryEntry) => update(l => addHistoryEntry(l, entry));
export const restoreQrScan = (entry: QrHistoryEntry) => update(l => restoreHistoryEntry(l, entry));
export const deleteQrScan = (id: string) => update(l => l.filter(e => e.id !== id));
export const clearQrHistory = () => update(() => []);
