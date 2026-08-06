/**
 * THE FLOATING TAB BAR.
 *
 * The design replaces the platform tab bar with a glass slab that floats 14pt
 * clear of every edge, 72pt tall, 32pt radius — content scrolls underneath it
 * rather than stopping above it. Screens therefore have to reserve their own
 * bottom padding; `NAVI_TAB_BAR_SPACE` below is that number, exported so no
 * screen guesses it.
 *
 * NO ICONS, BY DESIGN. Each tab is a 6pt dot and a word. That is a deliberate
 * inversion of the usual mobile pattern and it is the right call for this app:
 * an always-visible text label is legible to someone who cannot decode a
 * pictogram, and four short words fit at a size that four icons-with-captions
 * would not. The dot carries state, the word carries meaning.
 *
 * SELECTION IS NOT SIGNALLED BY COLOUR ALONE. The active tab changes weight
 * (700 → 800) as well as hue, its dot fills with the brand gradient, and it
 * reports `selected` to the accessibility layer. Any one of those alone would
 * be enough; a deuteranopic user has all three.
 *
 * HEIGHT FOLLOWS `minTouchTarget`. These are the four controls the user hits
 * most, so an adaptation for imprecise motor control has to reach them.
 */

import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useMemo } from 'react';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { buildNaviType } from '@/constants/naviFonts';
import GlassCard from './GlassCard';

/** Bar height + the 14pt it floats above the safe area. Screens pad by this. */
export const NAVI_TAB_BAR_SPACE = 72 + 14 + 14;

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
  const { surfaces, minTouchTarget } = tokens;
  const naviType = useMemo(() => buildNaviType(tokens.fonts), [tokens.fonts]);

  const height = Math.max(72, minTouchTarget + 28);

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.dock,
        {
          bottom: Math.max(insets.bottom, 14),
          // The shadow lives on this wrapper, not on the glass: the glass sets
          // `overflow: hidden` to clip the blur to its radius, and on iOS that
          // becomes `masksToBounds`, which erases any shadow on the same layer.
          shadowColor: surfaces.shadow,
          shadowOpacity: 0.35,
          shadowRadius: 23,
          shadowOffset: { width: 0, height: 12 },
          elevation: 12,
        },
      ]}
    >
      <GlassCard
        depth="base"
        radius={32}
        overContent
        style={{ height }}
        contentStyle={styles.row}
      >
        {state.routes.map((route, index) => {
          const { options } = descriptors[route.key];
          const label = options.title ?? route.name;
          const active = state.index === index;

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
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    position: 'absolute',
    left: 14,
    right: 14,
    // Above screen content, below the listening overlay and toasts.
    zIndex: 40,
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
    gap: 7,
  },
});
