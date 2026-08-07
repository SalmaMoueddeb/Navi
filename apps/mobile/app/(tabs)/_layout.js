import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useCallback } from 'react';

import naviVoice from '@/components/NaviVoice';
import NaviTabBar from '@/components/ui/NaviTabBar';
import { submitUserTurn } from '@/services/NaviBrowserConversation';
import { messageForDictationError } from '@/services/voice/voiceMicHandler';
import { Alert } from 'react-native';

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
      const result = await naviVoice.activateVoiceInteraction({
        onAccepted: async () => {
          const started = await naviVoice.startDictation({
            onFinal: async (text) => {
              const spoken = String(text || '').trim();
              if (spoken) {
                await submitUserTurn(spoken, { interactionMode: 'voice' });
                return;
              }
              const failure = naviVoice.lastListenFailure;
              if (failure === 'unavailable' || failure === 'permission_denied') {
                Alert.alert('Micro', messageForDictationError(failure));
              } else if (!failure || failure === 'empty') {
                Alert.alert('Micro', messageForDictationError('empty'));
              }
              naviVoice.clearListenFailure();
            },
            onError: (code) => {
              Alert.alert('Micro', messageForDictationError(code));
              naviVoice.clearListenFailure();
            },
          });
          if (!started) {
            const failure = naviVoice.lastListenFailure || 'unavailable';
            Alert.alert('Micro', messageForDictationError(failure));
            naviVoice.clearListenFailure();
          }
        },
      });
      if (result === 'busy') return;
    } catch {
      // Failing silently here prevents duplicate alerts
    }
  }, []);

  return (
    <Tabs
      screenOptions={{ headerShown: false }}
      tabBar={(props) => <NaviTabBar {...props} onMicPress={handleMicPress} />}
    >
      <Tabs.Screen
        name="index"
        options={{ title: 'Navigation', tabBarIcon: tabIcon('navigate') }}
      />
      <Tabs.Screen
        name="navi"
        options={{ title: 'Navi', tabBarIcon: tabIcon('chatbubble-ellipses') }}
      />
      <Tabs.Screen
        name="explore"
        options={{ title: 'Scanner', tabBarIcon: tabIcon('scan') }}
      />
      <Tabs.Screen
        name="compte"
        options={{ title: 'Compte', tabBarIcon: tabIcon('person-circle') }}
      />
    </Tabs>
  );
}