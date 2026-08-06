/**
 * SUGGESTION CHIPS — the row of glass pills above the chat composer
 * ("Book my appointment", "Simplify this page").
 *
 * These are the app's lowest-effort input: the whole point is that a user who
 * finds typing or speaking hard can still drive Navi with one tap. So they are
 * held to `minTouchTarget` even though the design draws them at 38pt, and they
 * wrap rather than scroll — a chip you have to discover by swiping is a chip
 * that does not exist for the user this screen is for.
 */

import { Pressable, StyleSheet, Text } from 'react-native';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { NaviRadii } from '@/constants/naviDesignSystem';
import { NaviType } from '@/constants/naviFonts';

export default function NaviChip({ label, onPress, selected = false, style, accessibilityHint }) {
  const { tokens } = useNaviTheme();
  const { colors, surfaces, minTouchTarget, font } = tokens;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ selected }}
      style={({ pressed }) => [
        {
          minHeight: Math.max(38, minTouchTarget - 6),
          justifyContent: 'center',
          paddingHorizontal: 15,
          paddingVertical: 10,
          borderRadius: NaviRadii.pill,
          borderWidth: StyleSheet.hairlineWidth * 2,
          borderColor: selected ? colors.accent : surfaces.glassSoftBorder,
          backgroundColor: selected ? surfaces.glassStrong : surfaces.glassSoft,
          opacity: pressed ? 0.7 : 1,
        },
        style,
      ]}
    >
      <Text
        numberOfLines={1}
        style={[
          NaviType.caption,
          {
            fontSize: font(NaviType.caption.fontSize),
            lineHeight: font(NaviType.caption.fontSize) * 1.35,
            color: selected ? colors.accent : colors.textSecondary,
          },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}
