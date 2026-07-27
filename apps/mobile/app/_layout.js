import NaviAuthScreen from '@/components/NaviAuthScreen';
import NaviEyeTrackingBackground from '@/components/NaviEyeTrackingBackground';
import NaviFloatingMic from '@/components/NaviFloatingMic';
import naviVoice from '@/components/NaviVoice';
import NaviWelcomeScreen from '@/components/NaviWelcomeScreen';
import { supabase } from '@/lib/supabase';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

export default function RootLayout() {
  const [step, setStep] = useState('welcome');
  const [initializing, setInitializing] = useState(true);

  useEffect(() => {
    // Check existing Supabase session on app launch
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) {
        setStep('app');
      }
      setInitializing(false);
    });

    // Listen for auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) {
        setStep('app');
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
    return <NaviAuthScreen onLogin={() => setStep('app')} />;
  }

  return (
    <>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      </Stack>
      <NaviFloatingMic
        style={{}}
        onVoiceResult={(text) => {
          naviVoice.speak("Tu as dit : " + text);
        }}
      />
      <NaviEyeTrackingBackground />
    </>
  );
}