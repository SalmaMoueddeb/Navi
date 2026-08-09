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
import { useEffect, useMemo, useRef } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NaviRadii } from '@/constants/naviDesignSystem';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import NaviScreenBackground from '../ui/NaviScreenBackground';
import { COLORS, GRADIENTS, gameTheme } from './theme';

/**
 * The two soft blobs drifting behind every screen.
 *
 * The design blurs a solid circle with `filter: blur(50px)`. React Native has
 * no such filter, and react-native-svg's `<FeGaussianBlur>` is not supported on
 * every platform we ship to — so the falloff is baked into a radial gradient
 * instead. Visually it is the same object; it just costs one static SVG rather
 * than a per-frame filter pass.
 */
/**
 * THE APP'S GROUND, not an imitation of it.
 *
 * This used to paint its own gradient and pin two blurred orbs to opposite
 * corners, drifting on their own timers. `NaviScreenBackground` is what every
 * other screen in the app sits on — the same lavender ramp, and three glows
 * that orbit the perimeter rather than sitting in the corners — so the games
 * now render the real thing instead of a second version of it that had already
 * drifted out of step.
 */
export function ScreenBackground({ children }) {
  const window = useWindowDimensions();
  return (
    <View style={s.fill}>
      <NaviScreenBackground box={window} />
      <SafeAreaView style={s.fill}>{children}</SafeAreaView>
    </View>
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
    <GlassCard
      radius={radius ?? size / 2}
      style={[s.medallion, { width: size, height: size }]}
    >
      <MaterialIcons name={icon} size={iconSize} color={COLORS.c2} />
      {children}
    </GlassCard>
  );
}

/**
 * THE APP'S GLASS MATERIAL, on the games' own layout box.
 *
 * The fill and the border used to be the light scheme's `rgba` literals baked
 * into a StyleSheet, which is wrong in two ways next to the real thing: the
 * border was a hardcoded `1` where every panel in the app uses
 * `hairlineWidth * 2` (a visibly finer line on a 3x screen), and the fill could
 * not invert — in dark mode the games laid a translucent WHITE smear over a
 * dark page. Both now come from `tokens.surfaces`, the same source
 * `components/ui/GlassCard` reads.
 *
 * WHY THIS IS NOT JUST `<AppGlassCard>`. That component nests its children in
 * its own content view. The games style the card AS the content container —
 * `s.footer` carries `alignItems` and `gap`, `s.helpCard` too — and those props
 * would land on the outer box, where `gap` has one child to space and
 * `alignItems` un-stretches it. The layouts would quietly go wrong in a way no
 * lint or bundle catches. So this takes the material and leaves the structure.
 *
 * What that costs: no blur on iOS. On Android nothing, because `GlassCard`
 * deliberately does not blur over the ambient ground either — its own comment
 * explains why (a smooth gradient blurred and tinted are near-identical, and
 * the frame budget is better spent elsewhere).
 */
/**
 * THE APP'S TYPEFACES, on the games' own sizes.
 *
 * There was not one `fontFamily` in this whole folder — every word in the games
 * rendered in the system face while the rest of the app is Sora and Manrope.
 * That is the single loudest reason the games read as a different product; a
 * panel tint is subtle next to a different alphabet.
 *
 * SIZES ARE DELIBERATELY NOT TOUCHED. `buildNaviType` carries size and line
 * height as well as family, and adopting it wholesale would move the hero from
 * 30 to 27 and reflow every screen — a change I cannot check without seeing it
 * render. Taking only the family gets the app's identity with no layout risk.
 *
 * It also picks up the accessibility profiles for free: a user on OpenDyslexic
 * gets it in the games too, because `tokens.fonts` is what switches.
 */
function useGameFonts() {
  const { tokens } = useNaviTheme();
  return useMemo(
    () => ({
      // Sora — headings, numerals, anything that behaves like a label.
      display: { fontFamily: tokens.fonts.displaySemibold },
      displayBold: { fontFamily: tokens.fonts.displayBold },
      // Manrope — prose the player actually reads.
      body: { fontFamily: tokens.fonts.regular },
      bodyBold: { fontFamily: tokens.fonts.bold },
    }),
    [tokens.fonts]
  );
}

/**
 * `depth` — how much of the ground shows through.
 *
 *   veil   the arenas. Thinner than anything the app has; see `theme.veil`.
 *   soft   the DEFAULT here, and deliberately one tier below the app's.
 *   base   the app's standard card, for a panel that has to hold its own.
 *
 * WHY THE DEFAULT IS `soft` AND NOT `base`. The games are the one place where
 * the background is the point — they are the first thing a new user sees, and
 * the app's ambient ground with its drifting glows is most of what says "this
 * is Navi". At the app's 0.66 the panels covered it. A card in Compte sits
 * alone on the ground and can afford to be opaque; a game screen is mostly
 * panel, so the same alpha adds up to a white screen.
 */
const DEPTHS = {
  veil: { fill: 'veil', border: 'veilBorder' },
  soft: { fill: 'glassSoft', border: 'glassSoftBorder' },
  base: { fill: 'glass', border: 'glassBorder' },
};

export function GlassCard({ children, style, depth = 'soft', radius = NaviRadii.lg }) {
  const { tokens } = useNaviTheme();
  const spec = DEPTHS[depth] || DEPTHS.soft;

  // `veil` is the games' own tier and lives in their palette; the rest are the
  // app's and come off `tokens.surfaces`, so a card here and a card in Compte
  // cannot drift. Both are picked by the SAME scheme — `tokens.scheme` — which
  // is what stops the two halves disagreeing in dark mode.
  const game = gameTheme(tokens.scheme);
  const fill = depth === 'veil' ? game.veil : tokens.surfaces[spec.fill];
  const border = depth === 'veil' ? game.veilBorder : tokens.surfaces[spec.border];

  return (
    <View
      style={[
        {
          backgroundColor: fill,
          borderColor: border,
          borderWidth: StyleSheet.hairlineWidth * 2,
          borderRadius: radius,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

/**
 * The header: elapsed time on the left, the challenge's name in the middle,
 * a way out on the right.
 *
 * `onSkip` is optional but should almost always be passed. A player who cannot
 * leave a measurement is being tested, not asked.
 */
export function TopBar({ label, timerText, timerIcon = 'timer', onSkip }) {
  const type = useGameFonts();
  return (
    <View style={s.topbar}>
      <View style={s.timerPill}>
        <MaterialIcons name={timerIcon} size={16} color={COLORS.c2} />
        <Text style={[s.timerText, type.displayBold]}>{timerText}</Text>
      </View>
      <Text style={[s.topbarLabel, type.display]} numberOfLines={1}>
        {label}
      </Text>
      {onSkip ? (
        <Pressable onPress={onSkip} style={s.skipBtn} hitSlop={8} accessibilityRole="button" accessibilityLabel="Passer ce défi">
          <Text style={[s.skipBtnText, type.bodyBold]}>Passer</Text>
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
  const type = useGameFonts();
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
    <GlassCard style={s.footer} radius={NaviRadii.md}>
      <Text style={[s.footerLabel, type.bodyBold]}>{label}</Text>
      <View style={s.footerValueRow}>
        {dotColor ? <Animated.View style={[s.footerDot, { backgroundColor: dotColor, opacity: pulse }]} /> : null}
        <Text style={[s.footerValue, type.displayBold]}>{value}</Text>
      </View>
    </GlassCard>
  );
}

export function PrimaryButton({ children, onPress, disabled, icon, stretch }) {
  const type = useGameFonts();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [s.primaryBtnWrap, stretch && s.stretch, pressed && s.pressedScale]}
    >
      <LinearGradient colors={GRADIENTS.primaryButton} style={[s.primaryBtn, disabled && s.disabled]}>
        <Text style={[s.primaryBtnText, type.bodyBold]}>{children}</Text>
        {icon ? <MaterialIcons name={icon} size={20} color="#fff" /> : null}
      </LinearGradient>
    </Pressable>
  );
}

export function SecondaryButton({ children, onPress, stretch }) {
  const type = useGameFonts();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [s.secondaryBtn, stretch && s.stretch, pressed && s.pressedScale]}
    >
      <Text style={[s.secondaryBtnText, type.bodyBold]}>{children}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  fill: { flex: 1 },

  // Fill, border and radius now come from `GlassCard` — only the layout is
  // left here, so a medallion cannot drift from every other panel again.
  medallion: { alignItems: 'center', justifyContent: 'center' },

  topbar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8, gap: 8 },
  topbarLabel: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '700', color: COLORS.ink },
  timerPill: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: COLORS.pillBg, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  timerText: { fontSize: 12, fontWeight: '700', color: COLORS.c2 },
  skipBtn: { flexDirection: 'row', alignItems: 'center', gap: 1, backgroundColor: COLORS.skipBg, paddingLeft: 12, paddingRight: 8, paddingVertical: 6, borderRadius: 999 },
  skipBtnText: { fontSize: 12, fontWeight: '700', color: COLORS.inkBody },
  // Keeps the title optically centred on screens with no way out.
  skipSpacer: { width: 62 },

  footer: { marginHorizontal: 20, marginBottom: 6, paddingVertical: 12, paddingHorizontal: 16, alignItems: 'center', gap: 2 },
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
