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

import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';

/**
 * Blob geometry, as a fraction of the screen box — the design's percentages,
 * kept relative so the ground composes identically on a 390pt phone and a
 * tablet.
 */
const BLOB_LAYOUT = [
  { left: -0.32, top: -0.16, width: 0.92, height: 0.42, drift: 22000, delay: 0 },
  { right: -0.38, top: 0.36, width: 0.88, height: 0.38, drift: 27000, delay: 9000 },
  { left: 0.02, bottom: -0.22, width: 0.92, height: 0.4, drift: 31000, delay: 16000 },
];

function Blob({ spec, layout, animate, box }) {
  const progress = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!animate) {
      progress.setValue(0);
      return undefined;
    }
    const animation = Animated.loop(
      Animated.sequence([
        Animated.delay(layout.delay),
        Animated.timing(progress, {
          toValue: 1,
          duration: layout.drift,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(progress, {
          toValue: 0,
          duration: layout.drift,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    animation.start();
    return () => animation.stop();
  }, [animate, layout.drift, layout.delay, progress]);

  const width = Math.round(box.width * layout.width);
  const height = Math.round(box.height * layout.height);
  const radius = Math.max(width, height);

  const position = {};
  if (layout.left !== undefined) position.left = Math.round(box.width * layout.left);
  if (layout.right !== undefined) position.right = Math.round(box.width * layout.right);
  if (layout.top !== undefined) position.top = Math.round(box.height * layout.top);
  if (layout.bottom !== undefined) position.bottom = Math.round(box.height * layout.bottom);

  // `nvDrift`: translate 6%/-5% and scale to 1.14 across the cycle.
  const transform = [
    { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [0, width * 0.06] }) },
    { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [0, -height * 0.05] }) },
    { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [1, 1.14] }) },
  ];

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        { position: 'absolute', width, height, opacity: spec.opacity, transform },
        position,
      ]}
    >
      {spec.kind === 'radial' ? (
        // A radial blob fading to nothing at its own edge. The design blurs a
        // hard-edged circle by ~58px; building the falloff into the gradient
        // gets the same look without a filter pass every frame.
        <Svg width={width} height={height}>
          <Defs>
            <RadialGradient id={`blob-${spec.colors.join('')}`} cx="30%" cy="28%" r="72%">
              <Stop offset="0" stopColor={spec.colors[0]} stopOpacity="1" />
              <Stop offset={String(spec.locations[1])} stopColor={spec.colors[1]} stopOpacity="0.85" />
              <Stop offset={String(spec.locations[2])} stopColor={spec.colors[2]} stopOpacity="0.45" />
              <Stop offset="1" stopColor={spec.colors[2]} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Circle
            cx={width / 2}
            cy={height / 2}
            r={radius / 2}
            fill={`url(#blob-${spec.colors.join('')})`}
          />
        </Svg>
      ) : (
        <LinearGradient
          colors={spec.colors}
          locations={spec.locations}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{ flex: 1, borderRadius: radius }}
        />
      )}
    </Animated.View>
  );
}

/**
 * @param {object}  props.box    Screen box the blobs are laid out against.
 *                               Defaults to a phone; pass the real one from
 *                               `useWindowDimensions()` when it matters.
 * @param {boolean} props.blobs  Set false for screens that want the plain
 *                               gradient (the browser tab, where a live page
 *                               already provides the visual noise).
 */
export default function NaviScreenBackground({
  box = { width: 390, height: 844 },
  blobs = true,
  children,
  style,
}) {
  const { tokens } = useNaviTheme();
  const { surfaces, reduceMotion } = tokens;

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
      {blobs
        ? surfaces.blobs.map((spec, index) => (
            <Blob
              key={index}
              spec={spec}
              layout={BLOB_LAYOUT[index]}
              animate={!reduceMotion}
              box={box}
            />
          ))
        : null}
      {children}
    </View>
  );
}
