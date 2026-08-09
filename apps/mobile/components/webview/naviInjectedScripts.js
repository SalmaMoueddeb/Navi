/**
 * Scripts injected into every Navi WebView.
 *
 * These were duplicated verbatim between BrowserScreen and NaviWebView, which
 * meant a fix to one silently left the other behind. They live here now.
 *
 * Split into four pieces because the two consumers need different subsets:
 *   ZOOM_ENABLER_SCRIPT   — restores pinch-zoom on pages that disable it. Both.
 *   DOM_CLEANER_SCRIPT    — removes cookie/ad/overlay clutter. Adaptation only
 *                           (agent WebView must KEEP consent UI to click it).
 *   DOM_EXTRACTOR_SCRIPT  — posts a simplified DOM tree for the adaptation
 *                           pipeline. Only NaviWebView has a consumer, and the
 *                           payload is large, so the browser does not pay for it.
 *   PROFILING_SCRIPT      — interaction telemetry.
 */

/**
 * Give the user back pinch-zoom.
 *
 * A large share of the mobile web ships `user-scalable=no` or `maximum-scale=1`,
 * which makes the browser refuse the pinch gesture outright. For a user who
 * needs magnification that removes the only remedy they had, so Safari and
 * Chrome both now ignore those directives for accessibility. This WebView is not
 * either of those browsers, so it has to do it itself.
 *
 * Rewriting the tag rather than deleting it: some layouts genuinely depend on
 * `width=device-width`, and dropping the tag entirely would reflow the page to a
 * desktop viewport. Only the scale-locking parts are overridden.
 *
 * Note this also un-blinds the zoom telemetry below. Before this script an
 * absent zoom event was ambiguous — it could mean "no visual difficulty" or "the
 * page refused". Now silence means the user genuinely did not zoom.
 */

import { DARK } from '@/constants/naviPalette';
import { READING_ROOTS_JS } from './readingRoots';

export const ZOOM_ENABLER_SCRIPT = `
(function() {
  if (window._naviZoomEnabled) return;
  window._naviZoomEnabled = true;

  var DESIRED = 'width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=10, user-scalable=yes';

  function locksScale(content) {
    if (!/user-scalable/i.test(content)) return true;
    if (/user-scalable\\s*=\\s*(no|0)\\b/i.test(content)) return true;
    // maximum-scale=1 (or lower) is the other common way to pin the page.
    var max = content.match(/maximum-scale\\s*=\\s*([0-9.]+)/i);
    if (max && parseFloat(max[1]) < 2) return true;
    return false;
  }

  function relaxViewport() {
    var metas = document.querySelectorAll('meta[name="viewport"]');
    if (!metas.length) {
      var head = document.head || document.documentElement;
      if (!head) return;
      var meta = document.createElement('meta');
      meta.setAttribute('name', 'viewport');
      meta.setAttribute('content', DESIRED);
      head.appendChild(meta);
      return;
    }
    for (var i = 0; i < metas.length; i++) {
      var content = metas[i].getAttribute('content') || '';
      // Idempotent by construction: DESIRED does not match locksScale, so the
      // observer below cannot drive this into a write loop.
      if (locksScale(content)) metas[i].setAttribute('content', DESIRED);
    }
  }

  relaxViewport();

  // Single-page apps commonly re-write the viewport after hydration, which would
  // silently re-lock the page, so keep watching instead of fixing it once.
  try {
    var target = document.head || document.documentElement;
    if (target && window.MutationObserver) {
      new MutationObserver(relaxViewport).observe(target, {
        childList: true, subtree: true, attributes: true, attributeFilter: ['content'],
      });
    }
  } catch (e) {}

  // Some pages block the gesture in CSS rather than the meta tag.
  try {
    var style = document.createElement('style');
    style.textContent = 'html,body{touch-action:auto !important;-ms-touch-action:auto !important;}';
    (document.head || document.documentElement).appendChild(style);
  } catch (e) {}
})();
true;
`;

export const DOM_CLEANER_SCRIPT = `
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
})();
true;
`;

export const DOM_EXTRACTOR_SCRIPT = `
(function() {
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

/**
 * PROFILING_SCRIPT v2.
 *
 * Message shape is unchanged — { channel: 'user_struggle', data: { type,
 * details } } — so NaviProfilingService.recordFromWebView keeps working, and the
 * existing tapMiss / rapidDoubleTap / scrollHesitation details keep their
 * snake_case keys so the backend payload does not change. New event types use
 * camelCase details, matching the signal reducers.
 *
 * What v2 adds over the original three heuristics:
 *
 *   zoom            — visualViewport scale. This is the direct answer to "is the
 *                     user zooming a lot", which nothing measured before.
 *   tap             — touch duration, finger jitter between down and up, and the
 *                     size of and offset within the element actually hit. Small
 *                     targets and large hit offsets are what "can't hit things"
 *                     really looks like.
 *   scroll          — signed deltas, so re-reading (direction reversal) can be
 *                     distinguished from ordinary reading.
 *   firstInteraction— how long the page sat untouched before the first action.
 *
 * The old caveat here — that a page with `user-scalable=no` emits no zoom events
 * because the browser refuses the gesture — no longer applies: ZOOM_ENABLER_SCRIPT
 * runs first and unlocks those pages. Absent zoom now means the user did not
 * zoom, rather than that the page refused to let them.
 */
export const PROFILING_SCRIPT = `
(function() {
  if (window._naviProfilingActive) return;
  window._naviProfilingActive = true;

  var ZOOM_MIN_DELTA = 0.05;
  var ZOOM_THROTTLE_MS = 250;
  var SCROLL_THROTTLE_MS = 150;
  var HESITATION_MIN_MS = 800;
  var HESITATION_MAX_MS = 5000;
  var DRAG_THRESHOLD_PX = 24;

  var lastClickTime = 0, lastClickX = 0, lastClickY = 0;
  var loadedAt = Date.now();
  var firstInteractionSent = false;

  function send(type, details) {
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        channel: 'user_struggle', data: { type: type, details: details }
      }));
    } catch(e) {}
  }

  function noteFirstInteraction() {
    if (firstInteractionSent) return;
    firstInteractionSent = true;
    send('firstInteraction', { sinceLoadMs: Date.now() - loadedAt });
  }

  // ── taps: the legacy heuristics, unchanged in shape ──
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

  // ── touch: duration, jitter, and what was actually aimed at ──
  var openTouch = null;

  document.addEventListener('touchstart', function(e) {
    noteFirstInteraction();
    var t = e.touches[0];
    if (!t) return;
    openTouch = { x: t.clientX, y: t.clientY, startedAt: Date.now(), maxDrift: 0 };
  }, { passive: true, capture: true });

  document.addEventListener('touchmove', function(e) {
    if (!openTouch) return;
    var t = e.touches[0];
    if (!t) return;
    var drift = Math.sqrt(
      Math.pow(t.clientX - openTouch.x, 2) + Math.pow(t.clientY - openTouch.y, 2)
    );
    if (drift > openTouch.maxDrift) openTouch.maxDrift = drift;
  }, { passive: true, capture: true });

  document.addEventListener('touchend', function(e) {
    var touch = openTouch;
    openTouch = null;
    if (!touch) return;

    var t = e.changedTouches[0];
    if (!t) return;

    // A drag is not a tap: its travel is intent, not hand instability.
    if (touch.maxDrift >= DRAG_THRESHOLD_PX) return;

    var details = {
      durationMs: Date.now() - touch.startedAt,
      jitterPx: Math.round(Math.sqrt(
        Math.pow(t.clientX - touch.x, 2) + Math.pow(t.clientY - touch.y, 2)
      ) * 10) / 10
    };

    try {
      var el = document.elementFromPoint(touch.x, touch.y);
      if (el) {
        var rect = el.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          details.targetSizePx = Math.round(Math.min(rect.width, rect.height));
          // How far from the centre the finger landed, as a fraction of the
          // half-extent: 0 is dead centre, 1 is right on the edge.
          var offsetX = Math.abs(touch.x - (rect.left + rect.width / 2)) / (rect.width / 2);
          var offsetY = Math.abs(touch.y - (rect.top + rect.height / 2)) / (rect.height / 2);
          details.hitOffsetNorm = Math.round(Math.max(offsetX, offsetY) * 1000) / 1000;
        }
        var fontSize = parseFloat(window.getComputedStyle(el).fontSize);
        if (fontSize > 0) details.fontSizePx = Math.round(fontSize * 10) / 10;
      }
    } catch(err) {}

    send('tap', details);
  }, { passive: true, capture: true });

  // ── zoom: the direct "is the user magnifying" signal ──
  if (window.visualViewport) {
    var lastScale = window.visualViewport.scale;
    var lastZoomSentAt = 0;

    var onViewportChange = function() {
      var scale = window.visualViewport.scale;
      var now = Date.now();
      if (Math.abs(scale - lastScale) < ZOOM_MIN_DELTA) return;
      if (now - lastZoomSentAt < ZOOM_THROTTLE_MS) return;
      lastScale = scale;
      lastZoomSentAt = now;
      send('zoom', { scale: Math.round(scale * 1000) / 1000 });
    };

    window.visualViewport.addEventListener('resize', onViewportChange);
    window.visualViewport.addEventListener('scroll', onViewportChange);
  }

  // ── scroll: signed deltas plus the hesitation heuristic ──
  var lastScrollY = window.scrollY || 0;
  var lastScrollSentAt = 0;
  var lastScrollAt = 0;
  var pendingDy = 0;

  window.addEventListener('scroll', function() {
    noteFirstInteraction();
    var now = Date.now();
    var y = window.scrollY || 0;
    pendingDy += y - lastScrollY;
    lastScrollY = y;

    // A long gap between scrolls, then scrolling again, is the pause the
    // original heuristic was reaching for.
    if (lastScrollAt) {
      var pause = now - lastScrollAt;
      if (pause > HESITATION_MIN_MS && pause < HESITATION_MAX_MS) {
        send('scrollHesitation', { pause_ms: pause });
      }
    }
    lastScrollAt = now;

    if (now - lastScrollSentAt >= SCROLL_THROTTLE_MS && pendingDy !== 0) {
      send('scroll', { dy: Math.round(pendingDy) });
      pendingDy = 0;
      lastScrollSentAt = now;
    }
  }, { passive: true });
})();
true;
`;

/**
 * What BrowserScreen injects: unlock zoom, clean the page, then watch how it is
 * used. Zoom goes first so the viewport is already relaxed before the profiler
 * records its first scale reading.
 */
/**
 * Tell the page which scheme the app is in.
 *
 * A WebView does not inherit the app's theme, so the browser tab inside a dark
 * Navi was a bright white rectangle — the single most jarring thing about dark
 * mode here. Setting `color-scheme` lets sites that already support dark serve
 * their own version, which is far better than us trying to invert theirs.
 *
 * The fallback below only paints the page's own background and default text
 * when the site offers no dark theme at all. It deliberately does NOT restyle
 * the site's components: a blanket filter inversion turns photographs into
 * negatives and breaks the contrast the site's own designers chose.
 */
export function colorSchemeScript(scheme) {
  const isDark = scheme === 'dark';
  return `
(function() {
  try {
    var meta = document.querySelector('meta[name="color-scheme"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'color-scheme');
      document.head && document.head.appendChild(meta);
    }
    meta.setAttribute('content', ${isDark ? "'dark light'" : "'light dark'"});
    document.documentElement.style.colorScheme = ${isDark ? "'dark'" : "'light'"};

    ${isDark ? `
    // Only if the site has no dark theme of its own — detected by its computed
    // background still being near-white after color-scheme was applied.
    var bg = getComputedStyle(document.documentElement).backgroundColor || '';
    var rgb = bg.match(/\\d+/g);
    var isLightBg = !rgb || (Number(rgb[0]) + Number(rgb[1]) + Number(rgb[2])) / 3 > 200;
    if (isLightBg) {
      var s = document.createElement('style');
      s.setAttribute('data-navi-scheme', 'dark');
      s.textContent = 'html{background:${DARK.background} !important;}body{background:transparent !important;}';
      document.head && document.head.appendChild(s);
    }
    ` : ''}
  } catch (e) {}
})();
true;
`;
}

/** Agent BrowserScreen: never strip cookie/banner nodes — the agent must click them. */
export const BROWSER_INJECTED_SCRIPT = ZOOM_ENABLER_SCRIPT + PROFILING_SCRIPT;

/** What NaviWebView injects: zoom + cleaner + DOM tree its pipeline consumes. */
export const ADAPTIVE_INJECTED_SCRIPT =
  ZOOM_ENABLER_SCRIPT + DOM_CLEANER_SCRIPT + DOM_EXTRACTOR_SCRIPT + PROFILING_SCRIPT;

/**
 * CLUTTER_MAP_SCRIPT — the page, described well enough to decide about.
 *
 * WHY IT EXISTS. `/web/adapt` used to send the model `parse_html`'s summary:
 * title, headings, 1500 characters of text, and some counts. Nothing about
 * structure — no ids, no classes, no sizes, no positions. The model could
 * therefore only ever propose generic selectors (`nav`, `aside`) and missed the
 * things that actually stand between the user and the page: the consent
 * banner, the sticky header, the newsletter modal.
 *
 * `DOM_EXTRACTOR_SCRIPT` above already carries ids and classes, but it is a
 * recursive tree to depth 5 with no geometry, and nothing consumes it — its
 * only reader was the dead NaviWebView. A tree is the wrong shape anyway: what
 * a decision needs is a RANKED LIST of candidate blocks, each with a selector
 * that can be acted on and enough measurement to judge it.
 *
 * WHAT MEASUREMENT BUYS. "a fixed div covering 38% of the screen containing the
 * word cookies" is decidable. "there is an <aside> somewhere" is not. Position
 * and area cannot be inferred from markup — the same HTML is a strip on a
 * tablet and a wall on a small phone — so they are read from the live layout.
 *
 * WHAT IT DELIBERATELY LEAVES OUT. Field values, form contents, anything typed.
 * Text is sampled to 100 characters for identification only. `prepareSnapshot`
 * remains the redaction barrier for the markup path; this is a second, narrower
 * channel and it does not widen it.
 */
export {
  FEATURE_MAP_CHANNEL,
  FEATURE_MAP_SCRIPT,
} from './featureMapScript';

export const CLUTTER_MAP_CHANNEL = 'navi-clutter-map';

export const CLUTTER_MAP_SCRIPT = `
(function() {
  try {
    var vw = window.innerWidth || 1;
    var vh = window.innerHeight || 1;
    var viewportArea = vw * vh;

    // A selector the agent can act on later. Preference order matters: an id is
    // stable across renders, a rare class is usually stable, and nth-of-type is
    // a last resort that breaks as soon as the page reflows.
    function selectorFor(el) {
      if (el.id && /^[A-Za-z][\\w-]*$/.test(el.id)) return '#' + el.id;

      var classes = (el.className && typeof el.className === 'string')
        ? el.className.split(/\\s+/).filter(function(c) { return /^[A-Za-z][\\w-]*$/.test(c); })
        : [];
      for (var i = 0; i < classes.length; i++) {
        if (document.getElementsByClassName(classes[i]).length === 1) {
          return '.' + classes[i];
        }
      }

      var tag = el.tagName.toLowerCase();
      if (classes.length) return tag + '.' + classes[0];

      // NO nth-of-type FALLBACK ANY MORE.
      //
      // It produced div:nth-of-type(3) — ambiguous (there are dozens), and
      // unstable (it moves the moment the page reflows). Worse, the model could
      // see it was ambiguous and tried to fix it by DECORATING what we offered:
      //
      //   offered  div:nth-of-type(3)
      //   returned div:nth-of-type(3)[aria-label*='newsletter']
      //
      // which the exact-match check then refused, so a run ended with hides: 4
      // — the known vendors and none of the model's actual choices. The model
      // was being more careful than our selectors allowed.
      //
      // Stamping is the answer: the element gets a unique attribute, and THAT
      // is what we offer. Unambiguous, stable across a reflow, exact-matchable,
      // and impossible to hallucinate — a number either was in the map or it
      // was not. The stamp is also how Rétablir finds what it touched.
      return null;
    }

    var LANDMARKS = ['main', 'article', 'header', 'footer', 'nav', 'aside', 'form'];

    var blocks = [];
    var candidates = document.body ? document.body.querySelectorAll('div, section, aside, nav, header, footer, form, ins') : [];

    for (var i = 0; i < candidates.length && blocks.length < 400; i++) {
      var el = candidates[i];
      var rect = el.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 24) continue;

      var style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;

      var tag = el.tagName.toLowerCase();
      var role = el.getAttribute('role') || '';
      var links = el.querySelectorAll('a').length;
      var text = (el.textContent || '').replace(/\\s+/g, ' ').trim();

      // Prefer a real selector when the page gives us one — it is readable in a
      // log and survives a re-snapshot. Otherwise stamp.
      var selector = selectorFor(el);
      if (!selector) {
        var stamp = 'b' + blocks.length;
        try {
          el.setAttribute('data-navi-block', stamp);
          selector = '[data-navi-block="' + stamp + '"]';
        } catch (stampErr) {
          continue;
        }
      }

      blocks.push({
        selector: selector,
        tag: tag,
        role: role || undefined,
        // Percent of the viewport, not pixels: the same number means the same
        // thing on every screen, which is what a threshold needs.
        areaPct: Math.round((rect.width * rect.height / viewportArea) * 1000) / 10,
        position: style.position,
        // A block that is mostly links is navigation, whatever it is called.
        linkDensity: text.length ? Math.round((links / Math.max(1, text.length / 40)) * 100) / 100 : 0,
        isLandmark: LANDMARKS.indexOf(tag) !== -1 || !!role,
        textSample: text.slice(0, 100)
      });
    }

    // Biggest first: the things covering the page are the things worth a
    // decision, and the list has to be cut somewhere.
    blocks.sort(function(a, b) { return b.areaPct - a.areaPct; });

    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      channel: 'navi-clutter-map',
      blocks: blocks.slice(0, 40),
      viewport: { width: vw, height: vh }
    }));
  } catch (e) {
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      channel: 'navi-clutter-map',
      blocks: [],
      error: String(e && e.message || e)
    }));
  }
  true;
})();
`;

/** Where the Reader's extracted content comes back. */
export const READER_EXTRACT_CHANNEL = 'navi-reader-extract';

/**
 * READER MODE — take the text out of the page instead of restyling it.
 *
 * WHY A SECOND MODE AT ALL. The CSS inject rewrites the page in place, which
 * keeps the site recognisable and is the right default. But it can only ever
 * push against what the site already does: its own !important rules, its
 * scripts re-applying styles, its layout. On a dense article that fight is
 * visible. Reading the text into a surface Navi owns ends the fight.
 *
 * DELIBERATELY BLUNT. `innerText` of the reading root, split on block elements.
 * No Readability-style scoring, no shadow DOM traversal, no waiting for lazy
 * content, no LLM rewrite. On a paywalled or heavily client-rendered page this
 * returns little or nothing — and that is why `ok: false` exists and why the
 * inject stays the default. A Reader that promises the article and delivers
 * half of it is worse than no Reader; one that admits it found nothing costs a
 * tap.
 *
 * `innerText` and not `textContent` on purpose: it respects `display: none`, so
 * the cookie banner and the nav that the page has already hidden do not arrive
 * as paragraphs.
 */
export const READER_EXTRACT_SCRIPT = `
(function() {
  try {
    ${READING_ROOTS_JS}

    var roots = pickReadingRoots();

    var BLOCK_SEL = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, pre, figcaption';
    var CHROME_SEL = 'nav, aside, footer, [role="navigation"], [role="complementary"], [role="contentinfo"]';
    var KIND = {
      H1: 'heading', H2: 'heading', H3: 'heading', H4: 'heading',
      H5: 'heading', H6: 'heading', LI: 'list', BLOCKQUOTE: 'quote',
      PRE: 'code', FIGCAPTION: 'caption'
    };

    function inChrome(node) {
      try {
        return !!(node.closest && node.closest(CHROME_SEL));
      } catch (e) { return false; }
    }

    var blocks = [];
    // NO DEDUPLICATION BY TEXT. An earlier version dropped any block whose text
    // it had already seen, which silently loses a legitimately repeated
    // paragraph — and losing content is the one failure that matters here.
    for (var r = 0; r < roots.length; r++) {
      var found = roots[r].querySelectorAll(BLOCK_SEL);
      for (var b = 0; b < found.length && blocks.length < 300; b++) {
        var node = found[b];
        if (inChrome(node)) continue;
        // A <p> inside an <li> would otherwise be read twice.
        if (node.parentElement && node.parentElement.closest &&
            node.parentElement.closest(BLOCK_SEL)) continue;
        var t = (node.innerText || '').replace(/\\s+/g, ' ').trim();
        if (t.length < 2) continue;
        blocks.push({
          kind: KIND[node.tagName] || 'paragraph',
          level: node.tagName.charAt(0) === 'H' ? Number(node.tagName.charAt(1)) || 0 : 0,
          text: t.slice(0, 4000)
        });
      }
    }

    var chars = 0;
    for (var c = 0; c < blocks.length; c++) chars += blocks[c].text.length;

    // Thresholds: enough prose to be an article, not a nav shell.
    var ok = chars >= 300 && blocks.length >= 2;

    var heading = null;
    for (var ri = 0; ri < roots.length && !heading; ri++) {
      heading = roots[ri].querySelector('h1');
    }
    if (!heading) heading = document.querySelector('h1');
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      channel: 'navi-reader-extract',
      ok: ok,
      chars: chars,
      title: ((heading && heading.innerText) || document.title || '').trim().slice(0, 200),
      url: location.href,
      blocks: blocks
    }));
  } catch (e) {
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      channel: 'navi-reader-extract',
      ok: false,
      blocks: [],
      error: String(e && e.message || e)
    }));
  }
  true;
})();
`;
