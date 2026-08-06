/**
 * GLASS — the design's only container.
 *
 * Every panel in the spec is the same material at one of three depths, over the
 * ambient ground:
 *
 *   soft    oklch(1 0 0/.58)  list rows, insight cards — barely there
 *   base    oklch(1 0 0/.66)  the default: message bubbles, cards, the URL bar
 *   strong  oklch(1 0 0/.82)  things that must win over content: toasts, the
 *                             insight sheet, the bottom sheet
 *
 * WHY A COMPONENT AND NOT A STYLE OBJECT. The blur is a native view, not a
 * background colour, so a card is structurally two stacked layers (blur, then
 * the translucent tint and border on top). Every call site getting that
 * layering right by hand is how glass ends up looking different on four
 * screens.
 *
 * ANDROID DOES NOT BLUR BY DEFAULT. `expo-blur` falls back to a plain
 * semi-transparent view unless `experimentalBlurMethod` is set, and that path
 * is documented as costly. This deliberately does not set it: the ground behind
 * the glass is a smooth gradient with no high-frequency detail, so a blur of it
 * and a flat tint of it are very nearly the same image — and the frame budget
 * is better spent elsewhere on the low-end devices this app has to stay usable
 * on. The one exception is `overContent`, below.
 *
 * `overContent` is for glass that floats over a live web page rather than over
 * the ground — the browser tab's URL bar and agent ribbon. There the thing
 * behind the glass IS high-frequency, a flat tint turns to mud, and the blur
 * earns its cost. Only those few surfaces pay it.
 */

import { BlurView } from 'expo-blur';
import { Platform, StyleSheet, View } from 'react-native';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { NaviRadii } from '@/constants/naviDesignSystem';

const DEPTHS = {
  soft: { fill: 'glassSoft', border: 'glassSoftBorder', intensity: 18 },
  base: { fill: 'glass', border: 'glassBorder', intensity: 24 },
  strong: { fill: 'glassStrong', border: 'glassStrongBorder', intensity: 34 },
};

export default function GlassCard({
  depth = 'base',
  radius = NaviRadii.xl,
  overContent = false,
  style,
  contentStyle,
  children,
  ...rest
}) {
  const { tokens } = useNaviTheme();
  const { surfaces } = tokens;

  const spec = DEPTHS[depth] || DEPTHS.base;
  const fill = surfaces[spec.fill];
  const border = surfaces[spec.border];

  // Blur is worth its cost over live content; over the ambient ground the tint
  // alone is indistinguishable. iOS blurs cheaply enough to always do it.
  const useBlur = overContent || Platform.OS === 'ios';

  // One tree in both cases, so a card does not lay out differently depending on
  // whether its platform happens to blur: the shell owns size and shape, the
  // fill layer owns the tint, the content layer owns padding.
  return (
    <View
      style={[
        {
          borderRadius: radius,
          borderWidth: StyleSheet.hairlineWidth * 2,
          borderColor: border,
          overflow: 'hidden',
        },
        style,
      ]}
      {...rest}
    >
      {useBlur ? (
        <BlurView
          intensity={spec.intensity}
          tint={surfaces.blurTint}
          experimentalBlurMethod={
            overContent && Platform.OS === 'android' ? 'dimezisBlurView' : 'none'
          }
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
        />
      ) : null}
      {/* The tint sits ON the blur, not instead of it — that is what makes the
          panel read as frosted white rather than as a smear of what is behind. */}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: fill }]} pointerEvents="none" />
      {/* flexGrow so a card given an explicit height fills it, while an
          auto-height card still measures from its content. */}
      <View style={[{ flexGrow: 1 }, contentStyle]}>{children}</View>
    </View>
  );
}
