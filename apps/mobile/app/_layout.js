import NaviAuthScreen from '@/components/NaviAuthScreen';
import NaviEyeTrackingBackground from '@/components/NaviEyeTrackingBackground';
import NaviFloatingMic from '@/components/NaviFloatingMic';
import naviVoice from '@/components/NaviVoice';
import NaviWelcomeScreen from '@/components/NaviWelcomeScreen';
import { Stack } from 'expo-router';
import { useState } from 'react';

export default function RootLayout() {
  const [step, setStep] = useState('welcome');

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