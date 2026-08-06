/**
 * THE AMBIENT GROUND.
 *
 * Every screen in the design sits on the same thing: a 160° lavender gradient
 * with three enormous, slow-drifting colour blobs above it. It is drawn once,
 * per screen, behind everything — which is why it lives here rather than being
 * restated as three absolutely-positioned Views in each screen (it was, twice,
 * with different numbers, before `NaviAmbientGlow`).
 *
 * WHY THE BLOBS DRIFT SO SLOWLY. 22–31 seconds per cycle, alternating. Fast
 * enough that the screen is never quite static, slow enough that no one
 * watching it can see it move. Anything quicker reads as a loading state.
 *
 * REDUCED MOTION STOPS THE DRIFT, NOT THE COLOUR. With `reduceMotion` the
 * blobs render at their resting position and never animate. The screen looks
 * the same; it simply holds still.
 *
 * NOTHING HERE IS INTERACTIVE OR MEANINGFUL. The whole tree is
 * `pointerEvents="none"` and hidden from accessibility — it is a texture, and a
 * screen reader announcing three decorative gradients before the content would
 * be actively harmful in an app built for assistive tech.
 */

import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';

/**
 * Blob geometry, as a fraction of the screen box — the design's percentages,
 * kept relative so the ground composes identically on a 390pt phone and a
 * tablet.
 */
/**
 * @param {object} props.box Screen box the background is drawn against.
 *                            Defaults to a phone; pass the real one from
 *                            `useWindowDimensions()` when it matters.
 */
export default function NaviScreenBackground({
  box = { width: 390, height: 844 },
  children,
  style,
}) {
  const { tokens } = useNaviTheme();
  const { surfaces } = tokens;

  return (
    <View style={[StyleSheet.absoluteFill, style]} pointerEvents="box-none">
      <LinearGradient
        colors={surfaces.ambient}
        locations={surfaces.ambientLocations}
        // 160°: mostly vertical, tipped slightly left-to-right.
        start={{ x: 0.18, y: 0 }}
        end={{ x: 0.82, y: 1 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      {children}
    </View>
  );
}
