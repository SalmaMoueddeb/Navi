/**
 * NAVI — WebView & Injection (Tâche 2)
 *
 * Navigateur in-app qui :
 *  • Charge le site cible
 *  • Injecte le script de nettoyage DOM
 *  • Applique les instructions d'adaptation avec animations
 *  • Communique via postMessage bridge
 */

import React, { useRef, useState, useCallback, useImperativeHandle, forwardRef } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { WebView } from 'react-native-webview';
import { Ionicons } from '@expo/vector-icons';

// ── Script de nettoyage DOM ────────────────

const DOM_CLEANER_SCRIPT = `
(function() {
  var selectorsToRemove = [
    '[class*="cookie"]','[id*="cookie"]',
    '[class*="popup"]','[id*="popup"]',
    '[class*="modal"]','[id*="modal"]',
    '[class*="overlay"]','[id*="overlay"]',
    '[class*="banner"]','[id*="banner"]',
    'iframe[src*="ads"]','iframe[src*="doubleclick"]',
    '[class*="advert"]','[id*="advert"]'
  ];
  selectorsToRemove.forEach(function(sel) {
    document.querySelectorAll(sel).forEach(function(el) { el.remove(); });
  });
  document.body.style.overflow = 'auto';
  document.documentElement.style.overflow = 'auto';

  function extractCleanDom(el, depth) {
    if (depth > 5 || !el || el.nodeType !== 1) return null;
    var tag = el.tagName.toLowerCase();
    if (['script','style','noscript','svg','path'].indexOf(tag) !== -1) return null;
    var node = {
      tag: tag,
      id: el.id || undefined,
      classes: el.className && typeof el.className === 'string'
        ? el.className.split(' ').filter(function(c){return c;}).slice(0,3) : [],
      text: el.children.length === 0 ? (el.textContent||'').trim().substring(0,80) : undefined,
      role: el.getAttribute('role') || undefined,
      children: []
    };
    for (var i = 0; i < el.children.length; i++) {
      var child = extractCleanDom(el.children[i], depth + 1);
      if (child) node.children.push(child);
    }
    return node;
  }

  var cleaned = extractCleanDom(document.body, 0);
  window.ReactNativeWebView.postMessage(JSON.stringify({
    channel: 'dom_ready',
    data: JSON.stringify(cleaned)
  }));
})();
true;
`;

// ── Script de profiling JS (tâche 4) ───────

const PROFILING_SCRIPT = `
(function() {
  if (window._naviProfilingActive) return;
  window._naviProfilingActive = true;

  var lastClickTime = 0, lastClickX = 0, lastClickY = 0;
  var scrollTimer = null;

  document.addEventListener('click', function(e) {
    var now = Date.now();
    var dx = e.clientX - lastClickX, dy = e.clientY - lastClickY;
    var dist = Math.sqrt(dx*dx + dy*dy);
    var dt = now - lastClickTime;

    if (dt < 600 && dist > 30 && dist < 150) {
      send('tapMiss', { distance: Math.round(dist), interval_ms: dt, x: e.clientX, y: e.clientY });
    }
    if (dt < 400 && dist < 50) {
      send('rapidDoubleTap', { interval_ms: dt, x: e.clientX, y: e.clientY });
    }
    lastClickTime = now; lastClickX = e.clientX; lastClickY = e.clientY;
  }, true);

  window.addEventListener('scroll', function() {
    if (scrollTimer) {
      var pause = Date.now() - scrollTimer;
      if (pause > 800 && pause < 5000) {
        send('scrollHesitation', { pause_ms: pause });
      }
    }
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(function() { scrollTimer = Date.now(); }, 100);
  }, { passive: true });

  function send(type, details) {
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        channel: 'user_struggle', data: { type: type, details: details }
      }));
    } catch(e) {}
  }
})();
true;
`;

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
          toast.style.cssText='position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:#1A1A1A;color:#fff;padding:10px 20px;border-radius:20px;font-size:13px;z-index:99999;opacity:0;transition:opacity 0.3s';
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
    try {
      const payload = JSON.parse(event.nativeEvent.data);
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
          <ActivityIndicator size="small" color="#3B82F6" />
        </View>
      )}

      <WebView
        ref={webViewRef}
        source={{ uri: currentUrl }}
        style={s.webview}
        javaScriptEnabled
        domStorageEnabled
        onMessage={onMessage}
        onNavigationStateChange={onNavigationStateChange}
        onLoadStart={() => setIsLoading(true)}
        onLoadEnd={onLoadEnd}
        injectedJavaScript={DOM_CLEANER_SCRIPT + PROFILING_SCRIPT}
        userAgent="NaviAssistant/1.0"
      />

      {showNavBar && (
        <View style={s.navBar}>
          <TouchableOpacity
            onPress={() => webViewRef.current?.goBack()}
            disabled={!canGoBack}
          >
            <Ionicons name="chevron-back" size={22} color={canGoBack ? '#1A1A1A' : '#D1D5DB'} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => webViewRef.current?.goForward()}
            disabled={!canGoForward}
          >
            <Ionicons name="chevron-forward" size={22} color={canGoForward ? '#1A1A1A' : '#D1D5DB'} />
          </TouchableOpacity>
          <View style={s.urlBar}>
            <Text style={s.urlText} numberOfLines={1}>{shortenUrl(currentUrl)}</Text>
          </View>
          <TouchableOpacity onPress={() => webViewRef.current?.reload()}>
            <Ionicons name="refresh" size={20} color="#1A1A1A" />
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
});

NaviWebView.displayName = 'NaviWebView';
export default NaviWebView;

// ── Styles ─────────────────────────────────

const s = StyleSheet.create({
  container: { flex: 1 },
  webview: { flex: 1 },
  loadingBar: { height: 3, backgroundColor: '#E5E7EB', justifyContent: 'center' },
  navBar: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 12, paddingVertical: 8,
    backgroundColor: '#fff',
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#E5E7EB',
  },
  urlBar: { flex: 1, backgroundColor: '#F3F4F6', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
  urlText: { fontSize: 12, color: '#6B7280' },
});
