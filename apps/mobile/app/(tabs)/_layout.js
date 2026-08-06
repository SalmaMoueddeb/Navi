import { Tabs } from 'expo-router';
import { useCallback } from 'react';

import naviVoice from '@/components/NaviVoice';
import NaviTabBar from '@/components/ui/NaviTabBar';
import { submitUserTurn } from '@/services/NaviBrowserConversation';

/**
 * Four tabs: Browser, Chat, Scanner, Account.
 * Uses the floating glass bar (NaviTabBar) with integrated voice handling.
 */
export default function TabLayout() {
  /**
   * One entry point for a spoken turn, shared with the chat composer.
   */
  const handleMicPress = useCallback(async () => {
    if (naviVoice.isListening || naviVoice.inConversation) {
      if (naviVoice.inConversation) {
        await naviVoice.exitConversation({ resumeWake: true });
      } else {
        naviVoice.cancelDictation?.();
      }
      return;
    }
    if (naviVoice.isSpeaking) {
      await naviVoice.stop();
      return;
    }

    try {
      await naviVoice.startDictation({
        onFinal: async (text) => {
          const spoken = String(text || '').trim();
          if (spoken) await submitUserTurn(spoken, { interactionMode: 'voice' });
        },
      });
    } catch {
      // Failing silently here prevents duplicate alerts
    }
  }, []);

  return (
    <Tabs
      screenOptions={{ headerShown: false }}
      tabBar={(props) => <NaviTabBar {...props} onMicPress={handleMicPress} />}
    >
      <Tabs.Screen name="index" options={{ title: 'Navigation' }} />
      <Tabs.Screen name="navi" options={{ title: 'Navi' }} />
      <Tabs.Screen name="explore" options={{ title: 'Scanner' }} />
      <Tabs.Screen name="compte" options={{ title: 'Compte' }} />
    </Tabs>
  );
}