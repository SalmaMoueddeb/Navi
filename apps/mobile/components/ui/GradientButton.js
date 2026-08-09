/**
 * THE ACTION BUTTON — the design's one primary control.
 *
 * A full-width pill filled with the 135° blue→purple→pink gradient, white 700
 * label, and a long purple shadow. There is exactly one of these per screen in
 * the spec; when two actions appear together the second is a `ghost`, never a
 * second gradient.
 *
 * WHY THE GRADIENT IS SAFE UNDER WHITE TEXT. The pink stop alone would be about
 * 2:1 against white. It survives only because the design puts it at 100% of a
 * 135° sweep, so on a wide pill the pink occupies the trailing corner and the
 * centred label sits over the #702DED band at 6.4:1. Two things therefore must
 * not change without re-checking contrast: the label stays centred, and the
 * stop positions stay 0/55/100 (they live in GRADIENTS.light.action).
 *
 * HEIGHT FOLLOWS `minTouchTarget`. The design draws these at 56–60pt, already
 * well over the 44pt floor, but a user whose profile asked for larger targets
 * gets larger ones here too — this is the control that most needs it.
 */

import { LinearGradient } from 'expo-linear-gradient';
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { NaviRadii } from '@/constants/naviDesignSystem';
import { buildNaviType } from '@/constants/naviFonts';

export default function GradientButton({
  label,
  onPress,
  variant = 'primary',
  height = 56,
  disabled = false,
  accessibilityHint,
  style,
  textStyle,
  children,
}) {
  const { tokens } = useNaviTheme();
  const { colors, gradients, surfaces, minTouchTarget, font } = tokens;
  const naviType = useMemo(() => buildNaviType(tokens.fonts), [tokens.fonts]);

  const resolvedHeight = Math.max(height, minTouchTarget);
  const radius = NaviRadii.pill;

  const labelNode = children ?? (
    <Text
      numberOfLines={1}
      style={[
        naviType.button,
        {
          fontSize: font(naviType.button.fontSize),
          color: variant === 'primary' ? colors.textOnPrimary : colors.textSecondary,
          textAlign: 'center',
        },
        textStyle,
      ]}
    >
      {label}
    </Text>
  );

  const inner = (pressed) => {
    if (variant === 'primary') {
      return (
        <LinearGradient
          colors={gradients.action}
          locations={gradients.actionLocations}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[
            styles.fill,
            { borderRadius: radius, opacity: disabled ? 0.5 : pressed ? 0.9 : 1 },
          ]}
        >
          {labelNode}
        </LinearGradient>
      );
    }

    if (variant === 'glass') {
      return (
        <View
          style={[
            styles.fill,
            {
              borderRadius: radius,
              backgroundColor: surfaces.glass,
              borderWidth: StyleSheet.hairlineWidth * 2,
              borderColor: surfaces.glassStrongBorder,
              opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
            },
          ]}
        >
          {labelNode}
        </View>
      );
    }

    // ghost — the "Ask me each time" / "Skip for now" tier. No fill, no border.
    return (
      <View style={[styles.fill, { borderRadius: radius, opacity: disabled ? 0.5 : pressed ? 0.6 : 1 }]}>
        {labelNode}
      </View>
    );
  };

  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled }}
      style={[
        {
          height: resolvedHeight,
          borderRadius: radius,
        },
        // The design's long, soft, purple-cast shadow. Only the filled variant
        // casts one — a ghost button that floats is a ghost button no longer.
        variant === 'primary' && !disabled
          ? {
              shadowColor: surfaces.shadow,
              shadowOpacity: 0.45,
              shadowRadius: 20,
              shadowOffset: { width: 0, height: 14 },
              elevation: 8,
            }
          : null,
        style,
      ]}
    >
      {({ pressed }) => inner(pressed)}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    flexDirection: 'row',
    gap: 10,
  },
});
