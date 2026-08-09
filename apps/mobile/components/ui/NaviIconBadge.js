import { NaviRadii } from '@/constants/naviDesignSystem';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

/**
 * The small gradient-tinted icon tile used throughout the app for row/list
 * icons — first built for compte.js's `RowIcon`, extracted here once a second
 * screen needed the same tile.
 *
 * The tint is `glowBlue`→`glowPurple` (both low-alpha, palette-defined) rather
 * than the full-strength ethereal gradient: the icon itself only needs to
 * clear the 3:1 UI bar (it's a graphic, not text), but a low-alpha tint keeps
 * that true regardless of which icon color renders on top.
 */
export default function NaviIconBadge({ icon, tokens, size = 32, iconSize, style }) {
  const { colors } = tokens;
  return (
    <LinearGradient
      colors={[colors.glowBlue, colors.glowPurple]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[
        {
          width: size,
          height: size,
          borderRadius: NaviRadii.badge,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style,
      ]}
    >
      <Ionicons name={icon} size={iconSize || Math.round(size * 0.53)} color={colors.primary} />
    </LinearGradient>
  );
}
