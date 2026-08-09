/**
 * NAVI — WebView & Injection (Tâche 2) — UNUSED / SUPERSEDED
 *
 * The live Navigator tab is `BrowserScreen.js`. It owns the WebView, the
 * Agent 8 loop, page analysis and user-state messaging. This component is kept
 * only as a reference for the adaptive-instruction injector; nothing in the
 * app imports it. Prefer editing BrowserScreen.
 *
 * Navigateur in-app qui :
 *  • Charge le site cible
 *  • Injecte le script de nettoyage DOM
 *  • Applique les instructions d'adaptation avec animations
 *  • Communique via postMessage bridge
 */

import React, { useRef, useState, useCallback, useImperativeHandle, forwardRef, useMemo } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Platform } from 'react-native';
import { WebView } from 'react-native-webview';
import { Ionicons } from '@expo/vector-icons';

import { ADAPTIVE_INJECTED_SCRIPT, colorSchemeScript } from '@/components/webview/naviInjectedScripts';
// The adaptation toast is always dark: it floats over an arbitrary third-party
// page, so it needs a surface that reads as "this is Navi, not the site" in
// both schemes rather than one that blends into whichever page is loaded.
import { DARK } from '@/constants/naviPalette';
import { useNaviTheme } from '@/lib/NaviAdaptationProvider';

// ── Générateur JS pour les adaptations ─────

function instructionToJs(instr) {
  const sel = instr.selector.replace(/'/g, "\\'");
  switch (instr.action) {
    case 'hide':
      return `document.querySelectorAll('${sel}').forEach(function(el){el.style.display='none'});`;
    case 'resize':
      const scale = instr.params?.scale || 1.5;
      return `document.querySelectorAll('${sel}').forEach(function(el){
        var curr=parseFloat(window.getComputedStyle(el).fontSize)||16;
        el.style.fontSize=(curr*${scale})+'px';el.style.padding='12px 16px';
        el.style.minHeight='48px';el.style.minWidth='48px';});`;
    case 'recolor':
      const bg = instr.params?.background || '';
      const fg = instr.params?.color || '';
      return `document.querySelectorAll('${sel}').forEach(function(el){
        ${bg ? `el.style.backgroundColor='${bg}';` : ''}
        ${fg ? `el.style.color='${fg}';` : ''}});`;
    case 'restyle':
      const styles = instr.params?.styles || {};
      const assignments = Object.entries(styles).map(([k, v]) => `el.style['${k}']='${v}';`).join('');
      return `document.querySelectorAll('${sel}').forEach(function(el){${assignments}});`;
    case 'custom_css':
      const css = (instr.params?.css || '').replace(/'/g, "\\'");
      return `(function(){var s=document.createElement('style');s.textContent='${css}';document.head.appendChild(s);})();`;
    default:
      return '';
  }
}

function buildAdaptationScript(instructions) {
  // Highlight → delay → apply → cleanup → toast
  const applyJs = instructions.map(i => instructionToJs(i)).filter(Boolean).join('\n');
  const count = instructions.length;
  return `
    (function(){
      var style=document.createElement('style');
      style.textContent='@keyframes navi-hl{0%{outline-color:rgba(59,130,246,0.8)}100%{outline-color:rgba(59,130,246,0.2)}} .navi-highlight{outline:2px solid rgba(59,130,246,0.8);outline-offset:2px;animation:navi-hl 0.6s ease-in-out infinite alternate} .navi-transitioning{transition:all 0.4s cubic-bezier(0.4,0,0.2,1)}';
      document.head.appendChild(style);

      var sels=[${instructions.map(i => `'${i.selector.replace(/'/g, "\\'")}'`).join(',')}];
      sels.forEach(function(s){document.querySelectorAll(s).forEach(function(el){el.classList.add('navi-highlight','navi-transitioning');});});

      setTimeout(function(){
        ${applyJs}
        setTimeout(function(){
          document.querySelectorAll('.navi-highlight').forEach(function(el){el.classList.remove('navi-highlight');});
          var toast=document.createElement('div');
          toast.textContent='✓ ${count} adaptation${count>1?'s':''} appliquée${count>1?'s':''}';
          toast.style.cssText='position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:${DARK.surface};color:${DARK.textPrimary};padding:10px 20px;border-radius:20px;font-size:13px;z-index:99999;opacity:0;transition:opacity 0.3s';
          document.body.appendChild(toast);
          setTimeout(function(){toast.style.opacity='1';},50);
          setTimeout(function(){toast.style.opacity='0';setTimeout(function(){toast.remove();},300);},2500);
        },500);
      },600);
    })();
    true;
  `;
}

// ── Composant WebView ──────────────────────

const NaviWebView = forwardRef(({
  initialUrl,
  onDomReady,
  onPageLoaded,
  onStruggleEvent,
  showNavBar = true,
}, ref) => {
  const webViewRef = useRef(null);
  const [isLoading, setIsLoading] = useState(true);
  const [currentUrl, setCurrentUrl] = useState(initialUrl);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);
  const { tokens } = useNaviTheme();
  const { colors } = tokens;
  const s = useMemo(() => makeStyles(tokens), [tokens]);

  // ── Méthodes publiques ───────────────────

  useImperativeHandle(ref, () => ({
    applyAdaptations: (instructions) => {
      const js = buildAdaptationScript(instructions);
      webViewRef.current?.injectJavaScript(js);
    },
    applySingleAdaptation: (instruction) => {
      const js = instructionToJs(instruction);
      if (js) webViewRef.current?.injectJavaScript(js + 'true;');
    },
    reload: () => webViewRef.current?.reload(),
    loadUrl: (url) => {
      setCurrentUrl(url);
      webViewRef.current?.injectJavaScript(`window.location.href='${url}';true;`);
    },
    injectJs: (js) => webViewRef.current?.injectJavaScript(js),
  }));

  // ── Messages du WebView ──────────────────

  const onMessage = useCallback((event) => {
    const raw = event.nativeEvent.data;
    if (typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return;
    try {
      const payload = JSON.parse(trimmed);
      switch (payload.channel) {
        case 'dom_ready':
          onDomReady?.(payload.data);
          break;
        case 'user_struggle':
          onStruggleEvent?.(payload.data);
          break;
      }
    } catch (e) {
      console.warn('NaviWebView message parse error:', e);
    }
  }, [onDomReady, onStruggleEvent]);

  // ── Navigation events ────────────────────

  const onNavigationStateChange = (navState) => {
    setCanGoBack(navState.canGoBack);
    setCanGoForward(navState.canGoForward);
    setCurrentUrl(navState.url);
  };

  const onLoadEnd = () => {
    setIsLoading(false);
    onPageLoaded?.(currentUrl);
  };

  // ── Raccourci URL ────────────────────────

  const shortenUrl = (url) => {
    try {
      const u = new URL(url);
      return u.host + (u.pathname.length > 1 ? u.pathname : '');
    } catch { return url; }
  };

  return (
    <View style={s.container}>
      {isLoading && (
        <View style={s.loadingBar}>
          <ActivityIndicator size="small" color={colors.primary} />
        </View>
      )}

      <WebView
        ref={webViewRef}
        source={{ uri: currentUrl }}
        style={s.webview}
        javaScriptEnabled
        domStorageEnabled
        sharedCookiesEnabled={Platform.OS === 'ios'}
        thirdPartyCookiesEnabled={Platform.OS === 'android'}
        cacheEnabled
        onMessage={onMessage}
        onNavigationStateChange={onNavigationStateChange}
        onLoadStart={() => setIsLoading(true)}
        onLoadEnd={onLoadEnd}
        injectedJavaScript={colorSchemeScript(tokens.scheme) + ADAPTIVE_INJECTED_SCRIPT}
        // Tells sites that honour prefers-color-scheme to serve their own dark
        // theme, so the browser inside a dark app is not a white rectangle.
        forceDarkOn={tokens.scheme === 'dark'}
        // Platform-default WebView UA — no custom bot token.
      />

      {showNavBar && (
        <View style={s.navBar}>
          <TouchableOpacity
            onPress={() => webViewRef.current?.goBack()}
            disabled={!canGoBack}
            style={s.navBtn}
            accessibilityRole="button"
            accessibilityLabel="Page précédente"
            accessibilityState={{ disabled: !canGoBack }}
          >
            <Ionicons name="chevron-back" size={22} color={canGoBack ? colors.primary : colors.textMuted} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => webViewRef.current?.goForward()}
            disabled={!canGoForward}
            style={s.navBtn}
            accessibilityRole="button"
            accessibilityLabel="Page suivante"
            accessibilityState={{ disabled: !canGoForward }}
          >
            <Ionicons name="chevron-forward" size={22} color={canGoForward ? colors.primary : colors.textMuted} />
          </TouchableOpacity>
          <View style={s.urlBar}>
            <Text style={s.urlText} numberOfLines={1}>{shortenUrl(currentUrl)}</Text>
          </View>
          <TouchableOpacity
            onPress={() => webViewRef.current?.reload()}
            style={s.navBtn}
            accessibilityRole="button"
            accessibilityLabel="Recharger la page"
          >
            <Ionicons name="refresh" size={20} color={colors.primary} />
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
});

NaviWebView.displayName = 'NaviWebView';
export default NaviWebView;

// ── Styles ─────────────────────────────────

function makeStyles(t) {
  const { colors: c, font, minTouchTarget } = t;
  return StyleSheet.create({
    container: { flex: 1 },
    webview: { flex: 1 },
    loadingBar: { height: 3, backgroundColor: c.surfaceAlt, justifyContent: 'center' },
    navBar: {
      flexDirection: 'row', alignItems: 'center', gap: 8,
      paddingHorizontal: 12, paddingVertical: 8,
      backgroundColor: c.surface,
      borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.cardBorder,
    },
    navBtn: {
      minWidth: minTouchTarget, minHeight: minTouchTarget,
      alignItems: 'center', justifyContent: 'center',
    },
    urlBar: {
      flex: 1, backgroundColor: c.surfaceAlt, borderRadius: 8,
      paddingHorizontal: 12, minHeight: minTouchTarget * 0.7, justifyContent: 'center',
    },
    urlText: { fontSize: font(12), color: c.textSecondary },
  });
}
