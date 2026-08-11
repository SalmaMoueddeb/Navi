/**
 * NAVI — floating mic + wake.
 *
 * In the main app: tap / « Hey Navi » opens turn-based conversation mode.
 * On welcome/auth: one-shot wake + dictation so host guides (speakThenListen) own the mic.
 */

import { useVoiceStatus } from '@/hooks/useVoiceStatus';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
import { markVoicePreferred } from '@/services/naviVoiceSession';
import { messageForDictationError } from '@/services/voice/voiceMicHandler';
import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  InteractionManager,
  PanResponder,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import naviVoice from './NaviVoice';
import NaviListeningOverlay from './ui/NaviListeningOverlay';
import NaviOrb from './ui/NaviOrb';
import { naviMicSlot, naviTabBarHeight } from './ui/NaviTabBar';

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');
const ECHO_MS = 2200;

/**
 * The bubble's diameter, floored at 56 and never below the profile's touch
 * target. The component and its stylesheet both need it — the orb is sized in
 * the render, the frame in `makeStyles` — so it is derived once here rather
 * than computed twice and left to drift.
 */
/**
 * ONE NUMBER, DEFINED BY THE BAR. The bubble has to be exactly the size of the
 * gap the tab bar reserves for it, or it either rattles around inside its
 * parking space or overhangs the tabs beside it. `naviMicSlot` is that number,
 * so growing the dock grows the bubble and there is nothing to keep in sync.
 */
const bubbleSize = (tokens) => naviMicSlot(tokens);

/**
 * Chat-head geometry, in points.
 *
 * `HOME_SNAP_RADIUS` is deliberately large: home is a target at the very bottom
 * of the screen, which is where thumbs are least accurate, and the cost of
 * over-snapping (the bubble docks when you nearly wanted it docked) is far
 * lower than the cost of under-snapping (you cannot put it back).
 */
const HOME_SNAP_RADIUS = 110;
const EDGE_MARGIN = 10;
const TOP_LIMIT = 60;
const BOTTOM_LIMIT = 24;

/**
 * How much of the bottom edge the mic keeps clear on a screen with no tab bar.
 *
 * Welcome, the mini-games and auth all stack their calls to action along the
 * bottom — « Commencer l'aventure » over « Plus tard », which measures about
 * 146pt with its padding. Parked at its docked height the mic sat squarely on
 * top of them: the two buttons the whole onboarding depends on, covered by a
 * draggable orb, on the first screen a new user ever sees.
 */
const CTA_CLEARANCE = 150;

/**
 * The glyph over the sphere, per state — matching the docked mic in
 * `ui/NaviTabBar`. There is deliberately no red stop badge: it covered the orb
 * at exactly the moment the orb has the most to say, and put a second, louder
 * colour over the brand gradient. A tap still stops the session, and the
 * button's accessibility label says so in words.
 */
const GLYPH = {
  idle: 'mic',
  listening: 'mic',
  thinking: 'ellipsis-horizontal',
  speaking: 'volume-high',
};

export default function NaviFloatingMic({
  onVoiceResult,
  style,
  /** When true (main app), keep listening across turns. */
  enableConversation = true,
  /**
   * Whether the tab bar exists on this screen.
   *
   * True in the app: the bubble parks in the gap the bar reserves for it.
   * False on welcome, the mini-games and auth, which have no bar and stack
   * their buttons along the bottom — there it parks above them instead.
   */
  dockToTabBar = false,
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
  const { tokens } = useNaviTheme();
  const insets = useSafeAreaInsets();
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

  /**
   * HOME IS THE HOLE IN THE TAB BAR.
   *
   * The bar reserves a gap in its middle (`naviMicSlot`) and draws nothing in
   * it; this is what fills it. Resting here rather than floating over the
   * content means the mic has a place on every screen, and the tabs are laid
   * out around it rather than under it.
   *
   * Centred on the bar's height rather than perched on its top edge — the
   * dock used to sit half above the glass, which read as balancing on it.
   */
  const home = useMemo(() => {
    const safeBottom = Math.max(insets.bottom, 14);
    const x = SCREEN_WIDTH / 2 - size / 2;

    if (!dockToTabBar) {
      // No bar to sit in — sit ABOVE whatever the screen has put at its bottom
      // edge instead of on top of it.
      return { x, y: SCREEN_HEIGHT - safeBottom - CTA_CLEARANCE - size - 12 };
    }

    const barHeight = naviTabBarHeight(tokens);
    return { x, y: SCREEN_HEIGHT - safeBottom - barHeight / 2 - size / 2 };
  }, [insets.bottom, tokens, size, dockToTabBar]);

  const pan = useRef(new Animated.ValueXY(home)).current;
  // Whether the bubble has been dragged off home — the snap-back target only
  // makes sense to offer, or to animate to, once it has actually left.
  const displaced = useRef(false);

  // The PanResponder is built once and closes over its first render's values,
  // so anything it reads at gesture time lives in a ref. `home` and `size` both
  // move when the profile changes its touch target or the keyboard changes the
  // insets, and a stale home would snap the bubble to where the bar used to be.
  const homeRef = useRef(home);
  const sizeRef = useRef(size);
  homeRef.current = home;
  sizeRef.current = size;

  /**
   * Keeping the bubble where it belongs as the app moves around it.
   *
   * TWO DIFFERENT RULES, and the distinction is the point:
   *
   * A parked bubble follows its home when the home itself shifts — the safe
   * area changes, the profile grows the touch target. It must NOT follow while
   * displaced: that position is the user's choice and moving it would undo a
   * deliberate action.
   *
   * CHANGING SHELL OVERRIDES BOTH. Crossing between the app and a screen with
   * no tab bar (onboarding, the games, auth) moves the mic's home from the bar
   * to above the calls to action, and a position dragged out on one of those
   * screens means nothing on the other — left alone, a bubble parked over the
   * mini-games' buttons would still be sitting there once you were in the app.
   * So it springs back to its default place on every crossing.
   */
  const wasDocked = useRef(dockToTabBar);
  useEffect(() => {
    const shellChanged = wasDocked.current !== dockToTabBar;
    wasDocked.current = dockToTabBar;

    if (shellChanged) {
      displaced.current = false;
      Animated.spring(pan, {
        toValue: home,
        useNativeDriver: false,
        friction: 6,
        tension: 50,
      }).start();
      return;
    }

    if (!displaced.current) pan.setValue(home);
  }, [home, dockToTabBar, pan]);

  useEffect(() => {
    const timer = setTimeout(() => {
      Animated.timing(hintAnim, { toValue: 0, duration: 500, useNativeDriver: true }).start(() => {
        setShowHint(false);
      });
    }, 5000);
    return () => clearTimeout(timer);
  }, [hintAnim]);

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
  // Deferred until after the first frame: starting STT during the initial mount
  // race has been seen to hard-close some Android dev builds.
  useEffect(() => {
    let cancelled = false;
    const acceptDirectAuth = !enableConversation;

    const interaction = InteractionManager.runAfterInteractions(() => {
      if (cancelled) return;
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
    });

    return () => {
      cancelled = true;
      interaction?.cancel?.();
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

        // Barely moved — that was a tap, not a drag.
        if (Math.abs(gesture.dx) < 5 && Math.abs(gesture.dy) < 5) {
          pressRef.current();
          return;
        }

        const h = homeRef.current;
        const dropX = pan.x._value;
        const dropY = pan.y._value;

        // DROPPED NEAR HOME → GOES HOME, exactly.
        //
        // This is how the bubble comes back: drag it down onto the gap in the
        // tab bar and let go. No second gesture to teach and nothing to
        // discover — the place it returns to is the place it came from, and
        // aiming roughly at it is enough. The radius is generous because the
        // target is at the very bottom of the screen, where thumbs are least
        // precise.
        if (Math.hypot(dropX - h.x, dropY - h.y) < HOME_SNAP_RADIUS) {
          displaced.current = false;
          Animated.spring(pan, {
            toValue: h,
            useNativeDriver: false,
            friction: 6,
            tension: 50,
          }).start();
          return;
        }

        // Otherwise it clings to whichever side it was released nearest, the
        // way a chat head does, and is clamped so it can never be stranded
        // under the status bar or below the bottom edge.
        displaced.current = true;
        const bubble = sizeRef.current;
        const isLeft = dropX + bubble / 2 < SCREEN_WIDTH / 2;
        Animated.spring(pan, {
          toValue: {
            x: isLeft ? EDGE_MARGIN : SCREEN_WIDTH - bubble - EDGE_MARGIN,
            y: Math.max(
              TOP_LIMIT,
              Math.min(dropY, SCREEN_HEIGHT - bubble - BOTTOM_LIMIT)
            ),
          },
          useNativeDriver: false,
          friction: 5,
          tension: 40,
        }).start();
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

  // THE MIC NO LONGER HIDES ITSELF.
  //
  // It used to disappear whenever a screen declared a composer open, because
  // the chat dock over the Navigation tab had its own "Parler à Navi" button
  // and two identical mics eight millimetres apart is worse than one. The dock
  // has no mic now, so the rule had exactly one effect left: the mic vanished
  // the moment you opened a page — on the one tab where you are most likely to
  // want to ask for something.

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
            <Ionicons
              name={GLYPH[orbMode] || GLYPH.idle}
              size={22}
              color={tokens.colors.textOnPrimary}
            />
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
  });
}
