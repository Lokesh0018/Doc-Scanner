import { useCallback, useEffect, useState } from 'react';
import {
  addSignature,
  nextSignatureName,
  parseSignatures,
  removeSignature,
  renameSignature,
  replaceSignatureImage,
  serializeSignatures,
  SIGNATURES_KEY,
  type Signature,
} from '../domain/signatures';
import { deleteStagedFile } from '../services/pdf';
import { fileExists, readState, writeState } from '../services/platform';
import { newId } from '../utils/format';

/**
 * Saved signatures, shared by every screen that uses them (module-level store: My signatures,
 * the editor and the PDF signing screen stay in sync without a provider). Index in app state,
 * PNGs in files/folio/signatures. Stays on this phone; never synced.
 */
let items: Signature[] | null = null;
let loading: Promise<void> | null = null;
let writes: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

const emit = () => listeners.forEach(l => l());

function load(): Promise<void> {
  loading ??= (async () => {
    let list: Signature[] = [];
    try {
      list = parseSignatures(await readState(SIGNATURES_KEY));
      // Drop entries whose PNG is gone (e.g. app data partly cleared).
      const present = await Promise.all(list.map(s => fileExists(s.uri).catch(() => true)));
      list = list.filter((_, i) => present[i]);
    } catch {
      list = [];
    }
    if (items == null) {
      items = list;
      emit();
    }
  })();
  return loading;
}

function commit(next: Signature[]) {
  items = next;
  emit();
  const json = serializeSignatures(next);
  writes = writes.then(() => writeState(SIGNATURES_KEY, json)).catch(() => {});
}

export function useSignatures() {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump(n => n + 1);
    listeners.add(l);
    load();
    return () => {
      listeners.delete(l);
    };
  }, []);

  /** Adds a PNG already written to signature storage; returns the new entry. */
  const add = useCallback(
    async (png: { uri: string; width: number; height: number }, name?: string) => {
      await load();
      const current = items ?? [];
      const s: Signature = {
        id: newId(),
        name: name?.trim() || nextSignatureName(current),
        uri: png.uri,
        width: png.width,
        height: png.height,
        createdAt: Date.now(),
      };
      commit(addSignature(current, s));
      return s;
    },
    [],
  );

  const rename = useCallback((id: string, name: string) => {
    commit(renameSignature(items ?? [], id, name));
  }, []);

  /**
   * Points a signature at a new PNG already written to signature storage (e.g. after a crop), then
   * deletes the old PNG. When the signature is gone meanwhile, the new PNG is deleted instead.
   */
  const replaceImage = useCallback(
    async (id: string, png: { uri: string; width: number; height: number }) => {
      await load();
      const current = items ?? [];
      const old = current.find(x => x.id === id);
      if (!old) {
        deleteStagedFile(png.uri);
        return;
      }
      commit(replaceSignatureImage(current, id, png));
      if (old.uri !== png.uri) {
        deleteStagedFile(old.uri);
      }
    },
    [],
  );

  /** Removes it from the list and deletes its PNG (already-signed PDFs keep their copy). */
  const remove = useCallback((id: string) => {
    const s = (items ?? []).find(x => x.id === id);
    commit(removeSignature(items ?? [], id));
    if (s) {
      deleteStagedFile(s.uri);
    }
  }, []);

  return { ready: items != null, signatures: items ?? [], add, rename, replaceImage, remove };
}
