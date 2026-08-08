/**
 * NAVI — the one place that decides how the app looks.
 *
 * It holds three things and turns them into render tokens:
 *   preferences — what the user explicitly asked for
 *   adaptation  — what profiling proposed AND the user accepted
 *   proposal    — what profiling wants to change but has not been allowed to
 *
 * WHY A CACHE IS READ BEFORE THE NETWORK. If the first paint used defaults and
 * then snapped to the adapted layout a second later, every cold launch would
 * move the interface under the user. The cached values render immediately; the
 * network only ever confirms or corrects them.
 *
 * WHY A PROPOSAL IS NOT AN ADAPTATION. `user_profiles.adaptation` means "in
 * force"; a proposal lives in `metadata.proposed_adaptation` and changes
 * nothing until answered. An interface that rearranges itself unannounced is
 * disorienting for precisely the people this app is for — so profiling gets to
 * ask, and the user gets to say no.
 *
 * WHY REALTIME AND NOT POLLING. The same account may be driving the browser
 * extension at the same time. Supabase Realtime on `user_profiles` and
 * `capabilities` only — the observation tables are far too noisy to be worth
 * waking a phone for.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, PixelRatio, useColorScheme } from 'react-native';

import { deriveAdaptiveTokens } from '@/constants/naviPalette';
import { naviApiSafeGet, patchPreferences, respondToAdaptation } from '@/lib/naviProfileApi';
import { supabase } from '@/lib/supabase';
import { deriveLocalAdaptation, mergeAdaptations } from '@/services/calculations/localAdaptation';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';

const PREFERENCES_KEY = '@navi/preferences';
const ADAPTATION_KEY = '@navi/adaptation';

export const DEFAULT_PREFERENCES = {
  theme: 'auto',
  textSize: 'normal',
  // Compte "Police": system | lisible (Atkinson) | dyslexie (OpenDyslexic).
  fontFamily: 'system',
  contrast: 'standard',
  language: 'fr',
  // null means "follow the OS", which is the right default: someone who turned
  // reduce-motion on at the system level has already answered this.
  reduceMotion: null,
  adaptationMode: 'ask',
  detectionConsent: true,
};

const NaviAdaptationContext = createContext(null);

export function useNaviTheme() {
  const context = useContext(NaviAdaptationContext);
  if (!context) {
    // A screen rendered outside the provider still has to render. Falling back
    // to the accessible defaults is strictly better than crashing.
    const { buildAppFonts } = require('@/services/calculations/appFonts');
    return {
      tokens: deriveAdaptiveTokens(),
      preferences: DEFAULT_PREFERENCES,
      adaptation: null,
      proposal: null,
      setPreference: async () => {},
      respondToProposal: async () => {},
      applyLocalAdaptation: async () => {},
      setContentFontFamily: () => {},
      fonts: buildAppFonts('system'),
    };
  }
  return context;
}

async function readJson(key, fallback) {
  try {
    const raw = await AsyncStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

async function writeJson(key, value) {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch {
    // A cache write failing changes nothing the user can see this session.
  }
}

export function NaviAdaptationProvider({ children }) {
  const systemScheme = useColorScheme();
  const [preferences, setPreferences] = useState(DEFAULT_PREFERENCES);
  const [adaptation, setAdaptation] = useState(null);
  const [proposal, setProposal] = useState(null);
  const [contentFontFamily, setContentFontFamilyState] = useState(null);
  const [capabilitiesTick, setCapabilitiesTick] = useState(0);
  const [systemFontScale, setSystemFontScale] = useState(1);
  const [systemReduceMotion, setSystemReduceMotion] = useState(false);

  // The last profile id handed to the user-state agent, so a re-render that
  // produces an identical adaptation does not keep cutting sample windows.
  const lastProfileIdRef = useRef(null);

  // --- boot: cache first, then the network --------------------------------------

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const [cachedPreferences, cachedAdaptation] = await Promise.all([
        readJson(PREFERENCES_KEY, null),
        readJson(ADAPTATION_KEY, null),
      ]);
      if (cancelled) return;
      if (cachedPreferences) setPreferences({ ...DEFAULT_PREFERENCES, ...cachedPreferences });
      if (cachedAdaptation) setAdaptation(cachedAdaptation);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        setSystemFontScale(PixelRatio.getFontScale() || 1);
      } catch {
        setSystemFontScale(1);
      }
      const reduce = await AccessibilityInfo.isReduceMotionEnabled().catch(() => false);
      if (!cancelled) setSystemReduceMotion(!!reduce);
    })();

    const subscription = AccessibilityInfo.addEventListener?.(
      'reduceMotionChanged',
      (enabled) => setSystemReduceMotion(!!enabled)
    );
    return () => {
      cancelled = true;
      subscription?.remove?.();
    };
  }, []);

  const applyServerProfile = useCallback((profile) => {
    if (!profile) return;

    // THE MEASURED PROFILE, WHICH USED TO BE READ AND THEN DROPPED.
    //
    // `/api/v1/profile/me` returns `capabilities` — the account's real
    // measurements: reading_comfort, visual_zoom_reliance, motor_precision.
    // Nothing here ever looked at them, and the `capabilities` memo below reads
    // `getLastCapabilities()`, which only the mini-games and a UserState sync
    // push ever fill. So on a signed-in account that had never played the games
    // this session, the list was empty.
    //
    // Everything downstream degrades quietly on an empty list rather than
    // failing: `presentationFor` returns fontFamily 'system', focusMode 'none'
    // and no font-scale bump, and `page_adapter`'s prompt says "(aucune mesure
    // — adapte prudemment)". The adaptation looked like it was working; it was
    // simply working from nothing.
    if (Array.isArray(profile.capabilities) && profile.capabilities.length) {
      try {
        getSharedNaviUserStateAgent()?.seedCapabilities?.(profile.capabilities);
        setCapabilitiesTick((n) => n + 1);
      } catch {
        // Seeding is how the profile reaches the theme; a telemetry-side failure
        // must not take the rest of the profile down with it.
      }
    }

    if (profile.preferences && Object.keys(profile.preferences).length) {
      const merged = { ...DEFAULT_PREFERENCES, ...profile.preferences };
      setPreferences(merged);
      writeJson(PREFERENCES_KEY, merged);
    }

    // Only an accepted adaptation is in force. A pending proposal goes to the
    // prompt, and changes nothing until the user answers it.
    if (profile.adaptation && Object.keys(profile.adaptation).length) {
      setAdaptation(profile.adaptation);
      writeJson(ADAPTATION_KEY, profile.adaptation);
    }

    const pending = profile.metadata && profile.metadata.proposed_adaptation;
    setProposal(pending && pending.status === 'pending' ? pending : null);
  }, []);

  const refreshProfile = useCallback(async () => {
    const profile = await naviApiSafeGet('/api/v1/profile/me');
    if (profile) applyServerProfile(profile);
    setCapabilitiesTick((n) => n + 1);
    return profile;
  }, [applyServerProfile]);

  // --- realtime ----------------------------------------------------------------

  useEffect(() => {
    let channel = null;
    let cancelled = false;

    (async () => {
      const { data } = await supabase.auth.getSession();
      const userId = data?.session?.user?.id;
      if (!userId || cancelled) return;

      await refreshProfile();
      if (cancelled) return;

      channel = supabase
        .channel(`navi-profile-${userId}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'user_profiles', filter: `id=eq.${userId}` },
          (payload) => applyServerProfile(payload.new)
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'capabilities', filter: `user_id=eq.${userId}` },
          // Capabilities moving is what causes a proposal, but the proposal
          // itself lands on user_profiles — so re-read rather than guess.
          () => refreshProfile()
        )
        .subscribe();
    })();

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session) refreshProfile();
    });

    return () => {
      cancelled = true;
      if (channel) supabase.removeChannel(channel);
      authListener?.subscription?.unsubscribe();
    };
  }, [applyServerProfile, refreshProfile]);

  // --- actions ------------------------------------------------------------------

  /**
   * Change one or more preferences.
   *
   * Local state and cache update first and the network request is queued: a
   * preference change must never wait on connectivity. Turning on dark mode in
   * a tunnel has to work.
   */
  const setPreference = useCallback(
    async (patch) => {
      const next = { ...preferences, ...patch };
      setPreferences(next);
      await writeJson(PREFERENCES_KEY, next);

      if (Object.prototype.hasOwnProperty.call(patch, 'detectionConsent')) {
        try {
          await getSharedNaviUserStateAgent().setConsent(!!patch.detectionConsent);
        } catch {
          // Consent is authoritative in the agent's own store; a failure here
          // must not roll back the user's visible choice.
        }
      }

      patchPreferences(next);
      return next;
    },
    [preferences]
  );

  /**
   * Answer a pending proposal.
   *
   * On accept the change takes effect immediately rather than waiting for the
   * server to confirm — the user just asked for it, and making them wait to see
   * the thing they agreed to is its own small insult.
   */
  const respondToProposal = useCallback(
    async (decision) => {
      const pending = proposal;
      if (!pending) return;

      setProposal(null);

      if (decision === 'accepted') {
        const { status, proposed_at: _proposedAt, changes: _changes, ...applied } = pending;
        setAdaptation(applied);
        await writeJson(ADAPTATION_KEY, applied);
      }

      respondToAdaptation({
        profile_id: pending.profile_id || pending.profileId,
        decision,
      });
    },
    [proposal]
  );

  /**
   * Adapt from the mini-games, right now, with no account and no network.
   *
   * This is what makes the auth screen the user meets straight after the games
   * already fit them.
   */
  const applyLocalAdaptation = useCallback(
    async (capabilities) => {
      const local = deriveLocalAdaptation(capabilities);
      if (!local) return null;

      try {
        getSharedNaviUserStateAgent()?.seedCapabilities?.(capabilities);
      } catch {
        /* telemetry must not block adaptation */
      }

      const merged = mergeAdaptations(local, null);
      setAdaptation(merged);
      await writeJson(ADAPTATION_KEY, merged);
      setCapabilitiesTick((n) => n + 1);
      return merged;
    },
    []
  );

  const setContentFontFamily = useCallback((fontKey) => {
    setContentFontFamilyState(fontKey == null || fontKey === '' ? null : fontKey);
  }, []);

  // --- tokens -------------------------------------------------------------------

  const capabilities = useMemo(() => {
    try {
      return getSharedNaviUserStateAgent()?.getLastCapabilities?.() || [];
    } catch {
      return [];
    }
  }, [capabilitiesTick, adaptation]);

  const tokens = useMemo(
    () =>
      deriveAdaptiveTokens({
        adaptation,
        preferences,
        systemScheme,
        systemFontScale,
        systemReduceMotion,
        capabilities,
        contentFontFamily,
      }),
    [
      adaptation,
      preferences,
      systemScheme,
      systemFontScale,
      systemReduceMotion,
      capabilities,
      contentFontFamily,
    ]
  );

  /**
   * Tell the user-state agent which adaptation is live.
   *
   * `setAdaptationProfile` forces a sample emit before it switches, so
   * interaction from before and after the change never lands in one window.
   * That invariant is what lets trend detection distinguish "the user improved"
   * from "we changed the interface" — going around it would quietly corrupt
   * every trend that follows.
   */
  useEffect(() => {
    if (tokens.profileId === lastProfileIdRef.current) return;
    lastProfileIdRef.current = tokens.profileId;
    try {
      getSharedNaviUserStateAgent().setAdaptationProfile(tokens.profileId);
    } catch {
      // Never let telemetry bookkeeping block a render.
    }
  }, [tokens.profileId]);

  const value = useMemo(
    () => ({
      tokens,
      fonts: tokens.fonts,
      preferences,
      adaptation,
      proposal,
      setPreference,
      respondToProposal,
      applyLocalAdaptation,
      refreshProfile,
      setContentFontFamily,
      contentFontFamily,
      capabilitiesTick,
    }),
    [
      tokens,
      preferences,
      adaptation,
      proposal,
      setPreference,
      respondToProposal,
      applyLocalAdaptation,
      refreshProfile,
      setContentFontFamily,
      contentFontFamily,
      capabilitiesTick,
    ]
  );

  return (
    <NaviAdaptationContext.Provider value={value}>{children}</NaviAdaptationContext.Provider>
  );
}

export { NaviAdaptationContext, PREFERENCES_KEY, ADAPTATION_KEY };
