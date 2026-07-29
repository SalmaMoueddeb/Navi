import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import {
  Animated, Easing,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
import naviVoice from './NaviVoice';

export default function NaviFloatingMic({ onVoiceResult, style }) {
  const [isListening, setIsListening] = useState(false);
  const [showHint, setShowHint] = useState(true);
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const hintAnim = useRef(new Animated.Value(1)).current;

  // 1. Hide hint message after 5s
  useEffect(() => {
    const timer = setTimeout(() => {
      Animated.timing(hintAnim, { toValue: 0, duration: 500, useNativeDriver: true }).start(() => {
        setShowHint(false);
      });
    }, 5000);
    return () => clearTimeout(timer);
  }, []);

  // 2. Pulse animation while listening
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

  // 3. Auto-start wake word listener ("Hey Navi") on mount
  useEffect(() => {
    naviVoice.startWakeWordListener((transcript) => {
      setIsListening(true);
      naviVoice.speak("Je t'écoute !");
      getSharedNaviUserStateAgent().recordVoiceUsage();
      onVoiceResult?.(transcript);
    });

    return () => {
      naviVoice.stopWakeWordListener();
    };
  }, []);

  // 4. Manual Tap Handler (Pure logic, no hooks inside)
  const onPress = async () => {
    if (isListening) {
      setIsListening(false);
      naviVoice.speak("D'accord, je t'écoute plus.");
      return;
    }

    // Choosing to speak instead of tap is the user telling us directly that the
    // touch interface is not working for them.
    getSharedNaviUserStateAgent().recordVoiceUsage();

    setIsListening(true);
    naviVoice.speak("Je t'écoute !");

    // Timeout fallback for Expo Go
    setTimeout(() => {
      setIsListening(false);
    }, 5000);
  };

  // Dev affordance: the quickest way to read what detection has accumulated,
  // without needing a settings screen that does not exist yet.
  const onLongPress = async () => {
    if (typeof __DEV__ !== 'undefined' && !__DEV__) return;
    try {
      await getSharedNaviUserStateAgent().flush();
      await getSharedNaviUserStateAgent().getStore().exportProfileSnapshot();
    } catch (error) {
      console.warn('[UserState] snapshot export failed:', error.message);
    }
  };

  return (
    <View style={[s.container, style]}>
      {/* Hint bubble */}
      {showHint && (
        <Animated.View style={[s.hint, { opacity: hintAnim }]}>
          <Text style={s.hintText}>Dis "Hey Navi" ou appuie ici</Text>
          <View style={s.hintArrow} />
        </Animated.View>
      )}

      {/* Pulse circle */}
      {isListening && (
        <Animated.View style={[s.pulse, { transform: [{ scale: pulseAnim }] }]} />
      )}

      {/* Button */}
      <TouchableOpacity
        style={[s.btn, isListening && s.btnActive]}
        onPress={onPress}
        onLongPress={onLongPress}
        delayLongPress={800}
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