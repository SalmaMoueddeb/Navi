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
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { WebView } from 'react-native-webview';
import { captureRef } from 'react-native-view-shot';
import {
  ACTION_RESULT_CHANNEL,
  NAVI_AGENT_SCRIPT,
  SNAPSHOT_CHANNEL,
  requestSnapshotJs,
} from '@/components/webview/naviAgentScripts';
import { BROWSER_INJECTED_SCRIPT } from '@/components/webview/naviInjectedScripts';
import { BRAND_COLORS } from '@/constants/brandColors';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';
import { analyzePage } from '@/services/NaviPageAnalysis';
import { estimateStepBudget } from '@/services/calculations/estimateStepBudget';
import { isMainDocumentHttpFailure } from '@/services/calculations/mainDocumentError';
import { NaviBrowserAgent } from '@/services/NaviBrowserAgent';
// Turns are submitted by the dock, which is now the only composer on this screen
// — the agent overlay that used to carry its own answer field is a stub.
import { registerBrowserHost, submitUserTurn } from '@/services/NaviBrowserConversation';
import {
  appendMessage,
  isVoiceConversation,
  clearWebTasksStarted,
  markWebTasksStarted,
  reportAgentOutcome,
  rewriteStaleNavDenial,
} from '@/services/naviChatSession';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
import { subscribePendingTask, takePendingTask } from '@/services/naviTaskHandoff';
import NaviChatDock from './NaviChatDock';
import NaviErrorRecovery from './NaviErrorRecovery';
import NaviMascot from './NaviMascot';
import naviVoice from './NaviVoice';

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
  const { tokens } = useNaviTheme();
  const s = useMemo(() => makeStyles(tokens), [tokens]);
  const { colors } = tokens;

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
  const [canGoForward, setCanGoForward] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [errorInfo, setErrorInfo] = useState(null);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [filteredSuggestions, setFilteredSuggestions] = useState(SEARCH_SUGGESTIONS);
  const [isAnalyzing, setIsAnalyzing] = useState(false);

  const [pageSummary, setPageSummary] = useState(null);
  const [agentState, setAgentState] = useState(null);
  // Resolver for the snapshot currently being awaited, or null. A ref rather
  // than state because resolving it must not wait for a re-render.
  const pendingSnapshot = useRef(null);
  const agentRef = useRef(null);
  // The last failed navigation, for the agent. Cleared on every new load, so a
  // 503 on one page cannot make the next page look dead.
  const navigationError = useRef(null);
  // Kept in sync for onHttpError / agent getCurrentUrl without waiting a re-render.
  const currentUrlRef = useRef(null);
  useEffect(() => {
    currentUrlRef.current = currentUrl;
  }, [currentUrl]);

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

  const handleSearch = useCallback((query) => {
    const url = parseInput(query);
    if (url) {
      setCurrentUrl(url);
      setInputValue('');
      setShowSuggestions(false);
      setHasError(false);
      setErrorInfo(null);
      Keyboard.dismiss();
    }
  }, []);

  const handlePopularSite = useCallback((url) => {
    setCurrentUrl(url);
    setInputValue('');
    setShowSuggestions(false);
  }, []);

  const handleGoBack = () => {
    if (canGoBack) webViewRef.current?.goBack();
  };

  const handleGoForward = () => {
    if (canGoForward) webViewRef.current?.goForward();
  };

  const handleReload = () => {
    setHasError(false);
    setErrorInfo(null);
    webViewRef.current?.reload();
  };

  const handleStop = () => {
    webViewRef.current?.stopLoading();
    setIsLoading(false);
    setLoadProgress(0);
  };

  const handleHome = () => {
    setCurrentUrl(null);
    setInputValue('');
    setHasError(false);
    setErrorInfo(null);
  };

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

  const onLoadEnd = useCallback(() => {
    setIsLoading(false);
    setLoadProgress(1);
    setTimeout(() => setLoadProgress(0), 300);
    // Full navigations create a new window; beforeContentLoaded may have raced
    // or been skipped. Re-install so the first post-nav snapshot is not silence.
    webViewRef.current?.injectJavaScript(NAVI_AGENT_SCRIPT);
  }, []);

  const onNavigationStateChange = useCallback((navState) => {
    setCanGoBack(navState.canGoBack);
    setCanGoForward(navState.canGoForward);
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

      // The agent loop owns its own snapshot/action channels when a session is
      // live. Hand those off before the one-shot explain-page waiter sees them.
      if (agentRef.current?.handleMessage(payload)) return;

      // A snapshot is only ever produced in response to a request this screen
      // made, so it is routed to whoever is waiting rather than broadcast.
      if (payload.channel === SNAPSHOT_CHANNEL) {
        const resolve = pendingSnapshot.current;
        pendingSnapshot.current = null;
        resolve?.(payload.data);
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

  /**
   * "Explain this page."
   *
   * Explicitly user-initiated. `analyzePage` redacts before anything leaves the
   * device and refuses to send at all if the redaction did not hold, so the
   * failure path here is a plain message rather than a partial send.
   */
  const handleExplainPage = useCallback(async () => {
    if (isAnalyzing) return;
    setIsAnalyzing(true);
    setPageSummary(null);
    try {
      const snapshot = await captureSnapshot('analysis');
      if (!snapshot || snapshot.error || !snapshot.html) {
        setPageSummary({
          error:
            'Navi n’a pas pu se brancher sur cette page pour l’expliquer. Vous pouvez continuer à la main.',
        });
        return;
      }

      const result = await analyzePage(snapshot);
      if (result.ok) {
        setPageSummary({ summary: result.analysis?.page_summary || null });
      } else if (result.reason === 'redaction_incomplete') {
        setPageSummary({
          error: 'Cette page contient des informations sensibles. Navi ne l’envoie pas.',
        });
      } else {
        setPageSummary({ error: 'L’explication n’est pas disponible pour le moment.' });
      }
    } finally {
      setIsAnalyzing(false);
    }
  }, [captureSnapshot, isAnalyzing]);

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
        setCurrentUrl(url);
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
      // Soft HTTP banners keep the WebView mounted — the page is still "open".
      isPageOpen: () => !!currentUrl,
      startTask: startAgentForTask,
    });
  }, [startAgentForTask, currentUrl]);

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
        <ScrollView
          style={s.homeContainer}
          contentContainerStyle={s.homeContent}
          keyboardShouldPersistTaps="handled"
        >
          {/* Navi mascot */}
          <View style={s.mascotContainer}>
            <NaviMascot size={100} mood="happy" style={{}} />
            <Text style={s.welcomeTitle}>Que veux-tu trouver ?</Text>
          </View>

          {/* Search bar */}
          <View style={s.searchBarContainer}>
            <View style={s.searchBar}>
              <Ionicons name="search-outline" size={20} color={colors.textMuted} style={s.searchIcon} />
              <TextInput
                style={s.searchInput}
                value={inputValue}
                onChangeText={setInputValue}
                onSubmitEditing={() => handleSearch(inputValue)}
                placeholder="Rechercher ou saisir une URL"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                onFocus={() => setShowSuggestions(true)}
              />
              {inputValue.length > 0 && (
                <TouchableOpacity onPress={() => setInputValue('')} style={s.clearBtn}>
                  <Ionicons name="close-circle" size={20} color={colors.textMuted} />
                </TouchableOpacity>
              )}
            </View>

            {/* Search suggestions */}
            {showSuggestions && filteredSuggestions.length > 0 && (
              <View style={s.suggestionsContainer}>
                {filteredSuggestions.slice(0, 5).map((suggestion, index) => (
                  <TouchableOpacity
                    key={index}
                    style={s.suggestionItem}
                    onPress={() => handleSearch(suggestion)}
                  >
                    <Ionicons name="search-outline" size={16} color={colors.primary} />
                    <Text style={s.suggestionText}>{suggestion}</Text>
                    <Ionicons name="arrow-forward" size={14} color={colors.textMuted} />
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>

          {/* Popular sites */}
          <View style={s.popularContainer}>
            <Text style={s.sectionTitle}>Sites populaires</Text>
            <View style={s.popularGrid}>
              {POPULAR_SITES.map((site, index) => (
                <TouchableOpacity
                  key={index}
                  style={s.popularSite}
                  onPress={() => handlePopularSite(site.url)}
                  activeOpacity={0.7}
                >
                  <View style={[s.popularIcon, { backgroundColor: site.color + '15' }]}>
                    <Ionicons name={site.icon} size={24} color={site.color} />
                  </View>
                  <Text style={s.popularName}>{site.name}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  // ── Browser view (WebView) ─────────────────

  return (
    <View style={s.container}>
      {/* ONE TOP BAR. The loading progress used to be a separate absolutely
          positioned strip above this — a whole chrome layer for three pixels of
          information. It is now a hairline on this bar's bottom edge, so the
          page starts where the bar ends and there is one less thing between the
          user and the site they asked for. */}
      <View style={s.miniAddressBar}>
        <TouchableOpacity onPress={handleHome} style={s.homeBtn}>
          <Ionicons name="search-outline" size={20} color={colors.primary} />
        </TouchableOpacity>
        <View style={s.miniUrlDisplay}>
          <Ionicons
            name={currentUrl?.startsWith('https') ? 'lock-closed' : 'globe-outline'}
            size={14}
            color={currentUrl?.startsWith('https') ? colors.success : colors.textMuted}
          />
          <Text style={s.miniUrlText} numberOfLines={1}>
            {getDisplayUrl(currentUrl)}
          </Text>
        </View>
        {isLoading && (
          <ActivityIndicator size="small" color={colors.primary} />
        )}

        {/* The former progress bar, as this bar's own bottom edge. */}
        {loadProgress > 0 && loadProgress < 1 ? (
          <View style={s.progressHairline}>
            <View style={[s.progressFill, { width: `${loadProgress * 100}%` }]} />
          </View>
        ) : null}
      </View>

      {hasError && errorInfo ? (
        <NaviErrorRecovery
          variant="banner"
          errorInfo={errorInfo}
          onAction={handleSoftErrorAction}
          canGoBack={canGoBack}
        />
      ) : null}

      {/* WebView — kept mounted on HTTP errors so cookies / challenge UI survive.
          Wrapped in a plain View because that is what `captureRef` can
          photograph; the WebView's own ref is an imperative handle. */}
      <View ref={webViewShotRef} collapsable={false} style={s.webview}>
      <WebView
        ref={webViewRef}
        source={{ uri: currentUrl }}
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
        injectedJavaScript={BROWSER_INJECTED_SCRIPT}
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
      </View>

      {/* Bottom navigation bar */}
      <View style={s.navBar}>
        <TouchableOpacity
          onPress={handleGoBack}
          disabled={!canGoBack}
          style={s.navBtn}
        >
          <Ionicons
            name="chevron-back"
            size={24}
            color={canGoBack ? colors.primary : colors.textMuted}
          />
        </TouchableOpacity>

        <TouchableOpacity
          onPress={handleGoForward}
          disabled={!canGoForward}
          style={s.navBtn}
        >
          <Ionicons
            name="chevron-forward"
            size={24}
            color={canGoForward ? colors.primary : colors.textMuted}
          />
        </TouchableOpacity>

        {/* The mic is NOT here. It lives in the tab bar (`NaviTabBar`), where
            the mockup puts it and where it is reachable from every screen —
            a browsing-only mic is one the user cannot find from the chat. */}
        <TouchableOpacity onPress={handleHome} style={s.navBtn}>
          <Ionicons name="home-outline" size={22} color={colors.primary} />
        </TouchableOpacity>

        {isLoading ? (
          <TouchableOpacity onPress={handleStop} style={s.navBtn}>
            <Ionicons name="close" size={24} color={colors.error} />
          </TouchableOpacity>
        ) : (
          <TouchableOpacity onPress={handleReload} style={s.navBtn}>
            <Ionicons name="refresh" size={22} color={colors.primary} />
          </TouchableOpacity>
        )}

        {/* Page analysis. Never automatic — see NaviPageAnalysis. */}
        <TouchableOpacity
          onPress={handleExplainPage}
          disabled={isAnalyzing}
          style={s.navBtn}
          accessibilityRole="button"
          accessibilityLabel="Expliquer cette page"
          accessibilityHint="Navi lit cette page et vous explique à quoi elle sert"
          accessibilityState={{ disabled: isAnalyzing, busy: isAnalyzing }}
        >
          {isAnalyzing ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Ionicons name="help-circle-outline" size={24} color={colors.primary} />
          )}
        </TouchableOpacity>
      </View>

      {pageSummary && (
        <View style={s.summarySheet}>
          <View style={s.summaryHeader}>
            <Ionicons
              name={pageSummary.error ? 'alert-circle-outline' : 'sparkles-outline'}
              size={18}
              color={pageSummary.error ? colors.error : colors.primary}
            />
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
        </View>
      )}

      {/* Sole conversation surface: transcript, composer, and agent status. */}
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
  const { colors: c, font, minTouchTarget: tap } = t;
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: c.background,
    },

    // Home screen
    homeContainer: {
      flex: 1,
    },
    homeContent: {
      paddingTop: Platform.OS === 'ios' ? 70 : 50,
      paddingHorizontal: 20,
      paddingBottom: 40,
    },
    mascotContainer: {
      alignItems: 'center',
      marginBottom: 32,
    },
    welcomeTitle: {
      fontSize: font(22),
      fontWeight: '600',
      color: c.textPrimary,
      marginTop: 16,
    },

    // Search bar
    searchBarContainer: {
      marginBottom: 32,
    },
    searchBar: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: c.surface,
      borderRadius: 16,
      paddingHorizontal: 16,
      paddingVertical: 14,
      borderWidth: 2,
      borderColor: c.cardBorder,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.05,
      shadowRadius: 8,
      elevation: 2,
    },
    searchIcon: {
      marginRight: 10,
    },
    searchInput: {
      flex: 1,
      fontSize: font(16),
      color: c.textPrimary,
      padding: 0,
    },
    clearBtn: {
      padding: 4,
    },

    // Suggestions
    suggestionsContainer: {
      marginTop: 8,
      backgroundColor: c.surface,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: c.cardBorder,
      overflow: 'hidden',
    },
    suggestionItem: {
      flexDirection: 'row',
      alignItems: 'center',
      padding: 14,
      gap: 12,
      borderBottomWidth: 1,
      borderBottomColor: c.cardBorder,
    },
    suggestionText: {
      flex: 1,
      fontSize: font(15),
      color: c.textSecondary,
    },

    // Popular sites
    popularContainer: {
      marginTop: 16,
    },
    sectionTitle: {
      fontSize: font(14),
      fontWeight: '600',
      color: c.textMuted,
      marginBottom: 16,
      textTransform: 'uppercase',
      letterSpacing: 0.5,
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
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    popularName: {
      fontSize: font(11),
      color: c.textMuted,
      textAlign: 'center',
    },

    // Progress bar
    // The former `progressBar`, which was an absolutely positioned strip with a
    // hand-tuned `top` per platform — a whole layer, and one that drifted
    // whenever the bar above it changed height. It is the address bar's own
    // bottom edge now, so it cannot be misaligned.
    progressHairline: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: 3,
      backgroundColor: c.surfaceAlt,
    },
    progressFill: {
      height: '100%',
      backgroundColor: c.primary,
    },


    // Mini address bar (when browsing)
    miniAddressBar: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingTop: Platform.OS === 'ios' ? 60 : 40,
      paddingBottom: 10,
      paddingHorizontal: 12,
      backgroundColor: c.surface,
      borderBottomWidth: 1,
      borderBottomColor: c.cardBorder,
      gap: 10,
    },
    homeBtn: {
      padding: 6,
    },
    miniUrlDisplay: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      backgroundColor: c.surfaceAlt,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
    },
    miniUrlText: {
      flex: 1,
      fontSize: font(13),
      color: c.textMuted,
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

    // Bottom navigation bar
    navBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-around',
      paddingVertical: 8,
      paddingBottom: Platform.OS === 'ios' ? 24 : 8,
      backgroundColor: c.surface,
      borderTopWidth: 1,
      borderTopColor: c.cardBorder,
    },
    navBtn: {
      padding: 8,
      borderRadius: 8,
      minWidth: tap,
      minHeight: tap,
      alignItems: 'center',
      justifyContent: 'center',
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
      left: 12,
      right: 12,
      bottom: 76,
      backgroundColor: c.surface,
      borderRadius: 16,
      padding: 16,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.cardBorder,
      // Floats over an arbitrary third-party page, so it needs enough elevation to
      // read as part of Navi rather than part of the site.
      shadowColor: '#000',
      shadowOpacity: 0.18,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 6 },
      elevation: 8,
    },
    summaryHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginBottom: 8,
    },
    summaryTitle: {
      flex: 1,
      fontSize: font(15),
      fontWeight: '700',
      color: c.textPrimary,
    },
    summaryClose: {
      minWidth: tap,
      minHeight: tap,
      alignItems: 'center',
      justifyContent: 'center',
    },
    summaryText: {
      fontSize: font(15),
      lineHeight: font(23),
      color: c.textSecondary,
    },
  });
}
