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
import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import {
  ACTION_RESULT_CHANNEL,
  NAVI_AGENT_SCRIPT,
  SNAPSHOT_CHANNEL,
  requestSnapshotJs,
} from '@/components/webview/naviAgentScripts';
import { BROWSER_INJECTED_SCRIPT } from '@/components/webview/naviInjectedScripts';
import { analyzePage } from '@/services/NaviPageAnalysis';
import { NaviBrowserAgent } from '@/services/NaviBrowserAgent';
import { getSharedNaviUserStateAgent } from '@/services/NaviUserStateAgent';
import { subscribePendingTask, takePendingTask } from '@/services/naviTaskHandoff';
import NaviAgentOverlay from './NaviAgentOverlay';
import NaviMascot from './NaviMascot';

// ── Constants ──────────────────────────────

const SEARCH_ENGINE = 'https://duckduckgo.com/?q=';

// A snapshot is a synchronous DOM walk, so it either answers almost immediately
// or the page's JavaScript is not running and it never will.
const SNAPSHOT_TIMEOUT_MS = 4000;

// Popular sites shortcuts
const POPULAR_SITES = [
  { name: 'YouTube', url: 'https://youtube.com', icon: 'logo-youtube', color: '#FF0000' },
  { name: 'Facebook', url: 'https://facebook.com', icon: 'logo-facebook', color: '#1877F2' },
  { name: 'Twitter', url: 'https://twitter.com', icon: 'logo-twitter', color: '#1DA1F2' },
  { name: 'Instagram', url: 'https://instagram.com', icon: 'logo-instagram', color: '#E4405F' },
  { name: 'Wikipedia', url: 'https://wikipedia.org', icon: 'book-outline', color: '#000000' },
  { name: 'Amazon', url: 'https://amazon.com', icon: 'logo-amazon', color: '#FF9900' },
  { name: 'GitHub', url: 'https://github.com', icon: 'logo-github', color: '#181717' },
  { name: 'Reddit', url: 'https://reddit.com', icon: 'logo-reddit', color: '#FF4500' },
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

    // Only show error UI for 4xx/5xx codes
    if (nativeEvent.statusCode >= 400) {
      setHasError(true);
      setErrorInfo({
        type: 'http',
        code: nativeEvent.statusCode,
        description: nativeEvent.description || `Erreur HTTP ${nativeEvent.statusCode}`,
      });
    }
  }, []);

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
    try {
      const payload = JSON.parse(event.nativeEvent.data);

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
        setPageSummary({ error: 'Navi n’a pas pu lire cette page.' });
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
    // two loops injecting into the same WebView.
    if (agentRef.current && ['running', 'paused'].includes(agentRef.current.status)) {
      return;
    }

    const agent = new NaviBrowserAgent({
      inject: (js) => webViewRef.current?.injectJavaScript(js),
      navigate: (url) => {
        setCurrentUrl(url);
        setInputValue('');
        setShowSuggestions(false);
        setHasError(false);
        setErrorInfo(null);
        setPageSummary(null);
      },
      onStateChange: setAgentState,
    });
    agentRef.current = agent;
    await agent.start(agent5Output);
  }, []);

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

  // ── Search Home Screen ─────────────────────

  if (!currentUrl && !hasError) {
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
              <Ionicons name="search-outline" size={20} color="#71717A" style={s.searchIcon} />
              <TextInput
                style={s.searchInput}
                value={inputValue}
                onChangeText={setInputValue}
                onSubmitEditing={() => handleSearch(inputValue)}
                placeholder="Rechercher ou saisir une URL"
                placeholderTextColor="#A1A1AA"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                onFocus={() => setShowSuggestions(true)}
              />
              {inputValue.length > 0 && (
                <TouchableOpacity onPress={() => setInputValue('')} style={s.clearBtn}>
                  <Ionicons name="close-circle" size={20} color="#A1A1AA" />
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
                    <Ionicons name="search-outline" size={16} color="#1877F2" />
                    <Text style={s.suggestionText}>{suggestion}</Text>
                    <Ionicons name="arrow-forward" size={14} color="#D4D4D8" />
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

  // ── Error UI ───────────────────────────────

  if (hasError && errorInfo) {
    return (
      <View style={s.container}>
        <View style={s.errorContainer}>
          <Ionicons
            name={errorInfo.type === 'http' ? 'cloud-offline-outline' : 'warning-outline'}
            size={64}
            color="#EF4444"
          />
          <Text style={s.errorTitle}>
            {errorInfo.type === 'http'
              ? `Erreur ${errorInfo.code}`
              : 'Impossible de se connecter'}
          </Text>
          <Text style={s.errorMessage}>
            {errorInfo.description || 'Vérifie ta connexion internet ou réessaie.'}
          </Text>

          <View style={s.errorActions}>
            <TouchableOpacity style={s.errorBtn} onPress={handleReload}>
              <Ionicons name="refresh-outline" size={20} color="#1877F2" />
              <Text style={s.errorBtnText}>Réessayer</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[s.errorBtn, s.errorBtnSecondary]} onPress={handleHome}>
              <Ionicons name="home-outline" size={20} color="#71717A" />
              <Text style={[s.errorBtnText, s.errorBtnTextSecondary]}>Accueil</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Bottom nav bar */}
        <View style={s.navBar}>
          <TouchableOpacity onPress={handleGoBack} disabled={!canGoBack} style={s.navBtn}>
            <Ionicons name="chevron-back" size={24} color={canGoBack ? "#1877F2" : '#D4D4D8'} />
          </TouchableOpacity>
          <TouchableOpacity onPress={handleHome} style={s.navBtn}>
            <Ionicons name="home-outline" size={22} color="#1877F2" />
          </TouchableOpacity>
          <TouchableOpacity onPress={handleReload} style={s.navBtn}>
            <Ionicons name="refresh" size={22} color="#1877F2" />
          </TouchableOpacity>
        </View>
      </View>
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

      {/* Mini address bar when browsing */}
      <View style={s.miniAddressBar}>
        <TouchableOpacity onPress={handleHome} style={s.homeBtn}>
          <Ionicons name="search-outline" size={20} color="#1877F2" />
        </TouchableOpacity>
        <View style={s.miniUrlDisplay}>
          <Ionicons
            name={currentUrl?.startsWith('https') ? 'lock-closed' : 'globe-outline'}
            size={14}
            color={currentUrl?.startsWith('https') ? '#22C55E' : '#71717A'}
          />
          <Text style={s.miniUrlText} numberOfLines={1}>
            {getDisplayUrl(currentUrl)}
          </Text>
        </View>
        {isLoading && (
          <ActivityIndicator size="small" color="#1877F2" />
        )}
      </View>

      {/* WebView */}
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
        onLoadStart={onLoadStart}
        onLoadProgress={onLoadProgress}
        onLoad={onLoad}
        onLoadEnd={onLoadEnd}
        onNavigationStateChange={onNavigationStateChange}
        onError={onError}
        onHttpError={onHttpError}
        onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
        onMessage={onMessage}
        // The agent script only defines window.__navi; it observes nothing and
        // sends nothing until this screen calls into it.
        injectedJavaScript={BROWSER_INJECTED_SCRIPT + NAVI_AGENT_SCRIPT}
        startInLoadingState
        allowsBackForwardNavigationGestures={Platform.OS === 'ios'}
        // Pinch-zoom. iOS (WKWebView) takes its cue from the page viewport, which
        // ZOOM_ENABLER_SCRIPT rewrites; Android needs these switched on natively
        // as well, or the gesture is swallowed before the page ever sees it.
        // Zoom controls are enabled but the legacy +/- overlay stays hidden.
        setBuiltInZoomControls
        setDisplayZoomControls={false}
        scalesPageToFit
        userAgent="Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1 NaviAssistant/1.0"
      />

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
            color={canGoBack ? "#1877F2" : '#D4D4D8'}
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
            color={canGoForward ? "#1877F2" : '#D4D4D8'}
          />
        </TouchableOpacity>

        <TouchableOpacity onPress={handleHome} style={s.navBtn}>
          <Ionicons name="home-outline" size={22} color="#1877F2" />
        </TouchableOpacity>

        {isLoading ? (
          <TouchableOpacity onPress={handleStop} style={s.navBtn}>
            <Ionicons name="close" size={24} color="#EF4444" />
          </TouchableOpacity>
        ) : (
          <TouchableOpacity onPress={handleReload} style={s.navBtn}>
            <Ionicons name="refresh" size={22} color="#1877F2" />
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
            <ActivityIndicator size="small" color="#7B61FF" />
          ) : (
            <Ionicons name="help-circle-outline" size={24} color="#7B61FF" />
          )}
        </TouchableOpacity>
      </View>

      {pageSummary && (
        <View style={s.summarySheet}>
          <View style={s.summaryHeader}>
            <Ionicons
              name={pageSummary.error ? 'alert-circle-outline' : 'sparkles-outline'}
              size={18}
              color={pageSummary.error ? '#EF4444' : '#7B61FF'}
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
              <Ionicons name="close" size={20} color="#71717A" />
            </TouchableOpacity>
          </View>
          <Text style={s.summaryText}>
            {pageSummary.error || pageSummary.summary || 'Aucune explication disponible.'}
          </Text>
        </View>
      )}

      <NaviAgentOverlay
        state={agentState}
        onStop={() => agentRef.current?.stop()}
        onPause={() => agentRef.current?.pause()}
        onResume={() => agentRef.current?.resume()}
        onDismiss={() => {
          agentRef.current = null;
          setAgentState(null);
        }}
      />
    </View>
  );
}

// ── Styles ─────────────────────────────────

const s = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FAFAFF',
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
    fontSize: 22,
    fontWeight: '600',
    color: '#1E1B4B',
    marginTop: 16,
  },

  // Search bar
  searchBarContainer: {
    marginBottom: 32,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderWidth: 2,
    borderColor: '#F4F4F5',
    shadowColor: "#1877F2",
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
    fontSize: 16,
    color: '#18181B',
    padding: 0,
  },
  clearBtn: {
    padding: 4,
  },

  // Suggestions
  suggestionsContainer: {
    marginTop: 8,
    backgroundColor: '#fff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#F4F4F5',
    overflow: 'hidden',
  },
  suggestionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    gap: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F4F4F5',
  },
  suggestionText: {
    flex: 1,
    fontSize: 15,
    color: '#3F3F46',
  },

  // Popular sites
  popularContainer: {
    marginTop: 16,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: '#71717A',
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
    fontSize: 11,
    color: '#71717A',
    textAlign: 'center',
  },

  // Progress bar
  progressBar: {
    height: 3,
    width: '100%',
    backgroundColor: '#F4F4F5',
    position: 'absolute',
    top: Platform.OS === 'ios' ? 95 : 75,
    zIndex: 10,
  },
  progressFill: {
    height: '100%',
    backgroundColor: "#1877F2",
    borderRadius: 2,
  },

  // Mini address bar (when browsing)
  miniAddressBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: Platform.OS === 'ios' ? 60 : 40,
    paddingBottom: 10,
    paddingHorizontal: 12,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderBottomColor: '#F4F4F5',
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
    backgroundColor: '#F4F4F5',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
  },
  miniUrlText: {
    flex: 1,
    fontSize: 13,
    color: '#71717A',
  },

  // WebView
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
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderTopColor: '#F4F4F5',
  },
  navBtn: {
    padding: 8,
    borderRadius: 8,
    minWidth: 44,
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
    fontSize: 20,
    fontWeight: '600',
    color: '#1E1B4B',
    marginTop: 16,
    textAlign: 'center',
  },
  errorMessage: {
    fontSize: 15,
    color: '#71717A',
    marginTop: 8,
    textAlign: 'center',
    lineHeight: 22,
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
    backgroundColor: '#EDE9FE',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 12,
  },
  errorBtnSecondary: {
    backgroundColor: '#F4F4F5',
  },
  errorBtnText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#8B5CF6',
  },
  errorBtnTextSecondary: {
    color: '#71717A',
  },

  // Page explanation sheet
  summarySheet: {
    position: 'absolute',
    left: 12,
    right: 12,
    bottom: 76,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: '#E4E4E7',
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
    fontSize: 15,
    fontWeight: '700',
    color: '#18181B',
  },
  summaryClose: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryText: {
    fontSize: 15,
    lineHeight: 23,
    color: '#3F3F46',
  },
});
