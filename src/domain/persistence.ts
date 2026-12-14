import type { ScanPage, ScanSession } from './types';

const ROTATIONS = [0, 90, 180, 270];
const FILTERS = ['original', 'enhanced', 'grayscale', 'blackWhite'];
const STATUSES = ['imported', 'detected', 'edited', 'ready', 'error'];

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPoint = (p: unknown) =>
  !!p && isNum((p as { x: unknown }).x) && isNum((p as { y: unknown }).y);

function validPage(p: unknown): p is ScanPage {
  const v = p as Partial<ScanPage>;
  return (
    !!v &&
    typeof v.id === 'string' &&
    typeof v.sourceUri === 'string' &&
    // Only app-private copies survive a restart; picker grants (content://) do not.
    v.sourceUri.startsWith('file://') &&
    isNum(v.width) &&
    isNum(v.height) &&
    ROTATIONS.includes(v.rotation as number) &&
    FILTERS.includes(v.filter as string) &&
    STATUSES.includes(v.status as string) &&
    (v.processedUri === undefined || typeof v.processedUri === 'string') &&
    (v.croppedUri === undefined || typeof v.croppedUri === 'string') &&
    (v.processedKey === undefined || typeof v.processedKey === 'string') &&
    (v.corners === undefined ||
      ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'].every(k =>
        isPoint((v.corners as Record<string, unknown>)[k]),
      ))
  );
}

/** Parses a stored session defensively. Returns null when nothing usable remains. */
export function parseStoredSession(raw: string | null | undefined): ScanSession | null {
  if (!raw) {
    return null;
  }
  try {
    const s = JSON.parse(raw) as Partial<ScanSession>;
    if (typeof s.id !== 'string' || typeof s.title !== 'string' || !Array.isArray(s.pages)) {
      return null;
    }
    const pages = s.pages.filter(validPage);
    if (pages.length === 0) {
      return null;
    }
    const restored: ScanSession = {
      id: s.id,
      title: s.title,
      createdAt: isNum(s.createdAt) ? s.createdAt : Date.now(),
      pages,
    };
    // Optional (added with ID card mode); unknown values fall back to a plain document session.
    if (s.kind === 'idcard') {
      restored.kind = 'idcard';
    }
    return restored;
  } catch {
    return null;
  }
}
