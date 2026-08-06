/**
 * THE FLOATING TAB BAR, with the mic docked in its centre.
 *
 * The design replaces the platform tab bar with a glass slab that floats 14pt
 * clear of every edge, 72pt tall, 32pt radius — content scrolls underneath it
 * rather than stopping above it. Screens therefore have to reserve their own
 * bottom padding; `NAVI_TAB_BAR_SPACE` below is that number, exported so no
 * screen guesses it.
 *
 * ICON + WORD, NEVER ICON ALONE. Each tab draws the glyph its route declares
 * (`tabBarIcon` in `app/(tabs)/_layout.js`) above an always-visible text label.
 *
 * This bar originally carried a 6pt dot and a word, on the reasoning that a
 * pictogram is not legible to everyone. That reasoning still holds and is why
 * the LABEL STAYS: the icon is added alongside it, never in place of it. A tab
 * is a glyph and a word, so a user who cannot decode `scan-outline` still reads
 * "Scanner", and a user scanning for a shape finds it without reading.
 *
 * `TabDot` remains the fallback for any route that declares no icon, so a new
 * screen added without one degrades to the old appearance rather than to a
 * blank slot.
 *
 * SELECTION IS NOT SIGNALLED BY COLOUR ALONE. The active tab changes weight
 * (700 → 800) as well as hue, its glyph swaps from the outline variant to the
 * filled one, and it reports `selected` to the accessibility layer. Any one of
 * those alone would be enough; a deuteranopic user has all three.
 *
 * ── THE MIC IN THE MIDDLE ──────────────────────────────────────────────────
 *
 * Voice is the primary way this app is meant to be driven, so the control that
 * starts it sits in the centre of the bar on every tab rather than floating
 * over whatever happens to be underneath. `NaviFloatingMic` runs headless in
 * the app step (see `app/_layout.js`) precisely so there is exactly one visible
 * mic and it is this one.
 *
 * IT IS NOT INSIDE THE GLASS. `GlassCard` sets `overflow: hidden` to clip its
 * blur to the 32pt radius, which would guillotine anything raised above the top
 * edge. The mic is therefore a sibling of the glass, laid out above it and
 * pulled down over it by a negative margin, so it stays within its parent's
 * bounds — Android does not reliably deliver touches to a child drawn outside
 * them.
 *
 * THE TABS ARE SPLIT AROUND IT, two and two, with a fixed spacer the width of
 * the dock plus its clearance. The tabs are `flex: 1`, so they divide what is
 * left and can never slide under the orb however wide the labels get.
 *
 * IT CARRIES THE FOUR STATES. The dock draws the real `NaviOrb`, driven by the
 * shared `useVoiceStatus` bus, so idle / listening / thinking / speaking read
 * here exactly as they do everywhere else. The glyph over it is the second,
 * non-colour signal, and it becomes an unmistakable stop while voice is live.
 */

import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useMemo } from 'react';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
<<<<<<< Updated upstream
import { buildNaviType } from '@/constants/naviFonts';
=======
import { useVoiceStatus } from '@/hooks/useVoiceStatus';
import { NaviType } from '@/constants/naviFonts';
>>>>>>> Stashed changes
import GlassCard from './GlassCard';
import NaviOrb from './NaviOrb';

/**
 * Bar height + the 14pt it floats above the safe area + the 28pt the mic dock
 * rises above the glass. Screens pad by this, and the mic's overhang is part of
 * it — without that term the last line of a scrolled list stops directly under
 * the orb, which is opaque.
 */
export const NAVI_TAB_BAR_SPACE = 72 + 14 + 14 + 28;

/** What the dock says, in words, per state. Colour is never the only channel. */
const MIC_LABEL = {
  idle: 'Parler à Navi',
  listening: 'Navi écoute — appuyez pour arrêter',
  thinking: 'Navi réfléchit',
  speaking: 'Navi parle — appuyez pour interrompre',
};

function TabDot({ active }) {
  const { tokens } = useNaviTheme();
  const { gradients, surfaces } = tokens;

  if (!active) {
    return (
      <View
        style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: surfaces.tabDotIdle }}
      />
    );
  }

  return (
    <View
      style={{
        shadowColor: surfaces.shadow,
        shadowOpacity: 0.55,
        shadowRadius: 5,
        shadowOffset: { width: 0, height: 0 },
        elevation: 4,
      }}
    >
      <LinearGradient
        colors={gradients.action}
        locations={gradients.actionLocations}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={{ width: 6, height: 6, borderRadius: 3 }}
      />
    </View>
  );
}

export default function NaviTabBar({ state, descriptors, navigation, onMicPress }) {
  const insets = useSafeAreaInsets();
  const { tokens } = useNaviTheme();
<<<<<<< Updated upstream
  const { surfaces, minTouchTarget } = tokens;
  const naviType = useMemo(() => buildNaviType(tokens.fonts), [tokens.fonts]);
=======
  const { colors, surfaces, minTouchTarget, font } = tokens;
  const voice = useVoiceStatus();
>>>>>>> Stashed changes

  const height = Math.max(72, minTouchTarget + 28);

  // The glyph scales with the profile's type scale for the same reason the
  // label does — an adaptation for low vision that enlarged only the word would
  // leave the icon beside it stranded at its original size.
  const iconSize = Math.round(font(22));

  const micSize = Math.max(56, minTouchTarget + 10);
  // How much of the dock overlaps the glass. Half and half reads as sitting ON
  // the bar; more than that and it looks punched into it.
  const micOverlap = Math.round(micSize / 2);

  const micActive = voice === 'listening' || voice === 'speaking';

  const renderTab = (route, index) => {
    const { options } = descriptors[route.key];
    const label = options.title ?? route.name;
    const active = state.index === index;

    // The blue from Compte's settings rows, `colors.primary`. The label follows
    // the icon so the selected tab is one colour rather than two.
    const colour = active ? colors.primary : surfaces.tabInactive;

    const onPress = () => {
      const event = navigation.emit({
        type: 'tabPress',
        target: route.key,
        canPreventDefault: true,
      });
      if (!active && !event.defaultPrevented) {
        navigation.navigate(route.name, route.params);
      }
    };

    const onLongPress = () =>
      navigation.emit({ type: 'tabLongPress', target: route.key });

    return (
      <Pressable
        key={route.key}
        onPress={onPress}
        onLongPress={onLongPress}
        accessibilityRole="tab"
        accessibilityState={{ selected: active }}
        accessibilityLabel={label}
        style={({ pressed }) => [styles.tab, { opacity: pressed ? 0.6 : 1 }]}
      >
        {options.tabBarIcon ? (
          options.tabBarIcon({ color: colour, focused: active, size: iconSize })
        ) : (
          <TabDot active={active} />
        )}
        <Text
          numberOfLines={1}
          style={[active ? NaviType.tabActive : NaviType.tab, { color: colour }]}
        >
          {label}
        </Text>
      </Pressable>
    );
  };

  const tabs = state.routes.map(renderTab);
  const split = Math.ceil(tabs.length / 2);

  return (
    <View
      pointerEvents="box-none"
      style={[styles.dock, { bottom: Math.max(insets.bottom, 14) }]}
    >
      {/* Laid out ABOVE the glass and pulled back down over it, so the raised
          half is still inside this container's bounds. */}
      <Pressable
        onPress={onMicPress}
        accessibilityRole="button"
        accessibilityLabel={MIC_LABEL[voice] || MIC_LABEL.idle}
        accessibilityState={{ selected: voice === 'listening' }}
        style={({ pressed }) => [
          styles.micDock,
          {
            width: micSize,
            height: micSize,
            marginBottom: -micOverlap,
            opacity: pressed ? 0.8 : 1,
          },
        ]}
      >
        <NaviOrb size={micSize} mode={voice} />
        <View style={styles.micGlyph} pointerEvents="none">
          {micActive ? (
            <View
              style={[
                styles.micStop,
                {
                  backgroundColor: colors.error,
                  width: Math.round(micSize * 0.52),
                  height: Math.round(micSize * 0.52),
                  borderRadius: Math.round(micSize * 0.26),
                },
              ]}
            >
<<<<<<< Updated upstream
              <TabDot active={active} />
              <Text
                numberOfLines={1}
                style={[
                  active ? naviType.tabActive : naviType.tab,
                  { color: active ? surfaces.tabActive : surfaces.tabInactive },
                ]}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </GlassCard>
=======
              <Ionicons
                name="stop"
                size={Math.round(micSize * 0.28)}
                color={colors.textOnPrimary}
              />
            </View>
          ) : (
            <Ionicons
              name={voice === 'thinking' ? 'ellipsis-horizontal' : 'mic'}
              size={Math.round(micSize * 0.38)}
              color={colors.textOnPrimary}
            />
          )}
        </View>
      </Pressable>

      {/* The shadow lives on this wrapper, not on the glass: the glass sets
          `overflow: hidden` to clip the blur to its radius, and on iOS that
          becomes `masksToBounds`, which erases any shadow on the same layer.
          It is also not on the outer dock, which is now taller than the bar —
          a shadow there would be cast from the mic's height, not the glass's. */}
      <View
        style={[
          styles.glassShadow,
          {
            shadowColor: surfaces.shadow,
            shadowOpacity: 0.35,
            shadowRadius: 23,
            shadowOffset: { width: 0, height: 12 },
            elevation: 12,
          },
        ]}
      >
        <GlassCard depth="base" radius={32} overContent style={{ height }} contentStyle={styles.row}>
          {tabs.slice(0, split)}
          {/* Reserves the dock's footprint. The tabs are `flex: 1`, so they
              divide what is left and can never run under the orb.

              NARROWER THAN THE ORB, deliberately: it pulls Navi and Scanner in
              towards the mic so the bar reads as one group rather than two
              pairs pushed to the corners. Only the tabs' EDGES pass under the
              orb — their icon and label are centred in the slot, which leaves
              them clear of it at every type scale, since the spacer grows with
              `micSize` as the touch target does. */}
          <View style={{ width: micSize - 4 }} pointerEvents="none" />
          {tabs.slice(split)}
        </GlassCard>
      </View>
>>>>>>> Stashed changes
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    position: 'absolute',
    left: 14,
    right: 14,
    alignItems: 'center',
    // Above screen content, below the listening overlay and toasts.
    zIndex: 40,
  },
  glassShadow: { alignSelf: 'stretch' },
  micDock: {
    // Above the glass in paint order as well as in layout.
    zIndex: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micGlyph: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micStop: { alignItems: 'center', justifyContent: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 6,
  },
  tab: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    // Tighter than the dot's 7: the glyph is ~3× the dot's height, and at the
    // largest type scale the pair has to stay inside the bar.
    gap: 4,
  },
});
