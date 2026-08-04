/**
 * Large, high-contrast voice status chip for PMR (listening / speaking).
 */

import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import naviVoice from './NaviVoice';

export default function VoiceStatusIndicator() {
  const insets = useSafeAreaInsets();
  const { tokens } = useNaviTheme();
  const { colors } = tokens;
  const [status, setStatus] = useState('idle'); // idle | listening | speaking
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const loopRef = useRef(null);

  useEffect(() => {
    const prevStart = naviVoice.onSpeakStart;
    const prevEnd = naviVoice.onSpeakEnd;
    naviVoice.onSpeakStart = () => {
      prevStart?.();
      setStatus('speaking');
    };
    naviVoice.onSpeakEnd = () => {
      prevEnd?.();
      setStatus(naviVoice.isListening ? 'listening' : 'idle');
    };

    const tick = setInterval(() => {
      if (naviVoice.isSpeaking) {
        setStatus('speaking');
      } else if (naviVoice.isListening || naviVoice.inConversation) {
        setStatus(naviVoice.isListening ? 'listening' : 'idle');
      } else {
        setStatus((s) => (s === 'speaking' ? s : 'idle'));
      }
    }, 250);

    return () => {
      clearInterval(tick);
      naviVoice.onSpeakStart = prevStart;
      naviVoice.onSpeakEnd = prevEnd;
    };
  }, []);

  useEffect(() => {
    if (loopRef.current) {
      loopRef.current.stop();
      loopRef.current = null;
    }
    if (status === 'listening') {
      loopRef.current = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, {
            toValue: 1.08,
            duration: 600,
            useNativeDriver: true,
          }),
          Animated.timing(pulseAnim, {
            toValue: 1,
            duration: 600,
            useNativeDriver: true,
          }),
        ])
      );
      loopRef.current.start();
    } else {
      pulseAnim.setValue(1);
    }
  }, [status, pulseAnim]);

  if (status === 'idle') return null;

  const config = {
    listening: {
      icon: 'mic',
      color: colors.error,
      text: "J'écoute…",
      bg: colors.listeningBg,
    },
    speaking: {
      icon: 'volume-high',
      color: colors.success,
      text: 'Navi parle…',
      bg: colors.speakingBg,
    },
  };
  const current = config[status];

  return (
    <Animated.View
      style={[
        styles.container,
        {
          top: insets.top + 8,
          backgroundColor: current.bg,
          borderColor: colors.cardBorder,
          transform: [{ scale: pulseAnim }],
        },
      ]}
      accessibilityLiveRegion="polite"
      accessibilityLabel={current.text}
      pointerEvents="none"
    >
      <Ionicons name={current.icon} size={22} color={current.color} />
      <Text style={[styles.text, { color: current.color }]}>{current.text}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 2,
    zIndex: 10000,
    elevation: 10,
  },
  text: {
    fontSize: 16,
    fontWeight: '700',
  },
});
