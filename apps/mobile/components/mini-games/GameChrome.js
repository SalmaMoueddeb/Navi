/**
 * NAVI — the shared chrome the mini-games are built out of.
 *
 * The glass redesign moved a lot of decisions OUT of the individual games and
 * into this file. Previously each game spelled out its own
 * `rgba(255,255,255,0.3)` panels and its own header, and they drifted: three
 * different translucencies, two different header layouts, and — the reason the
 * palette file carries the warning it does — surfaces that no contrast check
 * could see, because an inline alpha is not a colour anyone can grep for.
 *
 * Everything translucent here comes from `theme.glass*`. If a game needs a new
 * kind of surface, it belongs in the palette, not in a StyleSheet.
 *
 * NO BACKDROP BLUR. The web design frosts its panels with `backdrop-filter`.
 * React Native's equivalent (expo-blur's BlurView) samples the native views
 * behind it every frame, which on the play screens means sampling an animated
 * SVG arena — real cost on Android for a difference that is close to invisible
 * over a background this smooth. The panels are plain translucency with a
 * light rim instead, which is what actually carries "glass" at this scale.
 */

import { MaterialIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import { COLORS, GRADIENTS } from './theme';

/**
 * The two soft blobs drifting behind every screen.
 *
 * The design blurs a solid circle with `filter: blur(50px)`. React Native has
 * no such filter, and react-native-svg's `<FeGaussianBlur>` is not supported on
 * every platform we ship to — so the falloff is baked into a radial gradient
 * instead. Visually it is the same object; it just costs one static SVG rather
 * than a per-frame filter pass.
 */
function Orb({ size, color, style, duration, reverse }) {
  const drift = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(drift, { toValue: 1, duration, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(drift, { toValue: 0, duration, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [drift, duration]);

  const shift = drift.interpolate({ inputRange: [0, 1], outputRange: reverse ? [40, 0] : [0, 40] });

  return (
    <Animated.View
      pointerEvents="none"
      style={[{ position: 'absolute', width: size, height: size }, style, { transform: [{ translateX: shift }, { translateY: shift }] }]}
    >
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id={`orb${size}`} cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor={color} stopOpacity={1} />
            <Stop offset="55%" stopColor={color} stopOpacity={0.55} />
            <Stop offset="100%" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#orb${size})`} />
      </Svg>
    </Animated.View>
  );
}

export function ScreenBackground({ children }) {
  return (
    <LinearGradient colors={GRADIENTS.screenBg} style={s.fill}>
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Orb size={220} color={COLORS.orbA} duration={22000} style={{ top: -40, left: -40 }} />
        <Orb size={190} color={COLORS.orbB} duration={26000} reverse style={{ bottom: -30, right: -30 }} />
      </View>
      <SafeAreaView style={s.fill}>{children}</SafeAreaView>
    </LinearGradient>
  );
}

/**
 * The frosted disc an intro screen hangs its icon in.
 *
 * `radius` defaults to a circle. The welcome screen passes a smaller one to get
 * the design's squircle, which is what distinguishes "this is the start of the
 * whole thing" from the three round per-challenge intros that follow.
 */
export function Medallion({ icon, size = 120, iconSize = 52, radius, children }) {
  return (
    <View style={[s.medallion, { width: size, height: size, borderRadius: radius ?? size / 2 }]}>
      <MaterialIcons name={icon} size={iconSize} color={COLORS.c2} />
      {children}
    </View>
  );
}

export function GlassCard({ children, style, dense }) {
  return <View style={[s.glassCard, dense && s.glassCardDense, style]}>{children}</View>;
}

/**
 * The header: elapsed time on the left, the challenge's name in the middle,
 * a way out on the right.
 *
 * `onSkip` is optional but should almost always be passed. A player who cannot
 * leave a measurement is being tested, not asked.
 */
export function TopBar({ label, timerText, timerIcon = 'timer', onSkip }) {
  return (
    <View style={s.topbar}>
      <View style={s.timerPill}>
        <MaterialIcons name={timerIcon} size={16} color={COLORS.c2} />
        <Text style={s.timerText}>{timerText}</Text>
      </View>
      <Text style={s.topbarLabel} numberOfLines={1}>
        {label}
      </Text>
      {onSkip ? (
        <Pressable onPress={onSkip} style={s.skipBtn} hitSlop={8} accessibilityRole="button" accessibilityLabel="Passer ce défi">
          <Text style={s.skipBtnText}>Passer</Text>
          <MaterialIcons name="chevron-right" size={16} color={COLORS.inkBody} />
        </Pressable>
      ) : (
        <View style={s.skipSpacer} />
      )}
    </View>
  );
}

/**
 * The strip along the bottom of a game.
 *
 * `label`/`value`, NOT `scoreLabel`/`scoreValue`. The rename is the point: this
 * slot may carry orientation — which round you are on, whether you are on the
 * path — and must never again carry a performance figure. A visible score turns
 * a measurement into a test the user tries to pass, which biases the very thing
 * the games exist to measure, and tells someone who is struggling that they are
 * failing at it.
 *
 * `dotColor` drives the small pulsing status dot. It is decorative: the same
 * state is always spelled out in `value` beside it, because a colour on its own
 * tells a deuteranopic player nothing.
 */
export function Footer({ label, value, dotColor }) {
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!dotColor) return undefined;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.45, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse, dotColor]);

  return (
    <GlassCard style={s.footer}>
      <Text style={s.footerLabel}>{label}</Text>
      <View style={s.footerValueRow}>
        {dotColor ? <Animated.View style={[s.footerDot, { backgroundColor: dotColor, opacity: pulse }]} /> : null}
        <Text style={s.footerValue}>{value}</Text>
      </View>
    </GlassCard>
  );
}

export function PrimaryButton({ children, onPress, disabled, icon, stretch }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [s.primaryBtnWrap, stretch && s.stretch, pressed && s.pressedScale]}
    >
      <LinearGradient colors={GRADIENTS.primaryButton} style={[s.primaryBtn, disabled && s.disabled]}>
        <Text style={s.primaryBtnText}>{children}</Text>
        {icon ? <MaterialIcons name={icon} size={20} color="#fff" /> : null}
      </LinearGradient>
    </Pressable>
  );
}

export function SecondaryButton({ children, onPress, stretch }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [s.secondaryBtn, stretch && s.stretch, pressed && s.pressedScale]}
    >
      <Text style={s.secondaryBtnText}>{children}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },

  medallion: {
    backgroundColor: COLORS.glass,
    borderWidth: 1,
    borderColor: COLORS.glassBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },

  glassCard: {
    backgroundColor: COLORS.glass,
    borderWidth: 1,
    borderColor: COLORS.glassBorder,
    borderRadius: 24,
  },
  glassCardDense: { backgroundColor: COLORS.glassDense },

  topbar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8, gap: 8 },
  topbarLabel: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '700', color: COLORS.ink },
  timerPill: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: COLORS.pillBg, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  timerText: { fontSize: 12, fontWeight: '700', color: COLORS.c2 },
  skipBtn: { flexDirection: 'row', alignItems: 'center', gap: 1, backgroundColor: COLORS.skipBg, paddingLeft: 12, paddingRight: 8, paddingVertical: 6, borderRadius: 999 },
  skipBtnText: { fontSize: 12, fontWeight: '700', color: COLORS.inkBody },
  // Keeps the title optically centred on screens with no way out.
  skipSpacer: { width: 62 },

  footer: { marginHorizontal: 20, marginBottom: 6, paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center', gap: 2, borderRadius: 20 },
  footerLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 0.5, textTransform: 'uppercase', color: COLORS.inkMuted },
  footerValueRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  footerDot: { width: 8, height: 8, borderRadius: 4 },
  footerValue: { fontSize: 16, fontWeight: '700', color: COLORS.c2 },

  primaryBtnWrap: { alignSelf: 'center', borderRadius: 999, overflow: 'hidden' },
  primaryBtn: { flexDirection: 'row', paddingHorizontal: 28, paddingVertical: 15, borderRadius: 999, alignItems: 'center', justifyContent: 'center', gap: 8 },
  primaryBtnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  disabled: { opacity: 0.5 },
  secondaryBtn: {
    alignSelf: 'center',
    paddingHorizontal: 26,
    paddingVertical: 14,
    borderRadius: 999,
    backgroundColor: COLORS.glassSoft,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  secondaryBtnText: { color: COLORS.c2, fontWeight: '600', fontSize: 14, textAlign: 'center' },
  stretch: { alignSelf: 'stretch' },
  pressedScale: { transform: [{ scale: 0.96 }] },
});
