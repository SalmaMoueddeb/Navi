/**
 * NAVI — what the microphone is doing, at all times.
 *
 * THREE THINGS WERE WRONG, and the user named the first: you could not tell
 * whether Navi was listening.
 *
 *   1. `return null` WHEN IDLE. "Not listening" and "not mounted" looked
 *      identical, so the only way to find out was to talk and see. Idle is now
 *      a state with an appearance, like the others.
 *
 *   2. POLLED at 250ms, reading `naviVoice.isListening` off a timer — a quarter
 *      second of lag on the one control that answers "is it hearing me?", and a
 *      wake-up four times a second for the whole session. It is event-driven now.
 *
 *   3. TWO STATES for a machine that has four. `thinking` — the gap between the
 *      user finishing and Navi answering — looked exactly like idle, and that is
 *      precisely the moment someone decides they were not heard and repeats
 *      themselves.
 *
 * COLOUR IS NEVER THE ONLY CHANNEL. Every state carries an icon and a word: a
 * coral pulse and a violet pulse are the same pulse to a user with deuteranopia.
 */

import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import naviVoice from './NaviVoice';

/**
 * The four states, in the mockup's language.
 *
 * `listening` is the warm one because it is the only state where the USER is
 * the one acting — it has to be distinguishable from Navi's own violet at a
 * glance, anywhere in the app.
 */
const STATES = {
  idle: { icon: 'mic-outline', label: 'Micro en veille', tone: 'muted' },
  listening: { icon: 'mic', label: "J'écoute…", tone: 'warning' },
  thinking: { icon: 'ellipsis-horizontal', label: 'Navi réfléchit…', tone: 'primary' },
  speaking: { icon: 'volume-high', label: 'Navi parle…', tone: 'primary' },
};

function toneColour(colors, tone) {
  if (tone === 'warning') return colors.warning;
  if (tone === 'primary') return colors.primary;
  return colors.textMuted;
}

export default function VoiceStatusIndicator({ compact = false }) {
  const insets = useSafeAreaInsets();
  const { tokens } = useNaviTheme();
  const { reduceMotion } = tokens;

  const [status, setStatus] = useState('idle');
  const pulse = useRef(new Animated.Value(1)).current;
  const loopRef = useRef(null);

  // EVENTS, NOT A TIMER. `naviVoice` already announced speaking; the listening
  // and thinking edges are new, and they are the two the user needed.
  useEffect(() => {
    const previous = {
      onSpeakStart: naviVoice.onSpeakStart,
      onSpeakEnd: naviVoice.onSpeakEnd,
      onListenStart: naviVoice.onListenStart,
      onListenEnd: naviVoice.onListenEnd,
      onThinking: naviVoice.onThinking,
      onIdle: naviVoice.onIdle,
    };

    naviVoice.onSpeakStart = () => {
      previous.onSpeakStart?.();
      setStatus('speaking');
    };
    naviVoice.onSpeakEnd = () => {
      previous.onSpeakEnd?.();
      if (naviVoice.isListening) setStatus('listening');
      else if (naviVoice.inConversation) setStatus('thinking');
      else setStatus('idle');
    };
    naviVoice.onListenStart = () => {
      previous.onListenStart?.();
      setStatus('listening');
    };
    naviVoice.onListenEnd = () => {
      previous.onListenEnd?.();
      if (naviVoice.isSpeaking) setStatus('speaking');
      else if (naviVoice.inConversation) setStatus('thinking');
      else setStatus('idle');
    };
    naviVoice.onThinking = () => {
      previous.onThinking?.();
      setStatus('thinking');
    };
    naviVoice.onIdle = () => {
      previous.onIdle?.();
      setStatus('idle');
    };

    return () => {
      Object.assign(naviVoice, previous);
    };
  }, []);

  useEffect(() => {
    loopRef.current?.stop();
    loopRef.current = null;

    // `reduceMotion` comes from the profile: a moving target is harder to hit
    // for the same hand that asked for bigger ones. The state still changes
    // colour, icon and words — only the movement goes.
    if (status === 'listening' && !reduceMotion) {
      loopRef.current = Animated.loop(
        Animated.sequence([
          Animated.timing(pulse, {
            toValue: 1.08,
            duration: 700,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(pulse, {
            toValue: 1,
            duration: 700,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: true,
          }),
        ])
      );
      loopRef.current.start();
    } else {
      pulse.setValue(1);
    }

    return () => loopRef.current?.stop();
  }, [status, pulse, reduceMotion]);

  const state = STATES[status] || STATES.idle;
  const colour = toneColour(tokens.colors, state.tone);
  const styles = makeStyles(tokens, colour, compact);

  // Idle is drawn, quietly. It is the answer to "is it listening?", and "no" is
  // an answer.
  return (
    <Animated.View
      style={[
        styles.container,
        compact ? null : { top: insets.top + 8 },
        { transform: [{ scale: pulse }] },
      ]}
      accessibilityLiveRegion="polite"
      accessibilityRole="text"
      accessibilityLabel={state.label}
      pointerEvents="none"
    >
      <Ionicons name={state.icon} size={compact ? 16 : 20} color={colour} />
      {compact ? null : <Text style={styles.text}>{state.label}</Text>}
    </Animated.View>
  );
}

function makeStyles(tokens, colour, compact) {
  const { colors, font } = tokens;
  return StyleSheet.create({
    container: {
      position: compact ? 'relative' : 'absolute',
      alignSelf: 'center',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: compact ? 0 : 16,
      paddingVertical: compact ? 0 : 9,
      borderRadius: 999,
      // A tint of the state's own colour, so the chip reads as that state
      // before the word is read.
      backgroundColor: compact ? 'transparent' : colour + '22',
      borderWidth: compact ? 0 : 1.5,
      borderColor: compact ? 'transparent' : colour,
      zIndex: 10000,
      elevation: 10,
    },
    text: {
      color: colors.textPrimary,
      fontSize: font(15),
      fontWeight: '700',
    },
  });
}
