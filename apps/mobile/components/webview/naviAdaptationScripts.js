/**
 * NAVI — applying an adaptation to a page inside the WebView.
 *
 * ONE STYLE ELEMENT when CSP allows it; CSSOM setProperty('…','important') as
 * the reliable path — many French sites (service-public, lemonde, …) block
 * injected <style> via Content-Security-Policy, which made Adapter look like a
 * no-op.
 *
 * Every CSSOM write stores the previous inline value so Rétablir can reverse
 * without a full reload. While adapted, a MutationObserver re-hides known CMP
 * banners that SPA frameworks re-inject.
 */

/** The single node every rule lives in — and the whole of the undo. */
export const ADAPTATION_STYLE_ID = 'navi-adaptation';

/**
 * The @font-face node, kept apart from the adaptation node on purpose.
 *
 * The embedded font is ~150 KB of base64 and the adaptation script is rebuilt
 * and re-injected on every A+ / A− press. Putting the two in one node would
 * re-send that payload on each keystroke of the size control.
 */
export const FONT_FACE_STYLE_ID = 'navi-font-face';

/**
 * Base minimum scale whenever the user asks to adapt a page.
 * Kept modest (was 1.35): denser sites use fixed-height chrome, and a hard
 * 135% root font-size overflows navs/cards into overlapping text.
 * Profile Compte / DB can raise this via {@link readingFloorFromProfile}.
 */
export const READING_FLOOR_SCALE = 1.15;

/** Raised floors when Compte asks for Grand / Très grand (or DB fontScale). */
export const READING_FLOOR_LARGE = 1.25;
export const READING_FLOOR_XLARGE = 1.35;

import { FONT_STACKS } from '@/constants/accessibleFonts';

const LEGACY_DYSLEXIA_FONT_STACK = FONT_STACKS.dyslexia;

/** Resolve contrast from theme tokens (`highContrast`) or legacy `contrast`. */
export function contrastFromTokens(tokens = {}) {
  if (tokens.highContrast === true || tokens.contrast === 'high') return 'high';
  return 'standard';
}

/**
 * Reading-mode floor from Compte `textSize` and accepted `adaptation.fontScale`.
 * A dense-site cap must not win against an explicit Grand / Très grand ask.
 */
export function readingFloorFromProfile(tokens = {}) {
  const textSize = String(tokens.textSize || '').toLowerCase();
  const scale = Math.max(
    Number(tokens.fontScale) || 0,
    Number(tokens.adaptationFontScale) || 0
  );
  if (textSize === 'xlarge' || scale >= 1.45) return READING_FLOOR_XLARGE;
  if (textSize === 'large' || scale >= 1.25) return READING_FLOOR_LARGE;
  return READING_FLOOR_SCALE;
}

/**
 * Effective reading settings for an Adapter press.
 *
 * Adapter always means four things for this product:
 *   1. larger text (modest floor scale — strong scale comes from the profile)
 *   2. no animations
 *   3. reading colours (cream, or high-contrast from profile)
 *   4. voice available (speak flag — BrowserScreen reads aloud)
 *
 * It deliberately does NOT restyle every span/anchor or force min-height on
 * links: that is what made adapted pages look like overlapping text.
 * Text / line-height / letter-spacing apply only inside the outermost
 * main/article column — page chrome is left to the site.
 */
export function resolveReadingSettings(tokens = {}, presentation = {}) {
  const readingMode = tokens.readingMode !== false;
  const tokenScale = Number(tokens.fontScale) || 1;
  const presScale = Number(presentation.fontScale) || 1;
  const profileFloor = readingFloorFromProfile(tokens);
  const fontScale = readingMode
    ? Math.max(tokenScale, presScale, profileFloor)
    : Math.max(tokenScale, presScale);
  const maxScale = Number(presentation.maxFontScale);
  // Never let a dense-site cap crush below the profile floor the user asked for.
  const effectiveMax =
    Number.isFinite(maxScale) && maxScale > 0
      ? readingMode
        ? Math.max(maxScale, profileFloor)
        : maxScale
      : maxScale;
  const cappedScale =
    Number.isFinite(effectiveMax) && effectiveMax > 0
      ? Math.min(fontScale, effectiveMax)
      : fontScale;
  const lineHeight =
    Number(presentation.lineHeight) ||
    (cappedScale >= 1.45 ? 1.85 : cappedScale >= 1.25 ? 1.7 : 1.6);
  const simplify = presentation.simplify || 'offer';
  return {
    fontScale: cappedScale,
    lineHeight,
    simplify,
    readingMode,
    minTouchTarget: Number(tokens.minTouchTarget) || Number(presentation.minTouchTarget) || 44,
    // Colours always change in reading mode; profile high-contrast wins when set.
    contrast: readingMode
      ? contrastFromTokens(tokens) === 'high'
        ? 'high'
        : 'standard'
      : contrastFromTokens(tokens),
    // Adapter = calm page: kill motion even if the OS flag is off.
    reduceMotion: readingMode ? true : !!tokens.reduceMotion,
    // Respect explicit opt-out (Adapter sets speak: false). Post-inject TTS only
    // when the caller asked for it; focus-mode tap-to-read uses speakOnFocus.
    speak: presentation.speak === true,
    speakOnFocus:
      presentation.speakOnFocus === true ||
      (presentation.speak !== false && presentation.focusMode && presentation.focusMode !== 'none'),
  };
}

/**
 * Count how many visible rules this adaptation would inject.
 */
export function countAdaptationRules(adaptation, tokens = {}, presentation = {}) {
  const reading = resolveReadingSettings(tokens, presentation);
  let n = 0;
  if (reading.readingMode) n += 6;
  if (reading.fontScale > 1) n += 1;
  if (reading.contrast === 'high') n += 1;
  if (reading.minTouchTarget > 44) n += 1;
  if (reading.reduceMotion) n += 1;
  const layout = adaptation?.layout || {};
  if (layout.largeButtons) n += 1;
  if (layout.increasedSpacing || reading.readingMode) n += 1;
  const hides = Array.isArray(adaptation?.elementsToHideSelectors)
    ? adaptation.elementsToHideSelectors
    : [];
  if (hides.some((s) => String(s || '').trim())) n += 1;
  if (String(adaptation?.cssOverrides || '').trim()) n += 1;
  return n;
}

/**
 * Build the injectable script for one adaptation.
 */
export function buildAdaptationScript(adaptation, tokens = {}, presentation = {}) {
  const reading = resolveReadingSettings(tokens, presentation);
  const layout = adaptation?.layout || {};
  const hideNonEssential = !!(
    layout.hideNonEssential ||
    (reading.readingMode &&
      (reading.simplify === 'default' || reading.simplify === 'offer'))
  );
  const denseSite = !!presentation.denseSite;
  const increasedSpacing = !denseSite && !!(
    reading.readingMode ||
    layout.increasedSpacing ||
    reading.fontScale >= 1.2
  );
  // Device linearize / reading floor already force a single column. Honouring
  // a model `columns: 2` on top would undo that and reintroduce sideways scroll.
  const columns =
    presentation.linearize === true || reading.readingMode
      ? 1
      : Number(layout.columns) === 2
        ? 2
        : 1;
  // Lazy + guarded, the same way `pageClutter` is required below: this module
  // is also loaded by the __manual__ vm harness, which has no Metro aliases.
  // The fallback is the palette's own values, not a second opinion about them.
  // WHICH NODE IS THE ARTICLE — shared with `READER_EXTRACT_SCRIPT` rather than
  // written twice. If Adapter and Lecture picked different roots they would show
  // different articles on the same page, and neither would be obviously wrong.
  //
  // Two levels up in both branches on purpose: from `components/webview/` that
  // is `apps/mobile/`, and the __manual__ vm harness resolves the same string
  // from `services/__manual__/` to the same file. `./naviInjectedScripts` would
  // work in Metro and break in the harness.
  let READING_ROOTS_JS;
  try {
    READING_ROOTS_JS = require('@/components/webview/readingRoots').READING_ROOTS_JS;
  } catch {
    READING_ROOTS_JS = require('../../components/webview/readingRoots').READING_ROOTS_JS;
  }

  let READING;
  try {
    READING = require('@/constants/naviPalette').READING;
  } catch {
    READING = require('../../constants/naviPalette').READING;
  }

  // The contrast test, as source, so the page runs the very functions
  // `textContrast.check.js` exercises rather than a hand-copied twin.
  let TEXT_CONTRAST_JS;
  try {
    TEXT_CONTRAST_JS = require('@/services/calculations/textContrast').TEXT_CONTRAST_JS;
  } catch {
    TEXT_CONTRAST_JS = require('../../services/calculations/textContrast').TEXT_CONTRAST_JS;
  }

  // Same arrangement for the focus unit: `focusTargets.check.js` exercises these
  // functions, and these are the functions the page runs.
  let FOCUS_TARGETS_JS;
  try {
    FOCUS_TARGETS_JS = require('@/services/calculations/focusTargets').FOCUS_TARGETS_JS;
  } catch {
    FOCUS_TARGETS_JS = require('../../services/calculations/focusTargets').FOCUS_TARGETS_JS;
  }

  let known = [];
  try {
    // Lazy require so the __manual__ vm harness (no Metro aliases) still loads.
    const pageClutter = require('../../services/calculations/pageClutter');
    known = (pageClutter.knownClutterSelectors() || []).slice(0, 40);
  } catch {
    known = [];
  }

  // Carousel recognition. The decisions are the tested module's; only the DOM
  // walking below is new code, the same split pageClutter uses.
  let carousel = { TRACK_SELECTORS: [], CONTROL_SELECTORS: [], TRACK_HINTS: [], SLIDE_HINTS: [] };
  let CAROUSEL_FREEZE_JS = '';
  try {
    carousel = require('../../services/calculations/carouselFreeze');
    CAROUSEL_FREEZE_JS = carousel.CAROUSEL_FREEZE_JS || '';
  } catch {
    /* leave the empty shape: no selectors means no freeze pass */
  }

  let mergeCarouselTracks;
  let slideHintsFromSelectors;
  try {
    ({ mergeCarouselTracks, slideHintsFromSelectors } = require('../../services/calculations/siteRulesMerge'));
  } catch {
    mergeCarouselTracks = (defaults, rules) => [
      ...new Set([...(defaults || []), ...((rules && rules.carouselTracks) || [])]),
    ];
    slideHintsFromSelectors = (sels, base) => [...new Set([...(base || [])])];
  }

  const siteRules =
    adaptation && adaptation.siteRules && typeof adaptation.siteRules === 'object'
      ? adaptation.siteRules
      : {};
  const carouselTracks = mergeCarouselTracks(carousel.TRACK_SELECTORS || [], siteRules);
  const carouselSlideHints = slideHintsFromSelectors(
    siteRules.carouselSlides || [],
    carousel.SLIDE_HINTS || []
  );

  // Adapter: prefer an accessible stack when Compte asks for Grand / Très grand
  // (or the DB scale already says so), even if the native UI stays on system.
  let fontKey = ['dyslexia', 'atkinson'].includes(presentation.fontFamily)
    ? presentation.fontFamily
    : 'system';
    if (fontKey === 'system' && reading.readingMode) {
    const ts = String(tokens.textSize || '').toLowerCase();
    const scale = Math.max(Number(tokens.fontScale) || 0, Number(presentation.fontScale) || 0);
    if (ts === 'large' || ts === 'xlarge' || scale >= 1.15) {
      fontKey = 'atkinson';
    }
  }
  const readingFontStack = FONT_STACKS[fontKey] || FONT_STACKS.system;

  const payload = JSON.stringify({
    css: String(adaptation?.cssOverrides || ''),
    hides: Array.isArray(adaptation?.elementsToHideSelectors)
      ? adaptation.elementsToHideSelectors.slice(0, 40).map(String)
      : [],
    knownClutter: known,
    layout: {
      ...layout,
      columns,
      increasedSpacing,
      hideNonEssential,
      largeButtons: !!layout.largeButtons || reading.minTouchTarget > 44,
    },
    fontScale: reading.fontScale,
    lineHeight: reading.lineHeight,
    minTouchTarget: reading.minTouchTarget,
    contrast: reading.contrast,
    reduceMotion: reading.reduceMotion,
    readingMode: reading.readingMode,
    dyslexiaFont: readingFontStack,
    useDyslexiaFont: fontKey !== 'system',
    readingFontStack,
    fontFamily: fontKey,
    // KEEPING THE READER'S PLACE. Dims everything except the block under the
    // reader's finger. Driven by `hesitation_rate` (scroll hesitation = losing
    // your place) or low `reading_comfort`.
    focusMode: presentation.focusMode || 'none',
    speak: reading.speak,
    speakOnFocus: reading.speakOnFocus,
    // Someone who zooms cannot use columns: at 200% a two-column layout needs
    // horizontal scrolling for every single line.
    // Opt-IN, not opt-out: `!== false` would linearise every profile that has
    // no measurement yet, which is most of them on a first run.
    linearize: presentation.linearize === true,
    // FROM THE PALETTE, not written into the injected string. `themeCoverage`
    // flags literals wherever they hide, and it was right to: cream-on-near-
    // black is a considered pairing, and naming it in `naviPalette` is what
    // puts it under a measured contrast ratio rather than under memory.
    colours: reading.contrast === 'high' ? READING.highContrast : READING,
    styleId: ADAPTATION_STYLE_ID,
    siteRules: siteRules,
    // How to recognise a carousel, from the tested module — never restated here.
    carousel: {
      tracks: carouselTracks,
      controls: carousel.CONTROL_SELECTORS || [],
      trackHints: carousel.TRACK_HINTS || [],
      slideHints: carouselSlideHints,
    },
  });

  return `
(function() {
  try {
    var a = ${payload};
    ${FOCUS_TARGETS_JS}
    var applied = 0;
    var hidden = 0;
    var cssom = 0;
    var styleTag = false;
    var high = a.contrast === 'high';
    var bg = a.colours.paper;
    var fg = a.colours.ink;
    var link = a.colours.link;
    var maxCol = a.layout && a.layout.columns === 2 ? '48rem' : '38rem';
    var space = !!(a.layout && a.layout.increasedSpacing);
    var forbidden = /^(html|body|main|article|section|div|span|h[1-6]|p|a|img|ul|ol|li|table|thead|tbody|tr|td|th|form|input|textarea|select|button|label|video|audio|canvas|\\*|:root)$/i;
    // Drupal / DSFR page shells — hiding these blanks BOFiP etc. (beige screen).
    // Double-escape \\b / \\. — this regex lives inside a template literal; a
    // single \\b becomes a backspace character and never matches selectors.
    var structuralShell = /dialog-off-canvas-main-canvas|off-canvas-main|layout-container|main-container|js-quickedit-main-content|block-system-main|region-content|\\.fr-container\\b|fr-grid-row|#main-content\\b|#main\\b|page-wrapper|site-wrapper|#wrapper\\b/i;

    function isStructuralShell(sel) {
      return structuralShell.test(String(sel || ''));
    }

    // Hide must not remove the reading column we just painted — that is how
    // "Adaptation en cours" looked fine and the finished page went beige.
    function hideTouchesReadingRoot(sel) {
      try {
        var nodes = document.querySelectorAll(sel);
        for (var hi = 0; hi < nodes.length; hi++) {
          var el = nodes[hi];
          if (!el) continue;
          if (el.getAttribute && el.getAttribute('data-navi-reading-root') === '1') return true;
          if (el.closest && el.closest('[data-navi-reading-root="1"]')) return true;
          if (el.querySelector && el.querySelector('[data-navi-reading-root="1"]')) return true;
          try {
            if (el.matches && el.matches('main, [role="main"], article')) return true;
          } catch (eMatch) {}
        }
      } catch (eTouch) {}
      return false;
    }

    function rememberPrev(el, prop) {
      if (!el || !el.getAttribute) return;
      var raw = el.getAttribute('data-navi-prev');
      var prev = {};
      if (raw) {
        try { prev = JSON.parse(raw) || {}; } catch (e) { prev = {}; }
      }
      if (Object.prototype.hasOwnProperty.call(prev, prop)) return;
      var cur = '';
      try { cur = el.style.getPropertyValue(prop) || ''; } catch (e2) { cur = ''; }
      prev[prop] = cur;
      try { el.setAttribute('data-navi-prev', JSON.stringify(prev)); } catch (e3) {}
      try { el.setAttribute('data-navi-adapted', '1'); } catch (e4) {}
    }

    // The inverse of rememberPrev, for ONE property.
    //
    // The full undo (clearAdaptationJs) restores every remembered property and
    // strips the marker. The auto-undo below has to be narrower: it puts back a
    // single element's display and leaves the rest of the adaptation — the
    // reading column, the colours, the spacing — in place, because those are
    // not what emptied the page. It also leaves the marker, so Rétablir still
    // finds the element and reverses whatever else was done to it.
    function restorePrev(el, prop) {
      if (!el || !el.getAttribute || !el.style) return false;
      var raw = el.getAttribute('data-navi-prev');
      if (!raw) return false;
      var prev = {};
      try { prev = JSON.parse(raw) || {}; } catch (e) { return false; }
      if (!Object.prototype.hasOwnProperty.call(prev, prop)) return false;
      try {
        if (prev[prop]) {
          el.style.setProperty(prop, prev[prop]);
        } else {
          el.style.removeProperty(prop);
        }
      } catch (e2) { return false; }
      delete prev[prop];
      try { el.setAttribute('data-navi-prev', JSON.stringify(prev)); } catch (e3) {}
      return true;
    }

    function setImportant(el, prop, value) {
      if (!el || !el.style || !el.style.setProperty) return;
      try {
        rememberPrev(el, prop);
        el.style.setProperty(prop, value, 'important');
        applied += 1;
        cssom += 1;
      } catch (e) {}
    }

    function hideSel(sel) {
      try {
        var nodes = document.querySelectorAll(sel);
        for (var i = 0; i < nodes.length; i++) {
          setImportant(nodes[i], 'display', 'none');
          hidden += 1;
        }
      } catch (e) {}
    }

    // LINEARISE — one column, top to bottom.
    //
    // At 200% zoom a two-column layout needs sideways scrolling for every line,
    // which is the worst reading experience the web offers. visual_zoom_reliance
    // measures exactly that reader.
    //
    // Only containers the page ITSELF laid out in several tracks are touched:
    // a flex row, a grid with more than one column, a CSS column-count, or a
    // float. Setting display:block on everything would flatten menus and cards
    // that were fine. Reading the computed value first means we change what is
    // actually multi-column rather than what we guess might be.
    function linearise() {
      if (!a.linearize) return;
      try {
        var nodes = document.querySelectorAll('main, article, section, div, ul, ol');
        var touched = 0;
        for (var i = 0; i < nodes.length && i < 400 && touched < 120; i++) {
          var el = nodes[i];
          var cs = getComputedStyle(el);
          if (!cs) continue;

          var cols = parseInt(cs.columnCount, 10);
          if (cols > 1) {
            setImportant(el, 'column-count', '1');
            setImportant(el, 'columns', 'auto');
            touched += 1;
            continue;
          }

          if (cs.display === 'grid' || cs.display === 'inline-grid') {
            var tracks = String(cs.gridTemplateColumns || '').trim().split(/\\s+/);
            if (tracks.length > 1) {
              setImportant(el, 'grid-template-columns', '1fr');
              touched += 1;
            }
            continue;
          }

          if (cs.display === 'flex' || cs.display === 'inline-flex') {
            // A wrapping row is a grid of cards; a nowrap row is often a
            // toolbar, and stacking a toolbar helps nobody.
            if (cs.flexDirection.indexOf('row') === 0 && cs.flexWrap !== 'nowrap') {
              setImportant(el, 'flex-direction', 'column');
              touched += 1;
            }
            continue;
          }

          if (cs.cssFloat === 'left' || cs.cssFloat === 'right') {
            setImportant(el, 'float', 'none');
            setImportant(el, 'width', 'auto');
            touched += 1;
          }
        }
        if (touched) applied += 1;
      } catch (e) {}
    }

    // FOCUS — keep the reader's place.
    //
    // Dims the page and lifts the block under the reader's finger. Driven by
    // hesitation_rate: stopping, backing up and re-reading is losing your
    // place, and this is the strongest aid available for it.
    //
    // NO BACKTICKS ANYWHERE BELOW — this whole function lives inside a template
    // literal, and one in a comment ends the script.
    //
    // BLOCK LEVEL, NOT SENTENCE LEVEL, and that is a deliberate limit. Focusing
    // a sentence means splitting text nodes and wrapping each one — surgery on
    // a page whose scripts are still running, which can break a site and cannot
    // be undone by restoring inline styles. Paragraph focus uses elements the
    // page already has, so every change is one inline property and Rétablir
    // reverses it exactly. The scanner, where Navi owns the DOM, can go finer.
    function installFocus() {
      if (a.focusMode === 'none') return;

      // ONCE PER PAGE, NOT ONCE PER MUTATION.
      //
      // The SPA re-hide observer used to call this on every DOM change, and on a
      // page that mutates that is catastrophic in two ways:
      //
      //   1. every call re-dims EVERY block to 0.35 and lifts only blocks[0], so
      //      the paragraph the reader had tapped went dark again and — if the
      //      first block is off-screen — the whole visible article sat at 35%
      //      opacity. On a light background that reads as a blank page, which is
      //      exactly what was reported;
      //   2. every call added another document click listener, without bound.
      //
      // The guard lives on window rather than in a closure because the script
      // is injected fresh on each adaptation and must recognise its own work.
      if (window.__naviFocusInstalled) return;

      try {
        var textBlocks = [];
        var roots = [];
        if (a.siteRules && a.siteRules.focusRoots && a.siteRules.focusRoots.length) {
          for (var fr = 0; fr < a.siteRules.focusRoots.length; fr++) {
            try {
              var fsel = document.querySelectorAll(a.siteRules.focusRoots[fr]);
              for (var fx = 0; fx < fsel.length; fx++) roots.push(fsel[fx]);
            } catch (eFr) {}
          }
        }
        if (!roots.length) roots = pickReadingRoots();
        var combinedSelectors = (typeof FOCUS_BLOCK_SELECTORS !== 'undefined' ? FOCUS_BLOCK_SELECTORS.join(', ') : 'p, li, h1, h2, h3, h4, blockquote, td') + 
                                ', ' + (typeof FOCUS_INTERACTIVE_SELECTORS !== 'undefined' ? FOCUS_INTERACTIVE_SELECTORS.join(', ') : 'button, a[href], input');
        
        if (roots && roots.length) {
          for (var r = 0; r < roots.length; r++) {
            var found = roots[r].querySelectorAll(combinedSelectors);
            for (var f = 0; f < found.length; f++) textBlocks.push(found[f]);
          }
        } else {
          textBlocks = Array.prototype.slice.call(document.querySelectorAll(combinedSelectors));
        }

        if (!textBlocks.length) return;
        window.__naviFocusInstalled = true;

        // 'sentence' is the strong signal (reading is hard, or the reader
        // measurably backtracks); 'line' is the milder one, so it dims less.
        // Same mechanism, different strength — not two code paths.
        var dim = a.focusMode === 'sentence' ? '0.35' : '0.6';

        // IS THIS PAGE A LIST OR A PIECE OF PROSE?
        //
        // On the Fnac store list one entry is a heading, an opening time and
        // three address lines, so lifting a "block" lit one line of five and
        // left the rest of the card dark. On an article the block IS the unit.
        // The decision is the tested module's; the DOM reading is here.
        var parents = [];
        for (var pb = 0; pb < textBlocks.length && pb < 400; pb++) {
          if (textBlocks[pb].parentElement) parents.push(textBlocks[pb].parentElement);
        }
        var granularity = naviFocusGranularity(parents);

        // The units to dim: the cards themselves on a list, the text blocks on
        // prose. Dimming both would double-dim a card's own paragraphs.
        var blocks = textBlocks;
        if (granularity === 'card') {
          var seen = [];
          var cards = [];
          for (var cb = 0; cb < textBlocks.length && cb < 400; cb++) {
            var unit = naviFocusContainer(textBlocks[cb]);
            if (!unit || seen.indexOf(unit) !== -1) continue;
            seen.push(unit);
            cards.push(unit);
          }
          if (cards.length) blocks = cards;
        }

        for (var i = 0; i < blocks.length; i++) {
          setImportant(blocks[i], 'opacity', dim);
          // NO TRANSITION WHEN MOTION IS OFF. The ribbon over this page says
          // "sans animation", and focus was quietly adding a fade of its own —
          // on the one surface built for a reader who asked for stillness.
          if (!a.reduceMotion) {
            setImportant(blocks[i], 'transition', 'opacity .15s');
          }
        }

        var current = null;
        function lift(el) {
          if (current === el) return;
          if (current) {
            try { current.style.setProperty('opacity', dim, 'important'); } catch (e) {}
            try { current.style.removeProperty('background'); } catch (e2) {}
          }
          current = el;
          if (!el) return;
          try {
            el.style.setProperty('opacity', '1', 'important');
            // A tint as well as opacity: opacity alone is invisible to someone
            // who already struggles to tell foreground from background.
            el.style.setProperty('background', a.colours.focusTint, 'important');
            el.style.setProperty('pointer-events', 'auto', 'important');
          } catch (e3) {}
        }

        // Follows the finger. A reader who taps a paragraph has told us where
        // they are more reliably than any heuristic could guess.
        document.addEventListener('click', function(ev) {
          if (typeof naviGetFocusUnit !== 'function') return;
          // The bandeau is Navi's own chrome, not page content. Without this the
          // close button would be lifted as a focus unit a moment before it
          // removes itself, leaving the focus on a node no longer in the page.
          try {
            if (ev.target && ev.target.closest && ev.target.closest('#navi-adapt-ribbon')) return;
          } catch (eOwnChrome) {}
          var el = naviGetFocusUnit(ev.target, granularity);
          if (el && el !== document.body && el !== document.documentElement) {
            var isFocusable = false;
            if (granularity === 'card' && typeof looksLikeCard === 'function' && looksLikeCard(el)) isFocusable = true;
            else if (typeof matchesAny === 'function' && (matchesAny(el, FOCUS_BLOCK_SELECTORS) || matchesAny(el, FOCUS_INTERACTIVE_SELECTORS))) isFocusable = true;
            
            if (isFocusable) {
              lift(el);

              var isInteractive = typeof matchesAny === 'function' && matchesAny(el, FOCUS_INTERACTIVE_SELECTORS);
              if (a.speakOnFocus && !isInteractive && (!el.closest || !el.closest('a, button'))) {
                try {
                  var say = (el.innerText || '').replace(/\\s+/g, ' ').trim();
                  if (say) {
                    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
                      channel: 'navi-adaptation',
                      speakBlock: say.slice(0, 4000)
                    }));
                  }
                } catch (e5) {}
              }
            }
          }
        }, true);

        // And starts somewhere, so the effect is visible before the first tap.
        lift(blocks[0]);
        applied += 1;
      } catch (e) {}
    }

    /**
     * Take the bandeau away for good on this page.
     *
     * Three things have to go together, or the reader gets half a dismissal:
     * the node itself, the inline clearance on body, and the same clearance in
     * the permanent stylesheet — that one is !important, so removing the inline
     * value alone would leave the strip of empty space the ribbon used to fill.
     * The flag on window is what makes it stick: A+ / A- re-inject the whole
     * adaptation, and without it the ribbon would come back on the next tap.
     */
    function dismissRibbon(ev) {
      try {
        if (ev) {
          if (ev.preventDefault) ev.preventDefault();
          if (ev.stopPropagation) ev.stopPropagation();
        }
      } catch (eEv) {}
      try {
        window.__naviRibbonDismissed = true;
        try {
          if (document.documentElement) {
            document.documentElement.setAttribute('data-navi-ribbon-off', '1');
          }
        } catch (eAttr) {}
        if (document.body) restorePrev(document.body, 'padding-top');
        var node = document.getElementById('navi-adapt-ribbon');
        if (node && node.parentNode) node.parentNode.removeChild(node);
        try { console.log('[navi-adapt] ribbon_dismissed'); } catch (eLog) {}
      } catch (eDismiss) {}
    }

    function ensureRibbon() {
      try {
        if (window.__naviRibbonDismissed) return;
        var ribbon = document.getElementById('navi-adapt-ribbon');
        if (!ribbon) {
          ribbon = document.createElement('div');
          ribbon.id = 'navi-adapt-ribbon';
          (document.documentElement || document.body).appendChild(ribbon);
        }
        ribbon.setAttribute(
          'style',
          'position:fixed!important;top:0!important;left:0!important;right:0!important;' +
            'z-index:2147483647!important;background:' + a.colours.accent + '!important;' +
          'color:' + a.colours.onAccent + '!important;' +
            'display:flex!important;align-items:center!important;' +
            'padding:2px 4px 2px 14px!important;min-height:44px!important;box-sizing:border-box!important;' +
            'text-align:center!important;font-size:15px!important;' +
            'font-family:sans-serif!important;line-height:1.3!important;pointer-events:none!important;'
        );
        ribbon.setAttribute('data-navi-adapted', '1');

        var label = ribbon.querySelector('[data-navi-ribbon-label]');
        if (!label) {
          ribbon.textContent = '';
          label = document.createElement('span');
          label.setAttribute('data-navi-ribbon-label', '1');
          ribbon.appendChild(label);
        }
        label.textContent = high
          ? 'Navi — grand texte, contraste, sans animation'
          : 'Navi — grand texte, couleurs, sans animation';
        label.setAttribute(
          'style',
          'flex:1 1 auto!important;text-align:center!important;color:inherit!important;' +
            'font:inherit!important;'
        );

        // 44x44 and pointer-events back on for this one child: the ribbon has
        // to stay transparent to taps so it never steals a link underneath it,
        // and a close affordance smaller than the target size is exactly the
        // thing this whole feature exists to stop shipping.
        var close = ribbon.querySelector('[data-navi-ribbon-close]');
        if (!close) {
          close = document.createElement('button');
          close.setAttribute('type', 'button');
          close.setAttribute('data-navi-ribbon-close', '1');
          close.textContent = '\\u00D7';
          close.addEventListener('click', dismissRibbon, true);
          ribbon.appendChild(close);
        }
        close.setAttribute('aria-label', 'Masquer le bandeau Navi');
        close.setAttribute('title', 'Masquer le bandeau Navi');
        close.setAttribute(
          'style',
          'flex:0 0 auto!important;width:44px!important;height:44px!important;' +
            'display:flex!important;align-items:center!important;justify-content:center!important;' +
            'background:transparent!important;border:0!important;border-radius:8px!important;' +
            'color:' + a.colours.onAccent + '!important;font-size:26px!important;line-height:1!important;' +
            'font-family:sans-serif!important;padding:0!important;margin:0!important;' +
            'cursor:pointer!important;pointer-events:auto!important;'
        );
      } catch (ribbonErr) {}
    }

    function collectHideSels() {
      var sels = [];
      var i;
      if (a.hides && a.hides.length) {
        for (i = 0; i < a.hides.length; i++) sels.push(a.hides[i]);
      }
      if (a.knownClutter && a.knownClutter.length) {
        for (i = 0; i < a.knownClutter.length; i++) sels.push(a.knownClutter[i]);
      }
      var seen = {};
      var out = [];
      for (i = 0; i < sels.length; i++) {
        var sel = String(sels[i] || '').trim();
        if (!sel || seen[sel] || forbidden.test(sel) || isStructuralShell(sel)) continue;
        if (hideTouchesReadingRoot(sel)) continue;
        if (sel.length > 120 || /[{}<>;]/.test(sel) || sel.indexOf('@') !== -1) continue;
        seen[sel] = 1;
        out.push(sel);
      }
      return out;
    }

    /**
     * Re-hide only when a matching node was ADDED. Our own style writes must not
     * re-enter this — that caused an infinite spa_rehide storm on busy pages.
     */
    function rehideClutter(reason) {
      if (window.__naviAdaptRehiding) return;
      window.__naviAdaptRehiding = true;
      try {
        if (window.__naviAdaptObserver) {
          try { window.__naviAdaptObserver.disconnect(); } catch (eD) {}
        }
        var list = collectHideSels();
        var hit = 0;
        for (var i = 0; i < list.length; i++) {
          try {
            var nodes = document.querySelectorAll(list[i]);
            for (var n = 0; n < nodes.length; n++) {
              if (nodes[n].getAttribute && nodes[n].getAttribute('data-navi-hide') === '1') continue;
              setImportant(nodes[n], 'display', 'none');
              try { nodes[n].setAttribute('data-navi-hide', '1'); } catch (eH) {}
              hit += 1;
            }
          } catch (eSel) {}
        }
        if (!document.getElementById('navi-adapt-ribbon')) ensureRibbon();
        // NOT linearise() AND NOT installFocus() HERE.
        //
        // This handler exists for one thing: an SPA re-injecting a consent
        // banner we already removed. Layout and focus are decisions taken once,
        // when the user pressed Adapter — re-running them on every mutation
        // fought the page's own scripts and reset the reader's focused
        // paragraph. Both are called once in the main pass below.
        // Log at most once every 5s — never flood Metro / RN bridge.
        var now = Date.now();
        if (hit > 0 && (!window.__naviAdaptLastRehideLog || now - window.__naviAdaptLastRehideLog > 5000)) {
          window.__naviAdaptLastRehideLog = now;
          try {
            console.log('[navi-adapt] spa_rehide', { hit: hit, reason: reason || 'dom' });
            window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
              channel: 'navi-adaptation',
              spaRehide: true,
              hit: hit
            }));
          } catch (eLog) {}
        }
      } finally {
        window.__naviAdaptRehiding = false;
        try {
          if (window.__naviAdaptObserver) {
            window.__naviAdaptObserver.observe(document.documentElement || document.body, {
              childList: true,
              subtree: true
            });
          }
        } catch (eRe) {}
      }
    }

    function mutationLooksRelevant(mutations) {
      for (var m = 0; m < mutations.length; m++) {
        var added = mutations[m].addedNodes;
        if (!added || !added.length) continue;
        for (var j = 0; j < added.length; j++) {
          var node = added[j];
          if (!node || node.nodeType !== 1) continue;
          if (node.id === 'navi-adapt-ribbon' || node.id === a.styleId) continue;
          if (node.getAttribute && node.getAttribute('data-navi-adapted') === '1') continue;
          return true;
        }
      }
      return false;
    }

    // Tear down a prior observer / clear previous adaptation marks by restoring.
    try {
      if (window.__naviAdaptObserver) {
        window.__naviAdaptObserver.disconnect();
        window.__naviAdaptObserver = null;
      }
      if (window.__naviAdaptRehideTimer) {
        clearTimeout(window.__naviAdaptRehideTimer);
        window.__naviAdaptRehideTimer = null;
      }
    } catch (eObs) {}

    try {
      console.log('[navi-adapt] inject_flags', {
        readingMode: !!a.readingMode,
        contrast: a.contrast,
        reduceMotion: !!a.reduceMotion,
        increasedSpacing: space,
        columns: a.layout && a.layout.columns,
        fontScale: a.fontScale,
        hides: (a.hides || []).length
      });
    } catch (e0) {}

    if (a.readingMode) {
      var root = document.documentElement;
      var body = document.body;
      // Scale ONLY on html. Keep body chrome untouched except a calm page
      // background and ribbon clearance — letter-spacing / line-height on body
      // still blew up fixed-height navs and cards.
      setImportant(root, 'font-size', Math.round(a.fontScale * 100) + '%');
      setImportant(root, 'background', bg);
      // A dismissal outlives the injection that drew the ribbon — A+ / A- clear
      // and re-inject everything, and the reader who closed the bandeau did not
      // ask for it back. Re-stamping the marker here is what keeps the permanent
      // stylesheet from re-adding the clearance for a ribbon that is not there.
      var ribbonOff = !!window.__naviRibbonDismissed;
      if (ribbonOff) {
        try { root.setAttribute('data-navi-ribbon-off', '1'); } catch (eOff) {}
      }
      if (body) {
        setImportant(body, 'background', bg);
        setImportant(body, 'background-color', bg);
        if (a.useDyslexiaFont) setImportant(body, 'font-family', a.readingFontStack || a.dyslexiaFont);
        if (!ribbonOff) setImportant(body, 'padding-top', '2.75rem');
        if (high) setImportant(body, 'filter', 'none');
      }

      ensureRibbon();

      var shells = document.querySelectorAll('html, body, #__next, #root, #app');
      for (var si = 0; si < shells.length; si++) {
        setImportant(shells[si], 'background', bg);
        setImportant(shells[si], 'background-color', bg);
      }

      ${READING_ROOTS_JS}
      ${TEXT_CONTRAST_JS}
      ${CAROUSEL_FREEZE_JS}


      var columns = pickReadingRoots();
      if (a.siteRules && a.siteRules.readingColumns && a.siteRules.readingColumns.length) {
        columns = [];
        for (var rc = 0; rc < a.siteRules.readingColumns.length; rc++) {
          try {
            var rfound = document.querySelectorAll(a.siteRules.readingColumns[rc]);
            for (var rx = 0; rx < rfound.length; rx++) columns.push(rfound[rx]);
          } catch (eRc) {}
        }
      }
      if (!columns.length) columns = pickReadingRoots();
      var TEXT_SEL = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, span, small, td, th, dd, dt, label, figcaption, address, time';
      var MUTED_SEL = '[class*="muted"], [class*="secondary"], [class*="grey"], [class*="gray"], [class*="subtitle"], [class*="caption"], [class*="meta"]';
      for (var ci = 0; ci < columns.length; ci++) {
        var col = columns[ci];
        // Marks where focus must stop climbing. Without it, a tapped paragraph
        // inside an <article> would resolve to the article and light the page.
        try { col.setAttribute('data-navi-reading-root', '1'); } catch (rootErr) {}
        setImportant(col, 'max-width', maxCol);
        setImportant(col, 'margin-left', 'auto');
        setImportant(col, 'margin-right', 'auto');
        setImportant(col, 'padding', space ? '1.1rem 1.25rem' : '0.85rem 1rem');
        setImportant(col, 'background', bg);
        setImportant(col, 'background-color', bg);
        setImportant(col, 'color', fg);
        setImportant(col, 'overflow', 'visible');
        if (a.useDyslexiaFont) setImportant(col, 'font-family', a.readingFontStack || a.dyslexiaFont);
        setImportant(col, 'line-height', String(a.lineHeight));
        setImportant(col, 'letter-spacing', '0.02em');

        var textNodes = col.querySelectorAll(TEXT_SEL);
        for (var ti = 0; ti < textNodes.length && ti < 400; ti++) {
          setImportant(textNodes[ti], 'line-height', String(a.lineHeight));
          setImportant(textNodes[ti], 'color', fg);
          // Let fixed-height cards grow instead of clipping into the next line.
          setImportant(textNodes[ti], 'overflow', 'visible');
          setImportant(textNodes[ti], 'max-height', 'none');
          setImportant(textNodes[ti], 'height', 'auto');
          if (space) setImportant(textNodes[ti], 'margin-bottom', '0.75em');
        }
        // Muted / secondary copy often lives on span/div classes outside TEXT_SEL
        // tags (Fnac addresses). Force ink only inside the reading column.
        try {
          var mutedNodes = col.querySelectorAll(MUTED_SEL);
          for (var mi = 0; mi < mutedNodes.length && mi < 300; mi++) {
            setImportant(mutedNodes[mi], 'color', fg);
          }
        } catch (mutedErr) {}

        var links = col.querySelectorAll('a');
        for (var li = 0; li < links.length && li < 200; li++) {
          /* link colours applied globally via stylesheet below */
        }
      }

      // FAINT TEXT ANYWHERE ON THE PAGE, MEASURED RATHER THAN GUESSED.
      //
      // Everything above is scoped to the reading roots, and the class-name list
      // only ever catches sites someone has already looked at. On the fnac store
      // finder the addresses are in neither: not under main/article, and not
      // called muted/grey/secondary. They stayed light grey on cream through the
      // whole adaptation.
      //
      // So: read what each element's colour actually COMPUTES to, and repaint
      // only what fails WCAG AA against the background it now sits on. Colour
      // that carries meaning and is readable — the orange "Ouvre", the teal
      // link — passes the ratio and is left alone, which a blanket recolour
      // would have flattened.
      //
      // AGAINST THE REAL BACKGROUND, NOT THE INTENDED ONE. The reading surface
      // is painted onto html, body and the reading columns only, so a section
      // that sets its own — fnac.com's black footer — keeps it. Measuring those
      // links against the cream said they were fine; on black they were at
      // 1.5:1. naviBackgroundFor walks up to what is actually behind the text,
      // and naviPickInk answers the rest: a dark background gets light ink.
      try {
        var faintCandidates = document.body
          ? document.body.querySelectorAll(TEXT_SEL + ', div, a, strong, em, b, i')
          : [];
        var repainted = 0;
        function nodeVisibleText(node) {
          var own = '';
          for (var cn = 0; cn < node.childNodes.length; cn++) {
            if (node.childNodes[cn].nodeType === 3) own += node.childNodes[cn].nodeValue;
          }
          own = (own || '').trim();
          if (own) return own;
          // Leaf wrappers (div around span) are skipped when a child already
          // carries the words — the child is in faintCandidates too.
          try {
            var visible = (node.textContent || '').trim();
            if (!visible) return '';
            if (node.children && node.children.length) {
              for (var ch = 0; ch < node.children.length; ch++) {
                var child = node.children[ch];
                if (child.nodeType === 1 && (child.textContent || '').trim()) return '';
              }
            }
            return visible;
          } catch (eVis) { return ''; }
        }
        function naviBgIsDark(bgCss) {
          try {
            var c = parseCssColor(bgCss);
            if (!c) return false;
            return relativeLuminance(c) < 0.2;
          } catch (eDark) { return false; }
        }
        function repaintFaintNode(node) {
          if (!node || node.closest && node.closest('#' + a.styleId)) return false;
          if (!nodeVisibleText(node)) return false;
          var computed = null;
          try { computed = window.getComputedStyle(node); } catch (csErr) { computed = null; }
          if (!computed) return false;
          if (computed.visibility === 'hidden' || computed.display === 'none') return false;
          var localBg = naviBackgroundFor(node, bg);
          var isLink = node.tagName === 'A';
          var wanted = isLink
            ? naviPickInk(localBg, a.colours.link, a.colours.linkOnDark)
            : naviPickInk(localBg, fg, a.colours.inkOnDark);
          if (isLink ? wanted !== a.colours.link : naviNeedsInk(computed.color, localBg)) {
            setImportant(node, 'color', wanted);
            return true;
          }
          return false;
        }
        var faintPre = (a.siteRules && a.siteRules.faintSelectors) || [];
        for (var fp = 0; fp < faintPre.length; fp++) {
          var faintExtra;
          try { faintExtra = document.querySelectorAll(faintPre[fp]); } catch (eFp) { continue; }
          for (var fe = 0; fe < faintExtra.length && fe < 200; fe++) {
            if (repaintFaintNode(faintExtra[fe])) repainted += 1;
          }
        }
        for (var fi = 0; fi < faintCandidates.length && fi < 1500; fi++) {
          var node = faintCandidates[fi];
          if (repaintFaintNode(node)) repainted += 1;
        }
        // fnac.com footer: dark band — repaint to reading cream + ink (not only links).
        try {
          var footerQuery = (a.siteRules && a.siteRules.footerDark)
            ? String(a.siteRules.footerDark)
            : '#FnacFooter, footer[role="contentinfo"], footer';
          var footerNodes = document.querySelectorAll(footerQuery);
          for (var ft = 0; ft < footerNodes.length && ft < 8; ft++) {
            var footer = footerNodes[ft];
            if (!footer || !footer.querySelectorAll) continue;
            var footerBg = naviBackgroundFor(footer, bg);
            if (!naviBgIsDark(footerBg)) continue;
            setImportant(footer, 'background', bg);
            setImportant(footer, 'background-color', bg);
            setImportant(footer, 'color', fg);
            if (a.useDyslexiaFont) {
              setImportant(footer, 'font-family', a.readingFontStack || a.dyslexiaFont);
            }
            var footerText = footer.querySelectorAll(
              'a, p, li, span, small, dd, dt, address, div, h1, h2, h3, h4, h5, h6, label'
            );
            for (var fx = 0; fx < footerText.length && fx < 200; fx++) {
              var fnode = footerText[fx];
              if (!nodeVisibleText(fnode)) continue;
              var fcomp = null;
              try { fcomp = window.getComputedStyle(fnode); } catch (eFc) { fcomp = null; }
              if (!fcomp || fcomp.display === 'none' || fcomp.visibility === 'hidden') continue;
              var flink = fnode.tagName === 'A';
              var fwanted = flink
                ? a.colours.link
                : fg;
              setImportant(fnode, 'color', fwanted);
              if (a.useDyslexiaFont) {
                setImportant(fnode, 'font-family', a.readingFontStack || a.dyslexiaFont);
              }
              repainted += 1;
            }
          }
        } catch (footerErr) {}
        if (repainted) applied += 1;
      } catch (faintErr) {}

      // Decorative images outside reading roots — hide, keep content images.
      try {
        var imgs = document.querySelectorAll('img');
        for (var im = 0; im < imgs.length && im < 400; im++) {
          var img = imgs[im];
          if (!img || !img.getBoundingClientRect) continue;
          var rect = img.getBoundingClientRect();
          var alt = (img.getAttribute('alt') || '').trim();
          var inRoot = false;
          for (var ri = 0; ri < columns.length; ri++) {
            if (columns[ri].contains(img)) { inRoot = true; break; }
          }
          var tiny = rect.width > 0 && rect.height > 0 && rect.width < 64 && rect.height < 64;
          if ((!alt && !inRoot) || tiny) {
            setImportant(img, 'visibility', 'hidden');
            setImportant(img, 'max-height', '1px');
            setImportant(img, 'max-width', '1px');
            setImportant(img, 'overflow', 'hidden');
          }
        }
      } catch (imgErr) {}
    } else if (a.fontScale && a.fontScale !== 1) {
      setImportant(document.documentElement, 'font-size', Math.round(a.fontScale * 100) + '%');
    }

    // MOVING PICTURES, WHICH CSS CANNOT STOP.
    //
    // The stylesheet already kills animation and transition, and that is what
    // turns a sliding carousel into a still one. It does nothing at all to a
    // <video autoplay>: playback is not an animation, and animation-play-state
    // on a video element is ignored by the compositor. So the calmest page on
    // the site still had something moving on it.
    //
    // Paused rather than hidden: the video is often the content. And re-paused
    // on the play event, because a site's own script restarts it — the listener
    // is removed by the undo script, so Retablir gives the page back intact.
    if (a.reduceMotion) {
      try {
        var players = document.querySelectorAll('video, audio');
        for (var pi = 0; pi < players.length && pi < 40; pi++) {
          var player = players[pi];
          try {
            player.autoplay = false;
            player.removeAttribute('autoplay');
            player.removeAttribute('loop');
            if (!player.paused) player.pause();
            if (!player.__naviHold) {
              player.__naviHold = function () {
                try { this.pause(); } catch (holdErr) {}
              };
              player.addEventListener('play', player.__naviHold);
            }
          } catch (playerErr) {}
        }
        // Marquee is not CSS animation either — it is an element behaviour.
        var marquees = document.querySelectorAll('marquee');
        for (var mq = 0; mq < marquees.length && mq < 20; mq++) {
          try { marquees[mq].stop(); } catch (mqErr) {}
        }
      } catch (motionErr) {}

      function freezeCarousels() {
        try {
          var trackSel = (a.carousel && a.carousel.tracks) || [];
          var frozen = 0;

          for (var ts = 0; ts < trackSel.length; ts++) {
            var found;
            try { found = document.querySelectorAll(trackSel[ts]); } catch (selErr) { continue; }
            for (var fx = 0; fx < found.length && fx < 30; fx++) {
              var track = found[fx];
              if (!track || track.__naviFrozen) continue;
              
              if (typeof isTrack === 'function' && !isTrack(track)) continue;

              var kids = track.children || [];
              var part = typeof partitionSlides === 'function' ? partitionSlides(kids) : { keep: [kids[0]], hide: Array.prototype.slice.call(kids, 1) };
              if (part.keep.length === 0 && part.hide.length === 0) continue;

              track.__naviFrozen = true;
              setImportant(track, 'transform', 'none');
              setImportant(track, 'transition', 'none');
              setImportant(track, 'animation', 'none');
              for (var sd = 0; sd < part.hide.length; sd++) {
                if (part.hide[sd]) setImportant(part.hide[sd], 'display', 'none');
              }
              frozen += 1;
            }
          }

          // Single-node rotators (hero banners changing img src)
          var heroSel = '[class*="hero"], [class*="banner"], [class*="slideshow"]';
          if (a.siteRules && a.siteRules.singleRotators && a.siteRules.singleRotators.length) {
            heroSel = a.siteRules.singleRotators.join(', ');
          }
          var heroes = [];
          try { heroes = document.querySelectorAll(heroSel); } catch (e) {}
          var singleFrozen = 0;
          for (var h = 0; h < heroes.length && singleFrozen < 5; h++) {
            var hero = heroes[h];
            if (hero.__naviFrozen) continue;
            if (hero.tagName === 'IMG') {
              hero.__naviFrozen = true;
              hero.__naviOrigSrc = hero.src;
              if (window.MutationObserver) {
                var obsImg = new MutationObserver(function(muts) {
                  for (var m = 0; m < muts.length; m++) {
                    if (muts[m].type === 'attributes' && muts[m].attributeName === 'src') {
                      var t = muts[m].target;
                      if (t.src !== t.__naviOrigSrc) t.src = t.__naviOrigSrc;
                    }
                  }
                });
                obsImg.observe(hero, { attributes: true, attributeFilter: ['src'] });
                hero.__naviObserver = obsImg;
              }
              singleFrozen += 1;
              continue;
            }
            var imgs = hero.querySelectorAll('img');
            var visibleImgs = [];
            for (var i = 0; i < imgs.length; i++) {
              var rect = imgs[i].getBoundingClientRect();
              if (rect.width > 0 && rect.height > 0) visibleImgs.push(imgs[i]);
            }
            if (visibleImgs.length === 1) {
              var img = visibleImgs[0];
              hero.__naviFrozen = true;
              img.__naviOrigSrc = img.src;
              if (window.MutationObserver) {
                var obs = new MutationObserver(function(muts) {
                  for (var m = 0; m < muts.length; m++) {
                    if (muts[m].type === 'attributes' && muts[m].attributeName === 'src') {
                      var t = muts[m].target;
                      if (t.src !== t.__naviOrigSrc) {
                        t.src = t.__naviOrigSrc;
                      }
                    }
                  }
                });
                obs.observe(img, { attributes: true, attributeFilter: ['src'] });
                img.__naviObserver = obs;
              }
              singleFrozen += 1;
            }
          }

          // Dots and arrows now point at nothing.
          var controlSel = (a.carousel && a.carousel.controls) || [];
          if (frozen || singleFrozen) {
            for (var cs = 0; cs < controlSel.length; cs++) {
              try { hideSel(controlSel[cs]); } catch (ctlErr) {}
            }
          }
        } catch (carouselErr) {}
      }

      // Initial run
      freezeCarousels();
    }

    // ONCE, HERE — not from the mutation observer.
    //
    // Both are decisions taken when the user pressed Adapter: how the page is
    // laid out, and which paragraph is lit. Re-running them on every DOM change
    // fought the site's own scripts and, worse, reset the reader's focused
    // paragraph back to the first block — leaving everything they could see at
    // 35% opacity.
    linearise();
    installFocus();

    // Touch targets: real controls only. Applying min-height to every <a>
    // blows up sticky headers into overlapping rows.
    if (a.minTouchTarget > 44 || (a.layout && a.layout.largeButtons)) {
      var taps = document.querySelectorAll('button, input, select, textarea, [role="button"]');
      var minH = Math.max(48, a.minTouchTarget || 48) + 'px';
      for (var t = 0; t < taps.length && t < 300; t++) {
        setImportant(taps[t], 'min-height', minH);
        setImportant(taps[t], 'min-width', '44px');
      }
    }

    // --- did the adaptation keep the article? -----------------------------
    //
    // The counters this script already posts (applied / hidden / cssom) say it
    // RAN. They cannot say the content survived, and that is the only failure
    // that matters: a cluttered page is usable, a blank one reads as a crash.
    //
    // Measured on the READING ROOTS, not the viewport. Hiding a consent wall
    // legitimately removes a huge slice of the viewport — that is the feature
    // working — and a released sticky header changes the total with no content
    // moving. Neither is inside the reading roots.
    // THE TEXT, NOT THE BOX THAT HOLDS IT.
    //
    // This used to sum the reading ROOTS' own rects, and that silently disabled
    // the whole safety net on the case it exists for: a <main> whose paragraphs
    // are all display:none KEEPS ITS RECTANGLE — its padding, a margin, one
    // surviving sibling are enough. So a page that had gone blank still scored
    // keptRatio close to 1, nothing was undone, and the user was left looking at
    // white.
    //
    // Measuring the blocks inside answers the question we actually care about:
    // is there readable text on screen. A hidden block reports 0x0, so it drops
    // out of the sum by itself.
    var AREA_SEL = 'p, li, h1, h2, h3, h4, h5, h6, blockquote, td, dd, figcaption';

    function nodeMatchesAnySel(node, sels) {
      if (!node || !sels || !sels.length) return false;
      for (var si = 0; si < sels.length; si++) {
        try {
          if (node.matches && node.matches(sels[si])) return true;
          if (node.closest && node.closest(sels[si])) return true;
        } catch (eM) {}
      }
      return false;
    }

    function readingArea(excludeSels) {
      try {
        var roots = pickReadingRoots();
        // NO READING ROOT IS NOT "NOTHING TO LOSE".
        //
        // This returned 0 when a page had no main/article, keptRatio came out
        // null, and the guard below skipped the check entirely — on the fnac.com
        // homepage, which has neither. So the one page shape most likely to be a
        // shell of nested divs was the one shape the net could not measure, and
        // it went white with nothing to bring it back.
        //
        // The body is a worse baseline than an article — it counts navigation
        // and footers as "content" — but a rough measure that fires beats an
        // exact one that never does.
        if (!roots.length && document.body) roots = [document.body];
        var total = 0;
        for (var i = 0; i < roots.length; i++) {
          var blocks = roots[i].querySelectorAll(AREA_SEL);
          // A root with no text blocks at all (a gallery, an app shell) falls
          // back to its own box — otherwise every such page would read as
          // "content lost" and have its adaptation rolled back for nothing.
          var nodes = blocks.length ? blocks : [roots[i]];
          for (var b = 0; b < nodes.length; b++) {
            // Fixed/sticky overlays cover the page; they are not readable column
            // content. Counting them made keptRatio drop when hiding Fnac promos.
            try {
              var pos = window.getComputedStyle(nodes[b]).position;
              if (pos === 'fixed' || pos === 'sticky') continue;
            } catch (ePos) {}
            // Intentional hides (carousels, edito, promo) must not inflate the
            // baseline — otherwise keptRatio crashes and auto-undo restores them.
            if (excludeSels && nodeMatchesAnySel(nodes[b], excludeSels)) continue;
            var rects = nodes[b].getClientRects();
            for (var r = 0; r < rects.length; r++) {
              var w = rects[r].width || 0;
              var h = rects[r].height || 0;
              if (w > 0 && h > 0) total += w * h;
            }
          }
        }
        return total;
      } catch (e) { return 0; }
    }

    // Chrome the model may hide on dense retail — never roll these back to
    // "protect" reading area; they are furniture, not the article.
    function isChromeHide(sel) {
      return /carousel|sticky|promo|edito|footer|trends|compare|history|scroller|slide|vCarousel|navigation-history/i.test(
        String(sel || '')
      );
    }

    var safeHides = collectHideSels();
    // Baseline ignores what we are about to hide, so intentional declutter
    // does not look like a blank page (Fnac homepage keptRatio ~0.46 bug).
    var areaBefore = readingArea(safeHides);
    var modelApplied = [];
    // EVERY HIDE IS UNDOABLE WHEN THE PAGE GOES BLANK.
    //
    // This list used to hold only the model's selectors, on the reasoning that
    // rolling back the deterministic pass "would undo the feature to protect
    // it". During an agent session that reasoning empties the safety net
    // completely: buildClutterOnlyScript passes the built-in list as BOTH
    // hides and knownClutter, so the filter below excluded all of it and
    // modelApplied was always empty. The fnac.com run hid 4 elements, went
    // white, and nothing could put them back.
    //
    // The model's picks are still tried FIRST — they are the least trustworthy
    // — and the undo still stops the moment the page reappears, so a page that
    // was only decluttered keeps its declutter.
    var everyHide = [];
    for (var hi = 0; hi < safeHides.length; hi++) {
      hideSel(safeHides[hi]);
      if (isChromeHide(safeHides[hi])) continue;
      if ((a.hides || []).indexOf(safeHides[hi]) !== -1 &&
          (a.knownClutter || []).indexOf(safeHides[hi]) === -1) {
        modelApplied.push(safeHides[hi]);
      } else {
        everyHide.push(safeHides[hi]);
      }
    }
    // Model picks first, built-ins after: order is the priority of what to
    // sacrifice when the page has to be brought back.
    var undoCandidates = modelApplied.concat(everyHide);

    var areaAfter = readingArea();
    var keptRatio = areaBefore > 0 ? areaAfter / areaBefore : null;
    var autoUndone = [];

    // Dense e-commerce sites (Fnac, Mytek) routinely hide 50%+ of text
    // (carousels, footers), so the bar is deliberately low.
    //
    // keptRatio === null used to SKIP the net entirely. On BOFiP the model hid
    // .layout-container / .fr-container; excluding those from the baseline made
    // areaBefore ≈ 0 → null → beige screen with autoUndone:0. Treat null as
    // "page emptied" only when the *model* hid real nodes — not when the DOM
    // is unmeasurable and we merely queued selectors (harness / no matches),
    // and not for knownClutter-only declutter on shell pages with no roots.
    var mustUndoBlank =
      undoCandidates.length > 0 &&
      hidden > 0 &&
      (
        (keptRatio !== null && keptRatio < 0.45) ||
        (keptRatio === null && modelApplied.length > 0)
      );

    if (mustUndoBlank) {
      // ONE AT A TIME, STOPPING WHEN THE PAGE RECOVERS. Undoing all of them
      // would throw away the model's good choices along with the bad one, which
      // is how a safety net turns into "the feature does nothing".
      // When keptRatio was null, require a measurable reading area before stop.
      for (var u = 0; u < undoCandidates.length; u++) {
        var sel = undoCandidates[u];
        try {
          var nodes = document.querySelectorAll(sel);
          for (var n = 0; n < nodes.length; n++) {
            restorePrev(nodes[n], 'display');
          }
          autoUndone.push(sel);
        } catch (e) {}
        var recovered = readingArea();
        if (areaBefore > 0 && recovered / areaBefore >= 0.45) break;
        if (areaBefore <= 0 && recovered > 80) break;
      }
      keptRatio = areaBefore > 0 ? readingArea() / areaBefore : (readingArea() > 0 ? 1 : null);
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
        channel: 'navi-adaptation',
        autoUndo: true,
        undone: autoUndone,
        keptRatio: keptRatio === null ? null : Math.round(keptRatio * 100) / 100
      }));
    }

    // Rolled-back selectors must not return via permanent CSS or SPA re-hide.
    if (autoUndone.length) {
      var undoneSet = {};
      for (var uu = 0; uu < autoUndone.length; uu++) undoneSet[autoUndone[uu]] = true;
      safeHides = safeHides.filter(function(sel) { return !undoneSet[sel]; });
    }

    try {
      var cssChunks = [];
      if (a.readingMode) {
        cssChunks.push('html { font-size: ' + Math.round(a.fontScale * 100) + '% !important; background: ' + bg + ' !important; }');
        cssChunks.push(
          'body, #__next, #root, #app { background: ' + bg + ' !important; ' +
          (a.useDyslexiaFont ? 'font-family: ' + a.dyslexiaFont + ' !important; ' : '') +
          '}'
        );
        // Clearance for the ribbon, and ONLY while the ribbon is on screen.
        // Closing it sets data-navi-ribbon-off on html; kept in the same rule as
        // the background, this !important padding would survive the dismissal
        // and leave a 44px band of empty page above the article.
        cssChunks.push(
          'html:not([data-navi-ribbon-off]) body, ' +
          'html:not([data-navi-ribbon-off]) #__next, ' +
          'html:not([data-navi-ribbon-off]) #root, ' +
          'html:not([data-navi-ribbon-off]) #app { padding-top: 2.75rem !important; }'
        );
        // THE WHOLE PAGE, NOT ONLY body AND THE READING COLUMN.
        //
        // font-family inherits, so setting it on body ought to be enough — and
        // it is not: every site declares its own family on headings, buttons,
        // navigation and cards, and a declaration on a descendant beats an
        // inherited value. The chosen reading font reached the article text and
        // nothing else, which reads as "the font barely changed".
        //
        // Inputs and textareas are included deliberately: they do NOT inherit
        // the page font by default, and a form the reader cannot read is the
        // one place this matters most.
        if (a.useDyslexiaFont) {
          // NAMED ELEMENTS, NOT A UNIVERSAL SELECTOR. Repainting every element
          // would also hit icon fonts, and those render a glyph from a private
          // code point or a ligature — swap the family and "search" appears
          // where the magnifier was. The exclusions below catch the naming
          // conventions that cover almost all of them, but listing the text
          // elements is what makes a miss harmless rather than disfiguring.
          //
          // Inputs and buttons are listed explicitly because form controls do
          // NOT inherit the page font by default, and a form the reader cannot
          // read is where this matters most.
          var fontTargets = [
            'p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'span', 'a', 'div',
            'td', 'th', 'dd', 'dt', 'label', 'blockquote', 'figcaption',
            'small', 'strong', 'em', 'b', 'address', 'time', 'summary',
            'button', 'input', 'textarea', 'select', 'option'
          ];
          var notIcon =
            ':not([class*="icon"]):not([class*="Icon"]):not([class*="fa-"])' +
            ':not([class*="glyph"]):not([class*="material-symbols"])';
          var fontSel = [];
          for (var ft = 0; ft < fontTargets.length; ft++) {
            fontSel.push(fontTargets[ft] + notIcon);
          }
          cssChunks.push(
            fontSel.join(', ') + ' { font-family: ' + a.dyslexiaFont + ' !important; }'
          );
        }
        // Scoped to reading landmarks — never global p/li (those live in navs).
        var colSel = 'main, [role="main"]';
        cssChunks.push(
          colSel + ' { max-width: ' + maxCol + ' !important; margin: 0 auto !important; ' +
          'padding: ' + (space ? '1.1rem 1.25rem' : '0.85rem 1rem') + ' !important; ' +
          'background: ' + bg + ' !important; color: ' + fg + ' !important; ' +
          'overflow: visible !important; line-height: ' + a.lineHeight + ' !important; ' +
          'letter-spacing: 0.02em !important; ' +
          (a.useDyslexiaFont ? 'font-family: ' + a.dyslexiaFont + ' !important; ' : '') +
          '}'
        );
        // article only when it is not nested in another article/main
        cssChunks.push(
          'article:not(main article):not([role="main"] article):not(article article) { ' +
          'max-width: ' + maxCol + ' !important; margin: 0 auto !important; ' +
          'padding: ' + (space ? '1.1rem 1.25rem' : '0.85rem 1rem') + ' !important; ' +
          'background: ' + bg + ' !important; color: ' + fg + ' !important; overflow: visible !important; }'
        );
        var blockBits = [
          'p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote',
          'td', 'th', 'dd', 'dt', 'figcaption', 'address'
        ];
        var inlineBits = [
          'span', 'small', 'label', 'time'
        ];
        var mutedBits = [
          '[class*="muted"]', '[class*="secondary"]', '[class*="grey"]', '[class*="gray"]',
          '[class*="subtitle"]', '[class*="caption"]', '[class*="meta"]'
        ];
        var rootBits = [
          'main',
          '[role="main"]',
          'article:not(main article):not([role="main"] article):not(article article)'
        ];
        var inColBlockParts = [];
        var inColInlineParts = [];
        var inColLinkParts = [];
        
        for (var ri = 0; ri < rootBits.length; ri++) {
          var root = rootBits[ri];
          inColLinkParts.push(root + ' a');
          inColLinkParts.push(root + ' a:visited');
          
          for (var bb = 0; bb < blockBits.length; bb++) {
            inColBlockParts.push(root + ' ' + blockBits[bb]);
          }
          for (var ib = 0; ib < inlineBits.length; ib++) {
            inColInlineParts.push(root + ' ' + inlineBits[ib]);
          }
          for (var mb = 0; mb < mutedBits.length; mb++) {
            inColBlockParts.push(root + ' ' + mutedBits[mb]);
          }
        }
        
        var inColBlock = inColBlockParts.join(', ');
        var inColInline = inColInlineParts.join(', ');
        
        // Block elements get their height constraints removed to prevent scrolling boxes inside articles
        cssChunks.push(
          inColBlock + ' { line-height: ' + a.lineHeight + ' !important; color: ' + fg +
          ' !important; overflow: visible !important; max-height: none !important; height: auto !important; }'
        );
        
        // Inline elements get color/line-height but keep their own heights/overflows (for badges, buttons, etc)
        cssChunks.push(
          inColInline + ' { line-height: ' + a.lineHeight + ' !important; color: ' + fg + ' !important; }'
        );
        
        if (space) {
          cssChunks.push(
            'main p, main li, main h1, main h2, main h3, main h4, main h5, main h6, ' +
            '[role="main"] p, [role="main"] li, [role="main"] h1, [role="main"] h2, [role="main"] h3, ' +
            '[role="main"] h4, [role="main"] h5, [role="main"] h6 { margin-bottom: 0.75em !important; }'
          );
        }
        
        // Links are scoped to reading roots so we don't break dark footers outside the main content
        cssChunks.push(
          inColLinkParts.join(', ') + ' { color: ' + link + ' !important; text-decoration: underline !important; }'
        );
      }
      if (a.reduceMotion) {
        cssChunks.push(
          '*, *::before, *::after { animation: none !important; animation-play-state: paused !important; transition: none !important; scroll-behavior: auto !important; }'
        );
        cssChunks.push('video, marquee { animation-play-state: paused !important; }');
      }
      // Permanent CSS hides — CMP banners that reappear later match without JS churn.
      if (safeHides.length) {
        cssChunks.push(safeHides.join(', ') + ' { display: none !important; }');
      }
      if (a.css) cssChunks.push(a.css);
      if (cssChunks.length) {
        var style = document.getElementById(a.styleId);
        if (!style) {
          style = document.createElement('style');
          style.id = a.styleId;
          (document.head || document.documentElement).appendChild(style);
        }
        style.textContent = cssChunks.join('\\n');
        applied += cssChunks.length;
        styleTag = true;
      }
    } catch (styleErr) {
      try { console.warn('[navi-adapt] style_tag_blocked', String(styleErr && styleErr.message || styleErr)); } catch (e1) {}
    }

    // SPA: only react to added elements (not our own style writes), rate-limited.
    try {
      window.__naviAdaptHides = safeHides.slice();
      window.__naviAdaptKnown = (a.knownClutter || []).slice();
      var scheduleRehide = function(reason) {
        if (window.__naviAdaptRehiding) return;
        if (window.__naviAdaptRehideTimer) return;
        window.__naviAdaptRehideTimer = setTimeout(function() {
          window.__naviAdaptRehideTimer = null;
          rehideClutter(reason);
          if (typeof freezeCarousels === 'function') freezeCarousels();
        }, 800);
      };
      window.__naviAdaptObserver = new MutationObserver(function(mutations) {
        if (window.__naviAdaptRehiding) return;
        if (!mutationLooksRelevant(mutations)) return;
        scheduleRehide('added');
      });
      window.__naviAdaptObserver.observe(document.documentElement || document.body, {
        childList: true,
        subtree: true
      });
    } catch (obsErr) {}

    try {
      console.log('[navi-adapt] page_done', {
        applied: applied, cssom: cssom, styleTag: styleTag, hidden: hidden,
        contrast: a.contrast, reduceMotion: !!a.reduceMotion, spacing: space
      });
    } catch (e2) {}

    // Overlap among reading-column text blocks — suggest Reader, never auto-restyle.
    var overlapPairs = 0;
    try {
      var oRoots = pickReadingRoots();
      var sample = [];
      for (var oi = 0; oi < oRoots.length; oi++) {
        var oNodes = oRoots[oi].querySelectorAll('p, li, h1, h2, h3, h4');
        for (var oj = 0; oj < oNodes.length && sample.length < 40; oj++) {
          var br = oNodes[oj].getBoundingClientRect();
          if (br.width > 0 && br.height > 0) {
            sample.push({ x: br.left, y: br.top, width: br.width, height: br.height });
          }
        }
      }
      for (var oa = 0; oa < sample.length; oa++) {
        var A = sample[oa];
        for (var ob = oa + 1; ob < sample.length; ob++) {
          var B = sample[ob];
          if (A.x < B.x + B.width && A.x + A.width > B.x &&
              A.y < B.y + B.height && A.y + A.height > B.y) {
            overlapPairs += 1;
          }
        }
      }
    } catch (eOv) {}

    var suggestReader = (keptRatio !== null && keptRatio < 0.45) || overlapPairs >= 3;

    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      channel: 'navi-adaptation',
      applied: applied,
      hidden: hidden,
      cssom: cssom,
      // Share of the reading area still visible. The counters above say
      // the script ran; this says the article survived it.
      keptRatio: keptRatio === null ? null : Math.round(keptRatio * 100) / 100,
      autoUndone: autoUndone,
      overlapPairs: overlapPairs,
      suggestReader: suggestReader,
      styleTag: styleTag,
      readingMode: !!a.readingMode,
      contrast: a.contrast,
      reduceMotion: !!a.reduceMotion,
      increasedSpacing: space
    }));
  } catch (e) {
    try { console.warn('[navi-adapt] page_exception', String(e && e.message || e)); } catch (e3) {}
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      channel: 'navi-adaptation',
      error: String(e && e.message || e)
    }));
  }
  true;
})();
`;
}

/**
 * Undo — restore remembered inline styles, remove style/ribbon/observer.
 */
export function clearAdaptationJs() {
  return `
(function() {
  var restored = 0;
  try {
    if (window.__naviAdaptObserver) {
      window.__naviAdaptObserver.disconnect();
      window.__naviAdaptObserver = null;
    }
    if (window.__naviAdaptRehideTimer) {
      clearTimeout(window.__naviAdaptRehideTimer);
      window.__naviAdaptRehideTimer = null;
    }
    window.__naviAdaptHides = null;
    window.__naviAdaptKnown = null;
    // Focus installs once per page and guards itself with this flag. Without
    // clearing it, pressing Adapter a second time after Rétablir would leave
    // the reader with no focus at all — and nothing on screen to explain why.
    window.__naviFocusInstalled = false;
  } catch (eObs) {}

  // GIVE THE PAGE ITS VIDEOS BACK. The adaptation pauses them and holds them
  // paused with a play listener; leaving that listener attached would mean
  // Retablir returned a page whose player refuses to start, with nothing on
  // screen to say why.
  try {
    var players = document.querySelectorAll('video, audio');
    for (var pv = 0; pv < players.length; pv++) {
      var player = players[pv];
      if (player && player.__naviHold) {
        try { player.removeEventListener('play', player.__naviHold); } catch (eRm) {}
        try { delete player.__naviHold; } catch (eDel) { player.__naviHold = null; }
      }
    }
  } catch (ePlayers) {}

  try {
    var frozenImgs = document.querySelectorAll('img');
    for (var fim = 0; fim < frozenImgs.length; fim++) {
      var fimg = frozenImgs[fim];
      if (fimg && fimg.__naviObserver) {
        try { fimg.__naviObserver.disconnect(); } catch (eObs) {}
        try { delete fimg.__naviObserver; } catch (eDelObs) { fimg.__naviObserver = null; }
      }
      if (fimg && fimg.__naviOrigSrc) {
        try { delete fimg.__naviOrigSrc; } catch (eDelSrc) { fimg.__naviOrigSrc = null; }
      }
    }
  } catch (eFrozenImg) {}

  var el = document.getElementById(${JSON.stringify(ADAPTATION_STYLE_ID)});
  if (el && el.parentNode) el.parentNode.removeChild(el);

  // The embedded reading font goes too. Nothing references it once the rules
  // above are gone, so it changes nothing visually — but "Retablir gives the
  // page back exactly as it was" has to mean the DOM as well as the pixels.
  var fontNode = document.getElementById(${JSON.stringify(FONT_FACE_STYLE_ID)});
  if (fontNode && fontNode.parentNode) fontNode.parentNode.removeChild(fontNode);

  // The marker focus climbs to and stops at. Left behind it would be a stray
  // attribute on the site's own markup after Retablir.
  try {
    var roots = document.querySelectorAll('[data-navi-reading-root]');
    for (var rr = 0; rr < roots.length; rr++) {
      roots[rr].removeAttribute('data-navi-reading-root');
    }
  } catch (eRoots) {}

  var ribbon = document.getElementById('navi-adapt-ribbon');
  if (ribbon && ribbon.parentNode) ribbon.parentNode.removeChild(ribbon);

  // The dismissal marker is ours, so it goes with the rest of the adaptation.
  // window.__naviRibbonDismissed deliberately stays: this same undo runs before
  // every A+ / A- re-injection, and the re-injection re-stamps the marker from
  // that flag. Clearing it here would hand the reader back a ribbon they closed.
  try {
    if (document.documentElement) {
      document.documentElement.removeAttribute('data-navi-ribbon-off');
    }
  } catch (eRibbonOff) {}

  var marked = document.querySelectorAll('[data-navi-adapted], [data-navi-prev]');
  for (var i = 0; i < marked.length; i++) {
    var node = marked[i];
    var raw = node.getAttribute('data-navi-prev');
    if (raw && node.style) {
      try {
        var prev = JSON.parse(raw) || {};
        var keys = Object.keys(prev);
        for (var k = 0; k < keys.length; k++) {
          var prop = keys[k];
          var val = prev[prop];
          try {
            if (val) node.style.setProperty(prop, val);
            else node.style.removeProperty(prop);
            restored += 1;
          } catch (eProp) {}
        }
      } catch (eParse) {}
    }
    try { node.removeAttribute('data-navi-prev'); } catch (e1) {}
    try { node.removeAttribute('data-navi-adapted'); } catch (e2) {}
    try { node.removeAttribute('data-navi-hide'); } catch (e3) {}
  }

  try { console.log('[navi-adapt] undo_restored', { restored: restored }); } catch (eLog) {}

  window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
    channel: 'navi-adaptation',
    cleared: true,
    restored: restored
  }));
  true;
})();
`;
}

/**
 * Hide known CMP / clutter only — no reading-floor restyle.
 * Used once at the start of an autonomous run so cookies do not `cover` clicks,
 * without running full Adapter concurrently.
 */
/**
 * Put the chosen reading font INTO the page, so the family name resolves.
 *
 * WITHOUT THIS, CHANGING THE FONT DID NOTHING AT ALL. `expo-font` registers
 * OpenDyslexic and Atkinson with React Native's text engine; a WebView renders
 * with the platform's web engine and resolves `font-family` against fonts
 * installed on the DEVICE. Neither is one, "Comic Sans MS" is not on Android
 * either, so the stack fell through to Arial on every press of "Police" — the
 * toolbar worked, the CSS changed, and the page looked identical.
 *
 * `data:` rather than a URL because the pages being adapted are third-party
 * sites whose CSP blocks external resources. Same constraint that made the
 * adapter write through CSSOM instead of a <link>.
 *
 * Idempotent: re-injecting the same font is a no-op, so the A+ / A− path can
 * call it freely without re-sending the payload.
 *
 * @param {string} fontKey 'dyslexia' | 'atkinson' | 'system'
 */
export function fontFaceJs(fontKey) {
  let rule = '';
  try {
    const data = require('@/constants/accessibleFontData');
    rule = data.fontFaceRule(fontKey) || '';
  } catch {
    try {
      rule = require('../../constants/accessibleFontData').fontFaceRule(fontKey) || '';
    } catch {
      rule = '';
    }
  }

  const id = JSON.stringify(FONT_FACE_STYLE_ID);
  // 'system' (and any unknown key) clears the node rather than leaving the last
  // font embedded: the user asked for the site's own typeface back.
  if (!rule) {
    return `
(function() {
  try {
    var node = document.getElementById(${id});
    if (node && node.parentNode) node.parentNode.removeChild(node);
  } catch (e) {}
})();
true;
`;
  }

  return `
(function() {
  try {
    var want = ${JSON.stringify(String(fontKey))};
    var node = document.getElementById(${id});
    if (node && node.getAttribute('data-navi-font') === want) return;
    if (!node) {
      node = document.createElement('style');
      node.id = ${id};
      (document.head || document.documentElement).appendChild(node);
    }
    node.setAttribute('data-navi-font', want);
    node.textContent = ${JSON.stringify(rule)};
  } catch (e) {}
})();
true;
`;
}

export function buildClutterOnlyScript() {
  let known = [];
  try {
    const pageClutter = require('../../services/calculations/pageClutter');
    known = (pageClutter.knownClutterSelectors() || []).slice(0, 40);
  } catch {
    known = [];
  }
  return buildAdaptationScript(
    {
      elementsToHideSelectors: known,
      layout: {
        hideNonEssential: false,
        columns: 1,
        increasedSpacing: false,
        largeButtons: false,
      },
      cssOverrides: '',
    },
    {
      fontScale: 1,
      minTouchTarget: 44,
      readingMode: false,
      highContrast: false,
      reduceMotion: false, // Do not kill SPA entry animations; it leaves pages (like Fnac) permanently blank
    },
    { linearize: false, fontFamily: 'system', focusMode: 'none', simplify: 'off' }
  );
}

export const ADAPTATION_CHANNEL = 'navi-adaptation';
