import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import { useCallback } from 'react';

import NaviTabBar from '@/components/NaviTabBar';
import naviVoice from '@/components/NaviVoice';
import { submitUserTurn } from '@/services/NaviBrowserConversation';

/**
 * The bottom bar from navi-redesign.html: four tabs with the microphone docked
 * in the middle of them.
 *
 * WHY A CUSTOM BAR RATHER THAN `tabBarStyle`. The default bar can be themed and
 * resized, but it cannot hold a control of its own — and the mic is the point
 * of the redesign. It used to float over every screen, covering the composer
 * and the send button beneath it; docking it means it has somewhere to be.
 * `NaviTabBar` owns the layout, the safe-area inset and the voice state.
 *
 * The mic is HERE and not in `BrowserScreen` because the mockup shows the same
 * bar on Home, Chat and Compte. A mic that exists only while browsing is a mic
 * the user cannot find from anywhere else, and voice is the primary way this
 * app is meant to be driven.
 */
export default function TabLayout() {
  /**
   * One entry point for a spoken turn, shared with the chat composer.
   *
   * `submitUserTurn` is what the composer calls, so a spoken « cherche un
   * aspirateur » and a typed one reach the agent identically — the mic cannot
   * drift into being a second, subtly different way of asking for the same
   * thing.
   */
  const handleMicPress = useCallback(async () => {
    // Pressing while it listens means stop; pressing while Navi talks means
    // interrupt. Both are what the button appears to offer, so both must work.
    if (naviVoice.isListening || naviVoice.inConversation) {
      // End the whole conversation (not just the current utterance) so the
      // indicator returns to « Micro en veille » instead of staying on J'écoute.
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
      // A refused microphone is reported by the voice service itself; failing
      // silently here is better than a second, duplicate alert.
    }
  }, []);

  return (
    <Tabs
      tabBar={(props) => <NaviTabBar {...props} onMicPress={handleMicPress} />}
      screenOptions={{ headerShown: false }}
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