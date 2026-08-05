/**
 * NAVI — floating mic + wake.
 *
 * In the main app: tap / « Hey Navi » opens turn-based conversation mode.
 * On welcome/auth: one-shot wake + dictation so host guides (speakThenListen) own the mic.
 */

import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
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
import { markVoicePreferred } from '@/services/naviVoiceSession';
import { getVoicePreferences } from '@/services/voice/voicePreferences';
import naviVoice from './NaviVoice';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const ECHO_MS = 2200;

export default function NaviFloatingMic({
  onVoiceResult,
  style,
  /** When true (main app), keep listening across turns. */
  enableConversation = true,
  /**
   * Run the engine, draw nothing.
   *
   * THIS COMPONENT IS TWO THINGS, and only one of them was ever wanted on the
   * browser screen: it owns the wake word, the background listener and the
   * conversation loop, AND it drew a floating button on top of everything.
   * That button covered the chat composer and the send control it sat beside —
   * the collision the redesign exists to remove.
   *
   * The bottom bar has a docked mic now (`BrowserScreen`), so on that screen
   * this runs headless: same engine, no second button, no overlay.
   */
  headless = false,
}) {
  const [isListening, setIsListening] = useState(false);
  const [inConversation, setInConversation] = useState(false);
  const [heard, setHeard] = useState('');
  const [notice, setNotice] = useState(null);
  const [showHint, setShowHint] = useState(true);
  const [composerOpen, setComposerOpen] = useState(isComposerOpen);
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const hintAnim = useRef(new Animated.Value(1)).current;
  const echoTimer = useRef(null);
  const enableConversationRef = useRef(enableConversation);
  enableConversationRef.current = enableConversation;

  const onVoiceResultRef = useRef(onVoiceResult);
  onVoiceResultRef.current = onVoiceResult;

  const startY = Platform.OS === 'ios' ? SCREEN_HEIGHT - 100 : SCREEN_HEIGHT - 90;
  const startX = SCREEN_WIDTH / 2 - 28;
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
          Animated.timing(pulseAnim, {
            toValue: 1.3,
            duration: 600,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
          Animated.timing(pulseAnim, {
            toValue: 1,
            duration: 600,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true,
          }),
        ])
      );
      loop.start();
      return () => loop.stop();
    }
    pulseAnim.setValue(1);
    return undefined;
  }, [isListening, pulseAnim]);

  useEffect(() => {
    setComposerOpen(isComposerOpen());
    return subscribeComposerPresence(setComposerOpen);
  }, []);

  const flash = useCallback((message) => {
    setNotice(message);
    if (echoTimer.current) clearTimeout(echoTimer.current);
    echoTimer.current = setTimeout(() => setNotice(null), ECHO_MS);
  }, []);

  const deliverOnce = useCallback(
    (text, { allowEmpty = false } = {}) => {
      setIsListening(false);
      const trimmed = (text || '').trim();
      if (!trimmed && !allowEmpty) {
        setHeard('');
        // Quiet: conversation / speakThenListen already retries; only flash on tap path.
        flash('Je n’ai rien entendu.');
        return;
      }
      if (trimmed) {
        setHeard(trimmed);
        if (echoTimer.current) clearTimeout(echoTimer.current);
        echoTimer.current = setTimeout(() => setHeard(''), ECHO_MS);
        getSharedNaviUserStateAgent().recordVoiceUsage();
      }
      onVoiceResultRef.current?.(trimmed);
    },
    [flash]
  );

  const openConversation = useCallback(async ({ seedUtterance = '' } = {}) => {
    markVoicePreferred();
    setNotice(null);
    setInConversation(true);

    await naviVoice.enterConversation({
      seedUtterance,
      announce: false,
      onPartial: setHeard,
      onListeningChange: (listening) => {
        setIsListening(listening);
        if (!listening) setHeard('');
      },
      onIdleExit: () => {
        setInConversation(false);
        setIsListening(false);
        setHeard('');
        flash('Micro en veille');
      },
      onUtterance: async (text) => {
        const trimmed = String(text || '').trim();
        if (trimmed) {
          setHeard(trimmed);
          if (echoTimer.current) clearTimeout(echoTimer.current);
          echoTimer.current = setTimeout(() => setHeard(''), ECHO_MS);
          getSharedNaviUserStateAgent().recordVoiceUsage();
        }
        await onVoiceResultRef.current?.(trimmed);
      },
    });
  }, []);

  const oneShotListen = useCallback(async () => {
    markVoicePreferred();
    setHeard('');
    setNotice(null);
    setIsListening(true);
    const started = await naviVoice.startDictation({
      onPartial: setHeard,
      onFinal: (text) => deliverOnce(text),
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
  }, [deliverOnce, flash]);

  // Wake word — pre-auth accepts bare "connecter"/"inscription" without Hey Navi.
  useEffect(() => {
    let cancelled = false;
    const acceptDirectAuth = !enableConversation;
    (async () => {
      const ok = await naviVoice.startWakeWordListener(
        (command) => {
          const seed = String(command || '').trim();
          const auto = getVoicePreferences().autoConversation !== false;
          if (enableConversationRef.current && auto) {
            openConversation({ seedUtterance: seed });
            return;
          }
          if (enableConversationRef.current && !auto) {
            // Pref off: one-shot deliver into chat, no keep-listening loop.
            deliverOnce(seed, { allowEmpty: true });
            return;
          }
          // Pre-auth: hand off to host (auth guide / welcome).
          deliverOnce(seed, { allowEmpty: true });
        },
        { acceptDirectAuth }
      );
      if (!ok && !cancelled) {
        flash('Wake indisponible — appuie sur le micro');
      }
    })();

    return () => {
      cancelled = true;
      naviVoice.exitConversation({ resumeWake: false });
      naviVoice.stopWakeWordListener();
      naviVoice.cancelDictation();
      if (echoTimer.current) clearTimeout(echoTimer.current);
    };
  }, [openConversation, deliverOnce, flash, enableConversation]);

  // Leaving the app step closes conversation so auth/welcome regain one-shot mic.
  useEffect(() => {
    if (!enableConversation && naviVoice.inConversation) {
      naviVoice.exitConversation({ resumeWake: true });
      setInConversation(false);
      setIsListening(false);
    }
  }, [enableConversation]);

  const handlePress = useCallback(async () => {
    if (naviVoice.isListening) {
      naviVoice.stopDictation();
      return;
    }
    if (enableConversationRef.current) {
      if (naviVoice.inConversation) {
        await naviVoice.exitConversation({ resumeWake: true });
        setInConversation(false);
        setIsListening(false);
        flash('Micro en veille');
        return;
      }
      // Empty seed → host speaks « Oui ? », then conversation listens.
      await openConversation({ seedUtterance: '' });
      return;
    }
    await oneShotListen();
  }, [openConversation, oneShotListen, flash]);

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
          y: pan.y._value,
        });
        pan.setValue({ x: 0, y: 0 });
      },
      onPanResponderMove: Animated.event([null, { dx: pan.x, dy: pan.y }], {
        useNativeDriver: false,
      }),
      onPanResponderRelease: (e, gesture) => {
        pan.flattenOffset();
        if (Math.abs(gesture.dx) < 5 && Math.abs(gesture.dy) < 5) {
          pressRef.current();
        } else {
          const isLeft = pan.x._value < SCREEN_WIDTH / 2 - 28;
          Animated.spring(pan, {
            toValue: {
              x: isLeft ? 10 : SCREEN_WIDTH - 66,
              y: Math.max(50, Math.min(pan.y._value, SCREEN_HEIGHT - 120)),
            },
            useNativeDriver: false,
            friction: 5,
            tension: 40,
          }).start();
        }
      },
    })
  ).current;

  const bubble = notice || heard;
  const active = isListening || inConversation;

  if (composerOpen && !active) return null;

  // Hooks above have already run — the engine, the wake listener and the
  // conversation loop are all live. Only the drawing is skipped.
  if (headless) return null;

  return (
    <Animated.View
      style={[
        s.container,
        style,
        { transform: [{ translateX: pan.x }, { translateY: pan.y }] },
      ]}
      {...panResponder.panHandlers}
    >
      {bubble ? (
        <View style={[s.hint, s.transcriptBubble]} accessibilityLiveRegion="polite">
          <Text style={s.transcriptText} numberOfLines={3}>
            {bubble}
          </Text>
          <View style={s.hintArrow} />
        </View>
      ) : showHint || inConversation ? (
        <Animated.View style={[s.hint, { opacity: inConversation ? 1 : hintAnim }]}>
          <Text style={s.hintText}>
            {isListening
              ? 'Je t’écoute…'
              : inConversation
                ? 'Dis la suite, ou « stop »'
                : 'Dis « Hey Navi » ou appuie'}
          </Text>
          <View style={s.hintArrow} />
        </Animated.View>
      ) : null}

      {isListening && <Animated.View style={[s.pulse, { transform: [{ scale: pulseAnim }] }]} />}
      <View
        style={[s.btn, active && s.btnActive]}
        accessibilityRole="button"
        accessibilityLabel={
          isListening
            ? 'Navi écoute — appuyez pour terminer'
            : inConversation
              ? 'Arrêter la conversation vocale'
              : 'Parler à Navi'
        }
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

function makeStyles(t) {
  const { colors: c, font, minTouchTarget } = t;
  const size = Math.max(56, minTouchTarget);

  return StyleSheet.create({
    container: {
      position: 'absolute',
      top: 0,
      left: 0,
      zIndex: 9999,
      alignItems: 'center',
      justifyContent: 'center',
      width: size,
      height: size,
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
      position: 'absolute',
      bottom: -6,
      alignSelf: 'center',
      width: 0,
      height: 0,
      borderLeftWidth: 6,
      borderRightWidth: 6,
      borderTopWidth: 6,
      borderLeftColor: 'transparent',
      borderRightColor: 'transparent',
      borderTopColor: c.textPrimary,
    },
    pulse: {
      position: 'absolute',
      width: size + 4,
      height: size + 4,
      borderRadius: (size + 4) / 2,
      backgroundColor: c.glowPurple,
    },
    btn: {
      width: size,
      height: size,
      borderRadius: size / 2,
      backgroundColor: c.primary,
      justifyContent: 'center',
      alignItems: 'center',
      shadowColor: c.primary,
      shadowOpacity: 0.4,
      shadowRadius: 12,
      shadowOffset: { width: 0, height: 4 },
      elevation: 8,
    },
    btnActive: {
      backgroundColor: c.error,
    },
  });
}
