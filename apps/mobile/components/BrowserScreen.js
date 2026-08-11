/**
 * NAVI — Clean Search & Browser Screen
 * 
 * Features:
 * - Clean search interface with suggestions
 * - Smart URL/search detection
 * - DuckDuckGo search (no rate limiting)
 * - Popular site shortcuts
 * - Full WebView browser when navigating
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView } from 'react-native-webview';
import { captureRef } from 'react-native-view-shot';
import {
  ACTION_RESULT_CHANNEL,
  NAVI_AGENT_SCRIPT,
  SNAPSHOT_CHANNEL,
  DEBUG_EVENT_CHANNEL,
  DEBUG_TARGET_CHANNEL,
  SORT_DOM_DEBUG_CHANNEL,
  APPLY_BUTTON_DEBUG_CHANNEL,
  requestSnapshotJs,
} from '@/components/webview/naviAgentScripts';
import {
  PULL_REFRESH_CHANNEL,
  buildPullToRefreshScript,
} from '@/components/webview/pullToRefreshScript';
import {
  BROWSER_INJECTED_SCRIPT,
  CLUTTER_MAP_CHANNEL,
  READER_EXTRACT_CHANNEL,
  READER_EXTRACT_SCRIPT,
  CLUTTER_MAP_SCRIPT,
  FEATURE_MAP_CHANNEL,
  FEATURE_MAP_SCRIPT,
} from '@/components/webview/naviInjectedScripts';
import { FONT_LABELS } from '@/constants/accessibleFonts';
import { BRAND_COLORS } from '@/constants/brandColors';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { analyzePage } from '@/services/NaviPageAnalysis';
import {
  adaptPage,
  adaptationFailureMessage,
  adaptationPreferenceFor,
  localClutterAdaptation,
  originOf,
  rememberAdaptationChoice,
} from '@/services/NaviPageAdaptation';
import { applySiteRules } from '@/services/calculations/siteRulesMerge';
import {
  ADAPTATION_CHANNEL,
  buildAdaptationScript,
  clearAdaptationJs,
  fontFaceJs,
  readingFloorFromProfile,
  resolveReadingSettings,
} from '@/components/webview/naviAdaptationScripts';
import NaviReaderView from '@/components/NaviReaderView';
import { useVoiceStatus } from '@/hooks/useVoiceStatus';
import { supabase } from '@/lib/supabase';
import { agentIsBusy } from '@/services/calculations/agentBusy';
import { tabBarClearancePx } from '@/lib/tabBarClearance';
import { presentationFor, capDenseSitePresentation } from '@/services/calculations/contentPresentation';
import { clampLines } from '@/services/calculations/resultDigest';
import { formatOutline, outlineFromClutter } from '@/services/calculations/pageOutline';
import { adaptLog, adaptWarn } from '@/services/adaptLog';
import { estimateStepBudget } from '@/services/calculations/estimateStepBudget';
import { isMainDocumentHttpFailure } from '@/services/calculations/mainDocumentError';
import { NaviBrowserAgent } from '@/services/NaviBrowserAgent';
// Turns are submitted by the dock, which is now the only composer on this screen
// — the agent overlay that used to carry its own answer field is a stub.
import { registerBrowserHost, submitUserTurn } from '@/services/NaviBrowserConversation';
import {
  appendMessage,
  presentPageOutlineInChat,
  isVoiceConversation,
  clearWebTasksStarted,
  markWebTasksStarted,
  reportAgentOutcome,
  rewriteStaleNavDenial,
} from '@/services/naviChatSession';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
import { subscribePendingTask, takePendingTask } from '@/services/naviTaskHandoff';
import { buildNaviType } from '@/constants/naviFonts';
import { NaviRadii } from '@/constants/naviDesignSystem';
import NaviChatDock from './NaviChatDock';
import NaviErrorRecovery from './NaviErrorRecovery';
import GlassCard from './ui/GlassCard';
import NaviOrb from './ui/NaviOrb';
import NaviScreenBackground from './ui/NaviScreenBackground';
import { NAVI_TAB_BAR_SPACE } from './ui/NaviTabBar';
import naviVoice from './NaviVoice';
import { useTranslate } from '@/hooks/useTranslate';
import { greetingKeyNow } from '@/services/calculations/greeting';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  hostOf,
  loadSiteUsage,
  recordVisit,
  subscribeSiteUsage,
  recentSites,
  removeSite,
  renameSite,
} from '@/services/naviSiteUsage';

// ── Constants ──────────────────────────────

const SEARCH_ENGINE = 'https://duckduckgo.com/?q=';

// A snapshot is a synchronous DOM walk, so it either answers almost immediately
// or the page's JavaScript is not running and it never will.
const SNAPSHOT_TIMEOUT_MS = 4000;

// Popular sites shortcuts
const POPULAR_SITES = [
  { name: 'YouTube', url: 'https://youtube.com', icon: 'logo-youtube', color: BRAND_COLORS.youtube },
  { name: 'Facebook', url: 'https://facebook.com', icon: 'logo-facebook', color: BRAND_COLORS.facebook },
  { name: 'Twitter', url: 'https://twitter.com', icon: 'logo-twitter', color: BRAND_COLORS.twitter },
  { name: 'Instagram', url: 'https://instagram.com', icon: 'logo-instagram', color: BRAND_COLORS.instagram },
  { name: 'Wikipedia', url: 'https://wikipedia.org', icon: 'book-outline', color: BRAND_COLORS.wikipedia },
  { name: 'Amazon', url: 'https://amazon.com', icon: 'logo-amazon', color: BRAND_COLORS.amazon },
  { name: 'Boulanger', url: 'https://www.boulanger.com', icon: 'storefront-outline', color: BRAND_COLORS.boulanger },
  { name: 'GitHub', url: 'https://github.com', icon: 'logo-github', color: BRAND_COLORS.github },
];

// Search suggestions
const SEARCH_SUGGESTIONS = [
  'React Native tutorials',
  'Expo documentation',
  'JavaScript best practices',
  'Mobile app development',
  'Accessibility guidelines',
  'Web design inspiration',
];

// ── Helper: Detect URL vs Search ──────────

function parseInput(input) {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Already full URL
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  // Domain-like (github.com, google.fr, etc.)
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }

  // Contains dot and no spaces (probably domain without protocol)
  if (/\.[a-z]{2,}/i.test(trimmed) && !/\s/.test(trimmed)) {
    return `https://${trimmed}`;
  }

  // Otherwise treat as search phrase
  return SEARCH_ENGINE + encodeURIComponent(trimmed);
}

// ── Main Component ─────────────────────────

export default function BrowserScreen() {
  const { tokens, setContentFontFamily, capabilitiesTick } = useNaviTheme();
  const t = useTranslate();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const { colors, minTouchTarget } = tokens;
  const windowSize = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // The home orb is the SAME object as the floating mic, reading the same bus,
  // so the two never disagree about whether Navi is listening. This screen has
  // no way of knowing that on its own — the engine lives elsewhere — which is
  // exactly what `voiceEvents` exists to solve.
  const voiceStatus = useVoiceStatus();
  // Just the first name. The greeting is a hello, not a record: "Brahim, c'est
  // Navi !" is what a person says, and « Brahim Zouari, c'est Navi ! » is what
  // a form says.
  const [firstName, setFirstName] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { data } = await supabase.auth.getUser();
        const user = data?.user;
        // Same precedence Compte uses, so one person is called one thing in
        // both places: the name they gave, else the local part of their email.
        const label = user?.user_metadata?.full_name || user?.email?.split('@')[0] || '';
        if (alive) setFirstName(String(label).trim().split(/[\s._-]+/)[0] || '');
      } catch {
        // Offline, or signed out. The greeting drops the name and still reads
        // as a sentence — see `welcomeLine` below. It must never block the
        // screen or show a half-finished « , c'est Navi ! ».
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  /**
   * « Bonsoir Brahim, c'est Navi ! »
   *
   * BUILT FROM ONE TEMPLATE, NOT THREE PIECES. The greeting word, the name and
   * the rest of the sentence cannot be concatenated: French puts the comma
   * after the name, and the next language will not agree with either. The whole
   * sentence lives in the dictionary with `{hello}` and `{name}` in it, so a
   * translator moves the slots instead of being handed fragments.
   *
   * The hour is read on every render rather than once. This screen re-renders
   * often enough that someone reading at 17:58 sees « Bonjour » and « Bonsoir »
   * a couple of minutes later, which is the behaviour a clock-based greeting
   * should have — and no timer has to be kept alive to get it.
   */
  const hello = t(greetingKeyNow());
  const greetingLine1 = firstName
    ? t('nav.greeting.named', { hello, name: firstName })
    : t('nav.greeting.anon', { hello });
  // Exact footprint of NaviTabBar — no extra gap (that made a black band).
  const tabBarClearance = tabBarClearancePx(minTouchTarget, insets.bottom);

  // The pull-to-refresh gesture, painted in the active theme. Rebuilt only when
  // the palette changes — it is a string the WebView re-injects on navigation,
  // so regenerating it every render would churn the page script for nothing.
  const pullToRefreshScript = useMemo(
    () =>
      buildPullToRefreshScript({
        idle: colors.primary,
        ready: colors.success,
        surface: colors.surface,
      }),
    [colors.primary, colors.success, colors.surface]
  );

  const webViewRef = useRef(null);
  // WHAT THE SCREENSHOT IS TAKEN OF, and why it is not `webViewRef`.
  //
  // `react-native-webview` exposes an IMPERATIVE HANDLE on its ref —
  // `goForward`, `goBack`, `injectJavaScript`, … — not the native view behind
  // it. `captureRef` unwraps the ref, finds that object, cannot resolve a
  // native tag, and throws:
  //
  //   vision_capture_failed "Argument appears to not be a ReactComponent.
  //     Keys: goForward,goBack,reload,stopLoading,postMessage,injectJavaScript"
  //
  // Which meant `use_vision` — the recovery chosen every time a click lands on
  // an overlay — could never actually run. The agent kept deciding to look at
  // the page and kept failing to, silently, for the whole session.
  //
  // A plain View around the WebView IS a native view, so this captures cleanly.
  const webViewShotRef = useRef(null);
  const [currentUrl, setCurrentUrl] = useState(null);
  const [inputValue, setInputValue] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [loadProgress, setLoadProgress] = useState(0);
  const [canGoBack, setCanGoBack] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [errorInfo, setErrorInfo] = useState(null);
  const [showSuggestions, setShowSuggestions] = useState(false);

  // The home grid's contents. Loaded once from disk, then kept live by the
  // usage store so visiting a site updates the grid you come back to.
  //
  // ORDERED BY RECENCY, and the screen asks for that rather than taking what the
  // subscription hands it. The store still ranks by count for anyone who wants
  // that; this grid shows what you were on last, which is what "vos sites
  // récents" means. The cost is written up in naviSiteUsage.js: a recency grid
  // reshuffles after every visit, so a tile can move while a thumb is already
  // travelling toward it. Worth knowing if the tiles start feeling slippery.
  const [usedSites, setUsedSites] = useState([]);
  useEffect(() => {
    let alive = true;
    loadSiteUsage(AsyncStorage).then(() => {
      if (alive) setUsedSites(recentSites(8));
    });
    const unsubscribe = subscribeSiteUsage(() => {
      if (alive) setUsedSites(recentSites(8));
    });
    return () => {
      alive = false;
      unsubscribe();
    };
  }, []);
  /**
   * EDITING THE SITE GRID — delete a tile, or give it a name that means
   * something to the person looking at it.
   *
   * BEHIND A MODE RATHER THAN ON EVERY TILE. A delete cross sitting permanently
   * on each tile is a target next to the target, on a grid whose whole purpose
   * is to be tapped quickly — and this app is used by people whose taps land
   * approximately. Nothing destructive is reachable until "Modifier" is pressed.
   *
   * `renaming` holds the host being renamed and the draft text, so the sheet is
   * a pure function of state and closing it cannot leave a half-typed name
   * applied to the wrong site.
   */
  const [editingSites, setEditingSites] = useState(false);
  const [renaming, setRenaming] = useState(null);

  const [filteredSuggestions, setFilteredSuggestions] = useState(SEARCH_SUGGESTIONS);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  // Whether THIS page currently has an adaptation on it — so the one button can
  // say "Adapter" or "Rétablir" instead of the user guessing which it will do.
  const [isAdapting, setIsAdapting] = useState(false);
  const [adaptationOn, setAdaptationOn] = useState(false);
  const [adaptFontFamily, setAdaptFontFamily] = useState('system');
  const [adaptFontScaleOffset, setAdaptFontScaleOffset] = useState(0);
  // Offer Reader when inject detects overlap / lost content — never auto-open.
  const [suggestReader, setSuggestReader] = useState(false);
  /** Text the "Lire" button speaks after Adapter (summary or fallback). */
  const [adaptReadText, setAdaptReadText] = useState('');
  const adaptReadTextRef = useRef('');
  const adaptSummaryRef = useRef('');
  const [adaptToast, setAdaptToast] = useState(null);
  const [adaptOverlapPairs, setAdaptOverlapPairs] = useState(0);
  // "You usually adapt this site." A hint on the button, never an action.
  const [adaptationSuggested, setAdaptationSuggested] = useState(false);
  /** Explicit Oui/Non/Plus tard banner after the page finishes loading. */
  /** URL for which the user chose « Plus tard » this visit (not persisted). */

  const [pageSummary, setPageSummary] = useState(null);
  // Reader Mode: the article lifted out of the page. Null = not open.
  const [readerDoc, setReaderDoc] = useState(null);
  // The chained read runs outside React's render cycle; a state value read
  // inside it would be the one captured when the callback was created.
  const readerDocRef = useRef(null);
  const [readerBusy, setReaderBusy] = useState(false);
  const [speakingBlock, setSpeakingBlock] = useState(-1);
  // The model's reading level, kept rather than only logged: the Reader
  // shows it as a badge so the summary's register is stated, not guessed.
  const [adaptReadingLevel, setAdaptReadingLevel] = useState(null);
  const [agentState, setAgentState] = useState(null);
  // NOT `!!agentState`. The agent's `state` getter never returns null, so the
  // truthiness test meant "an agent has run", not "an agent is running" — and
  // it left Adapter disabled for the rest of the session after one task.
  const agentBusy = agentIsBusy(agentState);
  // Resolver for the snapshot currently being awaited, or null. A ref rather
  // than state because resolving it must not wait for a re-render.
  const pendingSnapshot = useRef(null);
  const pendingClutterMap = useRef(null);
  const pendingFeatureMap = useRef(null);
  const pendingReader = useRef(null);
  const spokenBlockRef = useRef(null);
  // Bumped on every stop. A chained read checks it between blocks, which is
  // the only cancellation point that exists: `speak` resolves per block, so
  // without this the queue would keep going after the user pressed stop.
  const readRunRef = useRef(0);
  const agentRef = useRef(null);
  // The last failed navigation, for the agent. Cleared on every new load, so a
  // 503 on one page cannot make the next page look dead.
  const navigationError = useRef(null);
  // Kept in sync for onHttpError / agent getCurrentUrl without waiting a re-render.
  const currentUrlRef = useRef(null);
  /**
   * URI bound to WebView `source`. Must NOT track every navState.url update —
   * that remounts the WebView and wipes injected adaptations. Only intentional
   * navigations (search, shortcut, agent, home) change this.
   */
  const [sourceUrl, setSourceUrl] = useState(null);
  /** Last injected adaptation script — re-applied after a full document load. */
  const lastAdaptationScriptRef = useRef(null);
  /** Adaptation payload for A+/Police re-inject without re-fetching the model. */
  const lastAdaptPayloadRef = useRef(null);
  const adaptationOnRef = useRef(false);
  const isAdaptingRef = useRef(false);
  const pendingOverlapPairsRef = useRef(null);
  useEffect(() => {
    adaptReadTextRef.current = adaptReadText;
  }, [adaptReadText]);
  useEffect(() => {
    currentUrlRef.current = currentUrl;
  }, [currentUrl]);
  useEffect(() => {
    adaptationOnRef.current = adaptationOn;
  }, [adaptationOn]);
  useEffect(() => {
    isAdaptingRef.current = isAdapting;
  }, [isAdapting]);

  // Filter suggestions based on input
  useEffect(() => {
    if (inputValue.trim()) {
      const filtered = SEARCH_SUGGESTIONS.filter(s =>
        s.toLowerCase().includes(inputValue.toLowerCase())
      );
      setFilteredSuggestions(filtered);
      setShowSuggestions(true);
    } else {
      setFilteredSuggestions(SEARCH_SUGGESTIONS);
      setShowSuggestions(false);
    }
  }, [inputValue]);

  // ── Navigation handlers ────────────────────

  const openUrl = useCallback((url) => {
    lastAdaptationScriptRef.current = null;
    lastAdaptPayloadRef.current = null;
    adaptationOnRef.current = false;
    setAdaptationOn(false);
    setSuggestReader(false);
    setAdaptReadText('');
    setAdaptOverlapPairs(0);
    setAdaptFontScaleOffset(0);
    setSourceUrl(url);
    setCurrentUrl(url);
    // THE ONE FUNNEL. Search, a tile, a voice command and the agent all arrive
    // here, so counting the visit here counts every way in exactly once.
    recordVisit(url, AsyncStorage);
  }, []);

  const handleSearch = useCallback((query) => {
    const url = parseInput(query);
    if (url) {
      openUrl(url);
      setInputValue('');
      setShowSuggestions(false);
      setHasError(false);
      setErrorInfo(null);
      Keyboard.dismiss();
    }
  }, [openUrl]);

  const handlePopularSite = useCallback((url) => {
    openUrl(url);
    setInputValue('');
    setShowSuggestions(false);
  }, [openUrl]);

  /**
   * What the grid draws: their own most-used sites, or the starter list until
   * they have been anywhere.
   *
   * A visited host borrows the brand mark from `POPULAR_SITES` when we know it,
   * because a recoloured or generic YouTube tile is harder to find at a glance
   * than the real one. Anything unrecognised gets a neutral globe in the app's
   * own blue — never an invented brand colour.
   */
  const homeTiles = useMemo(() => {
    if (!usedSites.length) {
      return POPULAR_SITES.map((site) => ({ ...site, key: site.url }));
    }
    return usedSites.map((site) => {
      const known = POPULAR_SITES.find((p) => hostOf(p.url) === site.host);
      return {
        key: site.host,
        host: site.host,
        url: site.url,
        // The user's own name wins over the known-brand name, which wins over
        // the bare host. Someone who renamed a site did so because neither of
        // the other two told them what it was.
        name: site.label || known?.name || site.host,
        icon: known?.icon || 'globe-outline',
        color: known?.color || colors.primary,
      };
    });
  }, [usedSites, colors.primary]);

  const handleGoBack = () => {
    if (canGoBack) webViewRef.current?.goBack();
  };

  const handleReload = () => {
    setHasError(false);
    setErrorInfo(null);
    webViewRef.current?.reload();
  };

  /**
   * THE PHONE'S OWN BACK BUTTON, AND IT NEVER LEAVES THE APP FROM HERE.
   *
   * The browser used to carry its own back chevron in a bar along the bottom.
   * Every Android user already has a back control — a button or an edge swipe,
   * whichever they set up — and it sat there doing the wrong thing: closing the
   * app instead of going back one page. Two back affordances on one screen, and
   * the bigger, more familiar one was the one that lost your place.
   *
   * It now walks the same path a person would describe:
   *
   *   1. There is somewhere to go back to in the page — go there.
   *   2. There is not, but a page is open — return to the search home. That is
   *      "back" in the only sense left: back out of this site.
   *   3. Already at the search home — stay. Nothing above this to go back to.
   *
   * EVERY BRANCH RETURNS `true`, which means "handled" and stops Android's
   * default. That is the whole point of the change: the back button belongs to
   * the browser while the browser is open, so a long reading session cannot end
   * by pressing back once too often. The home gesture still leaves, as it
   * always does and as Android guarantees — the user is never trapped.
   *
   * iOS has no hardware back and `BackHandler` is a no-op there; the edge-swipe
   * gesture belongs to the WebView and needs nothing from us.
   *
   * The listener re-registers when `canGoBack` or `currentUrl` changes, because
   * it reads both. A fixed closure here is precisely what makes a back button
   * "work sometimes" — it would answer with the state as it was when the page
   * first opened.
   */
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (canGoBack) {
        webViewRef.current?.goBack();
        return true;
      }
      if (currentUrl) {
        handleHome();
        return true;
      }
      return true;
    });
    return () => subscription.remove();
  }, [canGoBack, currentUrl, handleHome]);

  const handleHome = useCallback(() => {
    lastAdaptationScriptRef.current = null;
    adaptationOnRef.current = false;
    setAdaptationOn(false);
    setSuggestReader(false);
    setAdaptReadText('');
    setSourceUrl(null);
    setCurrentUrl(null);
    setInputValue('');
    setHasError(false);
    setErrorInfo(null);
  }, []);

  // ── WebView event handlers ─────────────────

  const onLoadStart = useCallback(() => {
    setIsLoading(true);
    setLoadProgress(0.1);
    setHasError(false);
    setErrorInfo(null);
    // A new navigation clears the last failure. Without this the agent would
    // treat every subsequent page as dead for the rest of the session.
    navigationError.current = null;
  }, []);

  const onLoadProgress = useCallback(({ nativeEvent }) => {
    setLoadProgress(nativeEvent.progress);
  }, []);

  const onLoad = useCallback(() => {
    setLoadProgress(0.9);
  }, []);

  /**
   * Does the user usually adapt this site?
   *
   * This used to decide whether to raise the "Adapter cette page ?" bar. The bar
   * is gone, and the question it answered is still worth asking — it is what
   * puts "Vous adaptez habituellement ce site" on the Adapter button. So the
   * lookup stays and only the interruption goes.
   */
  const refreshAdaptationSuggestion = useCallback(async () => {
    if (adaptationOnRef.current || agentBusy) {
      setAdaptationSuggested(false);
      return;
    }
    const url = currentUrlRef.current;
    if (!url) {
      setAdaptationSuggested(false);
      return;
    }
    const choice = await adaptationPreferenceFor(url);
    setAdaptationSuggested(choice === 'on');
  }, [agentBusy]);

  const onLoadEnd = useCallback(() => {
    setIsLoading(false);
    setLoadProgress(1);
    setTimeout(() => setLoadProgress(0), 300);
    // Full navigations create a new window; beforeContentLoaded may have raced
    // or been skipped. Re-install so the first post-nav snapshot is not silence.
    webViewRef.current?.injectJavaScript(NAVI_AGENT_SCRIPT);
    // Document was rebuilt — re-apply reading mode if the user still has it on.
    if (adaptationOnRef.current && lastAdaptationScriptRef.current) {
      adaptLog('reapply_after_load');
      webViewRef.current?.injectJavaScript(lastAdaptationScriptRef.current);
    } else {
      refreshAdaptationSuggestion();
    }
  }, [refreshAdaptationSuggestion]);

  const onNavigationStateChange = useCallback((navState) => {
    setCanGoBack(navState.canGoBack);
    // Display / prefs only — do NOT set sourceUrl here (would remount WebView).
    setCurrentUrl(navState.url);
    // Returning to a page already visited in this window is the churn signal:
    // it usually means the user did not find what they came for.
    getSharedNaviUserStateAgent().recordNavigation(navState.url);
  }, []);

  const onError = useCallback((syntheticEvent) => {
    const { nativeEvent } = syntheticEvent;
    console.warn('WebView error:', nativeEvent);
    navigationError.current = { status: null, description: nativeEvent.description };
    setHasError(true);
    setErrorInfo({
      type: 'error',
      code: nativeEvent.code,
      description: nativeEvent.description,
    });
    setIsLoading(false);
    setLoadProgress(0);
  }, []);

  const onHttpError = useCallback((syntheticEvent) => {
    const { nativeEvent } = syntheticEvent;
    console.warn('HTTP error:', nativeEvent);

    if (nativeEvent.statusCode < 400) return;

    const errorUrl = nativeEvent.url || '';
    const mainUrl = currentUrlRef.current || currentUrl;
    // Sub-resource 503/403 must not poison a working main document.
    if (!isMainDocumentHttpFailure(errorUrl, mainUrl)) {
      return;
    }

    // HTTP 403 often means bot detection - provide better context
    const is403 = nativeEvent.statusCode === 403;
    const description = is403
      ? 'Ce site bloque les accès automatisés. Vous pouvez continuer manuellement.'
      : nativeEvent.description || `Erreur HTTP ${nativeEvent.statusCode}`;

    navigationError.current = {
      status: nativeEvent.statusCode,
      description: nativeEvent.description || '',
      url: errorUrl,
      botBlocked: is403,
    };
    setHasError(true);
    setErrorInfo({
      type: 'http',
      code: nativeEvent.statusCode,
      description,
      botBlocked: is403,
    });
  }, [currentUrl]);

  const onShouldStartLoadWithRequest = useCallback((request) => {
    return true;
  }, []);

  /**
   * Route the injected profiling script's messages to the user-state agent.
   *
   * The WebView consumes its own touches natively, so the app-wide root touch
   * capture never sees them — this handler is the only path by which anything the
   * user does inside a page becomes visible.
   */
  const onMessage = useCallback((event) => {
    const raw = event.nativeEvent.data;
    // Pages and injected scripts sometimes post plain strings (e.g. "dom…");
    // only JSON objects/arrays are for our bridge.
    if (typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return;

    try {
      const payload = JSON.parse(trimmed);

      // Pull-to-refresh, checked FIRST and deliberately so. This is a direct
      // physical request from the user's finger; it outranks whatever the agent
      // is in the middle of, in the same way a person reaching for the wheel
      // outranks the cruise control.
      if (payload.channel === PULL_REFRESH_CHANNEL) {
        handleReload();
        return;
      }

      // The agent loop owns its own snapshot/action channels when a session is
      // live. Hand those off before the one-shot explain-page waiter sees them.
      if (agentRef.current?.handleMessage(payload)) return;

      if (
        payload.channel === DEBUG_EVENT_CHANNEL ||
        payload.channel === DEBUG_TARGET_CHANNEL ||
        payload.channel === SORT_DOM_DEBUG_CHANNEL ||
        payload.channel === APPLY_BUTTON_DEBUG_CHANNEL
      ) {
        console.log(`[${payload.channel}]`, payload.data);
        return;
      }

      // A snapshot is only ever produced in response to a request this screen
      // made, so it is routed to whoever is waiting rather than broadcast.
      if (payload.channel === SNAPSHOT_CHANNEL) {
        const resolve = pendingSnapshot.current;
        pendingSnapshot.current = null;
        resolve?.(payload.data);
        return;
      }

      if (payload.channel === CLUTTER_MAP_CHANNEL) {
        const resolve = pendingClutterMap.current;
        pendingClutterMap.current = null;
        resolve?.(Array.isArray(payload.blocks) ? payload.blocks : []);
        return;
      }

      if (payload.channel === FEATURE_MAP_CHANNEL) {
        const resolve = pendingFeatureMap.current;
        pendingFeatureMap.current = null;
        resolve?.(Array.isArray(payload.blocks) ? payload.blocks : []);
        return;
      }

      if (payload.channel === READER_EXTRACT_CHANNEL) {
        const resolve = pendingReader.current;
        pendingReader.current = null;
        resolve?.(payload);
        return;
      }

      if (payload.channel === ADAPTATION_CHANNEL) {
        if (payload.error) {
          adaptWarn('page_error', payload.error);
        } else if (payload.spaRehide) {
          adaptLog('spa_rehide', { hit: payload.hit });
        } else if (payload.cleared) {
          adaptLog('undo_restored', { restored: payload.restored });
        } else if (payload.speakBlock) {
          // Tap-to-hear on an adapted page. Same toggle rule as the
          // scanner: tapping the passage being read stops it.
          speakPageBlock(payload.speakBlock);
        } else if (payload.autoUndo) {
          // The safety net fired: an adaptation took more than 40% of the
          // reading column with it, and the model's hides were rolled back
          // one at a time until the article came back. Named selectors, not
          // a count, because the next fix is to stop proposing that one.
          const origin = (() => {
            try {
              return originOf(currentUrlRef.current || '');
            } catch {
              return '';
            }
          })();
          adaptWarn('adapt_auto_undo', {
            undone: payload.undone,
            keptRatio: payload.keptRatio,
            origin,
            url: String(currentUrlRef.current || '').slice(0, 120),
          });
          if (
            payload.suggestReader ||
            (payload.keptRatio != null && payload.keptRatio < 0.6)
          ) {
            setSuggestReader(true);
            adaptLog('suggest_reader', {
              reason: 'auto_undo',
              keptRatio: payload.keptRatio,
              origin,
            });
          }
        } else {
          adaptLog('page_ack', {
            applied: payload.applied,
            hidden: payload.hidden,
            readingMode: payload.readingMode,
            cssom: payload.cssom,
            styleTag: payload.styleTag,
            contrast: payload.contrast,
            reduceMotion: payload.reduceMotion,
            increasedSpacing: payload.increasedSpacing,
            // Phase 4 measures this: the counters say the script ran,
            // keptRatio says the article survived it.
            keptRatio: payload.keptRatio,
            autoUndone: payload.autoUndone?.length || 0,
            overlapPairs: payload.overlapPairs,
            suggestReader: payload.suggestReader,
            origin: (() => {
              try {
                return originOf(currentUrlRef.current || '');
              } catch {
                return '';
              }
            })(),
          });
          if (typeof payload.overlapPairs === 'number') {
            // Mid-pipeline acks (instant_reading → model_merged) used to bump
            // overlapPairs and trigger reinjectAdaptation → clearAdaptationJs,
            // which undid thousands of CSSOM writes between injects.
            if (isAdaptingRef.current) {
              pendingOverlapPairsRef.current = payload.overlapPairs;
            } else {
              setAdaptOverlapPairs(payload.overlapPairs);
            }
          }
          if (payload.suggestReader) {
            setSuggestReader(true);
            adaptLog('suggest_reader', {
              reason: 'overlap_or_kept',
              keptRatio: payload.keptRatio,
              overlapPairs: payload.overlapPairs,
            });
          }
        }
        return;
      }

      if (payload.channel === ACTION_RESULT_CHANNEL) return;

      getSharedNaviUserStateAgent().handleWebViewMessage(payload);
    } catch (e) {
      console.debug('BrowserScreen message parse error:', e.message);
    }
  }, []);

  // ── Page analysis, on request only ─────────

  /**
   * Ask the page for a snapshot and wait for it to come back.
   *
   * Times out rather than hanging: a page whose JavaScript is broken, or which
   * navigated between the request and the reply, will simply never answer, and a
   * promise nobody resolves would leave the button spinning forever.
   */
  const captureSnapshot = useCallback((mode) => {
    return new Promise((resolve) => {
      const requestId = String(Date.now());
      pendingSnapshot.current = resolve;
      webViewRef.current?.injectJavaScript(requestSnapshotJs(requestId, mode));
      setTimeout(() => {
        if (pendingSnapshot.current === resolve) {
          pendingSnapshot.current = null;
          resolve(null);
        }
      }, SNAPSHOT_TIMEOUT_MS);
    });
  }, []);

  /** Live layout map for deterministic + model adaptation. */
  const captureClutterMap = useCallback(() => {
    return new Promise((resolve) => {
      pendingClutterMap.current = resolve;
      webViewRef.current?.injectJavaScript(CLUTTER_MAP_SCRIPT);
      setTimeout(() => {
        if (pendingClutterMap.current === resolve) {
          pendingClutterMap.current = null;
          resolve([]);
        }
      }, SNAPSHOT_TIMEOUT_MS);
    });
  }, []);

  /** Carousel, footer, address, reading-root candidates for siteRules. */
  const captureFeatureMap = useCallback(() => {
    return new Promise((resolve) => {
      pendingFeatureMap.current = resolve;
      webViewRef.current?.injectJavaScript(FEATURE_MAP_SCRIPT);
      setTimeout(() => {
        if (pendingFeatureMap.current === resolve) {
          pendingFeatureMap.current = null;
          resolve([]);
        }
      }, SNAPSHOT_TIMEOUT_MS);
    });
  }, []);

  /**
   * READER MODE — lift the article out of the page.
   *
   * Offered, never automatic. The extraction is blunt (`innerText` of the
   * reading root), so on a paywalled or client-rendered page it finds little;
   * `ok: false` then says so instead of opening an empty screen, which reads as
   * a crash to the person this feature is for.
   *
   * The page underneath is untouched — no inject, nothing to undo. Closing the
   * Reader returns to exactly what the site served.
   */
  const openReader = useCallback(async () => {
    if (readerBusy || agentBusy) return;
    setReaderBusy(true);
    try {
      const runExtract = () =>
        new Promise((resolve) => {
          pendingReader.current = resolve;
          webViewRef.current?.injectJavaScript(READER_EXTRACT_SCRIPT);
          setTimeout(() => {
            if (pendingReader.current === resolve) {
              pendingReader.current = null;
              resolve(null);
            }
          }, SNAPSHOT_TIMEOUT_MS);
        });

      let extract = await runExtract();

      // SPA hydration: first pass often finds an empty shell. One short retry
      // is enough; looping would feel like a hang.
      if (!extract?.ok) {
        await new Promise((r) => setTimeout(r, 700));
        extract = await runExtract();
        adaptLog('reader_extract_retry', {
          ok: !!extract?.ok,
          blocks: extract?.blocks?.length || 0,
          chars: extract?.chars || 0,
        });
      }

      adaptLog('reader_extract', {
        ok: !!extract?.ok,
        blocks: extract?.blocks?.length || 0,
        chars: extract?.chars || 0,
        error: extract?.error || null,
      });

      if (!extract?.ok) {
        setPageSummary({
          error:
            'Navi ne trouve pas d’article à lire sur cette page. Essayez « Adapter » à la place.',
        });
        return;
      }
      readerDocRef.current = extract;
      setReaderDoc(extract);
    } finally {
      setReaderBusy(false);
    }
  }, [agentBusy, readerBusy]);

  const closeReader = useCallback(() => {
    readRunRef.current += 1;
    naviVoice.stop?.();
    setSpeakingBlock(-1);
    setReaderDoc(null);
  }, []);

  /**
   * Read the article from one block to the end.
   *
   * WHY CHAINED AND NOT ONE LONG UTTERANCE. Joining everything into a single
   * `speak` would work, and would give the reader no way to see where the voice
   * is: no highlight moving down the page, and a stop that loses the position
   * entirely. Block by block, the view follows along and stopping leaves the
   * reader exactly where they were.
   */
  const readFrom = useCallback(async (startIndex) => {
    const blocks = readerDocRef.current?.blocks || [];
    readRunRef.current += 1;
    const run = readRunRef.current;
    await naviVoice.stop?.();

    for (let i = startIndex; i < blocks.length; i += 1) {
      if (readRunRef.current !== run) return;
      const text = String(blocks[i]?.text || '').trim();
      if (!text) continue;
      setSpeakingBlock(i);
      await naviVoice.speak(text);
    }
    if (readRunRef.current === run) setSpeakingBlock(-1);
  }, []);

  const stopReading = useCallback(() => {
    readRunRef.current += 1;
    naviVoice.stop?.();
    setSpeakingBlock(-1);
  }, []);

  /**
   * A paragraph tapped inside the WebView, spoken.
   *
   * A ref rather than state for the current text: this is called from the
   * message handler, which is not re-created on every render, so a state value
   * captured there would be the one from mount and the toggle would never fire.
   */
  const speakPageBlock = useCallback(async (text) => {
    const spoken = String(text || '').trim();
    if (!spoken) return;
    await naviVoice.stop?.();
    if (spokenBlockRef.current === spoken) {
      spokenBlockRef.current = null;
      return;
    }
    spokenBlockRef.current = spoken;
    try {
      await naviVoice.speak(spoken);
    } finally {
      if (spokenBlockRef.current === spoken) spokenBlockRef.current = null;
    }
  }, []);

  /** One paragraph, spoken. Tapping another stops the first. */
  const speakReaderBlock = useCallback(async (text, index) => {
    const spoken = String(text || '').trim();
    if (!spoken) return;
    // Cancels a chained read as well as a single block: one stop control, and
    // tapping a paragraph while the article is being read means "that one".
    readRunRef.current += 1;
    const run = readRunRef.current;
    await naviVoice.stop?.();
    if (speakingBlock === index) {
      setSpeakingBlock(-1);
      return;
    }
    setSpeakingBlock(index);
    try {
      await naviVoice.speak(spoken);
    } finally {
      if (readRunRef.current === run) setSpeakingBlock(-1);
    }
  }, [speakingBlock]);

  /**
   * Rewrite this page around the user — on demand, and undoable.
   *
   * NEVER AUTOMATIC, and the button is the whole reason: a page that
   * rearranges itself unbidden is disorienting for exactly the person this
   * feature is for, and surprise has no undo.
   *
   * REFUSED DURING AN AGENT RUN. `DOM_CLEANER_SCRIPT` and this adaptation both
   * hide "non-essential" things — including the cookie wall the browser agent
   * has to be able to click. The two cannot be on the page at once, which is
   * documented at `naviInjectedScripts.js:8-13` and enforced here.
   */
  const readingPresentation = useCallback((fontFamilyOverride) => {
    const caps = getSharedNaviUserStateAgent()?.getLastCapabilities?.() || [];
    const font =
      fontFamilyOverride && fontFamilyOverride !== 'system'
        ? fontFamilyOverride
        : adaptFontFamily;
    const base = presentationFor({
      ...tokens,
      capabilities: caps,
      fontFamily: font,
      textSize: tokens.textSize,
    });
    const floor = readingFloorFromProfile({
      textSize: tokens.textSize,
      fontScale: tokens.fontScale,
      adaptationFontScale: tokens.adaptationFontScale,
    });
    const scale = Math.min(
      2,
      Math.max(floor, base.fontScale || 1, 1) + adaptFontScaleOffset * 0.1
    );
    return capDenseSitePresentation(
      {
        ...base,
        fontFamily: font !== 'system' ? font : base.fontFamily,
        fontScale: scale,
      },
      {
        // Prefer mid-pipeline ack over stale state so model_merged gets dense
        // caps without a post-adapt reinject (which cleared + auto-undid).
        overlapPairs:
          typeof pendingOverlapPairsRef.current === 'number'
            ? pendingOverlapPairsRef.current
            : adaptOverlapPairs,
        textSize: tokens.textSize,
        fontScale: tokens.fontScale,
      }
    );
  }, [tokens, adaptFontFamily, adaptFontScaleOffset, adaptOverlapPairs]);

  // Keep WebView font in sync with profile (Compte Police / mini-games / lab).
  useEffect(() => {
    if (tokens.fontFamily && tokens.fontFamily !== 'system') {
      setAdaptFontFamily(tokens.fontFamily);
    }
  }, [tokens.fontFamily, capabilitiesTick]);

  const reinjectAdaptation = useCallback(() => {
    // Mid-pipeline (instant_reading → model_merged): clear+reinject fights the
    // injects and logs as undo_restored storms. User A+/A−/Police only.
    if (isAdaptingRef.current) return;
    const payload = lastAdaptPayloadRef.current;
    if (!payload || !adaptationOnRef.current || !webViewRef.current) return;
    const presentation = {
      ...readingPresentation(adaptFontFamily),
      speak: false,
      speakOnFocus: false,
      reduceMotion: true,
    };
    const script = buildAdaptationScript(payload.adaptation, payload.adaptTokens, presentation);
    lastAdaptationScriptRef.current = script;
    webViewRef.current.injectJavaScript(clearAdaptationJs());
    // After the clear, which removes the font node too. Idempotent and keyed on
    // the family, so the A+ / A− path pays for the payload only when the font
    // itself changed.
    webViewRef.current.injectJavaScript(fontFaceJs(presentation.fontFamily));
    webViewRef.current.injectJavaScript(script);
    webViewRef.current.injectJavaScript(NAVI_AGENT_SCRIPT);
    adaptLog('reinject_controls', {
      fontScale: presentation.fontScale,
      fontFamily: presentation.fontFamily,
      overlapPairs: adaptOverlapPairs,
    });
  }, [readingPresentation, adaptFontFamily, adaptOverlapPairs]);

  // Overlap from page_ack must NOT reinject — that re-cleared after model_merged
  // and re-triggered adapt_auto_undo in a loop. Dense-site caps use the overlap
  // already stored when building the next user-driven reinject / Adapter pass.
  useEffect(() => {
    if (!adaptationOn) return;
    if (isAdaptingRef.current) return;
    reinjectAdaptation();
  }, [adaptFontScaleOffset, adaptFontFamily, adaptationOn, reinjectAdaptation]);

  const speakAdaptText = useCallback((text) => {
    const spoken = String(text || '').trim();
    if (!spoken) return;
    try {
      naviVoice.speak(spoken.slice(0, 1600));
    } catch {
      /* TTS optional */
    }
  }, []);

  const presentOutline = useCallback(
    (outline) => {
      const formatted = String(outline || '').trim();
      if (!formatted) return false;
      presentPageOutlineInChat(formatted);
      return true;
    },
    []
  );

  const cacheAdaptOutline = useCallback((headings, pageTitle, clutterMap) => {
    let outline = formatOutline(headings, pageTitle);
    if (!outline || outline === `Cette page : ${String(pageTitle || '').trim()}`) {
      const fallback = outlineFromClutter(clutterMap, pageTitle);
      if (fallback) outline = fallback;
    }
    if (!outline) {
      outline = 'Page adaptée pour une lecture plus confortable.';
    }
    adaptReadTextRef.current = outline;
    setAdaptReadText(outline);
    return outline;
  }, []);

  const promptVoiceReadIfNeeded = useCallback(
    async (outline) => {
      if (!isVoiceConversation()) return;
      try {
        const heard = await naviVoice.speakThenListen({
          say: 'Voulez-vous que je le lise à voix haute ?',
          retries: 1,
          quietEmptyRetries: 0,
        });
        if (!heard.ok) return;
        if (/^(oui|ok|yes|vas[- ]?y|lise|lis)/i.test(String(heard.text || '').trim())) {
          speakAdaptText(outline);
        }
      } catch {
        /* voice optional */
      }
    },
    [speakAdaptText]
  );

  /**
   * "Explain this page."
   *
   * Explicitly user-initiated. `analyzePage` redacts before anything leaves the
   * device and refuses to send at all if the redaction did not hold, so the
   * failure path here is a plain message rather than a partial send.
   */
  const handleExplainPage = useCallback(async () => {
    if (isAnalyzing) return;
    const cached = String(adaptReadTextRef.current || adaptReadText).trim();
    if (cached) {
      presentOutline(cached);
      return;
    }
    setIsAnalyzing(true);
    try {
      const snapshot = await captureSnapshot('analysis');
      if (!snapshot || snapshot.error || !snapshot.html) {
        appendMessage({
          role: 'navi',
          text:
            'Navi n’a pas pu se brancher sur cette page pour l’expliquer. Vous pouvez continuer à la main.',
        });
        return;
      }

      const result = await analyzePage(snapshot);
      if (result.ok) {
        const summary = clampLines(result.analysis?.page_summary || '', 7);
        if (summary) {
          adaptReadTextRef.current = summary;
          setAdaptReadText(summary);
          presentOutline(summary);
        }
      } else if (result.reason === 'redaction_incomplete') {
        appendMessage({
          role: 'navi',
          text: 'Cette page contient des informations sensibles. Navi ne l’envoie pas.',
        });
      } else {
        appendMessage({
          role: 'navi',
          text: 'L’explication n’est pas disponible pour le moment.',
        });
      }
    } finally {
      setIsAnalyzing(false);
    }
  }, [adaptReadText, captureSnapshot, isAnalyzing, presentOutline]);

  const handleAdaptPage = useCallback(async (source = 'tap') => {
    adaptLog(typeof source === 'string' ? source : 'tap', {
      adaptationOn,
      isAdapting,
      agentBusy,
      url: currentUrlRef.current,
      hasWebView: !!webViewRef.current,
    });

    if (isAdapting) {
      adaptWarn('ignored', 'already adapting');
      return;
    }
    if (agentBusy) {
      adaptWarn('ignored', 'agent session active — Adapter disabled');
      return;
    }


    // Already adapted → this press means undo.
    if (adaptationOn) {
      adaptLog('undo_start');
      naviVoice.stop?.();
      lastAdaptationScriptRef.current = null;
      webViewRef.current?.injectJavaScript(clearAdaptationJs());
      setAdaptationOn(false);
      setSuggestReader(false);
      setAdaptReadText('');
      adaptSummaryRef.current = '';
      setContentFontFamily(null);
      rememberAdaptationChoice(currentUrlRef.current, 'off');
      adaptLog('undo_done');
      return;
    }

    setIsAdapting(true);
    isAdaptingRef.current = true;
    pendingOverlapPairsRef.current = null;
    setPageSummary(null);
    let profileFont = adaptFontFamily;
    if (profileFont === 'system') {
      const caps = getSharedNaviUserStateAgent()?.getLastCapabilities?.() || [];
      const derived = presentationFor({
        ...tokens,
        capabilities: caps,
        fontFamily: 'system',
      }).fontFamily;
      if (derived && derived !== 'system') {
        profileFont = derived;
        setAdaptFontFamily(derived);
        setContentFontFamily(derived);
      }
    }
    // Adapter = grand texte + couleurs + sans animation — pas de lecture auto.
    const presentation = {
      ...readingPresentation(profileFont),
      speak: false,
      speakOnFocus: false,
      reduceMotion: true,
    };
    // Full Compte / DB profile tokens — floor, muted ink, and font all read these.
    const adaptTokens = {
      ...tokens,
      reduceMotion: true,
      textSize: tokens.textSize || 'normal',
      adaptationFontScale: tokens.adaptationFontScale,
      fontScale: tokens.fontScale,
      fontFamily: tokens.fontFamily,
      highContrast: !!tokens.highContrast,
    };
    // Mirror buildAdaptationScript: Adapter reading floor / large text → Atkinson
    // even when Compte Police says system (button label may still say Système).
    let injectFontFamily = presentation.fontFamily || 'system';
    if (
      injectFontFamily === 'system' &&
      (String(adaptTokens.textSize || '').toLowerCase() === 'large' ||
        String(adaptTokens.textSize || '').toLowerCase() === 'xlarge' ||
        Number(presentation.fontScale) >= 1.15)
    ) {
      injectFontFamily = 'atkinson';
    }
    const presentationForInject = {
      ...presentation,
      fontFamily: injectFontFamily,
    };
    adaptLog('presentation', {
      fontScale: presentation.fontScale,
      effectiveFontScale: resolveReadingSettings(adaptTokens, presentation).fontScale,
      simplify: presentation.simplify,
      speak: true,
      reduceMotion: true,
      minTouchTarget: presentation.minTouchTarget,
      tokenFontScale: tokens.fontScale,
      highContrast: !!tokens.highContrast,
      // The four profile-driven decisions, logged because the on-device gate on
      // real French sites is the only place they can actually be judged — a
      // check can prove the rule fired, not that the page reads better for it.
      fontFamily: presentation.fontFamily,
      injectFontFamily,
      focusMode: presentation.focusMode,
      linearize: presentation.linearize,
      theme: presentation.theme,
    });

    const injectAdaptation = (adaptation, label) => {
      const hides = adaptation?.elementsToHideSelectors || [];
      // Rebuild presentation each inject so pending overlapPairs from page_ack
      // feed dense-site caps on model_merged without a clear+reinject.
      const livePresentation = {
        ...readingPresentation(injectFontFamily),
        speak: false,
        speakOnFocus: false,
        reduceMotion: true,
        fontFamily: injectFontFamily,
      };
      const script = buildAdaptationScript(adaptation, adaptTokens, livePresentation);
      lastAdaptationScriptRef.current = script;
      lastAdaptPayloadRef.current = { adaptation, adaptTokens };
      if (!webViewRef.current) {
        adaptWarn('inject_fail', `${label}: no webViewRef`);
        return false;
      }
      adaptLog('inject', {
        label,
        scriptChars: script.length,
        hides: hides.length,
        hideSample: hides.slice(0, 5),
      });
      // BEFORE the adaptation, so the family the rules name already resolves —
      // otherwise the first paint uses the fallback and swaps a moment later,
      // which is exactly the flicker a reader with low reading_comfort should
      // not have to absorb. Idempotent, so the second injectAdaptation of this
      // flow costs nothing.
      webViewRef.current.injectJavaScript(fontFaceJs(injectFontFamily));
      webViewRef.current.injectJavaScript(script);
      webViewRef.current.injectJavaScript(NAVI_AGENT_SCRIPT);
      setAdaptationOn(true);
      return true;
    };

    // Apply reading mode IMMEDIATELY — do not wait on clutter map / network.
    // Waiting made Adapter feel broken when the map timed out or the tap was
    // under the dock with no feedback.
    injectAdaptation(
      { elementsToHideSelectors: [], layout: { hideNonEssential: true } },
      'instant_reading'
    );

    try {
      adaptLog('clutter_map_request');
      const [clutterMap, featureMap] = await Promise.all([
        captureClutterMap(),
        captureFeatureMap(),
      ]);
      adaptLog('clutter_map', {
        blocks: clutterMap.length,
        sample: clutterMap.slice(0, 3).map((b) => ({
          sel: b?.selector,
          area: b?.areaPct,
          pos: b?.position,
        })),
      });
      adaptLog('feature_map', {
        blocks: featureMap.length,
        sample: featureMap.slice(0, 3).map((b) => ({
          sel: b?.selector,
          role: b?.role,
        })),
      });

      if (!clutterMap.length) {
        // Empty map → reading + local only; server refuses model hides (fail closed).
        adaptLog('map_empty_local_only');
      }

      const instant = applySiteRules(
        localClutterAdaptation(clutterMap),
        currentUrlRef.current || '',
        true
      );
      injectAdaptation(instant, 'instant_local');

      adaptLog('snapshot_request');
      const snapshot = await captureSnapshot('analysis');
      if (!snapshot || snapshot.error || !snapshot.html) {
        adaptWarn('snapshot_fail', {
          error: snapshot?.error || 'no_html',
          hasSnapshot: !!snapshot,
        });
        const outlineText = cacheAdaptOutline([], '', clutterMap);
        setAdaptToast('Page adaptée (lecture seule)');
        adaptLog('adapt_done', { chars: outlineText.length, reason: 'snapshot_fail' });
        return;
      }
      adaptLog('snapshot_ok', { htmlChars: String(snapshot.html).length });
      const resolvedTitle = String(snapshot.title || '').trim();

      const caps = getSharedNaviUserStateAgent()?.getLastCapabilities?.() || [];
      adaptLog('model_request', {
        caps: caps.length,
        clutter: clutterMap.length,
        features: featureMap.length,
      });
      // Always send clutter_map (even []) so the server fail-closes invents hides.
      const result = await adaptPage(snapshot, {
        clutterMap,
        featureMap,
        tokens: adaptTokens,
        capabilities: caps,
      });

      if (!result.ok) {
        adaptWarn('model_fail', {
          reason: result.reason,
          status: result.status,
          localOnly: !!result.localOnly,
        });
        const outlineText = cacheAdaptOutline([], resolvedTitle, clutterMap);
        setAdaptToast('Page adaptée (lecture seule)');
        adaptLog('adapt_done', { chars: outlineText.length, reason: 'model_fail' });
        return;
      }

      setAdaptReadingLevel(result.adaptation?.readingLevel || null);
      adaptLog('model_ok', {
        fromCache: !!result.fromCache,
        localOnly: !!result.localOnly,
        hides: result.adaptation?.elementsToHideSelectors?.length || 0,
        siteRules: result.adaptation?.siteRules
          ? Object.keys(result.adaptation.siteRules)
          : [],
        outlineItems: result.adaptation?.pageOutline?.length || 0,
        summaryChars: String(result.adaptation?.simplifiedSummary || '').length,
        readingLevel: result.adaptation?.readingLevel,
      });

      injectAdaptation(result.adaptation, 'model_merged');
      rememberAdaptationChoice(currentUrlRef.current, 'on');

      adaptSummaryRef.current = clampLines(
        String(result.adaptation.simplifiedSummary || '').trim(),
        7
      );
      const outlineText = cacheAdaptOutline(
        result.adaptation?.pageOutline,
        resolvedTitle,
        clutterMap
      );
      setAdaptToast('Page adaptée');
      setTimeout(() => setAdaptToast(null), 2800);
      adaptLog('adapt_done', { chars: outlineText.length, cached: true });
    } catch (err) {
      adaptWarn('exception', err?.message || String(err));
      setAdaptationOn(true);
    } finally {
      const pendingOverlap = pendingOverlapPairsRef.current;
      pendingOverlapPairsRef.current = null;
      isAdaptingRef.current = false;
      setIsAdapting(false);
      if (typeof pendingOverlap === 'number') {
        setAdaptOverlapPairs(pendingOverlap);
      }
      adaptLog('done', { adaptationOn: true, overlapPairs: pendingOverlap });
    }
  }, [
    adaptationOn,
    agentBusy,
    cacheAdaptOutline,
    captureClutterMap,
    captureFeatureMap,
    captureSnapshot,
    isAdapting,
    readingPresentation,
    tokens,
  ]);

  /**
   * Re-show the heading outline on demand — no auto TTS (user opts in via chips).
   */
  const explainAdaptedPage = useCallback(async () => {
    const existing = String(adaptReadTextRef.current || adaptReadText).trim();
    if (adaptationOnRef.current && existing) {
      presentOutline(existing);
      await promptVoiceReadIfNeeded(existing);
      return { ok: true, skipChatReply: true };
    }
    if (agentBusy) {
      return {
        ok: false,
        message:
          'Navi est encore en train d’agir sur la page. Attendez la fin, adaptez, puis redemandez.',
      };
    }
    await handleAdaptPage('voice_explain');
    const after = String(adaptReadTextRef.current || '').trim();
    if (after) {
      presentOutline(after);
      await promptVoiceReadIfNeeded(after);
    }
    return {
      ok: true,
      skipChatReply: true,
      message: after || 'Page adaptée. Dites « explique-moi » pour voir le sommaire.',
    };
  }, [adaptReadText, agentBusy, handleAdaptPage, presentOutline, promptVoiceReadIfNeeded]);

  // An adaptation belongs to the page it was built for. Navigating away drops
  // it — the style node went with the old document anyway, and leaving the flag
  // set would offer "Rétablir" on a page that was never adapted.
  //
  // The remembered choice becomes a HINT, not an action. Adaptation stays on
  // demand, so arriving on a site you usually adapt must not adapt it; but the
  // button can say "you normally do this here" and save you looking for it.
  // A site you restored once shows nothing, which is the whole point of having
  // remembered.
  useEffect(() => {
    setAdaptationOn(false);
    setSuggestReader(false);
    setAdaptReadText('');
    setAdaptOverlapPairs(0);
    setAdaptFontScaleOffset(0);
    lastAdaptationScriptRef.current = null;
    lastAdaptPayloadRef.current = null;
    naviVoice.stop?.();
    let cancelled = false;
    adaptationPreferenceFor(currentUrl).then((choice) => {
      if (!cancelled) setAdaptationSuggested(choice === 'on');
    });
    return () => {
      cancelled = true;
    };
  }, [currentUrl]);

  useEffect(() => {
    adaptLog('safe_area', {
      bottomInset: insets.bottom,
      tabBarClearance,
      minTouchTarget,
    });
  }, [insets.bottom, tabBarClearance, minTouchTarget]);

  useEffect(() => {
  }, [agentBusy, adaptationOn]);

  // WHY THIS IS LOGGED. "the Adapter button cannot be clicked" and "the Adapter
  // button is covered by something" produce the identical trace — nothing. The
  // handler logs on entry, so a press that lands is visible and a press that
  // does not is silent either way. This line says which state the button was in
  // at the time, so the next report distinguishes a disabled button from an
  // unreachable one without another round trip.
  useEffect(() => {
    adaptLog('availability', {
      enabled: !isAdapting && !agentBusy,
      agentBusy,
      agentStatus: agentState?.status ?? null,
      isAdapting,
    });
  }, [agentBusy, agentState?.status, isAdapting]);

  // ── Agent 8 session, started from a chat handoff ─


  const startAgentForTask = useCallback(async (agent5Output) => {
    if (!agent5Output) return;
    // One session at a time. A second handoff while one is running would mean
    // two loops injecting into the same WebView. `canContinue` covers the case
    // the status alone misses: an agent parked on a question is still live.
    const live = agentRef.current;
    if (live && (['running', 'paused'].includes(live.status) || live.isAwaitingUser)) {
      return;
    }

    // Drop contradictory "I can't navigate" bubbles before the WebView acts.
    rewriteStaleNavDenial(agent5Output);
    // Hide re-admit CTAs so the dock does not offer "Ouvrir…" mid-run.
    markWebTasksStarted(agent5Output);

    const agent = new NaviBrowserAgent({
      inject: (js) => webViewRef.current?.injectJavaScript(js),
      navigate: (url) => {
        openUrl(url);
        setInputValue('');
        setShowSuggestions(false);
        setHasError(false);
        setErrorInfo(null);
        setPageSummary(null);
        // An agent-driven navigation is a fresh page. `onLoadStart` also clears
        // this, but it fires asynchronously and the agent starts asking for a
        // snapshot before it does.
        navigationError.current = null;
      },
      onStateChange: setAgentState,
      // The agent's question goes into the conversation, on the surface the
      // user is actually looking at. It used to be set as a status string on a
      // floating sheet whose only button was "continuer moi-même" — a question
      // with no way to answer it.
      onAskUser: (question) => {
        appendMessage({ role: 'navi', text: question });
        // Hands-free: speak then wait for an answer when the user is in a
        // voice session (Hey Navi / mic). Typed sessions stay silent.
        if (!isVoiceConversation()) return;
        (async () => {
          try {
            const heard = await naviVoice.speakThenListen({
              say: question,
              retries: 2,
              quietEmptyRetries: 1,
              emptyPrompt: 'Je vous écoute. Répondez à voix haute, ou tapez dans le champ.',
            });
            if (!heard.ok) return;
            submitUserTurn(heard.text, { interactionMode: 'voice' });
          } catch {
            // Speak/listen failures must not crash the parked agent.
          }
        })();
      },
      // A run the user restarted by talking. Nobody is awaiting it, so this is
      // the only place its outcome can reach the transcript.
      onFollowUp: (result) =>
        reportAgentOutcome(result, {
          task: agent5Output,
          pageContext: agent.getPageContext?.() || null,
          analysis: agent._analysis || null,
        }),
      getNavigationError: () => navigationError.current,
      clearNavigationError: () => {
        navigationError.current = null;
        setHasError(false);
        setErrorInfo(null);
      },
      // Agent 8's eyes. Captured from the WebView the user is looking at, so
      // the planner sees the same page in the same session — not a server-side
      // render of a logged-out copy. Downscaled hard: the planner needs layout,
      // not a poster.
      captureScreenshot: async () => {
        // The wrapping View, never `webViewRef` — see `webViewShotRef`.
        if (!webViewShotRef.current) return null;
        return captureRef(webViewShotRef, {
          format: 'jpg',
          quality: 0.5,
          width: 720,
          result: 'base64',
        });
      },
      // The ref ONLY, deliberately. `currentUrl` here would be captured when the
      // agent was created and never updated — and this is read from inside a
      // loop that runs for minutes, to answer "am I already on the target
      // site?". A stale answer there re-navigates and destroys the page the user
      // is looking at, which is the exact failure `reused_page` exists to stop.
      getCurrentUrl: () => currentUrlRef.current,
      // The injected script runs inside the page and cannot reach the theme, so
      // the one mark the agent draws on a page is handed its colour from here.
      highlightColor: colors.primary,
      // Ceiling from the query — not a fixed 12 for every task.
      stepBudget: estimateStepBudget(agent5Output),
    });
    agentRef.current = agent;

    const result = await agent.start(agent5Output);

    // THE 8 -> 5 RETURN LEG. The run is over; the conversation is where the user
    // finds out how it went. Without this the agent finished silently on a tab
    // the user may already have left.
    reportAgentOutcome(result, {
      task: agent5Output,
      pageContext: agent.getPageContext?.() || null,
      analysis: agent._analysis || null,
    });
  }, [colors.primary]);

  /**
   * Make this screen reachable by anything the user says, anywhere.
   *
   * The floating mic lives in the root layout, above the tab navigator, and the
   * chat tab is a sibling — neither can see this component tree. Registering
   * with the conversation singleton is what lets a spoken "montre-moi les
   * dentistes" reach the agent that is looking at med.tn.
   */
  useEffect(() => {
    return registerBrowserHost({
      getAgent: () => agentRef.current,
      getPageContext: () => agentRef.current?.getPageContext() || null,
      getCurrentUrl: () => currentUrlRef.current,
      // Soft HTTP banners keep the WebView mounted — the page is still "open".
      isPageOpen: () => !!currentUrl,
      isAdaptationOn: () => adaptationOnRef.current,
      adaptPage: (source) => handleAdaptPage(source || 'voice_adapt'),
      explainAdaptedPage,
      startTask: startAgentForTask,
    });
  }, [startAgentForTask, currentUrl, handleAdaptPage, explainAdaptedPage]);

  useEffect(() => {
    const consume = (pending) => {
      if (!pending?.task) return;
      startAgentForTask(pending.task);
    };

    // A task offered while this tab was unmounted is waiting in the singleton.
    consume(takePendingTask());

    return subscribePendingTask((pending) => {
      if (!pending?.task) return;
      consume(takePendingTask());
    });
  }, [startAgentForTask]);

  // ── URL display helper ─────────────────────

  const getDisplayUrl = (url) => {
    if (!url) return '';
    try {
      const u = new URL(url);
      return u.host + u.pathname.replace(/\/$/, '');
    } catch {
      return url;
    }
  };

  // Soft banner over a still-mounted WebView (403/4xx must not unmount the page).
  // MUST stay above any early return — a conditional useCallback breaks the
  // Search Home → WebView transition (Rules of Hooks) and the agent never opens.
  const handleSoftErrorAction = useCallback((actionId) => {
    switch (actionId) {
      case 'retry':
        handleReload();
        break;
      case 'back':
        setHasError(false);
        setErrorInfo(null);
        handleGoBack();
        break;
      case 'home':
        handleHome();
        break;
      case 'manual':
        setHasError(false);
        setErrorInfo(null);
        agentRef.current?.stop('Vous reprenez la main.');
        agentRef.current = null;
        setAgentState(null);
        clearWebTasksStarted();
        break;
      case 'dismiss':
        setHasError(false);
        setErrorInfo(null);
        break;
      default:
        setHasError(false);
        setErrorInfo(null);
    }
  }, []);

  // ── Search Home Screen ─────────────────────

  if (!currentUrl) {
    return (
      <KeyboardAvoidingView
        style={s.container}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <NaviScreenBackground box={windowSize} />
        <ScrollView
          style={s.homeContainer}
          contentContainerStyle={s.homeContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={s.mascotContainer}>
            <NaviOrb size={120} mode={voiceStatus} />
            {/* TWO ELEMENTS, NOT ONE STRING WITH A NEWLINE IN IT. Where the
                greeting breaks is a fact about the sentence, and it differs by
                language and by the user's text size — this app scales type up to
                1.35×, at which a single centred line runs off the edge. Two
                Texts wrap independently and stay centred at every size.

                Announced as one label so a screen reader reads a greeting
                rather than two unrelated fragments. */}
            <View
              style={s.greetingBlock}
              accessible
              accessibilityRole="header"
              accessibilityLabel={`${greetingLine1}, ${t('nav.greeting.line2')}`}
            >
              <Text style={s.welcomeTitle}>{greetingLine1}</Text>
              <Text style={s.welcomeTitle}>{t('nav.greeting.line2')}</Text>
            </View>
          </View>

          {/* Search bar */}
          <View style={s.searchBarContainer}>
            <GlassCard depth="base" radius={22} contentStyle={s.searchBar}>
              <Ionicons name="search-outline" size={20} color={colors.textMuted} style={s.searchIcon} />
              <TextInput
                style={s.searchInput}
                value={inputValue}
                onChangeText={setInputValue}
                onSubmitEditing={() => handleSearch(inputValue)}
                placeholder={t('nav.search.placeholder')}
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                onFocus={() => setShowSuggestions(true)}
              />
              {inputValue.length > 0 && (
                <TouchableOpacity
                  onPress={() => setInputValue('')}
                  style={s.clearBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Effacer la recherche"
                >
                  <Ionicons name="close-circle" size={20} color={colors.textMuted} />
                </TouchableOpacity>
              )}
            </GlassCard>

            {/* Search suggestions */}
            {showSuggestions && filteredSuggestions.length > 0 && (
              <GlassCard depth="strong" radius={22} style={s.suggestionsContainer}>
                {filteredSuggestions.slice(0, 5).map((suggestion, index) => (
                  <TouchableOpacity
                    key={index}
                    style={[
                      s.suggestionItem,
                      index < Math.min(5, filteredSuggestions.length) - 1 && s.suggestionDivider,
                    ]}
                    onPress={() => handleSearch(suggestion)}
                    accessibilityRole="button"
                    accessibilityLabel={suggestion}
                  >
                    <Ionicons name="search-outline" size={16} color={colors.accent} />
                    <Text style={s.suggestionText}>{suggestion}</Text>
                    <Ionicons name="arrow-forward" size={14} color={colors.textMuted} />
                  </TouchableOpacity>
                ))}
              </GlassCard>
            )}
          </View>

          {/* THE SITES THIS PERSON ACTUALLY USES, under the search bar.
              This was a fixed "Sites populaires" grid — popular in general and
              not necessarily to anybody in particular, so for someone whose
              week is demarches.gouv.fr and ameli.fr it was eight tiles of
              nothing. Until they have been anywhere, the old list stands in:
              an empty screen would be worse than a generic one. */}
          <View style={s.popularContainer}>
            <View style={s.sitesHeader}>
              <Text style={s.sectionTitle}>
                {usedSites.length ? t('nav.sites.recent') : t('nav.sites.start')}
              </Text>
              {/* Only offered once there is something of the user's own to edit.
                  The stand-in grid shown before their first visit is not theirs
                  to rename, and a "Modifier" that edits nothing is a dead end. */}
              {usedSites.length ? (
                <TouchableOpacity
                  onPress={() => {
                    setEditingSites((on) => !on);
                    setRenaming(null);
                  }}
                  style={s.sitesEditBtn}
                  accessibilityRole="button"
                  accessibilityLabel={
                    editingSites ? 'Terminer la modification des sites' : 'Modifier vos sites'
                  }
                >
                  <Text style={s.sitesEditLabel}>
                    {editingSites ? t('nav.sites.done') : t('nav.sites.edit')}
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>

            <View style={s.popularGrid}>
              {homeTiles.map((site) => (
                <TouchableOpacity
                  key={site.key}
                  style={s.popularSite}
                  onPress={() =>
                    editingSites && site.host
                      ? setRenaming({ host: site.host, name: site.name })
                      : handlePopularSite(site.url)
                  }
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  accessibilityLabel={
                    editingSites && site.host ? `Renommer ${site.name}` : site.name
                  }
                  accessibilityHint={
                    editingSites && site.host ? 'Ouvre le champ de nom' : undefined
                  }
                >
                  {/* The tile is glass; the brand colour stays on the mark
                      itself, which is the one thing that must not be restyled —
                      a recoloured logo is a different company's logo. */}
                  <View style={s.popularIcon}>
                    <Ionicons name={site.icon} size={24} color={site.color} />
                  </View>
                  <Text style={s.popularName} numberOfLines={1}>
                    {site.name}
                  </Text>

                  {editingSites && site.host ? (
                    <TouchableOpacity
                      onPress={() => {
                        removeSite(site.host, AsyncStorage);
                        if (renaming?.host === site.host) setRenaming(null);
                      }}
                      style={s.tileRemove}
                      // The cross is small; the touch target around it is not.
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      accessibilityRole="button"
                      accessibilityLabel={`Supprimer ${site.name}`}
                    >
                      <Ionicons name="close" size={14} color={colors.textOnPrimary} />
                    </TouchableOpacity>
                  ) : null}
                </TouchableOpacity>
              ))}
            </View>

            {editingSites ? (
              <Text style={s.sitesEditHint}>{t('nav.sites.hint')}</Text>
            ) : null}
          </View>
        </ScrollView>

        {/* RENAME SHEET.
            An overlay rather than `Alert.prompt`, which exists on iOS only —
            on Android that call is simply absent, so the feature would have
            been invisible on the platform this app is actually being built and
            tested on. */}
        {renaming ? (
          <View style={s.renameBackdrop}>
            <TouchableOpacity
              style={StyleSheet.absoluteFill}
              onPress={() => setRenaming(null)}
              accessibilityRole="button"
              accessibilityLabel="Fermer sans renommer"
            />
            <GlassCard depth="strong" radius={26} overContent contentStyle={s.renamePad}>
              <Text style={s.renameTitle}>{t('nav.rename.title')}</Text>
              <Text style={s.renameHost} numberOfLines={1}>
                {renaming.host}
              </Text>
              <TextInput
                style={s.renameInput}
                value={renaming.name}
                onChangeText={(name) => setRenaming((r) => (r ? { ...r, name } : r))}
                placeholder={renaming.host}
                placeholderTextColor={colors.textMuted}
                autoFocus
                maxLength={40}
                returnKeyType="done"
                onSubmitEditing={() => {
                  renameSite(renaming.host, renaming.name, AsyncStorage);
                  setRenaming(null);
                }}
                accessibilityLabel="Nom du site"
                // Emptying the field restores the default name rather than
                // leaving a nameless tile — see renameSite.
                accessibilityHint={t('nav.rename.hint')}
              />
              <View style={s.renameActions}>
                <TouchableOpacity
                  style={s.renameBtn}
                  onPress={() => setRenaming(null)}
                  accessibilityRole="button"
                  accessibilityLabel="Annuler"
                >
                  <Text style={s.renameBtnText}>{t('common.cancel')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[s.renameBtn, s.renameBtnPrimary]}
                  onPress={() => {
                    renameSite(renaming.host, renaming.name, AsyncStorage);
                    setRenaming(null);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Enregistrer le nom"
                >
                  <Text style={s.renameBtnPrimaryText}>{t('nav.rename.save')}</Text>
                </TouchableOpacity>
              </View>
            </GlassCard>
          </View>
        ) : null}
      </KeyboardAvoidingView>
    );
  }

  // ── Browser view (WebView) ─────────────────

  if (readerDoc) {
    // FULL OVERLAY, NOT A NAVIGATION. The WebView stays mounted underneath with
    // its scroll position and any adaptation intact, so "revenir à la page"
    // is instant and cannot lose the reader's place.
    return (
      <View style={s.container}>
        <NaviReaderView
          document={readerDoc}
          summary={pageSummary?.summary || ''}
          readingLevel={adaptReadingLevel}
          onClose={closeReader}
          onSpeakBlock={speakReaderBlock}
          onReadFrom={readFrom}
          onStopReading={stopReading}
          speakingIndex={speakingBlock}
        />
      </View>
    );
  }

  return (
    <View style={s.container}>
      {/* Address bar. Glass over a live page rather than over the ambient
          ground, so this is one of the few surfaces that pays for a real blur —
          a flat tint over arbitrary web content turns to mud.

          ONE TOP BAR. The loading progress used to be a separate absolutely
          positioned strip above this — a whole chrome layer for three pixels of
          information, with a hand-tuned `top` per platform that drifted
          whenever the bar above it changed height. It is this bar's own bottom
          edge now, so it cannot be misaligned. */}
      <View style={s.addressBarWrap}>
        <GlassCard depth="base" radius={22} overContent contentStyle={s.miniAddressBar}>
          <TouchableOpacity
            onPress={handleHome}
            style={s.homeBtn}
            accessibilityRole="button"
            accessibilityLabel="Nouvelle recherche"
          >
            <Ionicons name="search-outline" size={19} color={colors.accent} />
          </TouchableOpacity>
          <View style={s.miniUrlDisplay}>
            <Ionicons
              name={currentUrl?.startsWith('https') ? 'lock-closed' : 'globe-outline'}
              size={13}
              color={currentUrl?.startsWith('https') ? colors.success : colors.textMuted}
            />
            <Text style={s.miniUrlText} numberOfLines={1}>
              {getDisplayUrl(currentUrl)}
            </Text>
          </View>

          {/* Adapter lives up here, not in the bottom bar: the bottom controls
              sit under the dock and the system bar, where they were not
              reliably tappable. */}
          <TouchableOpacity
            onPress={() => handleAdaptPage(adaptationOn ? 'top_restore' : 'top_tap')}
            disabled={isAdapting || agentBusy}
            style={s.topAdaptBtn}
            accessibilityRole="button"
            accessibilityLabel={adaptationOn ? 'Rétablir la page' : 'Adapter cette page'}
            accessibilityHint={
              agentBusy
                ? 'Indisponible pendant que Navi pilote la page'
                : adaptationSuggested
                  ? 'Vous adaptez habituellement ce site'
                  : 'Navi agrandit le texte, change les couleurs et facilite la lecture'
            }
            accessibilityState={{ disabled: isAdapting || agentBusy, busy: isAdapting }}
          >
            {isAdapting ? (
              <ActivityIndicator size="small" color={colors.textOnPrimary} />
            ) : (
              <Ionicons
                name={adaptationOn ? 'refresh-circle' : 'sparkles'}
                size={17}
                color={colors.textOnPrimary}
              />
            )}
            <Text style={s.topAdaptBtnLabel} numberOfLines={1}>
              {adaptationOn ? 'Rétablir' : 'Adapter'}
            </Text>
          </TouchableOpacity>

          {suggestReader && adaptationOn && !readerDoc ? (
            <TouchableOpacity
              onPress={() => {
                setSuggestReader(false);
                openReader();
              }}
              disabled={readerBusy || agentBusy}
              style={s.suggestReaderBtn}
              accessibilityRole="button"
              accessibilityLabel="Ouvrir le mode Lecture"
            >
              <Ionicons name="book-outline" size={15} color={colors.accent} />
              <Text style={s.suggestReaderLabel} numberOfLines={1}>
                Lecture
              </Text>
            </TouchableOpacity>
          ) : null}

          {/* READER — the other answer to "I cannot read this".
              Adapter fights the site's own CSS in place; Reader takes the text
              out. Neither is right for every page, so both are one tap away and
              the user picks. */}
          <TouchableOpacity
            onPress={openReader}
            disabled={readerBusy || agentBusy}
            style={s.topReadBtn}
            accessibilityRole="button"
            accessibilityLabel="Lire l’article en mode lecture"
            accessibilityHint="Affiche le texte seul, sans la mise en page du site"
            accessibilityState={{ disabled: readerBusy || agentBusy, busy: readerBusy }}
          >
            {readerBusy ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Ionicons
                name="book-outline"
                size={17}
                color={agentBusy ? colors.textMuted : colors.accent}
              />
            )}
          </TouchableOpacity>

          {adaptationOn && adaptReadText ? (
            <TouchableOpacity
              onPress={() => speakAdaptText(adaptReadText)}
              style={s.topReadBtn}
              accessibilityRole="button"
              accessibilityLabel="Lire la page à voix haute"
            >
              <Ionicons name="volume-high" size={17} color={colors.accent} />
            </TouchableOpacity>
          ) : null}

          {isLoading && !isAdapting ? (
            <ActivityIndicator size="small" color={colors.accent} />
          ) : null}

          {/* The former progress bar, as this bar's own bottom edge. */}
          {loadProgress > 0 && loadProgress < 1 ? (
            <View style={s.progressHairline}>
              <View style={[s.progressFill, { width: `${loadProgress * 100}%` }]} />
            </View>
          ) : null}
        </GlassCard>

        {/* THE READING CONTROLS GET THEIR OWN ROW.
            Sharing the address bar, they ran off the right edge: "Système" was
            cut in half on a 412dp phone, and it is the control that tells the
            reader which font they are on. A row of its own also lets the labels
            stay words rather than shrink to icons — which would be a strange
            trade on the one surface built for people who find small things hard
            to read. */}
        {adaptationOn ? (
          <View style={s.adaptControls} accessibilityRole="toolbar">
            <TouchableOpacity
              onPress={() => setAdaptFontScaleOffset((v) => Math.max(-3, v - 1))}
              style={s.adaptControlBtn}
              accessibilityRole="button"
              accessibilityLabel="Réduire le texte"
            >
              <Text style={s.adaptControlText}>A−</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setAdaptFontScaleOffset((v) => Math.min(10, v + 1))}
              style={s.adaptControlBtn}
              accessibilityRole="button"
              accessibilityLabel="Agrandir le texte"
            >
              <Text style={s.adaptControlText}>A+</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                const order = ['system', 'dyslexia', 'atkinson'];
                const idx = order.indexOf(adaptFontFamily);
                const next = order[(idx + 1) % order.length];
                setAdaptFontFamily(next);
                setContentFontFamily(next);
              }}
              style={s.adaptControlBtnWide}
              accessibilityRole="button"
              accessibilityLabel={`Police : ${FONT_LABELS[adaptFontFamily] || 'Système'}. Changer.`}
            >
              <Ionicons name="text" size={14} color={colors.textPrimary} />
              <Text style={s.adaptControlText} numberOfLines={1}>
                {FONT_LABELS[adaptFontFamily] || 'Police'}
              </Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>

      {adaptToast ? (
        <View
          style={[s.adaptToast, adaptationOn ? s.adaptToastBelowControls : null]}
          pointerEvents="none"
        >
          <Text style={s.adaptToastText} numberOfLines={1}>
            {adaptToast}
          </Text>
        </View>
      ) : null}

      {hasError && errorInfo ? (
        <NaviErrorRecovery
          variant="banner"
          errorInfo={errorInfo}
          onAction={handleSoftErrorAction}
          canGoBack={canGoBack}
        />
      ) : null}

      {/* THE "ADAPTER CETTE PAGE POUR MIEUX LIRE ?" BAR WAS HERE, with its
          Oui / Non / Plus tard buttons. Adaptation is now entirely on demand:
          the Adapter button in the address bar is the only way in, and it still
          says "Vous adaptez habituellement ce site" when you have adapted this
          one before — the useful half of what the prompt was doing, without
          asking a question on every page load. */}

      {/* WebView — kept mounted on HTTP errors so cookies / challenge UI survive.
          Wrapped in a plain View because that is what `captureRef` can
          photograph; the WebView's own ref is an imperative handle. */}
      <View ref={webViewShotRef} collapsable={false} style={s.webview}>
      <WebView
        ref={webViewRef}
        source={{ uri: sourceUrl || currentUrl }}
        style={s.webview}
        javaScriptEnabled
        domStorageEnabled
        mediaPlaybackRequiresUserAction={false}
        allowsInlineMediaPlayback
        sharedCookiesEnabled={Platform.OS === 'ios'}
        thirdPartyCookiesEnabled={Platform.OS === 'android'}
        // Persistent cookie/storage jar (mobile equivalent of stealth.py bot_profile).
        cacheEnabled
        onLoadStart={onLoadStart}
        onLoadProgress={onLoadProgress}
        onLoad={onLoad}
        onLoadEnd={onLoadEnd}
        onNavigationStateChange={onNavigationStateChange}
        onError={onError}
        onHttpError={onHttpError}
        onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
        onMessage={onMessage}
        // The agent script must be injected before content loads so window.__navi
        // is available immediately, preventing timeouts on slow pages.
        injectedJavaScriptBeforeContentLoaded={NAVI_AGENT_SCRIPT}
        injectedJavaScript={`${BROWSER_INJECTED_SCRIPT}
${pullToRefreshScript}`}
        startInLoadingState
        allowsBackForwardNavigationGestures={Platform.OS === 'ios'}
        // Pinch-zoom. iOS (WKWebView) takes its cue from the page viewport, which
        // ZOOM_ENABLER_SCRIPT rewrites; Android needs these switched on natively
        // as well, or the gesture is swallowed before the page ever sees it.
        // Zoom controls are enabled but the legacy +/- overlay stays hidden.
        setBuiltInZoomControls
        setDisplayZoomControls={false}
        scalesPageToFit
        // Platform-default WebView UA — no NaviAssistant token (fingerprints as a bot).
      />
      {isAdapting ? (
        <View style={s.adaptBusyOverlay} pointerEvents="none">
          <ActivityIndicator size="small" color={colors.textOnPrimary} />
          <Text style={s.adaptBusyText}>Adaptation en cours…</Text>
        </View>
      ) : null}
      </View>

      {/* Browser controls, sitting DIRECTLY above the tab bar.
          Measured against the bar's real geometry rather than the padding
          constant: `NAVI_TAB_BAR_SPACE` assumes a 14pt safe-area inset, and on
          a phone with a 34pt one that is 20pt out — enough to leave the
          controls floating in the middle of nothing. `naviTabBarHeight` and the
          live inset are what the bar itself lays out with, so this tracks it
          exactly at every touch-target size. */}
      {/* THE BOTTOM NAVIGATION BAR USED TO BE HERE — back, forward, home,
          reload — and the phone already had three of them.

          Back is the hardware button (see the BackHandler above), reload is a
          pull down from the top of the page, and home is the search icon in
          the address bar, which was always the more findable of the two. A
          floating bar for controls the device provides is a strip of screen
          rented out to redundancy, on a browser whose whole job is to give the
          page as much room as it can.

          WHAT WENT WITH IT, so it is not discovered as a mystery later:

            FORWARD has no phone equivalent — Android offers no forward gesture.
            It is genuinely gone. It was the least-used of the four, and going
            forward is only ever possible after going back, which is now a
            fluent gesture rather than a small target.

            STOP, the X shown mid-load, is gone too. A pull-to-refresh on a
            still-loading page restarts it, which is what stop-then-reload was
            nearly always for. */}

      {pageSummary && (
        <GlassCard
          depth="strong"
          radius={30}
          overContent
          style={s.summarySheet}
          contentStyle={s.summaryPad}
        >
          <View style={s.summaryHeader}>
            {pageSummary.error ? (
              <Ionicons name="alert-circle-outline" size={18} color={colors.error} />
            ) : (
              <NaviOrb size={26} mode="idle" />
            )}
            <Text style={s.summaryTitle}>
              {pageSummary.error ? 'Impossible d’expliquer' : 'Cette page'}
            </Text>
            <TouchableOpacity
              onPress={() => setPageSummary(null)}
              style={s.summaryClose}
              accessibilityRole="button"
              accessibilityLabel="Fermer l’explication"
            >
              <Ionicons name="close" size={20} color={colors.textMuted} />
            </TouchableOpacity>
          </View>
          <Text style={s.summaryText}>
            {pageSummary.error || pageSummary.summary || 'Aucune explication disponible.'}
          </Text>
        </GlassCard>
      )}

      {/* Sole conversation surface: transcript, composer, and agent status. */}
      {/* No `chromeLift`. It existed to hold the dock clear of the browser's
          bottom control bar, and that bar is gone — the phone's back button and
          pull-to-refresh replaced it. Left at `minTouchTarget + 16` the dock
          floated a row's height above the tab bar, clearing nothing and costing
          the page that strip of screen. */}
      <NaviChatDock
        onOpenTask={startAgentForTask}
        agentState={agentState}
        onAgentStop={() => agentRef.current?.stop()}
        onAgentPause={() => agentRef.current?.pause()}
        onAgentResume={() => agentRef.current?.resume()}
        onAgentDismiss={() => {
          // Dismissing a question is the user declining to answer it. The loop
          // is parked on a promise nothing else will resolve, so it has to be
          // stopped rather than abandoned — otherwise the busy claim is held
          // for the rest of the session and the WebView keeps a highlight on it.
          agentRef.current?.stop('Vous reprenez la main.');
          agentRef.current = null;
          setAgentState(null);
          clearWebTasksStarted();
        }}
      />
    </View>
  );
}

// ── Styles ─────────────────────────────────

/**
 * Styles from the live accessibility tokens.
 *
 * WHY THIS WAS THE WORST FILE IN THE APP FOR THIS. It held 60 colour literals
 * and fixed font sizes in a module-level StyleSheet, so the Navigator tab — the
 * one this whole feature makes central — honoured neither dark mode nor the
 * user's text size. Someone who set "grand texte" got it everywhere except the
 * screen where they read web pages.
 */
function makeStyles(t) {
  const { colors: c, surfaces: sf, font, minTouchTarget: tap, fonts: f } = t;
  const naviType = buildNaviType(f);
  return StyleSheet.create({
    container: {
      flex: 1,
      // Transparent on the home screen so the ambient ground shows through;
      // while browsing, the WebView covers it entirely anyway.
      backgroundColor: 'transparent',
    },

    // Home screen
    homeContainer: {
      flex: 1,
    },
    homeContent: {
      // CENTRED, NOT TOP-ALIGNED. The orb, the question and the search bar are
      // the whole of this screen's purpose, and they used to sit under the
      // status bar with the rest of the page empty beneath them. `flexGrow: 1`
      // lets the content container fill the scroll view so `justifyContent` has
      // something to centre within — without it the rule is inert, because the
      // container is only as tall as its children.
      flexGrow: 1,
      justifyContent: 'center',
      paddingTop: Platform.OS === 'ios' ? 62 : 46,
      paddingHorizontal: 18,
      paddingBottom: NAVI_TAB_BAR_SPACE + 24,
    },
    mascotContainer: {
      alignItems: 'center',
      marginBottom: 28,
    },
    greetingBlock: {
      alignItems: 'center',
      alignSelf: 'stretch',
      marginTop: 12,
    },
    welcomeTitle: {
      ...naviType.displayLg,
      fontSize: font(27),
      lineHeight: font(31),
      color: c.textPrimary,
      textAlign: 'center',
    },

    // Search bar
    searchBarContainer: {
      marginBottom: 30,
    },
    searchBar: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 15,
    },
    searchIcon: {
      marginRight: 10,
    },
    searchInput: {
      flex: 1,
      fontFamily: f.medium,
      fontSize: font(15),
      color: c.textPrimary,
      padding: 0,
    },
    clearBtn: {
      padding: 4,
    },

    // Suggestions
    suggestionsContainer: {
      marginTop: 8,
    },
    suggestionItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      minHeight: tap,
      gap: 12,
    },
    suggestionDivider: {
      borderBottomWidth: StyleSheet.hairlineWidth * 2,
      borderBottomColor: sf.hairline,
    },
    suggestionText: {
      flex: 1,
      fontFamily: f.medium,
      fontSize: font(14.5),
      color: c.textSecondary,
    },

    // Popular sites
    popularContainer: {
      marginTop: 8,
    },
    sectionTitle: {
      ...naviType.eyebrow,
      color: c.textMuted,
      marginBottom: 14,
      marginLeft: 4,
    },
    popularGrid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 12,
    },
    popularSite: {
      width: '22%',
      alignItems: 'center',
      gap: 8,
    },
    popularIcon: {
      width: 56,
      height: 56,
      borderRadius: NaviRadii.md,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: sf.glass,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassBorder,
    },
    popularName: {
      fontFamily: f.semibold,
      fontSize: font(11),
      color: c.textSecondary,
      textAlign: 'center',
    },

    // ── Editing the site grid ──
    sitesHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    sitesEditBtn: {
      minHeight: tap,
      justifyContent: 'center',
      paddingHorizontal: 8,
      marginBottom: 14,
    },
    sitesEditLabel: {
      fontFamily: f.bold,
      fontSize: font(13),
      color: c.accent,
    },
    sitesEditHint: {
      fontFamily: f.regular,
      fontSize: font(11.5),
      lineHeight: font(16),
      color: c.textMuted,
      marginTop: 14,
      marginLeft: 4,
    },
    // Overlapping the icon's top-right corner. `error` rather than a neutral
    // grey: this is the one control on the grid that destroys something.
    tileRemove: {
      position: 'absolute',
      top: -6,
      right: 2,
      width: 22,
      height: 22,
      borderRadius: 11,
      backgroundColor: c.error,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // ── Rename sheet ──
    renameBackdrop: {
      ...StyleSheet.absoluteFillObject,
      backgroundColor: c.overlay,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 24,
    },
    renamePad: {
      padding: 20,
      gap: 10,
      minWidth: '86%',
    },
    renameTitle: {
      ...naviType.eyebrow,
      color: c.accent,
    },
    renameHost: {
      fontFamily: f.regular,
      fontSize: font(12),
      color: c.textMuted,
    },
    renameInput: {
      minHeight: tap,
      borderRadius: NaviRadii.md,
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: sf.glassBorder,
      backgroundColor: sf.glass,
      paddingHorizontal: 14,
      fontFamily: f.semibold,
      fontSize: font(15),
      color: c.textPrimary,
      marginTop: 4,
    },
    renameActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: 10,
      marginTop: 6,
    },
    renameBtn: {
      minHeight: tap,
      paddingHorizontal: 16,
      borderRadius: NaviRadii.md,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: sf.glassSoft,
    },
    renameBtnPrimary: { backgroundColor: c.primary },
    renameBtnText: {
      fontFamily: f.semibold,
      fontSize: font(14),
      color: c.textPrimary,
    },
    renameBtnPrimaryText: {
      fontFamily: f.bold,
      fontSize: font(14),
      color: c.textOnPrimary,
    },

    // Progress, as the address bar's own bottom edge.
    //
    // It used to be a separate absolutely positioned strip with a hand-tuned
    // `top` per platform — a whole chrome layer for three pixels of
    // information, and one that drifted whenever the bar above it changed
    // height. Drawn inside the glass bar it cannot be misaligned.
    progressHairline: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: 3,
      backgroundColor: sf.trackIdle,
      borderRadius: 2,
      overflow: 'hidden',
    },
    progressFill: {
      height: '100%',
      backgroundColor: c.accent,
      borderRadius: 2,
    },

    // Address bar (when browsing) — floats over the page rather than sitting
    // on a bar of its own, so the page keeps the full height of the screen.
    addressBarWrap: {
      paddingTop: Platform.OS === 'ios' ? 56 : 40,
      paddingHorizontal: 14,
      paddingBottom: 8,
    },
    // Mini address bar (when browsing)
    miniAddressBar: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 10,
      paddingVertical: 9,
      gap: 8,
    },
    homeBtn: {
      padding: 6,
    },
    miniUrlDisplay: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    miniUrlText: {
      flex: 1,
      fontFamily: f.semibold,
      fontSize: font(13),
      color: c.textSecondary,
    },

    // WebView
    //
    // Stays light regardless of scheme: this is the backdrop behind a
    // third-party page, and a dark one flashes black between navigations and
    // shows through any site with a transparent background. Page-level dark
    // mode is the injected `colorSchemeScript`'s job, inside the document.
    webview: {
      flex: 1,
      backgroundColor: '#fff',
    },

    adaptToast: {
      position: 'absolute',
      // CLEAR OF THE BAR, NOT ON TOP OF IT. At 72 this landed across the
      // address bar and covered "Rétablir" and the size controls — a toast
      // announcing the page was adapted, hiding the buttons that adapt it.
      // The caller adds the controls row's height when adaptation is on.
      top: 96,
      alignSelf: 'center',
      zIndex: 20,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 20,
      backgroundColor: c.surfaceAlt,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
    /** The controls row adds a line; the toast has to clear that too. */
    adaptToastBelowControls: {
      top: 148,
    },
    adaptToastText: {
      fontSize: font(13),
      fontWeight: '600',
      color: c.textPrimary,
    },

    topAdaptBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: Math.max(tap - 4, 40),
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 16,
      backgroundColor: c.primary,
      marginLeft: 6,
    },
    topAdaptBtnLabel: {
      fontSize: font(13),
      fontWeight: '700',
      color: c.textOnPrimary,
    },
    // Its own row under the address bar. `flex-start` rather than stretching:
    // three controls spread across a phone width become a target the thumb has
    // to travel to, and they belong together as one group.
    adaptControls: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 6,
      paddingHorizontal: 4,
    },
    adaptControlBtn: {
      minWidth: 48,
      // Full tap height now that the row is not fighting the address bar for
      // space. `tap` follows the profile's minTouchTarget.
      minHeight: Math.max(tap - 6, 40),
      paddingHorizontal: 10,
      borderRadius: 10,
      backgroundColor: c.surfaceAlt,
      alignItems: 'center',
      justifyContent: 'center',
    },
    adaptControlBtnWide: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      minHeight: Math.max(tap - 6, 40),
      paddingHorizontal: 12,
      borderRadius: 10,
      backgroundColor: c.surfaceAlt,
      // Shrinks instead of overflowing when the label is long and the profile
      // has scaled the font up. `numberOfLines={1}` then truncates inside it,
      // which beats being clipped by the screen edge.
      flexShrink: 1,
    },
    adaptControlText: {
      fontSize: font(12),
      fontWeight: '700',
      color: c.textPrimary,
    },
    suggestReaderBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      minHeight: Math.max(tap - 4, 40),
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 16,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.primary,
      marginLeft: 4,
    },
    suggestReaderLabel: {
      fontSize: font(12),
      fontWeight: '700',
      color: c.primary,
    },
    topReadBtn: {
      minWidth: Math.max(tap - 4, 40),
      minHeight: Math.max(tap - 4, 40),
      alignItems: 'center',
      justifyContent: 'center',
      marginLeft: 2,
    },
    adaptBusyOverlay: {
      position: 'absolute',
      top: 12,
      alignSelf: 'center',
      left: 24,
      right: 24,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
      backgroundColor: 'rgba(40, 30, 70, 0.92)',
      paddingVertical: 10,
      paddingHorizontal: 14,
      borderRadius: 12,
      zIndex: 8,
    },
    adaptBusyText: {
      color: c.textOnPrimary,
      fontSize: font(14),
      fontWeight: '700',
    },
    // Error state
    errorContainer: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 32,
    },
    errorTitle: {
      fontSize: font(20),
      fontWeight: '600',
      color: c.textPrimary,
      marginTop: 16,
      textAlign: 'center',
    },
    errorMessage: {
      fontSize: font(15),
      color: c.textMuted,
      marginTop: 8,
      textAlign: 'center',
      lineHeight: font(22),
    },
    errorActions: {
      flexDirection: 'row',
      gap: 12,
      marginTop: 24,
    },
    errorBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: tap,
      backgroundColor: c.surfaceAlt,
      paddingHorizontal: 20,
      paddingVertical: 12,
      borderRadius: 12,
    },
    errorBtnSecondary: {
      backgroundColor: c.surfaceAlt,
    },
    errorBtnText: {
      fontSize: font(15),
      fontWeight: '600',
      color: c.primary,
    },
    errorBtnTextSecondary: {
      color: c.textMuted,
    },

    // Page explanation sheet
    summarySheet: {
      position: 'absolute',
      left: 14,
      right: 14,
      bottom: NAVI_TAB_BAR_SPACE + 62,
      // Floats over an arbitrary third-party page, so it needs enough elevation
      // to read as part of Navi rather than part of the site.
      shadowColor: sf.shadow,
      shadowOpacity: 0.4,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 14 },
      elevation: 10,
    },
    summaryPad: {
      padding: 20,
    },
    summaryHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginBottom: 10,
    },
    summaryTitle: {
      ...naviType.displaySm,
      flex: 1,
      fontSize: font(16),
      color: c.textPrimary,
    },
    summaryClose: {
      minWidth: tap * 0.8,
      minHeight: tap * 0.8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    summaryText: {
      fontFamily: f.regular,
      fontSize: font(14.5),
      lineHeight: font(22.5),
      color: c.textPrimary,
    },
  });
}
