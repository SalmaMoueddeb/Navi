/**
 * NAVI ORB — the one permanent object in the app.
 *
 * A direct port of the design's `NaviOrb` component. It is the single element
 * that appears on every screen, at eight different sizes, and it is how the
 * user knows what Navi is doing without reading anything — so its four modes
 * are the app's primary status channel:
 *
 *   idle       breathing slowly, 6s              "here, not doing anything"
 *   listening  faster pulse + three ping rings   "your turn"
 *   thinking   quicker breath + a rotating sweep "working"
 *   speaking   fast pulse + two outward waves    "this is me talking"
 *
 * WHY THIS REPLACES THE WEBVIEW MASCOT. The previous orb (`NaviMascot`)
 * rendered CSS keyframes inside a react-native-webview — one whole browser
 * instance per orb. The design puts an orb in the chat header, the agent
 * ribbon, the scanner card and the browser hint bar simultaneously, which would
 * have meant four WebViews on screen at once. This draws with react-native-svg
 * and the Animated API instead: no bridge traffic, and it composes.
 *
 * MODE IS NEVER THE ONLY SIGNAL. Every place that changes the orb's mode also
 * changes a text label beside it ("Listening…", "Working on it…"). A user who
 * cannot perceive the animation loses nothing.
 *
 * REDUCED MOTION IS HONOURED HERE, NOT AT THE CALL SITE. When
 * `tokens.reduceMotion` is set the orb renders its resting frame and starts no
 * loops at all — the rings and waves are simply not mounted. The orb still
 * changes appearance per mode (the sweep and ring positions hold static), so
 * the status channel survives; only the movement goes.
 */

import { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  Ellipse,
  Path,
  RadialGradient,
  Stop,
} from 'react-native-svg';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';

/**
 * Per-mode sphere animation, quoted from the design's keyframes.
 * `to` is the peak scale; `duration` is one half-cycle in ms.
 */
const SPHERE_MOTION = {
  idle: { to: 1.05, duration: 3000 },
  listening: { to: 1.1, duration: 950 },
  thinking: { to: 1.05, duration: 1600 },
  speaking: { to: 1.1, duration: 525 },
};

/** A looping 0→1 driver. Returns the value; starts/stops with `enabled`. */
function useLoop(enabled, duration, delay = 0) {
  const value = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!enabled) {
      value.setValue(0);
      return undefined;
    }
    const animation = Animated.loop(
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(value, {
          toValue: 1,
          duration,
          easing: Easing.out(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    animation.start();
    return () => animation.stop();
  }, [enabled, duration, delay, value]);

  return value;
}

/** A looping ping-pong 0→1→0 driver, for breathe/pulse and the float. */
function usePingPong(enabled, duration) {
  const value = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!enabled) {
      value.setValue(0);
      return undefined;
    }
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(value, {
          toValue: 1,
          duration,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(value, {
          toValue: 0,
          duration,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    animation.start();
    return () => animation.stop();
  }, [enabled, duration, value]);

  return value;
}

/**
 * One expanding ring. `nvPing` in the design: scale .68→1.55, opacity .75→0.
 * Used three times for `listening`, staggered a second apart.
 */
function PingRing({ size, color, delay, enabled }) {
  const progress = useLoop(enabled, 3000, delay);
  if (!enabled) return null;

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        width: size,
        height: size,
        borderRadius: size / 2,
        borderWidth: 1,
        borderColor: color,
        opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.75, 0] }),
        transform: [
          { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.68, 1.55] }) },
        ],
      }}
    />
  );
}

/**
 * One outward wave. `nvWave`: scale .85→1.5, opacity .6→0, filled rather than
 * stroked. Used twice for `speaking`.
 */
function SpeakWave({ size, colors, delay, enabled }) {
  const progress = useLoop(enabled, 1400, delay);
  if (!enabled) return null;

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        width: size,
        height: size,
        opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] }),
        transform: [
          { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1.5] }) },
        ],
      }}
    >
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id="navi-orb-wave" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor={colors[0]} stopOpacity="0.2" />
            <Stop offset="0.68" stopColor={colors[1]} stopOpacity="0" />
          </RadialGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2} fill="url(#navi-orb-wave)" />
      </Svg>
    </Animated.View>
  );
}

/**
 * The `thinking` sweep — the design's `conic-gradient(...)` spinning at 3.2s.
 *
 * RN has no conic gradient, so this approximates one with four rotated wedges
 * in the brand hues at low opacity, clipped to the sphere by the parent's
 * `overflow: hidden` + border radius. At the sizes the orb is actually drawn
 * (26–190px) the seams are not resolvable; what reads is a colour that moves.
 */
function ThinkingSweep({ size, colors, enabled }) {
  const spin = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!enabled) return undefined;
    const animation = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 3200,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    animation.start();
    return () => animation.stop();
  }, [enabled, spin]);

  const half = size / 2;
  const wedges = useMemo(
    () =>
      colors.map((color, index) => ({
        color,
        // Four 90° wedges drawn from the centre.
        d: `M ${half} ${half} L ${half + half * Math.cos((index * 90 - 45) * (Math.PI / 180))} ${
          half + half * Math.sin((index * 90 - 45) * (Math.PI / 180))
        } A ${half} ${half} 0 0 1 ${half + half * Math.cos((index * 90 + 45) * (Math.PI / 180))} ${
          half + half * Math.sin((index * 90 + 45) * (Math.PI / 180))
        } Z`,
      })),
    [colors, half]
  );

  return (
    <Animated.View
      pointerEvents="none"
      style={{
        position: 'absolute',
        width: size,
        height: size,
        opacity: 0.55,
        transform: [
          {
            rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }),
          },
        ],
      }}
    >
      <Svg width={size} height={size}>
        {wedges.map((wedge, index) => (
          <Path key={index} d={wedge.d} fill={wedge.color} />
        ))}
      </Svg>
    </Animated.View>
  );
}

export default function NaviOrb({ size = 160, mode = 'idle', style, accessibilityLabel }) {
  const { tokens } = useNaviTheme();
  const { surfaces, reduceMotion } = tokens;

  const animate = !reduceMotion;
  const motion = SPHERE_MOTION[mode] || SPHERE_MOTION.idle;

  const breath = usePingPong(animate, motion.duration);
  const float = usePingPong(animate, 4500);

  const [white, pink, purple, blue] = surfaces.orb;

  const glowSize = Math.round(size * 0.92);
  const sphereSize = Math.round(size * 0.8);

  // Unique gradient ids per instance: react-native-svg resolves `url(#id)`
  // against a document-wide table, so two orbs sharing an id would make the
  // second one adopt the first one's gradient.
  const uid = useRef(`orb-${Math.random().toString(36).slice(2, 9)}`).current;

  return (
    <Animated.View
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      importantForAccessibility={accessibilityLabel ? 'yes' : 'no-hide-descendants'}
      style={[
        {
          width: size,
          height: size,
          alignItems: 'center',
          justifyContent: 'center',
          transform: [
            { translateY: float.interpolate({ inputRange: [0, 1], outputRange: [0, -9] }) },
          ],
        },
        style,
      ]}
    >
      <PingRing size={size} color={blue} delay={0} enabled={animate && mode === 'listening'} />
      <PingRing size={size} color={purple} delay={1000} enabled={animate && mode === 'listening'} />
      <PingRing size={size} color={pink} delay={2000} enabled={animate && mode === 'listening'} />

      <SpeakWave size={size} colors={[blue, blue]} delay={0} enabled={animate && mode === 'speaking'} />
      <SpeakWave size={size} colors={[pink, pink]} delay={450} enabled={animate && mode === 'speaking'} />

      {/* Ambient glow. The design blurs a copy of the sphere by 24px; here the
          same falloff is built into the gradient's stops, which costs nothing
          and cannot be clipped by a parent. */}
      <View pointerEvents="none" style={{ position: 'absolute', width: glowSize, height: glowSize }}>
        <Svg width={glowSize} height={glowSize}>
          <Defs>
            <RadialGradient id={`${uid}-glow`} cx="30%" cy="28%" r="72%">
              <Stop offset="0" stopColor={white} stopOpacity="0.5" />
              <Stop offset="0.22" stopColor={pink} stopOpacity="0.45" />
              <Stop offset="0.55" stopColor={purple} stopOpacity="0.32" />
              <Stop offset="1" stopColor={blue} stopOpacity="0" />
            </RadialGradient>
          </Defs>
          <Circle cx={glowSize / 2} cy={glowSize / 2} r={glowSize / 2} fill={`url(#${uid}-glow)`} />
        </Svg>
      </View>

      {/* The sphere itself. */}
      <Animated.View
        pointerEvents="none"
        style={{
          position: 'absolute',
          width: sphereSize,
          height: sphereSize,
          borderRadius: sphereSize / 2,
          overflow: 'hidden',
          transform: [
            { scale: breath.interpolate({ inputRange: [0, 1], outputRange: [1, motion.to] }) },
          ],
        }}
      >
        <Svg width={sphereSize} height={sphereSize}>
          <Defs>
            <RadialGradient id={`${uid}-sphere`} cx="30%" cy="28%" r="78%">
              <Stop offset="0" stopColor={white} />
              <Stop offset="0.22" stopColor={pink} />
              <Stop offset="0.55" stopColor={purple} />
              <Stop offset="1" stopColor={blue} />
            </RadialGradient>
          </Defs>
          <Circle
            cx={sphereSize / 2}
            cy={sphereSize / 2}
            r={sphereSize / 2}
            fill={`url(#${uid}-sphere)`}
          />
        </Svg>

        <ThinkingSweep
          size={sphereSize}
          colors={[blue, purple, pink, blue]}
          enabled={animate && mode === 'thinking'}
        />

        <View pointerEvents="none" style={{ position: 'absolute', width: sphereSize, height: sphereSize }}>
          <Svg width={sphereSize} height={sphereSize}>
            <Defs>
              <RadialGradient id={`${uid}-hl`} cx="50%" cy="50%" r="50%">
                <Stop offset="0" stopColor={white} stopOpacity="0.82" />
                <Stop offset="1" stopColor={white} stopOpacity="0" />
              </RadialGradient>
            </Defs>
            <Ellipse
              cx={sphereSize * 0.36}
              cy={sphereSize * 0.245}
              rx={sphereSize * 0.19}
              ry={sphereSize * 0.125}
              fill={`url(#${uid}-hl)`}
            />
          </Svg>
        </View>
      </Animated.View>
    </Animated.View>
  );
}
