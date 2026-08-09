/**
 * LISTENING — the design's one full-screen moment.
 *
 * When Navi is listening, nothing else on screen competes: a pale scrim over
 * everything, the orb at 190pt, the transcript as it arrives, and a 24-bar
 * waveform. The spec's reasoning is that the user should never have to wonder
 * whether they are being heard, and a small mic indicator in a corner does not
 * answer that question at a glance.
 *
 * WHY THIS DOES NOT REPLACE THE FLOATING MIC. `NaviFloatingMic` stays exactly
 * where it is — draggable, dockable, on every screen. This is the state it
 * enters, not a different control. The mic still owns starting, stopping and
 * the whole voice session; this only renders it.
 *
 * TAP ANYWHERE STOPS. The entire scrim is the cancel target, which is the
 * largest possible touch target for the action a user most urgently needs when
 * the app has misheard them.
 *
 * WITH REDUCED MOTION the bars hold at their resting heights and the caret
 * stops blinking. The transcript still updates, the orb still shows its
 * listening ring — the information survives, only the movement goes.
 */

import { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, Pressable, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { buildNaviType } from '@/constants/naviFonts';
import NaviOrb from './NaviOrb';

const BAR_COUNT = 24;

/** One waveform bar. Heights come from the design's `sin(i * 1.9)` walk, so the
 *  resting shape is the same irregular silhouette rather than a flat row. */
function WaveBar({ index, animate, colors }) {
  const scale = useRef(new Animated.Value(0.28)).current;
  const height = 14 + Math.round(Math.abs(Math.sin(index * 1.9)) * 28);

  useEffect(() => {
    if (!animate) {
      scale.setValue(1);
      return undefined;
    }
    const duration = (0.7 + (index % 5) * 0.16) * 1000;
    const animation = Animated.loop(
      Animated.sequence([
        Animated.delay(index * 50),
        Animated.timing(scale, {
          toValue: 1,
          duration: duration / 2,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(scale, {
          toValue: 0.28,
          duration: duration / 2,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ])
    );
    animation.start();
    return () => animation.stop();
  }, [animate, index, scale]);

  return (
    <Animated.View
      style={{
        width: 4,
        height,
        opacity: 0.85,
        transform: [{ scaleY: scale }],
      }}
    >
      <LinearGradient
        colors={colors}
        start={{ x: 0, y: 0 }}
        end={{ x: 0, y: 1 }}
        style={{ flex: 1, borderRadius: 999 }}
      />
    </Animated.View>
  );
}

export default function NaviListeningOverlay({ visible, transcript = '', onCancel, hint }) {
  const { tokens } = useNaviTheme();
  const { colors, surfaces, gradients, reduceMotion, font } = tokens;
  const naviType = useMemo(() => buildNaviType(tokens.fonts), [tokens.fonts]);
  const s = useMemo(() => makeStyles(tokens), [tokens]);

  const caret = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!visible || reduceMotion) {
      caret.setValue(1);
      return undefined;
    }
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(caret, { toValue: 0, duration: 500, useNativeDriver: true }),
        Animated.timing(caret, { toValue: 1, duration: 500, useNativeDriver: true }),
      ])
    );
    animation.start();
    return () => animation.stop();
  }, [visible, reduceMotion, caret]);

  const bars = useMemo(() => Array.from({ length: BAR_COUNT }, (_, i) => i), []);

  if (!visible) return null;

  return (
    <Pressable
      onPress={onCancel}
      accessibilityRole="button"
      accessibilityLabel="Navi écoute. Appuyez n’importe où pour arrêter."
      accessibilityLiveRegion="polite"
      style={[s.overlay, { backgroundColor: surfaces.scrimLight }]}
    >
      <NaviOrb size={190} mode="listening" />

      <View style={s.transcriptWrap}>
        <Text
          style={[
            naviType.displayLg,
            s.transcript,
            { color: colors.textPrimary, fontSize: font(23), lineHeight: font(29) },
          ]}
        >
          {transcript || hint || 'Je t’écoute…'}
          {transcript ? (
            <Animated.Text style={{ opacity: caret, color: colors.accent }}>|</Animated.Text>
          ) : null}
        </Text>
      </View>

      {/* Decorative: the transcript above already says what is happening. */}
      <View style={s.wave} pointerEvents="none" importantForAccessibility="no-hide-descendants">
        {bars.map((i) => (
          <WaveBar key={i} index={i} animate={!reduceMotion} colors={gradients.action} />
        ))}
      </View>

      <Text style={[s.stop, { color: colors.textMuted, fontSize: font(12.5) }]}>
        Appuie n’importe où pour arrêter
      </Text>
    </Pressable>
  );
}

function makeStyles(t) {
  const { fonts: f } = t;
  return StyleSheet.create({
    overlay: {
      ...StyleSheet.absoluteFillObject,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 30,
      paddingHorizontal: 30,
      paddingVertical: 40,
      // Above the tab bar and every screen, below nothing.
      zIndex: 10001,
    },
    transcriptWrap: { minHeight: 88, justifyContent: 'center' },
    transcript: { textAlign: 'center' },
    wave: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 42 },
    stop: { fontFamily: f.bold },
  });
}
