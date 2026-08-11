/**
 * NAVI — pull down from the top of a page to reload it.
 *
 * WHY THIS IS INJECTED JAVASCRIPT AND NOT A PROP. `react-native-webview` has a
 * `pullToRefreshEnabled` prop and it is `@platform ios` — there is no Android
 * implementation in 13.15.0. The usual React Native answer, wrapping the view
 * in a `ScrollView` with a `RefreshControl`, cannot be used here either: the
 * WebView does its own scrolling, and nesting it inside a scroll container
 * makes a page that fights the finger. So the gesture is detected inside the
 * page, where the real scroll position lives.
 *
 * WHY IT ALSO RUNS ON iOS. One implementation, one behaviour, one threshold.
 * The native iOS control would put a second, differently-tuned pull gesture on
 * one of the two platforms, and this app's users are the people least served by
 * a control that behaves differently depending on the phone they own.
 *
 * WHAT IT DELIBERATELY DOES NOT DO:
 *
 *   - It never calls `preventDefault`. A page that implements its own pull
 *     gesture (Gmail, Twitter) keeps it; ours only fires when the page is
 *     genuinely at the top and has not consumed the touch.
 *   - It ignores multi-touch. Two fingers moving down is a pinch-zoom ending,
 *     not a pull, and reloading in the middle of one loses the user's place.
 *   - It ignores horizontal drags. A diagonal swipe on a carousel is not a
 *     request to reload the page.
 *
 * THE INDICATOR IS DRAWN IN THE PAGE. React Native cannot see the finger — the
 * WebView swallows the touch — so a spinner rendered on the native side could
 * only appear after the reload had already been decided. Drawing it here means
 * the user sees the pull respond as they make it, which is the entire point of
 * the gesture: it has to be abandonable.
 */

/** The bridge channel. Matched by `onMessage` in BrowserScreen. */
export const PULL_REFRESH_CHANNEL = 'navi:pull-refresh';

/**
 * How far down the finger must travel before the pull counts, in CSS pixels.
 *
 * 90 rather than the ~60 a typical browser uses. This app adapts itself for
 * people with tremor and reduced motor control, for whom a short threshold
 * turns an ordinary scroll-up-from-the-top into an accidental page reload —
 * and a reload loses scroll position, form state and any adaptation in flight.
 * The cost of a slightly longer pull is a moment; the cost of an accidental one
 * is the page.
 */
const PULL_THRESHOLD = 90;

/** Ignore drags steeper than this off vertical (a swipe, not a pull). */
const HORIZONTAL_TOLERANCE = 60;

/**
 * Build the script for the active theme.
 *
 * THE COLOURS ARE ARGUMENTS, NOT CONSTANTS. They were literals until
 * themeCoverage.check.js refused them, and it was right to: an indicator painted
 * in the light palette's blue is drawn over the top of a dark-mode page, and it
 * ignores the high-contrast setting entirely — on an app whose users are the
 * ones who chose high contrast for a reason.
 *
 * @param {{ idle: string, ready: string, surface: string }} colors
 *   `idle` while the pull is short of the threshold, `ready` once releasing
 *   would reload, `surface` behind the glyph.
 */
export function buildPullToRefreshScript(colors) {
  const idle = JSON.stringify(colors.idle);
  const ready = JSON.stringify(colors.ready);
  const surface = JSON.stringify(colors.surface);

  return `
(function () {
  if (window.__naviPullToRefresh) return;
  window.__naviPullToRefresh = true;

  var CHANNEL = ${JSON.stringify(PULL_REFRESH_CHANNEL)};
  var THRESHOLD = ${PULL_THRESHOLD};
  var H_TOLERANCE = ${HORIZONTAL_TOLERANCE};

  var startY = 0, startX = 0, pulling = false, fired = false;
  var indicator = null;

  // The scroll offset, asking every element that could own it. A page using
  // a scrolling <div> rather than the document reports 0 on window.scrollY
  // forever, and without this the gesture would fire anywhere on such a page.
  function scrollTop() {
    return Math.max(
      window.pageYOffset || 0,
      document.documentElement ? document.documentElement.scrollTop : 0,
      document.body ? document.body.scrollTop : 0
    );
  }

  function ensureIndicator() {
    if (indicator) return indicator;
    indicator = document.createElement('div');
    indicator.setAttribute('aria-hidden', 'true');
    indicator.style.cssText = [
      'position:fixed', 'top:0', 'left:50%', 'z-index:2147483647',
      'width:36px', 'height:36px', 'margin-left:-18px', 'border-radius:50%',
      'background:' + ${surface},
      'box-shadow:0 2px 10px rgba(0,0,0,0.28)',
      'display:flex', 'align-items:center', 'justify-content:center',
      'font:600 19px system-ui,-apple-system,sans-serif', 'color:' + ${idle},
      'pointer-events:none', 'transform:translateY(-48px)',
      'transition:opacity 120ms linear'
    ].join(';');
    indicator.textContent = '\\u21bb';
    (document.body || document.documentElement).appendChild(indicator);
    return indicator;
  }

  function moveIndicator(distance) {
    var el = ensureIndicator();
    var progress = Math.min(1, distance / THRESHOLD);
    // Track the finger at a decreasing rate, so the control feels like it is
    // being stretched rather than dragged — and so passing the threshold is
    // visible as the icon coming to rest.
    el.style.transform =
      'translateY(' + (-48 + progress * 92) + 'px) rotate(' + progress * 300 + 'deg)';
    el.style.opacity = String(progress);
    el.style.color = progress >= 1 ? ${ready} : ${idle};
  }

  function hideIndicator() {
    if (!indicator) return;
    indicator.style.transform = 'translateY(-48px)';
    indicator.style.opacity = '0';
  }

  document.addEventListener('touchstart', function (e) {
    // Only a single finger, and only when the page is already at the very top.
    if (!e.touches || e.touches.length !== 1 || scrollTop() > 0) {
      pulling = false;
      return;
    }
    startY = e.touches[0].clientY;
    startX = e.touches[0].clientX;
    pulling = true;
    fired = false;
  }, { passive: true });

  document.addEventListener('touchmove', function (e) {
    if (!pulling || fired || !e.touches || e.touches.length !== 1) return;

    var dy = e.touches[0].clientY - startY;
    var dx = Math.abs(e.touches[0].clientX - startX);

    // The page scrolled away under the finger, or the drag turned sideways,
    // or it is heading up. None of those are a pull.
    if (dy <= 0 || dx > H_TOLERANCE || scrollTop() > 0) {
      pulling = false;
      hideIndicator();
      return;
    }
    moveIndicator(dy);
  }, { passive: true });

  function release() {
    if (!pulling) return;
    pulling = false;
    hideIndicator();
  }

  document.addEventListener('touchend', function (e) {
    if (!pulling || fired) { release(); return; }
    var touch = (e.changedTouches && e.changedTouches[0]) || null;
    var dy = touch ? touch.clientY - startY : 0;
    var dx = touch ? Math.abs(touch.clientX - startX) : 0;

    if (dy >= THRESHOLD && dx <= H_TOLERANCE && scrollTop() === 0) {
      fired = true;
      try {
        window.ReactNativeWebView.postMessage(
          JSON.stringify({ channel: CHANNEL })
        );
      } catch (err) {}
    }
    release();
  }, { passive: true });

  document.addEventListener('touchcancel', release, { passive: true });
})();
true;
`;
}
