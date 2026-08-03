/**
 * NAVI — the microphone, which now actually records.
 *
 * WHAT IT USED TO DO. `handlePress` set `isListening`, said "Je t'écoute !", and
 * called `setTimeout(() => setIsListening(false), 5000)`. Nothing was
 * transcribed and nothing was sent anywhere: the red dot was the entire feature.
 * The wake-word path was no better — it handed the phrase "hey navi" itself to
 * `onVoiceResult`, so the one string that ever reached the app was the trigger
 * rather than the command.
 *
 * WHAT IT DOES NOW. Tap (or say the name) starts a real `expo-speech-recognition`
 * session through `naviVoice.startDictation`, shows the transcript growing above
 * the button as it is heard, and hands the finished text to `onVoiceResult` —
 * which the root layout routes into the conversation.
 *
 * WHY THE PARTIAL TRANSCRIPT IS ON SCREEN AND NOT JUST IN A VARIABLE. This app is
 * built for people whose speech a recogniser is most likely to get wrong. Showing
 * what was heard, while they are still speaking, is the difference between
 * "Navi misheard me" and "Navi is broken" — and only the first of those is
 * something the user can do anything about.
 *
 * WHY A TAP ALSO STOPS. `continuous: false` ends the utterance on silence, but
 * silence detection is unreliable in a noisy room and on some Android
 * recognisers. A second tap is the escape hatch, and it finalises rather than
 * cancelling: whatever was said still counts.
 */

import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated, Easing,
  Platform,
  StyleSheet,
  Text,
  View,
  PanResponder,
  Dimensions,
} from 'react-native';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
import {
  isComposerOpen,
  subscribeComposerPresence,
} from '@/services/naviComposerPresence';
import naviVoice from './NaviVoice';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

// How long a delivered transcript stays on screen before the label fades. Long
// enough to read back what was sent, short enough not to sit over the page.
const ECHO_MS = 2200;

export default function NaviFloatingMic({ onVoiceResult, style }) {
  const [isListening, setIsListening] = useState(false);
  const [heard, setHeard] = useState('');
  const [notice, setNotice] = useState(null);
  const [showHint, setShowHint] = useState(true);
  const [composerOpen, setComposerOpen] = useState(isComposerOpen);
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const hintAnim = useRef(new Animated.Value(1)).current;
  const echoTimer = useRef(null);

  // Callbacks handed to the voice service outlive the render that created them —
  // a dictation started now can finish three renders later. A ref keeps the
  // delivery pointing at the current handler without restarting the recogniser.
  const onVoiceResultRef = useRef(onVoiceResult);
  onVoiceResultRef.current = onVoiceResult;

  // Position it exactly in the middle of the bottom navigation bar area
  const startY = Platform.OS === 'ios' ? SCREEN_HEIGHT - 100 : SCREEN_HEIGHT - 90;
  const startX = (SCREEN_WIDTH / 2) - 28;
  const pan = useRef(new Animated.ValueXY({ x: startX, y: startY })).current;

  useEffect(() => {
    const timer = setTimeout(() => {
      Animated.timing(hintAnim, { toValue: 0, duration: 500, useNativeDriver: true }).start(() => {
        setShowHint(false);
      });
    }, 5000);
    return () => clearTimeout(timer);
  }, [hintAnim]);

  useEffect(() => {
    if (isListening) {
      const loop = Animated.loop(
        Animated.sequence([
          Animated.timing(pulseAnim, { toValue: 1.3, duration: 600, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
          Animated.timing(pulseAnim, { toValue: 1, duration: 600, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        ])
      );
      loop.start();
      return () => loop.stop();
    }
    pulseAnim.setValue(1);
    return undefined;
  }, [isListening, pulseAnim]);

  // A screen with its own composer owns voice input while it is up. Subscribed
  // rather than passed down: this component is mounted in the root layout, above
  // the tab navigator, and cannot see inside any screen's tree.
  useEffect(() => {
    setComposerOpen(isComposerOpen());
    return subscribeComposerPresence(setComposerOpen);
  }, []);

  const flash = useCallback((message) => {
    setNotice(message);
    if (echoTimer.current) clearTimeout(echoTimer.current);
    echoTimer.current = setTimeout(() => setNotice(null), ECHO_MS);
  }, []);

  /**
   * Deliver a finished utterance.
   *
   * Empty is a real outcome — the user tapped the mic and said nothing, or the
   * room was too loud. Saying so out loud beats silently doing nothing, which is
   * indistinguishable from a broken microphone.
   */
  const deliver = useCallback(
    (text) => {
      setIsListening(false);
      const trimmed = (text || '').trim();
      if (!trimmed) {
        setHeard('');
        flash('Je n’ai rien entendu.');
        return;
      }
      setHeard(trimmed);
      if (echoTimer.current) clearTimeout(echoTimer.current);
      echoTimer.current = setTimeout(() => setHeard(''), ECHO_MS);
      getSharedNaviUserStateAgent().recordVoiceUsage();
      onVoiceResultRef.current?.(trimmed);
    },
    [flash]
  );

  const listen = useCallback(async () => {
    setHeard('');
    setNotice(null);
    setIsListening(true);
    const started = await naviVoice.startDictation({
      onPartial: setHeard,
      onFinal: deliver,
      onError: (code) => {
        setIsListening(false);
        setHeard('');
        flash(
          code === 'unavailable'
            ? 'La dictée demande une version installée de l’app.'
            : code === 'permission_denied'
              ? 'Navi a besoin du micro pour t’écouter.'
              : 'Je n’ai pas réussi à écouter. Réessaie.'
        );
      },
    });
    if (!started) setIsListening(false);
  }, [deliver, flash]);

  // The wake word starts a dictation rather than being one. If the user said
  // "Hey Navi, va sur med.tn" in a single breath, `startWakeWordListener` has
  // already separated the command from the name and it is sent straight through
  // — asking them to repeat it would be the assistant not listening.
  useEffect(() => {
    naviVoice.startWakeWordListener((command) => {
      if (command) {
        deliver(command);
        return;
      }
      naviVoice.speak('Oui ?');
      listen();
    });
    return () => {
      naviVoice.stopWakeWordListener();
      naviVoice.cancelDictation();
      if (echoTimer.current) clearTimeout(echoTimer.current);
    };
  }, [deliver, listen]);

  const handlePress = useCallback(() => {
    if (isListening) {
      // Finalise, do not cancel. What has already been said still counts.
      naviVoice.stopDictation();
      return;
    }
    listen();
  }, [isListening, listen]);

  // `handlePress` is recreated whenever `isListening` flips, and the PanResponder
  // is created once — so it has to read the CURRENT handler rather than closing
  // over the first one, or the button stops responding after the first tap.
  const pressRef = useRef(handlePress);
  pressRef.current = handlePress;

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_, gestureState) => {
        return Math.abs(gestureState.dx) > 2 || Math.abs(gestureState.dy) > 2;
      },
      onPanResponderGrant: () => {
        pan.setOffset({
          x: pan.x._value,
          y: pan.y._value
        });
        pan.setValue({ x: 0, y: 0 });
      },
      onPanResponderMove: Animated.event(
        [null, { dx: pan.x, dy: pan.y }],
        { useNativeDriver: false }
      ),
      onPanResponderRelease: (e, gesture) => {
        pan.flattenOffset();
        if (Math.abs(gesture.dx) < 5 && Math.abs(gesture.dy) < 5) {
           pressRef.current(); // Tap
        } else {
           // Snap to left or right edge if moved
           const isLeft = pan.x._value < SCREEN_WIDTH / 2 - 28;
           Animated.spring(pan, {
             toValue: {
               x: isLeft ? 10 : SCREEN_WIDTH - 66,
               y: Math.max(50, Math.min(pan.y._value, SCREEN_HEIGHT - 120))
             },
             useNativeDriver: false,
             friction: 5,
             tension: 40
           }).start();
        }
      }
    })
  ).current;

  const bubble = notice || heard;

  // A composer is up and has its own microphone. Yield rather than draw a second
  // identical target next to it — but never while actually recording, because
  // vanishing mid-utterance would leave the user talking to nothing with no way
  // to stop it.
  if (composerOpen && !isListening) return null;

  return (
    <Animated.View
      style={[
        s.container,
        style,
        { transform: [{ translateX: pan.x }, { translateY: pan.y }] }
      ]}
      {...panResponder.panHandlers}
    >
      {/* What Navi is hearing, right now. Replaces the static hint the moment
          there is something real to show. */}
      {bubble ? (
        <View style={[s.hint, s.transcriptBubble]} accessibilityLiveRegion="polite">
          <Text style={s.transcriptText} numberOfLines={3}>
            {bubble}
          </Text>
          <View style={s.hintArrow} />
        </View>
      ) : showHint ? (
        <Animated.View style={[s.hint, { opacity: hintAnim }]}>
          <Text style={s.hintText}>Dis « Hey Navi » ou appuie</Text>
          <View style={s.hintArrow} />
        </Animated.View>
      ) : null}

      {isListening && <Animated.View style={[s.pulse, { transform: [{ scale: pulseAnim }] }]} />}
      <View
        style={[s.btn, isListening && s.btnActive]}
        accessibilityRole="button"
        accessibilityLabel={isListening ? 'Navi écoute — appuyez pour terminer' : 'Parler à Navi'}
        accessibilityState={{ busy: isListening }}
      >
        <Ionicons
          name={isListening ? 'radio-outline' : 'mic'}
          size={24}
          color={tokens.colors.textOnPrimary}
        />
      </View>
    </Animated.View>
  );
}

/**
 * The mic floats over every screen, so its size follows `minTouchTarget`: a
 * button that moves and is dragged needs to be at least as easy to hit as a
 * stationary one, not less.
 */
function makeStyles(t) {
  const { colors: c, font, minTouchTarget } = t;
  const size = Math.max(56, minTouchTarget);

  return StyleSheet.create({
    container: {
      position: 'absolute',
      top: 0, left: 0,
      zIndex: 9999,
      alignItems: 'center',
      justifyContent: 'center',
      width: size, height: size,
    },
    hint: {
      position: 'absolute',
      top: -45,
      backgroundColor: c.textPrimary,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 12,
      minWidth: 170,
      alignItems: 'center',
    },
    hintText: { color: c.background, fontSize: font(12), fontWeight: '500' },
    // Sized for a sentence rather than a label: the whole point is that the user
    // can read back what was heard before it is acted on.
    transcriptBubble: {
      top: undefined,
      bottom: size + 10,
      maxWidth: SCREEN_WIDTH * 0.7,
      minWidth: 170,
    },
    transcriptText: {
      color: c.background,
      fontSize: font(13),
      lineHeight: font(18),
      textAlign: 'center',
    },
    hintArrow: {
      position: 'absolute', bottom: -6, alignSelf: 'center',
      width: 0, height: 0,
      borderLeftWidth: 6, borderRightWidth: 6, borderTopWidth: 6,
      borderLeftColor: 'transparent', borderRightColor: 'transparent',
      borderTopColor: c.textPrimary,
    },
    pulse: {
      position: 'absolute',
      width: size + 4, height: size + 4, borderRadius: (size + 4) / 2,
      backgroundColor: c.glowPurple,
    },
    btn: {
      width: size, height: size, borderRadius: size / 2,
      backgroundColor: c.primary,
      justifyContent: 'center', alignItems: 'center',
      shadowColor: c.primary, shadowOpacity: 0.4,
      shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
      elevation: 8,
    },
    // Listening is signalled by the icon changing shape as well as the colour,
    // so the state is not carried on red-vs-blue alone.
    btnActive: {
      backgroundColor: c.error,
    },
  });
}
