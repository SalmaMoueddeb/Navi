import MiniGamesOnboarding from '@/components/mini-games/MiniGamesOnboarding';
import NaviAuthScreen from '@/components/NaviAuthScreen';
import NaviFloatingMic from '@/components/NaviFloatingMic';
import NaviTouchCapture from '@/components/NaviTouchCapture';
import NaviUserStateBackground from '@/components/NaviUserStateBackground';
import naviVoice from '@/components/NaviVoice';
import NaviWelcomeScreen from '@/components/NaviWelcomeScreen';
import { supabase } from '@/lib/supabase';
import { createMiniGamesSessionStore } from '@/services/MiniGamesSessionStore';
import { saveResultsLocally } from '@/services/MiniGamesResultsService';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

const ONBOARDING_DONE_KEY = '@navi/mini_games_onboarding_done';
// TEMP (test mode): replay the mini-games after every sign-in, even once they
// have already been completed. Flip to false to restore the normal
// run-once-per-user onboarding.
const ALWAYS_REPLAY_MINI_GAMES = true;
const sessionStore = createMiniGamesSessionStore(AsyncStorage);

export default function RootLayout() {
  const [step, setStep] = useState('welcome');
  const [initializing, setInitializing] = useState(true);
  const userIdRef = useRef(null);

  useEffect(() => {
    async function goToPostAuthStep(session) {
      userIdRef.current = session?.user?.id || 'anonymous';
      await sessionStore.finalizeAbandonedSessionIfAny();
      const done = await AsyncStorage.getItem(ONBOARDING_DONE_KEY);
      setStep(!ALWAYS_REPLAY_MINI_GAMES && done === 'true' ? 'app' : 'miniGames');
    }

    // Check existing Supabase session on app launch
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) {
        goToPostAuthStep(session);
      }
      setInitializing(false);
    });

    // Listen for auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) {
        goToPostAuthStep(session);
      } else {
        setStep('auth');
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  if (initializing) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#F5F3FF' }}>
        <ActivityIndicator size="large" color="#7C3AED" />
      </View>
    );
  }

  if (step === 'welcome') {
    return <NaviWelcomeScreen onGetStarted={() => setStep('auth')} />;
  }

  if (step === 'auth') {
    return <NaviAuthScreen onLogin={() => {}} />;
  }

  if (step === 'miniGames') {
    return (
      <MiniGamesOnboarding
        userId={userIdRef.current}
        onSessionFinished={async (aggregate) => {
          // The aggregate was previously discarded here: it was logged and POSTed
          // but never kept, so the controlled-test baseline that trend detection
          // compares against was lost on every relaunch.
          if (aggregate) {
            await saveResultsLocally(aggregate, AsyncStorage);
            await getSharedNaviUserStateAgent().getStore().saveBaselineFromMiniGames(aggregate);
          }
          await AsyncStorage.setItem(ONBOARDING_DONE_KEY, 'true');
          setStep('app');
        }}
      />
    );
  }

  return (
    <>
      {/* Observes touches across every native screen in the capture phase, so
          rates have an honest denominator on tabs with no WebView. */}
      <NaviTouchCapture>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        </Stack>
      </NaviTouchCapture>
      <NaviFloatingMic
        style={{}}
        onVoiceResult={(text) => {
          naviVoice.speak("Tu as dit : " + text);
        }}
      />
      {/* Eye tracking is off: it held the front camera open for the whole
          session and streamed frames to a hardcoded LAN websocket. Re-mount
          <NaviEyeTrackingBackground /> here to turn it back on. */}
      <NaviUserStateBackground />
    </>
  );
}