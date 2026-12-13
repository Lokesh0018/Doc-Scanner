import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, StyleSheet, View } from 'react-native';
import { elevation, paper, radius, space } from '../theme';
import { Button } from './Button';
import { Text } from './Text';

type Props = {
  visible: boolean;
  title: string;
  /** e.g. "Page 3 of 12" — only shown when real progress is known. */
  detail?: string;
  /** 0..1 when known; omitted → indeterminate spinner. */
  progress?: number;
  onCancel?: () => void;
};

/** Shown only for waits > 300ms to avoid flicker (DESIGN_SPEC §9). Never time-based. */
export function ProgressOverlay({ visible, title, detail, progress, onCancel }: Props) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!visible) {
      setShown(false);
      return;
    }
    const t = setTimeout(() => setShown(true), 300);
    return () => clearTimeout(t);
  }, [visible]);

  return (
    <Modal
      visible={visible && shown}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => onCancel?.()}
    >
      <View style={styles.scrim}>
        <View
          style={styles.card}
          accessibilityLiveRegion="polite"
          accessibilityLabel={`${title}. ${detail ?? ''}`}
        >
          {progress == null ? <ActivityIndicator color={paper.accent} /> : null}
          <Text variant="headline" align="center">
            {title}
          </Text>
          {detail ? (
            <Text variant="callout" color={paper.textSecondary} align="center" tabular>
              {detail}
            </Text>
          ) : null}
          {progress != null ? (
            <View
              style={styles.track}
              accessibilityRole="progressbar"
              accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
            >
              <View
                style={[styles.fill, { width: `${Math.max(0, Math.min(1, progress)) * 100}%` }]}
              />
            </View>
          ) : null}
          {onCancel ? <Button label="Cancel" variant="ghost" size="sm" onPress={onCancel} /> : null}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: {
    flex: 1,
    backgroundColor: paper.scrim,
    alignItems: 'center',
    justifyContent: 'center',
    padding: space.xxl,
  },
  card: {
    width: '100%',
    maxWidth: 320,
    backgroundColor: paper.surface,
    borderRadius: radius.lg,
    padding: space.xxl,
    gap: space.md,
    alignItems: 'center',
    ...elevation.e3,
  },
  track: {
    alignSelf: 'stretch',
    height: 4,
    borderRadius: 2,
    backgroundColor: paper.surfaceSunken,
    overflow: 'hidden',
  },
  fill: { height: 4, backgroundColor: paper.accent },
});
