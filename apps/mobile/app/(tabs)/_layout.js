import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { NaviFonts } from '@/constants/naviFonts';

/**
 * The tab bar is on screen on every tab, so it is the one piece of chrome that
 * must never be left on the old palette — an unthemed bar under a dark app is
 * the most visible way for dark mode to look half-finished.
 *
 * Its height follows `minTouchTarget`: these are the four controls the user
 * hits most often, so they are the ones an adaptation for imprecise motor
 * control most needs to grow.
 */
export default function TabLayout() {
  const { tokens } = useNaviTheme();
  const { colors, minTouchTarget, font } = tokens;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.cardBorder,
          height: minTouchTarget + 30,
          paddingTop: 6,
          paddingBottom: 6,
        },
        tabBarLabelStyle: { fontSize: font(11), fontFamily: NaviFonts.semibold },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Navigation',
          tabBarIcon: ({ color }) => <Ionicons name="compass" size={24} color={color} />,
        }}
      />
      <Tabs.Screen
        name="navi"
        options={{
          title: 'Navi',
          tabBarIcon: ({ color }) => <Ionicons name="chatbubble-ellipses" size={24} color={color} />,
        }}
      />
      <Tabs.Screen
        name="explore"
        options={{
          title: 'Scanner',
          tabBarIcon: ({ color }) => <Ionicons name="scan" size={24} color={color} />,
        }}
      />
      <Tabs.Screen
        name="compte"
        options={{
          title: 'Compte',
          tabBarIcon: ({ color }) => <Ionicons name="person" size={24} color={color} />,
        }}
      />
    </Tabs>
  );
}