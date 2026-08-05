/**
 * Large, high-contrast voice status chip for PMR (listening / speaking).
 */

import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { NaviFonts } from '@/constants/naviFonts';
import NaviOrb from './ui/NaviOrb';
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

  // The chip carries three redundant signals — an orb whose motion differs per
  // state, an icon, and a word. The tinted background is the fourth, and the
  // only one a colour-blind user cannot read; it is never the sole carrier.
  const config = {
    listening: {
      icon: 'mic',
      color: colors.error,
      text: "J'écoute…",
      bg: colors.listeningBg,
      orb: 'listening',
    },
    speaking: {
      icon: 'volume-high',
      color: colors.success,
      text: 'Navi parle…',
      bg: colors.speakingBg,
      orb: 'speaking',
    },
  };
  const current = config[status];
  const { surfaces } = tokens;

  return (
    <Animated.View
      style={[
        styles.container,
        {
          top: insets.top + 8,
          backgroundColor: current.bg,
          borderColor: surfaces.glassStrongBorder,
          shadowColor: surfaces.shadow,
          transform: [{ scale: pulseAnim }],
        },
      ]}
      accessibilityLiveRegion="polite"
      accessibilityLabel={current.text}
      pointerEvents="none"
    >
      <NaviOrb size={28} mode={current.orb} />
      <View style={styles.label}>
        <Ionicons name={current.icon} size={17} color={current.color} />
        <Text style={[styles.text, { color: current.color }]}>{current.text}</Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 18,
    right: 18,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth * 2,
    zIndex: 10000,
    shadowOpacity: 0.4,
    shadowRadius: 23,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  label: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  text: {
    fontFamily: NaviFonts.bold,
    fontSize: 14,
    flexShrink: 1,
  },
});
