import { useCallback, useEffect, useState } from 'react';
import { DeviceEventEmitter } from 'react-native';
import { uuidv7 } from '../domain/sync';
import NativeSync from '../native/specs/NativeFolioSync';
import { DEFAULT_SERVER } from '../screens/ConnectScreen';
import { useCloud } from './CloudProvider';

export type Release = {
  versionCode: number;
  versionName: string;
  notes: string;
  byteSize: number;
  sha256: string;
  url: string;
};

type Installed = { versionCode: number; versionName: string };

export type UpdatePhase =
  | { kind: 'idle' }
  | { kind: 'downloading'; progress: number }
  | { kind: 'ready' } // downloaded + verified; waiting for the installer / permission
  | { kind: 'needsPermission' }
  | { kind: 'error'; message: string };

const CHECK_EVERY_MS = 6 * 60 * 60_000;

// Shared across screens so Home and Settings never check twice.
let lastCheck: { at: number; server: string; release: Release | null } | null = null;
let installed: Installed | null = null;
let downloadedCode: number | null = null;

async function fetchRelease(server: string): Promise<Release | null> {
  const res = await fetch(`${server}/api/app/android/latest`, {
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`Update check failed (${res.status})`);
  }
  const r = (await res.json()) as Release;
  if (!/^[0-9a-f]{64}$/.test(r.sha256) || !r.url.startsWith('/api/')) {
    throw new Error('Invalid update information');
  }
  return r;
}

/**
 * Self-hosted updates (DEPLOYMENT_GUIDE §8): checks the paired server (or the default one), downloads the APK
 * with size + SHA-256 verification, then opens Android's installer. No background downloads, no silent installs.
 */
export function useAppUpdate() {
  const cloud = useCloud();
  const server = cloud.connection?.serverUrl ?? DEFAULT_SERVER;
  const [current, setCurrent] = useState<Installed | null>(installed);
  const [release, setRelease] = useState<Release | null>(
    lastCheck?.server === server ? lastCheck.release : null,
  );
  const [checking, setChecking] = useState(false);
  const [phase, setPhase] = useState<UpdatePhase>({ kind: 'idle' });

  const check = useCallback(
    async (force = false) => {
      if (
        !force &&
        lastCheck &&
        lastCheck.server === server &&
        Date.now() - lastCheck.at < CHECK_EVERY_MS
      ) {
        setRelease(lastCheck.release);
        return lastCheck.release;
      }
      setChecking(true);
      try {
        installed = installed ?? (await NativeSync.getAppVersion());
        setCurrent(installed);
        const r = await fetchRelease(server);
        lastCheck = { at: Date.now(), server, release: r };
        setRelease(r);
        return r;
      } catch (e) {
        if (force) {
          setPhase({
            kind: 'error',
            message: (e as Error).message || 'Couldn’t check for updates',
          });
        }
        return null;
      } finally {
        setChecking(false);
      }
    },
    [server],
  );

  useEffect(() => {
    check(false);
  }, [check]);

  const available = !!release && !!current && release.versionCode > current.versionCode;

  const install = useCallback(async () => {
    if (!release) {
      return;
    }
    try {
      if (downloadedCode !== release.versionCode) {
        const jobId = uuidv7();
        setPhase({ kind: 'downloading', progress: 0 });
        const sub = DeviceEventEmitter.addListener(
          'FolioTransferProgress',
          (e: { jobId: string; done: number; total: number }) => {
            if (e.jobId === jobId && e.total) {
              setPhase({ kind: 'downloading', progress: e.done / e.total });
            }
          },
        );
        try {
          await NativeSync.downloadUpdate(
            `${server}${release.url}`,
            release.byteSize,
            release.sha256,
            jobId,
          );
        } finally {
          sub.remove();
        }
        downloadedCode = release.versionCode;
      }
      setPhase({ kind: 'ready' });
      const r = await NativeSync.installUpdate();
      setPhase(r === 'needs_permission' ? { kind: 'needsPermission' } : { kind: 'ready' });
    } catch (e) {
      const msg = (e as Error).message ?? '';
      setPhase({
        kind: 'error',
        message: /checksum/i.test(msg)
          ? 'The download was damaged. Try again.'
          : 'Couldn’t download the update. Check your connection and try again.',
      });
    }
  }, [release, server]);

  return { current, release, available, checking, phase, check, install };
}
