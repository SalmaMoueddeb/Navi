import MiniGamesOnboarding from '@/components/mini-games/MiniGamesOnboarding';
import NaviAdaptationPrompt from '@/components/NaviAdaptationPrompt';
import NaviAuthScreen from '@/components/NaviAuthScreen';
import NaviFloatingMic from '@/components/NaviFloatingMic';
import NaviTouchCapture from '@/components/NaviTouchCapture';
import NaviUserStateBackground from '@/components/NaviUserStateBackground';
import NaviWelcomeScreen from '@/components/NaviWelcomeScreen';
import { NaviAdaptationProvider, useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { supabase } from '@/lib/supabase';
import { submitUserTurn } from '@/services/NaviBrowserConversation';
import { capabilitiesFromMiniGames } from '@/services/NaviCapabilitySync';
import { createMiniGamesSessionStore } from '@/services/MiniGamesSessionStore';
import { saveResultsLocally } from '@/services/MiniGamesResultsService';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
import { claimAnonymousSync, startNaviSync } from '@/services/naviSyncClient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Stack, router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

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
  const userIdRef = useRef(null);
  const { applyLocalAdaptation, tokens } = useNaviTheme();
  const { colors } = tokens;

  useEffect(() => {
    startNaviSync();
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
    async function decideFirstStep() {
      await sessionStore.finalizeAbandonedSessionIfAny();

      const { data } = await supabase.auth.getSession();
      if (data?.session) {
        await goToPostAuthStep(data.session);
        setInitializing(false);
        return;
      }

      // Nobody signed in. Go straight to the games unless this device has
      // already played them, in which case there is nothing to measure again.
      const done = await AsyncStorage.getItem(ONBOARDING_DONE_KEY);
      setStep(!ALWAYS_REPLAY_MINI_GAMES && done === 'true' ? 'auth' : 'welcome');
      setInitializing(false);
    }

    decideFirstStep();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) {
        goToPostAuthStep(session);
      } else {
        setStep('auth');
      }
    });

    return () => subscription.unsubscribe();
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

  if (initializing) {
    // The very first frame, before anything is known about the user. It uses
    // the theme's own background so a cold launch into dark mode does not flash
    // a bright panel before the app resolves.
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.background }}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  if (step === 'welcome') {
    return <NaviWelcomeScreen onGetStarted={() => setStep('miniGames')} />;
  }

  if (step === 'miniGames') {
    return (
      <MiniGamesOnboarding
        userId={userIdRef.current}
        onSessionFinished={onMiniGamesFinished}
      />
    );
  }

  if (step === 'auth') {
    return <NaviAuthScreen onLogin={() => {}} />;
  }

  return (
    <>
      {/* Observes touches across every native screen in the capture phase, so
          rates have an honest denominator on tabs with no WebView. */}
      <NaviTouchCapture>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        </Stack>
      </NaviTouchCapture>
      {/* THE MICROPHONE IS NOW WIRED TO SOMETHING.
          This used to be `naviVoice.speak("Tu as dit : " + text)` — Navi
          repeated the command back and did nothing with it. Every spoken
          instruction in the app died on this line.

          `submitUserTurn` decides where the words belong: a question the browser
          agent is waiting on, a follow-up for the page it is working on, or a
          new request for Agent 5. When it starts a task and the Navigator tab is
          not mounted, the task is left in the handoff singleton and the user is
          taken there — otherwise the agent would begin on a WebView nobody is
          looking at. */}
      <NaviFloatingMic
        style={{}}
        onVoiceResult={async (text) => {
          const result = await submitUserTurn(text, { interactionMode: 'voice' });
          if (result?.started === 'handoff') router.push('/(tabs)/');
        }}
      />
      {/* Eye tracking is off: it held the front camera open for the whole
          session and streamed frames to a hardcoded LAN websocket. Re-mount
          <NaviEyeTrackingBackground /> here to turn it back on. */}
      <NaviUserStateBackground />
      {/* Profiling proposes; the user disposes. Mounted last so it floats over
          whatever is on screen, and it never interrupts an active game. */}
      <NaviAdaptationPrompt />
    </>
  );
}

export default function RootLayout() {
  return (
    <NaviAdaptationProvider>
      <RootNavigator />
    </NaviAdaptationProvider>
  );
}
