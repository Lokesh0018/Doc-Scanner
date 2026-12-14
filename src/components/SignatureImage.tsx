import React from 'react';
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Defs, Pattern, Rect } from 'react-native-svg';
import { paper, radius } from '../theme';

/** Light checkerboard so transparent areas of a PNG read as transparent. */
export function Checkerboard({ cell = 8 }: { cell?: number }) {
  return (
    <Svg style={StyleSheet.absoluteFill} accessible={false}>
      <Defs>
        <Pattern id="chk" width={cell * 2} height={cell * 2} patternUnits="userSpaceOnUse">
          <Rect x={0} y={0} width={cell * 2} height={cell * 2} fill="#FFFFFF" />
          <Rect x={0} y={0} width={cell} height={cell} fill="#EEF1F5" />
          <Rect x={cell} y={cell} width={cell} height={cell} fill="#EEF1F5" />
        </Pattern>
      </Defs>
      <Rect x={0} y={0} width="100%" height="100%" fill="url(#chk)" />
    </Svg>
  );
}

type Props = {
  uri: string;
  /** Accessible description, e.g. the signature's name. */
  label: string;
  style?: StyleProp<ViewStyle>;
  /** Inner padding around the image. */
  inset?: number;
};

/** A transparent signature PNG on a checkerboard tile. */
export function SignatureImage({ uri, label, style, inset = 8 }: Props) {
  return (
    <View
      style={[styles.tile, style]}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
    >
      <Checkerboard />
      <Image
        source={{ uri }}
        resizeMode="contain"
        style={[StyleSheet.absoluteFill, { margin: inset }]}
        accessible={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    overflow: 'hidden',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth * 2,
    borderColor: paper.border,
    backgroundColor: paper.surface,
  },
});
