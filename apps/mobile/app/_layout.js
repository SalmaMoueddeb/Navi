import MiniGamesOnboarding from '@/components/mini-games/MiniGamesOnboarding';
import NaviAdaptationPrompt from '@/components/NaviAdaptationPrompt';
import NaviAuthScreen from '@/components/NaviAuthScreen';
import NaviFloatingMic from '@/components/NaviFloatingMic';
import NaviStartupErrorBoundary from '@/components/NaviStartupErrorBoundary';
import NaviTouchCapture from '@/components/NaviTouchCapture';
import NaviUserStateBackground from '@/components/NaviUserStateBackground';
import naviVoice from '@/components/NaviVoice';
import NaviWelcomeScreen from '@/components/NaviWelcomeScreen';
import { NaviAdaptationProvider, useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { supabase } from '@/lib/supabase';
import { saveResultsLocally } from '@/services/MiniGamesResultsService';
import { createMiniGamesSessionStore } from '@/services/MiniGamesSessionStore';
import { submitUserTurn } from '@/services/NaviBrowserConversation';
import { capabilitiesFromMiniGames } from '@/services/NaviCapabilitySync';
import { getNaviContextManager } from '@/services/NaviContextManager';
import { interpretCommand, isCompoundBrowseUtterance } from '@/services/naviIntentClassifier';
import { subscribeMiniGamesReplay } from '@/services/naviMiniGamesReplay';
import naviNarrator from '@/services/NaviNarrator';
import { claimAnonymousSync, startNaviSync } from '@/services/naviSyncClient';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
import {
  classifyPreAuthIntent,
  markVoicePreferred,
} from '@/services/naviVoiceSession';
import { correctUtterance } from '@/services/voice/correctUtterance';
import { isExpoGo } from '@/services/voice/voiceDiagnostics';
import { loadVoicePreferences } from '@/services/voice/voicePreferences';
import { setVoiceLanguage } from '@/services/voice/voiceLocale';
import {
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
} from '@expo-google-fonts/manrope';
import {
  Sora_400Regular,
  Sora_500Medium,
  Sora_600SemiBold,
  Sora_700Bold,
} from '@expo-google-fonts/sora';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFonts } from 'expo-font';
import { Stack, router } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { Ionicons } from '@expo/vector-icons';
import { TouchableOpacity } from 'react-native';

/**
 * THE ACCESSIBILITY TYPEFACES — OpenDyslexic and Atkinson Hyperlegible.
 *
 * THESE USED TO BE `require(...woff)` OFF `@fontsource`, AND THAT IS WHY THE
 * APP CAME UP BLANK. Three separate facts have to line up before it makes
 * sense, so all three are written down:
 *
 *   1. `.woff` is a WEB font format. `expo-font` hands the file to Android's
 *      and iOS's own font loaders, and both take `.ttf`/`.otf` only. A `.woff`
 *      cannot load on a device no matter how it gets there.
 *   2. Metro never even carried it. `woff` is not in Expo's `assetExts` (only
 *      `ttf` and `otf` are) and there is no metro.config.js adding it, so the
 *      export contains 34 ttf assets and zero woff — the `require` resolved to
 *      a module with no font in it.
 *   3. `useFonts` is `loadAsync(map).then(setLoaded).catch(setError)` — ONE
 *      bad entry rejects the whole map, so `fontsLoaded` never turned true,
 *      and `if (!fontsLoaded) return null` below rendered the entire app as
 *      nothing, forever, behind a splash screen held open on purpose.
 *
 * The `try/catch` looked like it covered this and could not: it only catches a
 * throwing `require`, not a font that resolves and then fails to load a tick
 * later inside a promise.
 *
 * TO TURN THESE BACK ON: drop real `.ttf` files into `assets/fonts/` and point
 * the entries below at them. `@fontsource` ships only `.woff`/`.woff2` for both
 * families, so there is nothing in node_modules that will work — the files have
 * to come from OpenDyslexic's own release and Atkinson Hyperlegible's.
 *
 * Until then the two accessibility profiles fall back to the system face.
 * `services/calculations/appFonts.js` still maps them, and that mapping is
 * correct — it is the files that are missing, not the wiring.
 */
const accessibleFontAssets = {};

// A hung Supabase/network call used to leave a black spinner forever — and wake
// words never start because the mic only mounts after login.
SplashScreen.preventAutoHideAsync().catch(() => {});

const INIT_TIMEOUT_MS = 8000;

const ONBOARDING_DONE_KEY = '@navi/mini_games_onboarding_done';
// Which account the completed onboarding belongs to. Without this, a second
// person signing in on the same device silently inherits the first one's
// profile — and an interface adapted to somebody else's hands is worse than an
// unadapted one.
const ONBOARDING_OWNER_KEY = '@navi/mini_games_onboarding_owner';

// Replay the mini-games on every launch. Test-mode only: it makes the
// games-before-login flow impossible to observe, because the "already done"
// branch is never taken.
const ALWAYS_REPLAY_MINI_GAMES = false;

const sessionStore = createMiniGamesSessionStore(AsyncStorage);

/**
 * Startup order: welcome → miniGames → auth → app.
 *
 * The games used to run AFTER authentication, which meant the auth screen —
 * the most typing and the smallest targets in the whole app — was the one
 * screen that could never be adapted. Running them first costs the user
 * nothing (they are two minutes, skippable, and need no account) and means the
 * login form they meet next already fits them.
 *
 * There is no user id at that point, which is fine: results are stored locally
 * under `anonymous`, an adaptation is derived on-device immediately, and the
 * queued upload is re-stamped with the real id on first sign-in. The games are
 * never replayed.
 */
function RootNavigator() {
  const [step, setStep] = useState('welcome');
  const [initializing, setInitializing] = useState(true);
  const [voiceLimited, setVoiceLimited] = useState(false);
  const userIdRef = useRef(null);
  const stepRef = useRef(step);
  const authRef = useRef(null);
  const { applyLocalAdaptation, tokens } = useNaviTheme();
  const { colors, font } = tokens;

  /**
   * THE VOICE FOLLOWS THE INTERFACE.
   *
   * `tokens.language` is React state; the speech engines are module singletons
   * that cannot read it. This is the one place the two meet — the root layout
   * is mounted for the whole life of the app and re-renders when the preference
   * changes, so pushing the value here means every engine is looking at the
   * right language before the next utterance.
   *
   * Without it, choosing English gave an English screen read aloud by a French
   * voice, and a recogniser that could not understand the reply — which reads
   * as a broken microphone rather than as a setting in the wrong place.
   */
  useEffect(() => {
    setVoiceLanguage(tokens.language);
  }, [tokens.language]);
  const [dismissedVoiceNotice, setDismissedVoiceNotice] = useState(false);

  useEffect(() => {
    stepRef.current = step;
  }, [step]);

  useEffect(() => {
    startNaviSync();
  }, []);

  /**
   * « Refaire les mini-jeux », from Compte.
   *
   * That screen is inside the tab navigator and cannot reach this state, so it
   * asks over `naviMiniGamesReplay`. It has already cleared the onboarding key
   * by the time this fires; all that is left is to show the games.
   *
   * `onMiniGamesFinished` already knows how to land afterwards — it sends a
   * signed-in player straight back to the app — so a replay needs no exit path
   * of its own.
   */
  useEffect(() => subscribeMiniGamesReplay(() => setStep('miniGames')), []);

  useEffect(() => {
    setVoiceLimited(isExpoGo() || !naviVoice.isAvailable);
  }, []);

  useEffect(() => {
    loadVoicePreferences().then((prefs) => {
      naviVoice.isEnabled = prefs.voiceEnabled !== false;
      naviVoice.setSpeechConfig?.({
        rate: prefs.speechRate,
        pitch: prefs.speechPitch,
      });
      naviNarrator.applyPreferences(prefs);
    });
  }, []);

  const goToPostAuthStep = useCallback(async (session) => {
    const userId = session?.user?.id || 'anonymous';
    userIdRef.current = userId;

    // Attach anything played before sign-in to this account, then flush.
    await claimAnonymousSync(userId);

    const done = await AsyncStorage.getItem(ONBOARDING_DONE_KEY);
    const owner = await AsyncStorage.getItem(ONBOARDING_OWNER_KEY);

    // Played, but by someone else on this device: offer the games rather than
    // handing this user a profile built from another person's hands.
    if (done === 'true' && owner && owner !== userId && owner !== 'anonymous') {
      setStep('miniGames');
      return;
    }

    // Played anonymously and now claimed — record who owns it.
    if (done === 'true' && owner !== userId) {
      await AsyncStorage.setItem(ONBOARDING_OWNER_KEY, userId);
    }

    setStep('app');
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function decideFirstStep() {
      try {
        await Promise.race([
          (async () => {
            await sessionStore.finalizeAbandonedSessionIfAny();
            const { data } = await supabase.auth.getSession();
            if (cancelled) return;
            if (data?.session) {
              await goToPostAuthStep(data.session);
              return;
            }
            // Nobody signed in. Games unless this device already played them.
            const done = await AsyncStorage.getItem(ONBOARDING_DONE_KEY);
            if (cancelled) return;
            setStep(!ALWAYS_REPLAY_MINI_GAMES && done === 'true' ? 'auth' : 'welcome');
          })(),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('init_timeout')), INIT_TIMEOUT_MS)
          ),
        ]);
      } catch (error) {
        console.warn('[navi] startup init failed, showing welcome/auth:', error?.message || error);
        if (!cancelled) {
          try {
            const done = await AsyncStorage.getItem(ONBOARDING_DONE_KEY);
            setStep(!ALWAYS_REPLAY_MINI_GAMES && done === 'true' ? 'auth' : 'welcome');
          } catch {
            setStep('welcome');
          }
        }
      } finally {
        if (!cancelled) {
          setInitializing(false);
          SplashScreen.hideAsync().catch(() => {});
        }
      }
    }

    decideFirstStep();

    

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) {
        goToPostAuthStep(session);
      } else {
        setStep('auth');
      }
    });

    return () => {
      cancelled = true;
      subscription.unsubscribe();
    };
  }, [goToPostAuthStep]);

  const onMiniGamesFinished = useCallback(
    async (aggregate) => {
      if (aggregate) {
        // Previously the aggregate was logged and POSTed but never kept, so the
        // controlled-test baseline that trend detection compares against was
        // lost on every relaunch.
        await saveResultsLocally(aggregate, AsyncStorage);
        await getSharedNaviUserStateAgent().getStore().saveBaselineFromMiniGames(aggregate);

        // Adapt now, on-device, before the network or an account exists — this
        // is what makes the auth screen that comes next already fit the user.
        await applyLocalAdaptation(capabilitiesFromMiniGames(aggregate));
      }

      await AsyncStorage.setItem(ONBOARDING_DONE_KEY, 'true');
      await AsyncStorage.setItem(ONBOARDING_OWNER_KEY, userIdRef.current || 'anonymous');

      // Signed-in users replaying the games go straight back to the app;
      // everyone else meets the (now adapted) login screen.
      setStep(userIdRef.current && userIdRef.current !== 'anonymous' ? 'app' : 'auth');
    },
    [applyLocalAdaptation]
  );

  const skipGamesToAuth = useCallback(async () => {
    await AsyncStorage.setItem(ONBOARDING_DONE_KEY, 'true');
    await AsyncStorage.setItem(ONBOARDING_OWNER_KEY, userIdRef.current || 'anonymous');
    setStep('auth');
  }, []);

  /**
   * Global wake / mic routing for welcome → auth → app.
   * Empty command after "Hey Navi" means "start the guided flow here".
   */
  const handleGlobalVoice = useCallback(
    async (text) => {
      const current = stepRef.current;
      let trimmed = String(text || '').trim();
      // STT correction before intent routing (welcome / auth / app).
      if (trimmed) {
        try {
          // `.text` — `correctUtterance` now reports whether correction
          // actually ran, so a timeout stops looking like a clean transcript.
          const correction = await correctUtterance(trimmed, {
            context: { step: current },
            timeoutMs: 4000,
          });
          trimmed = correction.text;
        } catch {
          // Keep original.
        }
      }
      const intent = classifyPreAuthIntent(trimmed);
      const interpretation = trimmed ? interpretCommand(trimmed) : null;
      const action = interpretation?.action;

      if (action?.type === 'stop_conversation') {
        markVoicePreferred();
        await naviVoice.speak("D'accord, à plus tard !");
        naviVoice.exitConversation({ resumeWake: true });
        return;
      }

      if (action?.type === 'navigate_auth') {
        markVoicePreferred();
        const mode = action.mode === 'signup' ? 'register' : 'login';
        await naviVoice.speak(
          mode === 'login'
            ? 'Je vous emmène à la connexion.'
            : "Je vous emmène à l'inscription."
        );
        if (current === 'auth') {
          await naviVoice.stop();
          authRef.current?.switchMode?.(mode);
          authRef.current?.startVoiceGuide?.();
          return;
        }
        if (current === 'welcome' || current === 'miniGames') {
          if (current === 'miniGames') await onMiniGamesFinished(null);
          else await skipGamesToAuth();
          setTimeout(() => {
            authRef.current?.switchMode?.(mode);
            authRef.current?.startVoiceGuide?.();
          }, 600);
          return;
        }
      }

      if (current === 'welcome') {
        markVoicePreferred();
        if (intent === 'auth' || intent === 'login') {
          await naviVoice.speak('D’accord, on va à la connexion.');
          await skipGamesToAuth();
          return;
        }
        if (intent === 'register') {
          await naviVoice.speak('D’accord, création de compte.');
          await skipGamesToAuth();
          setTimeout(() => {
            authRef.current?.switchMode?.('register');
            authRef.current?.startVoiceGuide?.();
          }, 600);
          return;
        }
        // Bare wake / explicit start only — not arbitrary unrecognized speech.
        if (!trimmed || intent === 'start') {
          await naviVoice.speak('C’est parti !');
          setStep('miniGames');
        }
        return;
      }

      if (current === 'miniGames') {
        markVoicePreferred();
        if (intent === 'skip_games' || intent === 'auth' || intent === 'login') {
          await naviVoice.speak('D’accord, on passe à la connexion.');
          await onMiniGamesFinished(null);
          return;
        }
        return;
      }

      if (current === 'auth') {
        if (authRef.current?.isBusy?.()) return;
        await naviVoice.stop();
        if (intent === 'register') {
          authRef.current?.switchMode?.('register');
        } else if (intent === 'login' || intent === 'auth') {
          authRef.current?.switchMode?.('login');
        }
        // Bare "Hey Navi" (empty after wake strip) or similar → consent, then fields.
        authRef.current?.startVoiceGuide?.();
        return;
      }

      if (current === 'app') {
        markVoicePreferred();
        // Bare wake: prompt only — FloatingMic conversation mode listens next.
        // If conversation is already open, skip a second "Oui ?" (empty turns).
        if (!trimmed) {
          if (naviVoice.inConversation) return;
          await naviVoice.speak('Oui ? Que voulez-vous faire ?');
          return;
        }

        // Pure « va sur fnac.com » may shortcut. Compound « va sur … et chercher »
        // must keep the full utterance — rewriting to « Va sur https://… » was
        // dropping search/filter and early-exiting with « est ouvert ».
        if (
          action?.type === 'navigate' &&
          action.url &&
          !isCompoundBrowseUtterance(trimmed)
        ) {
          const site = action.site || action.url;
          getNaviContextManager().switchSite(site, action.url);
          await naviVoice.speak(`J'ouvre ${site}`);
          const result = await submitUserTurn(`Va sur ${action.url}`, {
            interactionMode: 'voice',
            sttCorrected: true,
          });
          if (result?.started === 'handoff') router.push('/(tabs)/');
          return;
        }

        if (isCompoundBrowseUtterance(trimmed)) {
          const siteMatch = trimmed.match(/\b([a-z0-9-]+\.(com|fr|net|org|io))\b/i);
          const brand = /\bfnac\b/i.test(trimmed)
            ? 'fnac.com'
            : /\bboulanger\b/i.test(trimmed)
              ? 'boulanger.com'
              : null;
          const domain = siteMatch?.[1]?.toLowerCase() || brand;
          if (domain) {
            getNaviContextManager().switchSite(domain, `https://${domain}`);
          }
        }

        const result = await submitUserTurn(trimmed, {
          interactionMode: 'voice',
          sttCorrected: true,
        });
        if (result?.started === 'handoff') router.push('/(tabs)/');
      }
    },
    [skipGamesToAuth, onMiniGamesFinished]
  );

  if (initializing) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <>
      {step === 'welcome' ? (
        <NaviWelcomeScreen
          onGetStarted={() => setStep('miniGames')}
          onSkipToAuth={skipGamesToAuth}
        />
      ) : null}

      {step === 'miniGames' ? (
        <MiniGamesOnboarding
          userId={userIdRef.current}
          onSessionFinished={onMiniGamesFinished}
        />
      ) : null}

      {step === 'auth' ? (
        <NaviAuthScreen
          ref={authRef}
          onLogin={async () => {
            authRef.current?.stopVoiceGuide?.();
            const { data } = await supabase.auth.getSession();
            if (data?.session) {
              await goToPostAuthStep(data.session);
            } else {
              setStep('app');
            }
          }}
        />
      ) : null}

      {step === 'app' ? (
  <>
    {voiceLimited && !dismissedVoiceNotice ? (
      <View
        style={{
          position: 'absolute',
          top: 48,
          left: 16,
          right: 16,
          zIndex: 10000,
          backgroundColor: colors.textPrimary,
          borderRadius: 16,
          padding: 12,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
        }}
        accessibilityRole="alert"
      >
        <Text style={{ color: colors.background, fontSize: font(13), flex: 1 }}>
          Voix limitée — installe l&apos;application (pas Expo Go) pour « Hey Navi » et la dictée.
        </Text>

        <TouchableOpacity
          onPress={() => setDismissedVoiceNotice(true)}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          accessibilityLabel="Fermer l'avertissement"
          accessibilityRole="button"
        >
          <Ionicons name="close" size={18} color={colors.background} />
        </TouchableOpacity>
      </View>
    ) : null}
          <NaviTouchCapture>
            <Stack screenOptions={{ headerShown: false }}>
              <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            </Stack>
          </NaviTouchCapture>
          <NaviUserStateBackground />
          <NaviAdaptationPrompt />
        </>
      ) : null}

      {/* Wake + mic on every step; conversation loop only in the main app. */}
      {/* Engine always, button only where there is no docked mic.
          The Navigation tab docks its own into the bottom bar; a second
          floating one there is the overlay that covered the composer. */}
      {/* No status chip at the top any more. The mic state is carried by the
          control itself — the orb docked in the centre of the tab bar in the
          app, and the floating bubble before it — so the chip was a second copy
          of the same fact, pinned over the top of every screen. The full-screen
          listening overlay still announces the session in words. */}
      {/* Visible on every step now, including the app.
          It used to run headless here because the tab bar drew its own docked
          mic — but a mic laid out inside that bar can never be dragged off it,
          and this component already owns the chat-head gesture. The bar keeps
          the gap in its middle; this parks in it, and can be pulled out.

          EXCEPT DURING THE MINI-GAMES, where it runs headless. Two of the three
          challenges are drag-and-tilt measurements over the whole screen, and a
          draggable bubble floating on top of one is both a target that steals
          touches and — worse — a second moving object in a game whose entire
          purpose is to record how precisely this person moves. The engine and
          the wake word stay live; only the button and the overlay are skipped,
          so "Hey Navi" still works through the games. */}
      <NaviFloatingMic
        style={{}}
        onVoiceResult={handleGlobalVoice}
        enableConversation={step === 'app'}
        dockToTabBar={step === 'app'}
        headless={step === 'miniGames'}
      />
    </>
  );
}

export default function RootLayout() {
  // The native splash (held open above) stays up until BOTH brand typefaces are
  // ready — otherwise every screen flashes in the system font first and visibly
  // re-lays-out a moment later once Sora and Manrope swap in. Sora is the
  // display face and Manrope the body face; see constants/naviFonts.js for why
  // the two jobs are not given to one family.
  const [fontsLoaded, fontError] = useFonts({
    Sora_400Regular,
    Sora_500Medium,
    Sora_600SemiBold,
    Sora_700Bold,
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
    Manrope_800ExtraBold,
    ...accessibleFontAssets,
  });

  // A TYPEFACE MUST NEVER BE ABLE TO BLANK THE APP.
  //
  // This was `if (!fontsLoaded) return null`, and the second element of the
  // tuple — the error — was dropped on the floor. `loadAsync` rejects as a
  // whole if any single entry fails, so one unloadable font meant `fontsLoaded`
  // stayed false for the life of the process and this line returned `null`
  // forever: no screen, no error, and the splash still up because
  // `preventAutoHideAsync` had already run. The one thing on screen was the
  // thing that could not report the fault.
  //
  // Fonts are presentation. If they fail, the right outcome is the app in the
  // system face — not no app. So the splash is held only while loading is still
  // in flight, and an error lets the tree mount anyway.
  if (!fontsLoaded && !fontError) return null;
  if (fontError) console.warn('[fonts] falling back to system faces:', fontError?.message || fontError);

  return (
    <NaviStartupErrorBoundary>
      <NaviAdaptationProvider>
        <RootNavigator />
      </NaviAdaptationProvider>
    </NaviStartupErrorBoundary>
  );
}
