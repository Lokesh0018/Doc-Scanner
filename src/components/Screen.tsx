import React from 'react';
import { ScrollView, StatusBar, StyleSheet, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { immersive, layout, paper, space } from '../theme';

type Props = {
  children: React.ReactNode;
  header?: React.ReactNode;
  /** Fixed bar at the bottom (primary actions). Rendered above the navigation-bar inset. */
  footer?: React.ReactNode;
  scroll?: boolean;
  tone?: 'paper' | 'immersive';
  contentStyle?: ViewStyle;
  /** Remove the horizontal gutter (full-bleed content such as image canvases). */
  bleed?: boolean;
  /** Inside the tab navigator the tab bar already owns the bottom safe-area inset. */
  inTabs?: boolean;
};

/**
 * Page scaffold: edge-to-edge background, safe-area aware header/footer, centered max-width
 * column on large screens (DESIGN_SPEC §4).
 */
export function Screen({
  children,
  header,
  footer,
  scroll,
  tone = 'paper',
  contentStyle,
  bleed,
  inTabs,
}: Props) {
  const safe = useSafeAreaInsets();
  const insets = inTabs ? { ...safe, bottom: 0 } : safe;
  const bg = tone === 'paper' ? paper.canvas : immersive.bg;
  const body = [styles.column, !bleed && { paddingHorizontal: layout.gutter }, contentStyle];
  return (
    <View style={[styles.root, { backgroundColor: bg }]}>
      {/* Edge-to-edge is enforced (RN 0.89 / Android 15+): only the icon style is set. */}
      <StatusBar barStyle={tone === 'paper' ? 'dark-content' : 'light-content'} />
      {header ?? <View style={{ height: insets.top }} />}
      {scroll ? (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            body,
            { paddingBottom: footer ? space.lg : insets.bottom + space.lg },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.flex, ...body]}>{children}</View>
      )}
      {footer ? (
        <View
          style={[
            styles.footer,
            {
              paddingBottom: insets.bottom + space.md,
              backgroundColor: tone === 'paper' ? paper.canvas : immersive.surface,
              borderTopColor: tone === 'paper' ? paper.border : immersive.border,
            },
          ]}
        >
          <View style={[styles.column, !bleed && { paddingHorizontal: layout.gutter }]}>
            {footer}
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  column: { width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center' },
  footer: {
    paddingTop: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
