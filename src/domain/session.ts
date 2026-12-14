import type { PageFilter, Quad, Rotation, ScanPage, ScanSession, SessionKind } from './types';

/**
 * Pure, synchronous session state machine. All mutations go through `sessionReducer` so state
 * transitions are predictable and unit-testable. Side effects (file IO, native processing) live
 * in the application layer and dispatch the results here.
 */
export type SessionAction =
  | { type: 'session/start'; id: string; title: string; now: number; kind?: SessionKind }
  | { type: 'session/restore'; session: ScanSession }
  | { type: 'session/rename'; title: string }
  | { type: 'session/discard' }
  | { type: 'pages/add'; pages: ScanPage[] }
  | { type: 'pages/remove'; pageId: string }
  | { type: 'pages/restore'; page: ScanPage; index: number }
  | { type: 'pages/move'; from: number; to: number }
  | { type: 'pages/duplicate'; pageId: string; newId: string }
  | { type: 'page/setCorners'; pageId: string; corners: Quad | undefined }
  | { type: 'page/applyCrop'; pageId: string; corners: Quad; croppedUri: string }
  | { type: 'page/setRotation'; pageId: string; rotation: Rotation }
  | { type: 'page/setFilter'; pageId: string; filter: PageFilter }
  | { type: 'page/setProcessed'; pageId: string; processedUri: string; key?: string }
  | { type: 'page/setError'; pageId: string; message: string };

export type SessionState = { session: ScanSession | null };

export const initialSessionState: SessionState = { session: null };

const mapPage = (s: ScanSession, pageId: string, fn: (p: ScanPage) => ScanPage): ScanSession => ({
  ...s,
  pages: s.pages.map(p => (p.id === pageId ? fn(p) : p)),
});

export function sessionReducer(state: SessionState, action: SessionAction): SessionState {
  if (action.type === 'session/start') {
    const session: ScanSession = {
      id: action.id,
      title: action.title,
      pages: [],
      createdAt: action.now,
    };
    // Only non-default kinds are stored, so document sessions keep their pre-ID-mode shape.
    if (action.kind && action.kind !== 'document') {
      session.kind = action.kind;
    }
    return { session };
  }
  if (action.type === 'session/restore') {
    return { session: action.session };
  }
  if (action.type === 'session/discard') {
    return { session: null };
  }
  const s = state.session;
  if (!s) {
    // Every other action requires an active session; ignore rather than crash.
    return state;
  }

  switch (action.type) {
    case 'session/rename':
      return { session: { ...s, title: action.title } };

    case 'pages/add': {
      const existing = new Set(s.pages.map(p => p.id));
      const fresh = action.pages.filter(p => !existing.has(p.id));
      return { session: { ...s, pages: [...s.pages, ...fresh] } };
    }

    case 'pages/remove':
      return { session: { ...s, pages: s.pages.filter(p => p.id !== action.pageId) } };

    case 'pages/restore': {
      if (s.pages.some(p => p.id === action.page.id)) {
        return state;
      }
      const pages = [...s.pages];
      const index = Math.max(0, Math.min(action.index, pages.length));
      pages.splice(index, 0, action.page);
      return { session: { ...s, pages } };
    }

    case 'pages/move': {
      const { from, to } = action;
      const n = s.pages.length;
      if (from < 0 || from >= n || to < 0 || to >= n || from === to) {
        return state;
      }
      const pages = [...s.pages];
      const [moved] = pages.splice(from, 1);
      pages.splice(to, 0, moved);
      return { session: { ...s, pages } };
    }

    case 'pages/duplicate': {
      const index = s.pages.findIndex(p => p.id === action.pageId);
      if (index < 0 || s.pages.some(p => p.id === action.newId)) {
        return state;
      }
      const copy: ScanPage = { ...s.pages[index], id: action.newId };
      const pages = [...s.pages];
      pages.splice(index + 1, 0, copy);
      return { session: { ...s, pages } };
    }

    case 'page/setCorners':
      return {
        session: mapPage(s, action.pageId, p => ({
          ...p,
          corners: action.corners,
          processedUri: undefined,
          status: 'edited',
          errorMessage: undefined,
        })),
      };

    case 'page/applyCrop':
      return {
        session: mapPage(s, action.pageId, p => ({
          ...p,
          corners: action.corners,
          croppedUri: action.croppedUri,
          // Output is recomputed from the new master by the filter step.
          processedUri: undefined,
          processedKey: undefined,
          status: 'edited',
          errorMessage: undefined,
        })),
      };

    case 'page/setRotation':
      return {
        session: mapPage(s, action.pageId, p => ({
          ...p,
          rotation: action.rotation,
          processedUri: undefined,
        })),
      };

    case 'page/setFilter':
      return {
        session: mapPage(s, action.pageId, p => ({
          ...p,
          filter: action.filter,
          processedUri: undefined,
        })),
      };

    case 'page/setProcessed':
      return {
        session: mapPage(s, action.pageId, p => ({
          ...p,
          processedUri: action.processedUri,
          processedKey: action.key,
          status: 'ready',
          errorMessage: undefined,
        })),
      };

    case 'page/setError':
      return {
        session: mapPage(s, action.pageId, p => ({
          ...p,
          status: 'error',
          errorMessage: action.message,
        })),
      };
  }
}

/** Identity of a processed output: master + filter + rotation. */
export const outputKey = (p: Pick<ScanPage, 'croppedUri' | 'sourceUri' | 'filter' | 'rotation'>) =>
  `${p.croppedUri ?? p.sourceUri}|${p.filter}|${p.rotation}`;

export const nextRotation = (r: Rotation): Rotation => ((r + 90) % 360) as Rotation;

/** Default PDF file name: "Scan 2026-12-12 14.05". Avoids characters invalid on storage providers. */
export function defaultDocumentTitle(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `Scan ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}.${pad(date.getMinutes())}`;
}

/** Characters rejected by common storage providers, plus ASCII control characters (intentional). */
// eslint-disable-next-line no-control-regex
const INVALID_FILENAME = /[\\/:*?"<>|\u0000-\u001f]/;

export type FileNameCheck = { ok: true; value: string } | { ok: false; reason: string };

export function validateFileName(raw: string): FileNameCheck {
  const value = raw
    .trim()
    .replace(/\.pdf$/i, '')
    .trim();
  if (value.length === 0) {
    return { ok: false, reason: 'Enter a file name.' };
  }
  if (INVALID_FILENAME.test(value)) {
    return { ok: false, reason: 'Remove these characters: \\ / : * ? " < > |' };
  }
  if (value.length > 120) {
    return { ok: false, reason: 'Use 120 characters or fewer.' };
  }
  if (value === '.' || value === '..') {
    return { ok: false, reason: 'Choose a different name.' };
  }
  return { ok: true, value };
}
