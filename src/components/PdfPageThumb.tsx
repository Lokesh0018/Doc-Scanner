import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, PixelRatio, StyleSheet, View } from 'react-native';
import { renderPdfPage } from '../services/pdf';
import { paper, radius, space } from '../theme';
import { Icon } from './Icon';
import { Text } from './Text';

export type PageImage = { uri: string; width: number; height: number };

/** Rendered pages for this app session (files live in cache/folio/render). */
const cache = new Map<string, PageImage>();
const MAX_RENDER_PX = 2400; // native renderPage clamps to this

/** Renders page `index` of a local PDF at `widthPx` pixels (cached). */
export function usePdfPageImage(
  uri: string | undefined,
  index: number,
  widthPx: number,
): { image: PageImage | null; failed: boolean } {
  const px = Math.max(64, Math.min(MAX_RENDER_PX, Math.round(widthPx)));
  const key = `${uri}|${index}|${px}`;
  const [, rendered] = useState(0); // bumped when a render lands in the cache
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!uri) {
      return;
    }
    if (cache.has(key)) {
      return;
    }
    let alive = true;
    setFailed(false);
    renderPdfPage(uri, index, px)
      .then(r => {
        cache.set(key, r);
        if (alive) {
          rendered(n => n + 1);
        }
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [key, uri, index, px]);
  // The cache is the source of truth for this key; state only triggers the re-render.
  return { image: cache.get(key) ?? null, failed };
}

/** Size of a page of aspect `aspect` (w/h) rotated by `rotation`, contained in box w×h. */
export function containRotated(aspect: number, rotation: number, boxW: number, boxH: number) {
  const swap = rotation % 180 !== 0;
  const a = swap ? 1 / aspect : aspect; // aspect as displayed
  const w = Math.min(boxW, boxH * a);
  const h = w / a;
  // Unrotated view size (before the rotate transform) and the displayed size.
  return { viewW: swap ? h : w, viewH: swap ? w : h, shownW: w, shownH: h };
}

type Props = {
  uri: string;
  index: number;
  /** Mat width in dp; the mat is 3:4 like the scanner's page grid. */
  width: number;
  /** Displayed clockwise rotation (0/90/180/270). */
  rotation?: number;
  /** 1-based number shown in the badge. */
  number: number;
  label?: string;
  /** Overlay in the top-right corner (e.g. a checkbox). */
  corner?: React.ReactNode;
  selected?: boolean;
};

/** Thumbnail of one PDF page, rendered from the real file; follows the PageThumbnail look. */
export function PdfPageThumb({
  uri,
  index,
  width,
  rotation = 0,
  number,
  label,
  corner,
  selected,
}: Props) {
  const matH = width / 0.75;
  const { image, failed } = usePdfPageImage(
    uri,
    index,
    PixelRatio.getPixelSizeForLayoutSize(width),
  );
  const inner = { w: width - 2 * space.sm, h: matH - 2 * space.sm };
  const box = image ? containRotated(image.width / image.height, rotation, inner.w, inner.h) : null;
  return (
    <View
      accessible
      accessibilityLabel={
        label ??
        `Page ${number}${rotation ? `, rotated ${rotation} degrees` : ''}${
          selected ? ', selected' : ''
        }`
      }
      style={[styles.mat, { width, height: matH }, selected && styles.selected]}
    >
      {failed ? (
        <View style={styles.failed}>
          <Icon name="alert" color={paper.danger} />
          <Text variant="caption" color={paper.danger} align="center">
            Can't display
          </Text>
        </View>
      ) : image && box ? (
        <Image
          source={{ uri: image.uri }}
          resizeMode="contain"
          resizeMethod="resize"
          accessible={false}
          style={{
            width: box.viewW,
            height: box.viewH,
            transform: [{ rotate: `${rotation}deg` }],
          }}
        />
      ) : (
        <ActivityIndicator color={paper.textSecondary} />
      )}
      <View style={styles.badge}>
        <Text variant="caption" color={paper.textPrimary} tabular>
          {number}
        </Text>
      </View>
      {corner ? <View style={styles.corner}>{corner}</View> : null}
    </View>
  );
}

/** Round checkbox used on selectable thumbnails (decorative: the cell carries the state). */
export function CheckMark({ checked }: { checked: boolean }) {
  return (
    <View style={[styles.check, checked && styles.checkOn]} importantForAccessibility="no">
      {checked ? <Icon name="check" size={16} color={paper.onAccent} strokeWidth={2.5} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  mat: {
    backgroundColor: paper.surface,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
    padding: space.sm,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  selected: { borderColor: paper.accent, borderWidth: 2 },
  failed: { alignItems: 'center', gap: space.xs },
  badge: {
    position: 'absolute',
    left: space.sm,
    bottom: space.sm,
    minWidth: 24,
    height: 24,
    paddingHorizontal: 6,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.94)',
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  corner: { position: 'absolute', top: space.sm, right: space.sm },
  check: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    borderColor: paper.borderStrong,
    backgroundColor: 'rgba(255,255,255,0.94)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkOn: { backgroundColor: paper.accent, borderColor: paper.accent },
});
