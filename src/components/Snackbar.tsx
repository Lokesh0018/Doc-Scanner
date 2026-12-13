import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { elevation, layout, motion, paper, radius, space } from '../theme';
import { Text } from './Text';

type Snack = {
  id: number;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  bottomOffset?: number;
};
type Ctx = { show: (s: Omit<Snack, 'id'>) => void };

const SnackbarContext = createContext<Ctx>({ show: () => {} });
export const useSnackbar = () => useContext(SnackbarContext);

const DURATION_MS = 4000;

export function SnackbarProvider({ children }: { children: React.ReactNode }) {
  const [snack, setSnack] = useState<Snack | null>(null);
  const idRef = useRef(0);
  const show = useCallback((s: Omit<Snack, 'id'>) => {
    idRef.current += 1;
    setSnack({ ...s, id: idRef.current });
    AccessibilityInfo.announceForAccessibility(s.message);
  }, []);
  return (
    <SnackbarContext.Provider value={{ show }}>
      {children}
      {snack ? <SnackbarView key={snack.id} snack={snack} onDone={() => setSnack(null)} /> : null}
    </SnackbarContext.Provider>
  );
}

function SnackbarView({ snack, onDone }: { snack: Snack; onDone: () => void }) {
  const insets = useSafeAreaInsets();
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(opacity, { toValue: 1, duration: motion.base, useNativeDriver: true }).start();
    const t = setTimeout(() => {
      Animated.timing(opacity, { toValue: 0, duration: motion.fast, useNativeDriver: true }).start(
        onDone,
      );
    }, DURATION_MS);
    return () => clearTimeout(t);
  }, [opacity, onDone]);

  return (
    <View
      pointerEvents="box-none"
      style={[styles.host, { bottom: insets.bottom + space.lg + (snack.bottomOffset ?? 0) }]}
    >
      <Animated.View style={[styles.bar, { opacity }]} accessibilityLiveRegion="polite">
        <Text variant="callout" color="#FFFFFF" style={styles.msg}>
          {snack.message}
        </Text>
        {snack.actionLabel && snack.onAction ? (
          <Pressable
            onPress={() => {
              snack.onAction?.();
              onDone();
            }}
            accessibilityRole="button"
            accessibilityLabel={snack.actionLabel}
            hitSlop={12}
            style={styles.action}
          >
            <Text variant="label" color={paper.snackbarAction}>
              {snack.actionLabel}
            </Text>
          </Pressable>
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: layout.gutter, right: layout.gutter, alignItems: 'center' },
  bar: {
    width: '100%',
    maxWidth: layout.maxContentWidth,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: paper.snackbar,
    borderRadius: radius.md,
    paddingLeft: space.lg,
    paddingRight: space.sm,
    ...elevation.e2,
  },
  msg: { flex: 1, paddingVertical: space.md },
  action: { paddingHorizontal: space.md, paddingVertical: space.md },
});
