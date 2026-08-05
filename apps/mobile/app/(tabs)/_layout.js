import { Tabs } from 'expo-router';

import NaviTabBar from '@/components/ui/NaviTabBar';

/**
 * Four tabs, in the order the design fixes them: Browser, Chat, Scanner,
 * Account.
 *
 * The bar itself is `components/ui/NaviTabBar` — a floating glass slab that
 * screens scroll underneath — rather than the platform tab bar, so everything
 * about its appearance (height, colours, the fact that it carries dots instead
 * of icons, how it follows `minTouchTarget`) lives there. React Navigation
 * still owns tab state, focus and the `tabPress` event; only the rendering is
 * ours.
 *
 * LABELS STAY FRENCH. The design's copy is English throughout, but this app
 * speaks French to its user — every voice prompt, error and narration is
 * French, and `preferences.language` defaults to `fr`. Tab labels are content,
 * not presentation, so they keep the words the product already uses.
 */
export default function TabLayout() {
  return (
    <Tabs screenOptions={{ headerShown: false }} tabBar={(props) => <NaviTabBar {...props} />}>
      <Tabs.Screen name="index" options={{ title: 'Navigation' }} />
      <Tabs.Screen name="navi" options={{ title: 'Navi' }} />
      <Tabs.Screen name="explore" options={{ title: 'Scanner' }} />
      <Tabs.Screen name="compte" options={{ title: 'Compte' }} />
    </Tabs>
  );
}
