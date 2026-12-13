import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import type { ScanPage } from '../domain/types';
import { paper, radius, space } from '../theme';
import { Icon } from './Icon';
import { Text } from './Text';

type Props = {
  page: ScanPage;
  number: number;
  width: number;
  onPress?: () => void;
};

/** Thumbnail with page-number badge and status dot. Aspect follows the page (no stretching). */
export function PageThumbnail({ page, number, width, onPress }: Props) {
  const [failed, setFailed] = useState(false);
  const uri = page.processedUri ?? page.sourceUri;
  const aspect = page.width > 0 && page.height > 0 ? page.width / page.height : 0.75;
  const matHeight = width / 0.75; // fixed 3:4 mat keeps the grid rhythm; image is contained inside
  const needsAttention = page.status === 'error' || failed;
  // Inside a pressable grid cell the thumbnail must not be a second pressable.
  const Container = (onPress ? Pressable : View) as React.ElementType;

  return (
    <Container
      {...(onPress
        ? {
            onPress,
            accessibilityRole: 'button' as const,
            accessibilityHint: 'Opens page actions',
            android_ripple: { color: paper.ripple },
          }
        : {})}
      accessibilityLabel={`Page ${number}${needsAttention ? ', needs attention' : ''}`}
      style={[styles.mat, { width, height: matHeight }]}
    >
      {failed ? (
        <View style={styles.failed}>
          <Icon name="alert" color={paper.danger} />
          <Text variant="caption" color={paper.danger} align="center">
            Can't display
          </Text>
        </View>
      ) : (
        <Image
          source={{ uri }}
          resizeMode="contain"
          resizeMethod="resize"
          onError={() => setFailed(true)}
          style={[styles.image, { aspectRatio: aspect }]}
          accessible={false}
        />
      )}
      <View style={styles.badge}>
        <Text variant="caption" color={paper.textPrimary} tabular>
          {number}
        </Text>
      </View>
      {needsAttention ? <View style={[styles.dot, { backgroundColor: paper.danger }]} /> : null}
    </Container>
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
  image: { maxWidth: '100%', maxHeight: '100%', width: '100%' },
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
  dot: {
    position: 'absolute',
    top: space.sm,
    right: space.sm,
    width: 10,
    height: 10,
    borderRadius: 5,
  },
});
