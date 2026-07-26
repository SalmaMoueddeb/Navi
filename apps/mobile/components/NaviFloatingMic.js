import React, { useRef, useEffect, useState } from 'react';
import {
  View, TouchableOpacity, StyleSheet, Animated, Easing,
  Platform, Text,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import naviVoice from './NaviVoice';

// ── Bouton micro flottant ──────────────────
// Visible sur tous les écrans
// Appuie = Navi écoute ta voix

export default function NaviFloatingMic({ onVoiceResult, style }) {
  const [isListening, setIsListening] = useState(false);
  const [showHint, setShowHint] = useState(true);
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const hintAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    // Cacher le hint après 5 secondes
    const timer = setTimeout(() => {
      Animated.timing(hintAnim, { toValue: 0, duration: 500, useNativeDriver: true }).start(() => {
        setShowHint(false);
      });
    }, 5000);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (isListening) {
      Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.3, duration: 600, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 600, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        ])
      ).start();
    } else {
      pulseAnim.setValue(1);
    }
  }, [isListening]);

  const onPress = async () => {
    if (isListening) {
      // Arrêter l'écoute
      setIsListening(false);
      naviVoice.speak("D'accord, je t'écoute plus.");
      return;
    }

    setIsListening(true);
    naviVoice.speak("Je t'écoute !");

    // TODO: Avec dev build, remplacer par expo-speech-recognition
    // Pour l'instant on simule avec un timeout
    // En dev build ce sera :
    //
    // import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
    // ExpoSpeechRecognitionModule.start({ lang: 'fr-FR' });
    // ExpoSpeechRecognitionModule.addListener('result', (event) => {
    //   const text = event.results[0]?.transcript;
    //   if (text) onVoiceResult?.(text);
    // });

    // Simulation : arrêter après 5 secondes
    setTimeout(() => {
      setIsListening(false);
    }, 5000);
  };

  return (
    <View style={[s.container, style]}>
      {/* Hint bulle */}
      {showHint && (
        <Animated.View style={[s.hint, { opacity: hintAnim }]}>
          <Text style={s.hintText}>Dis "Hey Navi" ou appuie ici</Text>
          <View style={s.hintArrow} />
        </Animated.View>
      )}

      {/* Cercle pulse */}
      {isListening && (
        <Animated.View style={[s.pulse, { transform: [{ scale: pulseAnim }] }]} />
      )}

      {/* Bouton */}
      <TouchableOpacity
        style={[s.btn, isListening && s.btnActive]}
        onPress={onPress}
        activeOpacity={0.8}
      >
        <Ionicons
          name={isListening ? 'radio-outline' : 'mic'}
          size={24}
          color="#fff"
        />
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  container: {
    position: 'absolute',
    bottom: Platform.OS === 'ios' ? 100 : 80,
    right: 20,
    zIndex: 999,
    alignItems: 'center',
  },
  hint: {
    backgroundColor: '#1E1B4B',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    marginBottom: 10,
  },
  hintText: { color: '#fff', fontSize: 12, fontWeight: '500' },
  hintArrow: {
    position: 'absolute', bottom: -6, right: 24,
    width: 0, height: 0,
    borderLeftWidth: 6, borderRightWidth: 6, borderTopWidth: 6,
    borderLeftColor: 'transparent', borderRightColor: 'transparent',
    borderTopColor: '#1E1B4B',
  },
  pulse: {
    position: 'absolute',
    width: 60, height: 60, borderRadius: 30,
    backgroundColor: 'rgba(139, 92, 246, 0.25)',
  },
  btn: {
    width: 56, height: 56, borderRadius: 28,
    backgroundColor: '#8B5CF6',
    justifyContent: 'center', alignItems: 'center',
    shadowColor: '#7C3AED', shadowOpacity: 0.4,
    shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  btnActive: {
    backgroundColor: '#EF4444',
  },
});
