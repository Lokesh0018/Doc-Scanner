import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, PixelRatio, Pressable, StyleSheet, View } from 'react-native';
import { useCloud } from '../app/CloudProvider';
import type { LibraryDoc, SyncState } from '../domain/library';
import { renderPdfPage } from '../services/pdf';
import { paper, radius, space } from '../theme';
import { formatBytes, pageCountLabel } from '../utils/format';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

/** Local PDF thumbnails are rendered from the actual file and cached for the app session. */
const thumbCache = new Map<string, string>();

type Source = { uri: string; headers?: Record<string, string> };

export function useDocThumbnail(
  doc: LibraryDoc,
  widthDp: number,
): { source: Source | null; failed: boolean } {
  const cloud = useCloud();
  const local = doc.fileUri;
  const key = `${local}|${doc.updatedAt}|${widthDp}`;
  const [uri, setUri] = useState<string | null>(thumbCache.get(key) ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!local || doc.kind !== 'pdf') {
      return;
    }
    if (thumbCache.has(key)) {
      setUri(thumbCache.get(key)!);
      return;
    }
    let alive = true;
    renderPdfPage(local, 0, Math.round(PixelRatio.getPixelSizeForLayoutSize(widthDp)))
      .then(r => {
        thumbCache.set(key, r.uri);
        if (alive) {
          setUri(r.uri);
        }
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [key, local, doc.kind, widthDp]);

  if (local && doc.kind === 'image') {
    return { source: { uri: local }, failed: false };
  }
  if (local) {
    return { source: uri ? { uri } : null, failed };
  }
  return { source: cloud.thumbnailSource(doc), failed: false };
}

export const formatDate = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

const BADGE: Record<SyncState, { icon: IconName; label: string; color: string; bg: string }> = {
  synced: { icon: 'check', label: 'Synced', color: paper.success, bg: paper.successSoft },
  pending: { icon: 'arrowUp', label: 'Uploading', color: paper.accentText, bg: paper.accentSoft },
  cloud: {
    icon: 'download',
    label: 'In cloud',
    color: paper.textSecondary,
    bg: paper.surfaceSunken,
  },
  error: { icon: 'alert', label: 'Sync failed', color: paper.danger, bg: paper.dangerSoft },
  local: {
    icon: 'lock',
    label: 'On this phone',
    color: paper.textSecondary,
    bg: paper.surfaceSunken,
  },
};

export function SyncBadge({ state, compact }: { state: SyncState; compact?: boolean }) {
  const b = BADGE[state];
  return (
    <View style={[styles.badge, { backgroundColor: b.bg }]} accessible accessibilityLabel={b.label}>
      <Icon name={b.icon} size={12} color={b.color} strokeWidth={2.25} />
      {compact ? null : (
        <Text variant="caption" color={b.color}>
          {b.label}
        </Text>
      )}
    </View>
  );
}

export const docMeta = (doc: LibraryDoc) =>
  [
    doc.kind === 'pdf' ? 'PDF' : doc.mimeType.split('/')[1]?.toUpperCase().replace('JPEG', 'JPG'),
    doc.pageCount ? pageCountLabel(doc.pageCount) : null,
    formatBytes(doc.byteSize),
  ]
    .filter(Boolean)
    .join(' · ');

type Props = { doc: LibraryDoc; width: number; onPress: () => void; showSync?: boolean };

export function DocumentTile({ doc, width, onPress, showSync }: Props) {
  const { source, failed } = useDocThumbnail(doc, width);
  const [imgFailed, setImgFailed] = useState(false);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${doc.title}, ${docMeta(doc)}${doc.favorite ? ', favourite' : ''}${
        showSync ? `, ${BADGE[doc.sync].label}` : ''
      }`}
      android_ripple={{ color: paper.ripple }}
      style={[styles.root, { width }]}
    >
      <View style={[styles.mat, { height: width * 1.3 }]}>
        {source && !imgFailed ? (
          <Image
            source={source}
            style={styles.thumb}
            resizeMode="contain"
            resizeMethod="resize"
            onError={() => setImgFailed(true)}
          />
        ) : failed || imgFailed || !doc.fileUri ? (
          <Icon
            name={doc.kind === 'pdf' ? 'file' : 'image'}
            color={paper.textSecondary}
            size={32}
          />
        ) : (
          <ActivityIndicator color={paper.textSecondary} />
        )}
        {doc.favorite ? (
          <View style={styles.starSpot}>
            <Icon name="star" size={14} color={paper.star} fill={paper.star} strokeWidth={2} />
          </View>
        ) : null}
        {showSync ? (
          <View style={styles.badgeSpot}>
            <SyncBadge state={doc.sync} compact />
          </View>
        ) : null}
      </View>
      <Text variant="label" numberOfLines={2}>
        {doc.title}
      </Text>
      <Text variant="caption" color={paper.textSecondary} numberOfLines={1} tabular>
        {docMeta(doc)}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { gap: space.xs },
  mat: {
    backgroundColor: paper.surface,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.sm,
    marginBottom: space.xs,
  },
  thumb: { width: '100%', height: '100%' },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: radius.full,
  },
  badgeSpot: { position: 'absolute', top: 6, right: 6 },
  starSpot: {
    position: 'absolute',
    top: 6,
    left: 6,
    padding: 3,
    borderRadius: radius.full,
    backgroundColor: paper.surface,
  },
});
