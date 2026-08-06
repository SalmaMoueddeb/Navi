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
 * COLOUR IS NEVER THE ONLY CHANNEL. Every state carries an orb whose motion
 * differs per state, an icon, and a word. The tinted background is the fourth
 * signal and the only one a colour-blind user cannot read; it is never the sole
 * carrier.
 */

import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { useVoiceStatus } from '@/hooks/useVoiceStatus';
import { buildAppFonts } from '@/services/calculations/appFonts';
import NaviOrb from './ui/NaviOrb';

/**
 * The four states, in the mockup's language.
 *
 * `listening` is the warm one because it is the only state where the USER is
 * the one acting — it has to be distinguishable from Navi's own violet at a
 * glance, anywhere in the app.
 *
 * `orb` is the state's motion, and it is the signal that survives when the chip
 * is drawn compact and the word is gone.
 */
const STATES = {
  idle: { icon: 'mic-outline', label: 'Micro en veille', tone: 'muted', orb: 'idle' },
  listening: { icon: 'mic', label: "J'écoute…", tone: 'listening', orb: 'listening' },
  thinking: {
    icon: 'ellipsis-horizontal',
    label: 'Navi réfléchit…',
    tone: 'primary',
    orb: 'thinking',
  },
  speaking: { icon: 'volume-high', label: 'Navi parle…', tone: 'speaking', orb: 'speaking' },
};

/**
 * A state's ink and its chip fill, together — they are one decision.
 *
 * `listening` and `speaking` get the palette's dedicated tints, whose pairing
 * with this exact ink is asserted in `naviPalette.check.js`. The other two sit
 * on plain glass: there is no tint that would mean anything, and inventing one
 * would only add a colour nobody can read.
 */
function toneOf(colors, surfaces, tone) {
  if (tone === 'listening') return { colour: colors.error, fill: colors.listeningBg };
  if (tone === 'speaking') return { colour: colors.success, fill: colors.speakingBg };
  if (tone === 'primary') return { colour: colors.primary, fill: surfaces.glass };
  return { colour: colors.textMuted, fill: surfaces.glass };
}

export default function VoiceStatusIndicator({ compact = false }) {
  const insets = useSafeAreaInsets();
  const { tokens } = useNaviTheme();
  const { colors, surfaces, reduceMotion } = tokens;

  // THE SHARED HOOK, not a second copy of the subscription.
  //
  // This file used to install its own handlers on `naviVoice`'s callback slots,
  // exactly as the tab bar's mic did — and whichever component unmounted last
  // restored a stale snapshot, detaching the other. The mic froze on
  // « J'écoute » and no amount of correcting the state logic here could have
  // fixed it, because this component was no longer being told anything.
  const status = useVoiceStatus();

  const pulse = useRef(new Animated.Value(1)).current;
  const loopRef = useRef(null);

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
  const { colour, fill } = toneOf(colors, surfaces, state.tone);
  const styles = makeStyles(tokens, compact);

  // Idle is drawn, quietly. It is the answer to "is it listening?", and "no" is
  // an answer.
  return (
    <Animated.View
      style={[
        styles.container,
        compact
          ? null
          : {
              top: insets.top + 8,
              backgroundColor: fill,
              borderColor: surfaces.glassStrongBorder,
              shadowColor: surfaces.shadow,
            },
        { transform: [{ scale: pulse }] },
      ]}
      accessibilityLiveRegion="polite"
      accessibilityRole="text"
      accessibilityLabel={state.label}
      pointerEvents="none"
    >
      <NaviOrb size={compact ? 22 : 28} mode={state.orb} />
      {compact ? (
        <Ionicons name={state.icon} size={16} color={colour} />
      ) : (
        <View style={styles.label}>
          <Ionicons name={state.icon} size={17} color={colour} />
          <Text style={[styles.text, { color: colour }]}>{state.label}</Text>
        </View>
      )}
    </Animated.View>
  );
}

function makeStyles(tokens, compact) {
  const { font, fonts: rawFonts } = tokens;
  const f = rawFonts || buildAppFonts('system');

  return StyleSheet.create({
    container: compact
      ? {
          position: 'relative',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
        }
      : {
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
      fontFamily: f.bold,
      fontSize: font(14),
      flexShrink: 1,
    },
  });
}
