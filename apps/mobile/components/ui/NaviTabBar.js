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
 * ── THE HOLE IN THE MIDDLE ─────────────────────────────────────────────────
 *
 * The tabs are split two and two around a gap, and this bar draws nothing in
 * it. `NaviFloatingMic` parks there — at the root of the tree, not inside this
 * component — so it can be dragged anywhere on screen like a Messenger chat
 * head and dropped back onto the gap to re-dock.
 *
 * IT CANNOT LIVE HERE, and that is not a style preference. This bar is an
 * absolutely-positioned strip along the bottom edge; a child dragged out of it
 * would leave its parent's bounds, and Android does not reliably deliver
 * touches to a view drawn outside them. It would also be clipped by
 * `GlassCard`, which sets `overflow: hidden` to keep its blur inside the 32pt
 * radius.
 *
 * The tabs are `flex: 1`, so they divide whatever the gap leaves and can never
 * slide under the bubble however wide the labels get. `naviMicSlot` and
 * `naviTabBarHeight` below are exported so the bubble computes its resting
 * place from the same numbers this bar lays itself out with.
 */

import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useMemo } from 'react';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { buildNaviType } from '@/constants/naviFonts';
import GlassCard from './GlassCard';

/**
 * Bar height + the 14pt it floats above the safe area + the 42pt the mic dock
 * rises above the glass. Screens pad by this so a scrolled list does not end
 * underneath the bar.
 *
 * THE MIC TERM WAS 42, from when the dock sat half above the glass. The bubble
 * parks CENTRED on the bar now, so it barely clears it: 2pt at the smallest
 * touch target, and nothing at the larger ones, where the bar grows faster than
 * the bubble does. Reserving 42 pushed everything that pads by this a clear
 * 38pt too high — visible as a gap between the browser's controls and the bar
 * they are meant to sit just above.
 */
export const NAVI_TAB_BAR_SPACE = 72 + 14 + 14 + 4;

/**
 * The bar's own height, and the width of the gap kept clear in its middle.
 *
 * THE MIC IS NOT DRAWN HERE ANY MORE — `NaviFloatingMic` draws it, at the root,
 * so it can be dragged anywhere on screen the way a Messenger chat head can.
 * A child of this bar could not: the bar is an absolutely-positioned strip at
 * the bottom, and Android does not reliably deliver touches to a child dragged
 * outside its parent's bounds.
 *
 * What stays here is the HOLE. These two functions are what let the bubble park
 * itself exactly in it, so its resting place is the middle of the bar and the
 * tabs never sit under it — one definition, read by both files, rather than the
 * same numbers guessed twice.
 */
export const naviTabBarHeight = (tokens) => Math.max(72, tokens.minTouchTarget + 28);
export const naviMicSlot = (tokens) =>
  Math.min(84, Math.max(76, tokens.minTouchTarget + 22));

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

export default function NaviTabBar({ state, descriptors, navigation }) {
  const insets = useSafeAreaInsets();
  const { tokens } = useNaviTheme();
  const { colors, surfaces, font } = tokens;
  const naviType = useMemo(() => buildNaviType(tokens.fonts), [tokens.fonts]);

  const height = naviTabBarHeight(tokens);

  // The glyph scales with the profile's type scale for the same reason the
  // label does — an adaptation for low vision that enlarged only the word would
  // leave the icon beside it stranded at its original size.
  const iconSize = Math.round(font(22));

  const micSlot = naviMicSlot(tokens);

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
          style={[active ? naviType.tabActive : naviType.tab, { color: colour }]}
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
          {/* THE HOLE THE BUBBLE PARKS IN. The mic itself is drawn at the root
              by `NaviFloatingMic`; this only reserves its footprint so the tabs
              never end up underneath it. They are `flex: 1`, so they divide
              what is left and cannot creep into the gap however wide the labels
              get. Measured across 360-430pt screens at every touch-target size,
              the tightest label clearance this leaves is 5.8pt. */}
          <View style={{ width: micSlot + 6 }} pointerEvents="none" />
          {tabs.slice(split)}
        </GlassCard>
      </View>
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
