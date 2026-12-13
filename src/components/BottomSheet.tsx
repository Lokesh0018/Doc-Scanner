import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Modal,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { elevation, layout, motion, paper, radius, space } from '../theme';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

type Props = {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
};

/**
 * Modal bottom sheet. Dismisses on back, scrim tap, or the grab handle.
 * Slide animation is skipped when the system "remove animations" setting is on.
 */
export function BottomSheet({ visible, onClose, title, children }: Props) {
  const insets = useSafeAreaInsets();
  const [mounted, setMounted] = useState(visible);
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled().then(reduce => {
      if (cancelled) {
        return;
      }
      if (visible) {
        setMounted(true);
        Animated.timing(progress, {
          toValue: 1,
          duration: reduce ? 0 : motion.base,
          easing: Easing.bezier(0.2, 0, 0, 1),
          useNativeDriver: true,
        }).start();
      } else {
        Animated.timing(progress, {
          toValue: 0,
          duration: reduce ? 0 : motion.fast,
          useNativeDriver: true,
        }).start(({ finished }) => finished && setMounted(false));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [visible, progress]);

  if (!mounted) {
    return null;
  }
  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [400, 0] });

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, { opacity: progress }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close" />
      </Animated.View>
      <Animated.View
        accessibilityViewIsModal
        style={[
          styles.sheet,
          { paddingBottom: insets.bottom + space.lg, transform: [{ translateY }] },
        ]}
      >
        <Pressable onPress={onClose} accessibilityLabel="Close sheet" style={styles.handleHit}>
          <View style={styles.handle} />
        </Pressable>
        {title ? (
          <Text variant="headline" style={styles.title} accessibilityRole="header">
            {title}
          </Text>
        ) : null}
        {children}
      </Animated.View>
    </Modal>
  );
}

type ActionProps = {
  icon: IconName;
  label: string;
  onPress: () => void;
  destructive?: boolean;
  disabled?: boolean;
};

export function SheetAction({ icon, label, onPress, destructive, disabled }: ActionProps) {
  const color = destructive ? paper.danger : paper.textPrimary;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      android_ripple={{ color: paper.ripple }}
      style={[styles.action, disabled && styles.disabled]}
    >
      <Icon name={icon} color={destructive ? paper.danger : paper.textSecondary} />
      <Text variant="bodyStrong" color={color}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scrim: { backgroundColor: paper.scrim },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignSelf: 'center',
    maxWidth: layout.maxContentWidth + 2 * layout.gutter,
    backgroundColor: paper.surface,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    ...elevation.e2,
  },
  handleHit: { alignItems: 'center', paddingVertical: space.md },
  handle: { width: 36, height: 4, borderRadius: 2, backgroundColor: paper.borderStrong },
  title: { paddingHorizontal: layout.gutter, paddingBottom: space.sm },
  action: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    paddingHorizontal: layout.gutter,
  },
  disabled: { opacity: 0.4 },
});
