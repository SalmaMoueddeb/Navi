import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';

import NaviTabBar from '@/components/ui/NaviTabBar';
import { useTranslate } from '@/hooks/useTranslate';

/**
 * A tab's glyph, declared beside the route it belongs to.
 *
 * FILLED WHEN SELECTED, OUTLINE OTHERWISE. That is the second, non-colour
 * signal for which tab you are on — `NaviTabBar` already changes the label's
 * weight for the same reason, and neither depends on being able to tell the
 * active violet from the inactive grey.
 */
const tabIcon = (name) =>
  function TabIcon({ color, focused, size }) {
    return <Ionicons name={focused ? name : `${name}-outline`} size={size} color={color} />;
  };

/**
 * Four tabs: Browser, Chat, Scanner, Account.
 *
 * THE MIC IS NOT WIRED HERE. This file used to own a `handleMicPress` that
 * started dictation and pass it to the bar's docked mic. The mic is a draggable
 * chat head at the root now (`NaviFloatingMic`), and it already owns the richer
 * flow — the wake word, the conversation loop and the turn-by-turn listening
 * that a bare `startDictation` never had. Two entry points into the same engine
 * is how the two of them ended up disagreeing about whether it was listening.
 *
 * Merge conflict resolution (architecture audit Phase 10): keep the root mic
 * ownership from the incoming branch; drop the duplicate handleMicPress from
 * HEAD so voice activation stays in `NaviFloatingMic` + `activateVoiceInteraction`.
 */
export default function TabLayout() {
  const t = useTranslate();
  return (
    <Tabs
      screenOptions={{ headerShown: false }}
      tabBar={(props) => <NaviTabBar {...props} />}
    >
      <Tabs.Screen
        name="index"
        options={{ title: t('tab.navigate'), tabBarIcon: tabIcon('navigate') }}
      />
      <Tabs.Screen
        name="navi"
        options={{ title: t('tab.navi'), tabBarIcon: tabIcon('chatbubble-ellipses') }}
      />
      <Tabs.Screen
        name="explore"
        options={{ title: t('tab.scanner'), tabBarIcon: tabIcon('scan') }}
      />
      <Tabs.Screen
        name="compte"
        options={{ title: t('tab.compte'), tabBarIcon: tabIcon('person-circle') }}
      />
    </Tabs>
  );
}
