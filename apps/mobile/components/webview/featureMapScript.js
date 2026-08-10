/**
 * FEATURE_MAP_SCRIPT — carousel, footer, address, and reading-root candidates.
 *
 * Sent with clutter_map to `/web/adapt` so the model may propose `siteRules`
 * selectors that actually exist on the page (fail-closed server-side).
 */

const {
  TRACK_SELECTORS,
  TRACK_HINTS,
  SLIDE_HINTS,
} = require('../../services/calculations/carouselFreeze');

const FEATURE_MAP_CHANNEL = 'navi-feature-map';

const FEATURE_MAP_SCRIPT = `
(function() {
  try {
    var vw = window.innerWidth || 1;
    var vh = window.innerHeight || 1;
    var viewportArea = vw * vh;

    var TRACK_SEL = ${JSON.stringify(TRACK_SELECTORS)};
    var TRACK_HINTS = ${JSON.stringify(TRACK_HINTS)};
    var SLIDE_HINTS = ${JSON.stringify(SLIDE_HINTS)};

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
      return null;
    }

    function classNameOf(el) {
      if (!el) return '';
      var raw = el.className;
      if (typeof raw === 'string') return raw.toLowerCase();
      if (raw && typeof raw.baseVal === 'string') return raw.baseVal.toLowerCase();
      return '';
    }

    function hasHint(name, hints) {
      for (var h = 0; h < hints.length; h++) {
        if (name.indexOf(hints[h]) !== -1) return true;
      }
      return false;
    }

    function luminance(rgb) {
      function chan(c) {
        c = c / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      }
      return 0.2126 * chan(rgb[0]) + 0.7152 * chan(rgb[1]) + 0.0722 * chan(rgb[2]);
    }

    function parseRgb(css) {
      if (!css) return null;
      var m = css.match(/rgba?\\(\\s*(\\d+)\\s*,\\s*(\\d+)\\s*,\\s*(\\d+)/i);
      if (!m) return null;
      return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
    }

    function bgIsDark(el) {
      try {
        var style = window.getComputedStyle(el);
        var rgb = parseRgb(style.backgroundColor);
        if (!rgb) return false;
        return luminance(rgb) < 0.2;
      } catch (e) { return false; }
    }

    function pushBlock(blocks, el, role, textSample) {
      if (!el || !el.getBoundingClientRect) return;
      var rect = el.getBoundingClientRect();
      if (rect.width < 20 || rect.height < 12) return;
      var selector = selectorFor(el);
      if (!selector) {
        var stamp = 'f' + blocks.length;
        try {
          el.setAttribute('data-navi-feature', stamp);
          selector = '[data-navi-feature="' + stamp + '"]';
        } catch (stampErr) { return; }
      }
      blocks.push({
        selector: selector,
        role: role,
        areaPct: Math.round((rect.width * rect.height / viewportArea) * 1000) / 10,
        textSample: String(textSample || (el.textContent || '')).replace(/\\s+/g, ' ').trim().slice(0, 100)
      });
    }

    var blocks = [];
    var seen = {};

    // Carousels — tracks and slides
    for (var ts = 0; ts < TRACK_SEL.length && blocks.length < 80; ts++) {
      var found;
      try { found = document.querySelectorAll(TRACK_SEL[ts]); } catch (e) { continue; }
      for (var fi = 0; fi < found.length && fi < 20 && blocks.length < 80; fi++) {
        var track = found[fi];
        var tname = classNameOf(track);
        if (TRACK_HINTS.length && !hasHint(tname, TRACK_HINTS) && track.getAttribute('aria-roledescription') !== 'carousel') {
          continue;
        }
        var tsel = selectorFor(track);
        if (tsel && !seen[tsel]) {
          seen[tsel] = 1;
          pushBlock(blocks, track, 'carousel', '');
        }
        var kids = track.children || [];
        for (var kd = 0; kd < kids.length && blocks.length < 80; kd++) {
          var kid = kids[kd];
          if (!hasHint(classNameOf(kid), SLIDE_HINTS)) continue;
          var ksel = selectorFor(kid);
          if (ksel && !seen[ksel]) {
            seen[ksel] = 1;
            pushBlock(blocks, kid, 'carousel', '');
          }
        }
      }
    }

    // Dark footers
    var footers = document.querySelectorAll('#FnacFooter, footer[role="contentinfo"], footer');
    for (var ft = 0; ft < footers.length && blocks.length < 100; ft++) {
      var footer = footers[ft];
      if (!bgIsDark(footer)) continue;
      var fsel = selectorFor(footer);
      if (fsel && !seen[fsel]) {
        seen[fsel] = 1;
        pushBlock(blocks, footer, 'footer', footer.textContent);
      }
    }

    // Addresses / store lines
    var addrSel = 'address, [class*="address"], [class*="Address"], [class*="store"], [class*="Store"]';
    var addrs;
    try { addrs = document.querySelectorAll(addrSel); } catch (eA) { addrs = []; }
    for (var ad = 0; ad < addrs.length && blocks.length < 120; ad++) {
      var addr = addrs[ad];
      var text = (addr.textContent || '').replace(/\\s+/g, ' ').trim();
      if (text.length < 4) continue;
      var asel = selectorFor(addr);
      if (asel && !seen[asel]) {
        seen[asel] = 1;
        pushBlock(blocks, addr, 'address', text);
      }
    }

    // Reading roots
    var roots = document.querySelectorAll('main, article, [role="main"]');
    for (var ri = 0; ri < roots.length && blocks.length < 140; ri++) {
      var root = roots[ri];
      var rsel = selectorFor(root);
      if (rsel && !seen[rsel]) {
        seen[rsel] = 1;
        pushBlock(blocks, root, 'readingRoot', root.textContent);
      }
    }

    blocks.sort(function(a, b) { return b.areaPct - a.areaPct; });

    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      channel: 'navi-feature-map',
      blocks: blocks.slice(0, 40)
    }));
  } catch (e) {
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      channel: 'navi-feature-map',
      blocks: [],
      error: String(e && e.message || e)
    }));
  }
  true;
})();
`;

module.exports = {
  FEATURE_MAP_CHANNEL,
  FEATURE_MAP_SCRIPT,
};
