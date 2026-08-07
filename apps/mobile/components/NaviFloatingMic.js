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
  Platform,
  StyleSheet,
  Text,
  View,
  PanResponder,
  Dimensions,
} from 'react-native';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { useVoiceStatus } from '@/hooks/useVoiceStatus';
import NaviListeningOverlay from './ui/NaviListeningOverlay';
import NaviOrb from './ui/NaviOrb';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
import {
  isComposerOpen,
  subscribeComposerPresence,
} from '@/services/naviComposerPresence';
import { markVoicePreferred } from '@/services/naviVoiceSession';
import { messageForDictationError } from '@/services/voice/voiceMicHandler';
import naviVoice from './NaviVoice';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const ECHO_MS = 2200;

/**
 * The bubble's diameter, floored at 56 and never below the profile's touch
 * target. The component and its stylesheet both need it — the orb is sized in
 * the render, the frame in `makeStyles` — so it is derived once here rather
 * than computed twice and left to drift.
 */
const MIN_BUBBLE = 56;
const bubbleSize = (tokens) => Math.max(MIN_BUBBLE, tokens.minTouchTarget);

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
  // Opening the mic is async — permissions, then tearing down the wake session.
  // Claiming "je t'écoute" before the recogniser is actually live is how the
  // first word of a sentence goes missing and the app looks deaf.
  const [micReady, setMicReady] = useState(false);
  const [inConversation, setInConversation] = useState(false);
  const [heard, setHeard] = useState('');
  const [notice, setNotice] = useState(null);
  const [showHint, setShowHint] = useState(true);
  const [composerOpen, setComposerOpen] = useState(isComposerOpen);
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const size = bubbleSize(tokens);
  const hintAnim = useRef(new Animated.Value(1)).current;

  // THE FOUR STATES, from the one bus that knows all of them.
  //
  // This component's own state only ever knew two — the mic is open, or it is
  // not — so `thinking` (Navi has heard you and is answering) and `speaking`
  // looked exactly like idle on the bubble. That is the moment a user decides
  // they were not heard and says it again. `useVoiceStatus` is the same
  // subscription the status chip and the docked mic read, so all three now
  // agree rather than each inventing a state from what it happens to know.
  const voiceStatus = useVoiceStatus();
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
    setComposerOpen(isComposerOpen());
    return subscribeComposerPresence(setComposerOpen);
  }, []);

  const flash = useCallback((message) => {
    setNotice(message);
    if (echoTimer.current) clearTimeout(echoTimer.current);
    echoTimer.current = setTimeout(() => setNotice(null), ECHO_MS);
  }, []);

  const deliverOnce = useCallback(
    (text, { allowEmpty = false, errorCode = null } = {}) => {
      setIsListening(false);
      setMicReady(false);
      const trimmed = (text || '').trim();
      const failure = errorCode || naviVoice.lastListenFailure;
      if (!trimmed && !allowEmpty) {
        setHeard('');
        if (failure === 'unavailable' || failure === 'permission_denied') {
          flash(messageForDictationError(failure));
          naviVoice.clearListenFailure();
          return;
        }
        flash('Je n’ai rien entendu.');
        naviVoice.clearListenFailure();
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
      // Only fires once the recogniser is genuinely open, so the overlay never
      // claims to be listening during the gap between turns.
      onListeningChange: (listening) => {
        setIsListening(listening);
        setMicReady(listening);
        if (!listening) setHeard('');
      },
      onIdleExit: () => {
        setInConversation(false);
        setIsListening(false);
        setMicReady(false);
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
  }, [flash]);

  const activateThen = useCallback(
    async (seed, onAccepted) => {
      setNotice(null);
      setIsListening(true);
      setMicReady(false);
      try {
        const result = await naviVoice.activateVoiceInteraction({
          seedUtterance: seed,
          onAccepted: async (acceptedSeed) => {
            setMicReady(true);
            await onAccepted(acceptedSeed);
          },
        });
        if (result !== 'accepted') {
          setIsListening(false);
          setMicReady(false);
          if (result === 'busy') {
            flash('Navi est occupée — réessayez');
          }
        }
      } catch (err) {
        console.warn('[voice] activateThen failed:', err?.message || err);
        setIsListening(false);
        setMicReady(false);
        flash('Erreur voix — réessayez');
      }
    },
    [flash]
  );

  const oneShotListen = useCallback(async () => {
    markVoicePreferred();
    setHeard('');
    setNotice(null);
    setMicReady(false);
    setIsListening(true);
    const started = await naviVoice.startDictation({
      onPartial: setHeard,
      onStart: () => setMicReady(true),
      onFinal: (text) => deliverOnce(text, { errorCode: naviVoice.lastListenFailure }),
      onError: (code) => {
        setIsListening(false);
        setMicReady(false);
        setHeard('');
        flash(messageForDictationError(code));
        naviVoice.clearListenFailure();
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
          // Fire-and-forget async: the native wake callback must not block.
          void (async () => {
            try {
              if (enableConversationRef.current) {
                await activateThen(seed, (acceptedSeed) =>
                  openConversation({ seedUtterance: acceptedSeed })
                );
                return;
              }
              await activateThen(seed, (acceptedSeed) =>
                deliverOnce(acceptedSeed, { allowEmpty: true })
              );
            } catch (err) {
              console.warn('[voice] wake handler failed:', err?.message || err);
            }
          })();
        },
        {
          acceptDirectAuth,
          onUnavailable: () => flash('Wake indisponible — appuie sur le micro'),
        }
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
  }, [openConversation, deliverOnce, flash, enableConversation, activateThen]);

  // Leaving the app step closes conversation so auth/welcome regain one-shot mic.
  useEffect(() => {
    if (!enableConversation && naviVoice.inConversation) {
      naviVoice.exitConversation({ resumeWake: true });
      setInConversation(false);
      setIsListening(false);
    }
  }, [enableConversation]);

  const stopEverything = useCallback(async () => {
    await naviVoice.exitConversation({ resumeWake: true });
    naviVoice.cancelDictation();
    setInConversation(false);
    setIsListening(false);
    setMicReady(false);
    setHeard('');
    flash('Écoute arrêtée');
  }, [flash]);

  const handlePress = useCallback(async () => {
    if (naviVoice.inConversation || naviVoice.isListening) {
      await stopEverything();
      return;
    }
    if (enableConversationRef.current) {
      await activateThen('', (seed) => openConversation({ seedUtterance: seed }));
      return;
    }
    await activateThen('', async () => {
      await oneShotListen();
    });
  }, [openConversation, oneShotListen, stopEverything, activateThen]);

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

  /**
   * Which of the orb's four motions the bubble wears.
   *
   * The bus is the source of truth for `thinking` and `speaking` — this
   * component has no way of knowing either. It is NOT the source of truth for
   * the gap between a tap and the recogniser actually opening: `isListening`
   * goes true optimistically there, and the bus, correctly, stays silent. The
   * orb spends that gap `thinking`, which is the honest reading — the engine is
   * working, it is not yet hearing — and it is the same thing the hint says in
   * words with « Un instant… ». Claiming to listen early is how the first word
   * of a sentence goes missing and the app looks deaf.
   */
  const orbMode = useMemo(() => {
    if (isListening && !micReady) return 'thinking';
    if (voiceStatus !== 'idle') return voiceStatus;
    return isListening ? 'listening' : 'idle';
  }, [voiceStatus, isListening, micReady]);

  if (composerOpen && !active) return null;

  // Hooks above have already run — the engine, the wake listener and the
  // conversation loop are all live. Only the drawing is skipped.
  if (headless) return null;

  return (
    <>
      {/* The design's full-screen listening state. It renders the session the
          mic already owns — starting and stopping still happen here, through
          `handlePress`, which is also what a tap on the overlay calls. */}
      <NaviListeningOverlay
        visible={isListening}
        transcript={heard}
        hint={notice || (micReady ? 'Je t’écoute…' : 'Un instant…')}
        onCancel={() => pressRef.current()}
      />

      <Animated.View
        style={[
          s.container,
          style,
          { transform: [{ translateX: pan.x }, { translateY: pan.y }] },
        ]}
        {...panResponder.panHandlers}
      >
        {/* While the overlay is up it carries the transcript, so the little
            bubble would be saying the same thing twice, in a smaller font. */}
        {!isListening && bubble ? (
          <View style={[s.hint, s.transcriptBubble]} accessibilityLiveRegion="polite">
            <Text style={s.transcriptText} numberOfLines={3}>
              {bubble}
            </Text>
            <View style={s.hintArrow} />
          </View>
        ) : !isListening && (showHint || inConversation) ? (
          <Animated.View style={[s.hint, { opacity: inConversation ? 1 : hintAnim }]}>
            <Text style={s.hintText}>
              {inConversation ? 'Dis la suite, ou « stop »' : 'Dis « Hey Navi » ou appuie'}
            </Text>
            <View style={s.hintArrow} />
          </Animated.View>
        ) : null}

        <View
          style={s.btn}
          accessibilityRole="button"
          accessibilityLabel={
            isListening
              ? 'Navi écoute — appuyez pour arrêter'
              : voiceStatus === 'speaking'
                ? 'Navi parle — appuyez pour arrêter'
                : voiceStatus === 'thinking'
                  ? 'Navi réfléchit — appuyez pour arrêter'
                  : inConversation
                    ? 'Arrêter la conversation vocale'
                    : 'Parler à Navi'
          }
          accessibilityState={{ busy: active }}
        >
          {/* THE BUBBLE IS THE ORB, in all four states.
              It used to be a flat gradient disc with one 600ms scale pulse
              bolted on for `listening`, which is the one thing the orb spec
              forbids twice over — the sphere never carries a motion that isn't
              its own, and hue never signals state. Now the state is carried by
              the orb's own motion: the 6s breathe at rest, the three ping rings
              when the mic is open, the aurora while Navi works, the paired
              waves while it talks. It also stops being a second, divergent
              interpretation of voice state, since it reads the same bus as
              every other surface.

              Its own cast shadow grounds it, so the wrapper no longer carries
              one — two would read as a dark ring, which the spec rules out
              explicitly for busy backgrounds. */}
          <NaviOrb size={size} mode={orbMode} />

          {/* The glyph, over the sphere. Motion carries the state, but this is a
              CONTROL and not just a status light: while the mic is live a tap
              means stop and nothing else, so "stop" gets the `error` disc and
              its own shape. Colour is never alone in saying it — the icon, the
              label above and the orb's motion all say it too. */}
          <View style={s.glyph} pointerEvents="none">
            {active ? (
              <View style={[s.stopBadge, { backgroundColor: tokens.colors.error }]}>
                <Ionicons name="stop" size={16} color={tokens.colors.textOnPrimary} />
              </View>
            ) : (
              <Ionicons name="mic" size={22} color={tokens.colors.textOnPrimary} />
            )}
          </View>
        </View>
      </Animated.View>
    </>
  );
}

function makeStyles(t) {
  // `fonts` comes from the theme now rather than the static `NaviFonts` map, so
  // a profile that swaps in OpenDyslexic reaches the bubble's hint text too.
  // `surfaces` is gone with the wrapper shadow — the orb casts its own.
  const { colors: c, font, fonts: f } = t;
  const size = bubbleSize(t);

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
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
      minWidth: 170,
      alignItems: 'center',
    },
    hintText: { color: c.background, fontSize: font(12), fontFamily: f.semibold },
    transcriptBubble: {
      top: undefined,
      bottom: size + 10,
      maxWidth: SCREEN_WIDTH * 0.7,
      minWidth: 170,
    },
    transcriptText: {
      color: c.background,
      fontSize: font(13),
      fontFamily: f.medium,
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
    btn: {
      width: size,
      height: size,
      alignItems: 'center',
      justifyContent: 'center',
    },
    // The glyph floats over the sphere rather than inside it: the orb clips its
    // own children to a circle, and the listening rings need to leave the box.
    glyph: {
      ...StyleSheet.absoluteFillObject,
      alignItems: 'center',
      justifyContent: 'center',
    },
    stopBadge: {
      width: 30,
      height: 30,
      borderRadius: 15,
      alignItems: 'center',
      justifyContent: 'center',
    },
  });
}
