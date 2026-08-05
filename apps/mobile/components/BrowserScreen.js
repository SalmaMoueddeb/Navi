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
  useWindowDimensions,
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
import { NaviFonts, NaviType } from '@/constants/naviFonts';
import { NaviRadii } from '@/app/naviDesignSystem';
import NaviChatDock from './NaviChatDock';
import NaviErrorRecovery from './NaviErrorRecovery';
import GlassCard from './ui/GlassCard';
import NaviOrb from './ui/NaviOrb';
import NaviScreenBackground from './ui/NaviScreenBackground';
import { NAVI_TAB_BAR_SPACE } from './ui/NaviTabBar';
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
  const windowSize = useWindowDimensions();

  const webViewRef = useRef(null);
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
        if (!webViewRef.current) return null;
        return captureRef(webViewRef, {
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
        <NaviScreenBackground box={windowSize} />
        <ScrollView
          style={s.homeContainer}
          contentContainerStyle={s.homeContent}
          keyboardShouldPersistTaps="handled"
        >
          <View style={s.mascotContainer}>
            <NaviOrb size={120} mode="idle" />
            <Text style={s.welcomeTitle}>Que veux-tu trouver ?</Text>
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
                placeholder="Rechercher ou saisir une URL"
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
                  accessibilityRole="button"
                  accessibilityLabel={site.name}
                >
                  {/* The tile is glass; the brand colour stays on the mark
                      itself, which is the one thing that must not be restyled —
                      a recoloured logo is a different company's logo. */}
                  <View style={s.popularIcon}>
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
      {/* Progress bar */}
      {loadProgress > 0 && loadProgress < 1 && (
        <View style={s.progressBar}>
          <View style={[s.progressFill, { width: `${loadProgress * 100}%` }]} />
        </View>
      )}

      {/* Address bar. Glass over a live page rather than over the ambient
          ground, so this is one of the few surfaces that pays for a real blur —
          a flat tint over arbitrary web content turns to mud. */}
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
          {isLoading && <ActivityIndicator size="small" color={colors.accent} />}
        </GlassCard>
      </View>

      {hasError && errorInfo ? (
        <NaviErrorRecovery
          variant="banner"
          errorInfo={errorInfo}
          onAction={handleSoftErrorAction}
          canGoBack={canGoBack}
        />
      ) : null}

      {/* WebView — kept mounted on HTTP errors so cookies / challenge UI survive */}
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

      {/* Browser controls, floating clear of the tab bar. */}
      <View style={s.navBarWrap} pointerEvents="box-none">
        <GlassCard depth="base" radius={26} overContent contentStyle={s.navBar}>
          <TouchableOpacity
            onPress={handleGoBack}
            disabled={!canGoBack}
            style={s.navBtn}
            accessibilityRole="button"
            accessibilityLabel="Page précédente"
            accessibilityState={{ disabled: !canGoBack }}
          >
            <Ionicons
              name="chevron-back"
              size={23}
              color={canGoBack ? colors.accent : colors.textMuted}
            />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleGoForward}
            disabled={!canGoForward}
            style={s.navBtn}
            accessibilityRole="button"
            accessibilityLabel="Page suivante"
            accessibilityState={{ disabled: !canGoForward }}
          >
            <Ionicons
              name="chevron-forward"
              size={23}
              color={canGoForward ? colors.accent : colors.textMuted}
            />
          </TouchableOpacity>

          <TouchableOpacity
            onPress={handleHome}
            style={s.navBtn}
            accessibilityRole="button"
            accessibilityLabel="Accueil"
          >
            <Ionicons name="home-outline" size={21} color={colors.accent} />
          </TouchableOpacity>

          {isLoading ? (
            <TouchableOpacity
              onPress={handleStop}
              style={s.navBtn}
              accessibilityRole="button"
              accessibilityLabel="Arrêter le chargement"
            >
              <Ionicons name="close" size={23} color={colors.error} />
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              onPress={handleReload}
              style={s.navBtn}
              accessibilityRole="button"
              accessibilityLabel="Recharger"
            >
              <Ionicons name="refresh" size={21} color={colors.accent} />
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
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Ionicons name="help-circle-outline" size={23} color={colors.accent} />
            )}
          </TouchableOpacity>
        </GlassCard>
      </View>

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
  const { colors: c, surfaces: sf, font, minTouchTarget: tap } = t;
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
      paddingTop: Platform.OS === 'ios' ? 62 : 46,
      paddingHorizontal: 18,
      paddingBottom: NAVI_TAB_BAR_SPACE + 24,
    },
    mascotContainer: {
      alignItems: 'center',
      marginBottom: 28,
    },
    welcomeTitle: {
      ...NaviType.displayLg,
      fontSize: font(27),
      lineHeight: font(31),
      color: c.textPrimary,
      marginTop: 12,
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
      fontFamily: NaviFonts.medium,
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
      fontFamily: NaviFonts.medium,
      fontSize: font(14.5),
      color: c.textSecondary,
    },

    // Popular sites
    popularContainer: {
      marginTop: 8,
    },
    sectionTitle: {
      ...NaviType.eyebrow,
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
      fontFamily: NaviFonts.semibold,
      fontSize: font(11),
      color: c.textSecondary,
      textAlign: 'center',
    },

    // Progress bar — sits directly under the floating address bar.
    progressBar: {
      height: 3,
      left: 14,
      right: 14,
      backgroundColor: sf.trackIdle,
      borderRadius: 2,
      overflow: 'hidden',
      position: 'absolute',
      top: Platform.OS === 'ios' ? 108 : 92,
      zIndex: 10,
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
      fontFamily: NaviFonts.semibold,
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

    // Browser controls — a floating glass bar sitting just above the tab bar,
    // matching its inset and radius so the two read as one stack.
    navBarWrap: {
      paddingHorizontal: 14,
      paddingBottom: 10,
      marginBottom: NAVI_TAB_BAR_SPACE - 14,
    },
    navBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-around',
      paddingVertical: 6,
    },
    navBtn: {
      padding: 8,
      borderRadius: NaviRadii.pill,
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
      ...NaviType.displaySm,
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
      fontFamily: NaviFonts.regular,
      fontSize: font(14.5),
      lineHeight: font(22.5),
      color: c.textPrimary,
    },
  });
}
