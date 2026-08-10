/**
 * NAVI — an adaptation must never be able to empty the page.
 *
 * Run: node services/__manual__/pageAdaptation.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs
  .readFileSync(path.join(__dirname, '../../components/webview/naviAdaptationScripts.js'), 'utf8')
  .replace(/^export\s+/gm, '')
  .replace(
    /import \{ FONT_STACKS \} from '@\/constants\/accessibleFonts';\s*/m,
    ''
  );

// The module under test requires the palette (reading colours) and pageClutter.
// Giving the sandbox a `require` mirrors production — Metro resolves both — and
// is better than the module keeping a duplicate copy of the colours just to be
// testable, which is exactly what `themeCoverage` exists to prevent.
const harnessRequire = (id) =>
  require(id.replace('@/', '../../').replace(/^\.\.\/\.\.\//, '../../'));

const box = { module: {}, exports: {}, console, require: harnessRequire };
vm.createContext(box);
vm.runInContext(
  `const FONT_STACKS = {
    system: 'inherit',
    dyslexia: '"OpenDyslexic", "Comic Sans MS", Arial, sans-serif',
    atkinson: '"Atkinson Hyperlegible", Arial, sans-serif',
  };
  ${source}
;module.exports = {
  buildAdaptationScript,
  clearAdaptationJs,
  ADAPTATION_STYLE_ID,
  READING_FLOOR_SCALE,
  READING_FLOOR_LARGE,
  READING_FLOOR_XLARGE,
  readingFloorFromProfile,
  resolveReadingSettings,
  countAdaptationRules,
};`,
  box
);
const {
  buildAdaptationScript,
  clearAdaptationJs,
  ADAPTATION_STYLE_ID,
  READING_FLOOR_SCALE,
  READING_FLOOR_LARGE,
  READING_FLOOR_XLARGE,
  readingFloorFromProfile,
  resolveReadingSettings,
  countAdaptationRules,
} = box.module.exports;

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

/** Run an injected script against a DOM small enough to reason about. */
function runInFakeDom(script, { existingStyle = null, extraNodes = [] } = {}) {
  const style = existingStyle || { id: '', textContent: '', parentNode: null };
  const ribbon = { id: '', textContent: '', parentNode: null, _attrs: {} };
  const makeEl = () => {
    const inline = {};
    const el = {
      _attrs: {},
      style: {
        setProperty(prop, value) {
          inline[prop] = value;
        },
        removeProperty(prop) {
          delete inline[prop];
        },
        getPropertyValue(prop) {
          return inline[prop] || '';
        },
      },
      setAttribute(k, v) {
        el._attrs[k] = String(v);
      },
      getAttribute(k) {
        return Object.prototype.hasOwnProperty.call(el._attrs, k) ? el._attrs[k] : null;
      },
      removeAttribute(k) {
        delete el._attrs[k];
      },
      // The div-soup fallback in `pickReadingRoots` walks the body and
      // reads innerText / counts links. Without these it threw, the
      // script's outer catch swallowed it, and every check below silently
      // tested a run that had applied nothing.
      innerText: '',
      querySelectorAll: () => [],
    };
    return el;
  };
  const root = makeEl();
  const body = makeEl();
  const marked = [];
  const doc = {
    getElementById: (id) => {
      if (style.id === id) return style;
      if (id === 'navi-adapt-ribbon' && ribbon.id === id) return ribbon;
      return null;
    },
    createElement: (tag) => {
      if (tag === 'style') return style;
      const el = makeEl();
      el.id = '';
      return el;
    },
    head: { appendChild: () => {} },
    documentElement: root,
    body,
    querySelectorAll: (sel) => {
      if (sel.includes('data-navi')) return marked.slice();
      return extraNodes.slice();
    },
  };
  root.appendChild = (el) => {
    if (el && el.id === 'navi-adapt-ribbon') {
      ribbon.id = 'navi-adapt-ribbon';
      ribbon.parentNode = root;
      Object.assign(ribbon, el);
    }
  };
  const listeners = [];
  doc.addEventListener = (type, fn, capture) => {
    listeners.push({ type, fn, capture });
  };
  const sandbox = {
    document: doc,
    setTimeout: (fn) => {
      fn();
      return 1;
    },
    clearTimeout: () => {},
    MutationObserver: function MutationObserver() {
      return { observe() {}, disconnect() {} };
    },
    window: {
      document: doc,
      ReactNativeWebView: { postMessage: (m) => (sandbox.__message = m) },
    },
  };
  sandbox.window.MutationObserver = sandbox.MutationObserver;
  sandbox.window.setTimeout = sandbox.setTimeout;
  sandbox.window.clearTimeout = sandbox.clearTimeout;
  vm.createContext(sandbox);
  vm.runInContext(script, sandbox);
  return {
    css: style.textContent,
    style,
    message: JSON.parse(sandbox.__message || '{}'),
    listeners,
    sandbox,
    root,
    body,
    marked,
  };
}

function hideRule(css) {
  return (css.split('\n').find((line) => line.includes('display: none')) || '').trim();
}

// --- the page must survive ---------------------------------------------------

check('THE ONE THAT MATTERS: body and bare tags are dropped in-page', () => {
  const { css } = runInFakeDom(
    buildAdaptationScript(
      {
        elementsToHideSelectors: ['nav', 'body', 'div', 'html', 'main', 'p', 'aside'],
      },
      {}
    )
  );
  const rule = hideRule(css);
  for (const bad of ['body', 'div', 'html', 'main']) {
    assert.ok(!rule.split(/[\s,]+/).includes(bad), `${bad} reached the page`);
  }
  assert.ok(rule.includes('nav') && rule.includes('aside'), 'the useful ones survive');
});

check('Drupal/DSFR page shells never become permanent CSS hides', () => {
  const { css } = runInFakeDom(
    buildAdaptationScript(
      {
        elementsToHideSelectors: [
          '.dialog-off-canvas-main-canvas',
          '.layout-container',
          '.main-container',
          'div.fr-container',
          '#main-content',
          'nav.cookie',
        ],
      },
      {}
    )
  );
  const rule = hideRule(css);
  for (const bad of [
    'dialog-off-canvas-main-canvas',
    'layout-container',
    'main-container',
    'fr-container',
    '#main-content',
  ]) {
    assert.ok(!rule.includes(bad), `shell reached the page: ${bad}`);
  }
  assert.ok(rule.includes('nav.cookie'), 'non-shell model hide still applies');
});

check('injected script refuses hides that touch the reading root', () => {
  const script = buildAdaptationScript({}, {});
  assert.ok(script.includes('hideTouchesReadingRoot'), 'reading-root hide guard');
  assert.ok(script.includes('main-container'), 'BOFiP main-container in shell list');
});

check('a selector carrying its own rules is refused', () => {
  const { css } = runInFakeDom(
    buildAdaptationScript(
      { elementsToHideSelectors: ['x} body { display:none } .y', 'nav; body{}', '@media print'] },
      {}
    )
  );
  // NOT "nothing was hidden": the known-clutter list is always applied, which
  // is the point of the deterministic pass. What must be true is that none of
  // the MODEL'S selectors got through.
  const rule = hideRule(css);
  for (const bad of ['x}', 'body {', 'nav;', '@media']) {
    assert.ok(!rule.includes(bad), `injection reached the page: ${bad}`);
  }
});

check('an absurdly long selector is refused', () => {
  const { css } = runInFakeDom(
    buildAdaptationScript({ elementsToHideSelectors: ['a'.repeat(400)] }, {})
  );
  assert.ok(!hideRule(css).includes('a'.repeat(200)), 'the oversized selector was dropped');
});

// --- reading mode (visible floor) --------------------------------------------

check('neutral profile still gets a visible reading floor', () => {
  const { css } = runInFakeDom(
    buildAdaptationScript({}, { fontScale: 1, minTouchTarget: 44 })
  );
  assert.ok(css.includes(`${Math.round(READING_FLOOR_SCALE * 100)}%`), 'floor scale');
  assert.ok(css.includes('#F7F3E9'), 'cream background');
  assert.ok(css.includes('#1A1A1A'), 'dark text');
  assert.ok(css.includes('letter-spacing'), 'letter spacing on reading column');
  assert.ok(css.includes('max-width: 38rem'), 'reading column');
  assert.ok(
    /a,\s*[^\{]*a:visited|a:visited/.test(css) && css.includes('text-decoration: underline'),
    'link restyle for visibility (scoped to reading roots)'
  );
  assert.ok(!css.includes('p, li, h1, h2, h3, h4, h5, h6, blockquote, td, th, label {'), 'no global text restyle');
  // Body must not carry line-height / letter-spacing (that overflows chrome).
  assert.ok(!/body[^\{]*\{[^}]*line-height/i.test(css), 'no body line-height');
});

check('reading inject scopes text to the main column', () => {
  const script = buildAdaptationScript({}, { fontScale: 1 });
  assert.ok(script.includes('pickReadingRoots'), 'outermost column picker');
  assert.ok(script.includes('var TEXT_SEL = '), 'TEXT_SEL declared');
  assert.ok(script.includes('span, small, td, th, dd, dt, label, figcaption, address, time'), 'expanded text tags');
  assert.ok(script.includes('MUTED_SEL'), 'muted class selector');
  assert.ok(script.includes('[class*="muted"]'), 'muted class ink');
  assert.ok(script.includes('col.querySelectorAll(TEXT_SEL)'), 'text restyle is column-scoped');
  assert.ok(!script.includes(", span, a'"), 'must not pad span/a together');
  assert.ok(script.includes("querySelectorAll('button, input, select, textarea, [role=\"button\"]')"));
  assert.ok(!script.includes("querySelectorAll('a, button"), 'must not min-height every anchor');
  assert.ok(script.includes("overflow', 'visible'"), 'unlock clipping on reading blocks');
});

// --- what the profile decides, and what it does not --------------------------

check('THE IMPOSITION: a neutral profile keeps the page in its own typeface', () => {
  // Reading mode used to swap every page onto a dyslexia stack. Those
  // letterforms are a strong preference — many readers find them harder — and
  // this profile has said nothing to ask for them.
  const { css } = runInFakeDom(
    buildAdaptationScript({}, { fontScale: 1 }, { fontFamily: 'system' })
  );
  assert.ok(!css.includes('OpenDyslexic'), 'the font stack must not be imposed');
  assert.ok(!css.includes('Atkinson Hyperlegible'), 'Atkinson only when profile asks');
  // The rest of the reading floor is untouched — it is the FONT that is a
  // preference, not larger text or a calm background.
  assert.ok(css.includes('#F7F3E9') && css.includes('line-height'));
});

check('a profile that reads with difficulty does get the dyslexia stack', () => {
  const { css } = runInFakeDom(
    buildAdaptationScript({}, { fontScale: 1 }, { fontFamily: 'dyslexia' })
  );
  assert.ok(css.includes('OpenDyslexic'), 'the dyslexia stack must still be available');
});

check('Compte Grand / large scale activates Atkinson in Adapter', () => {
  const { css: bySize } = runInFakeDom(
    buildAdaptationScript({}, { fontScale: 1, textSize: 'large' }, { fontFamily: 'system' })
  );
  assert.ok(bySize.includes('Atkinson Hyperlegible'), 'large textSize → Atkinson');
  const { css: byScale } = runInFakeDom(
    buildAdaptationScript({}, { fontScale: 1.25 }, { fontFamily: 'system' })
  );
  assert.ok(byScale.includes('Atkinson Hyperlegible'), 'fontScale ≥ 1.25 → Atkinson');
  const byFloorScript = buildAdaptationScript(
    {},
    { fontScale: 1.15, textSize: 'normal' },
    { fontFamily: 'system' }
  );
  assert.ok(byFloorScript.includes('Atkinson Hyperlegible'), 'reading floor 1.15 → Atkinson');
});

check('profile floors raise above the base 1.15', () => {
  assert.strictEqual(readingFloorFromProfile({}), READING_FLOOR_SCALE);
  assert.strictEqual(readingFloorFromProfile({ textSize: 'large' }), READING_FLOOR_LARGE);
  assert.strictEqual(readingFloorFromProfile({ textSize: 'xlarge' }), READING_FLOOR_XLARGE);
  assert.strictEqual(readingFloorFromProfile({ fontScale: 1.25 }), READING_FLOOR_LARGE);
  assert.strictEqual(readingFloorFromProfile({ fontScale: 1.45 }), READING_FLOOR_XLARGE);
  assert.strictEqual(
    resolveReadingSettings({ fontScale: 1, textSize: 'large' }, {}).fontScale,
    READING_FLOOR_LARGE
  );
  assert.strictEqual(
    resolveReadingSettings({ fontScale: 1, textSize: 'xlarge' }, {}).fontScale,
    READING_FLOOR_XLARGE
  );
  // Dense-site maxFontScale must not crush below the profile floor.
  assert.strictEqual(
    resolveReadingSettings(
      { fontScale: 1.3, textSize: 'large' },
      { maxFontScale: 1.15 }
    ).fontScale,
    READING_FLOOR_LARGE
  );
});

check('muted selectors force ink colour in generated CSS', () => {
  const { css } = runInFakeDom(buildAdaptationScript({}, { fontScale: 1 }));
  assert.ok(css.includes('[class*="muted"]'), 'muted class in CSS');
  assert.ok(css.includes('[class*="gray"]') || css.includes('[class*="grey"]'), 'gray class');
  assert.ok(css.includes('#1A1A1A'), 'ink colour');
});

check('injected script includes WCAG faint-text pass (naviNeedsInk)', () => {
  const script = buildAdaptationScript({}, { fontScale: 1 });
  assert.ok(script.includes('naviNeedsInk'), 'contrast helper injected');
  assert.ok(script.includes('faintCandidates'), 'page-wide faint scan');
  assert.ok(script.includes('repainted'), 'repaint counter');
});

check('injected script pauses video/audio and marquee', () => {
  const script = buildAdaptationScript({}, { fontScale: 1 });
  assert.ok(script.includes('__naviHold'), 'play listener hold');
  assert.ok(script.includes('player.pause()'), 'pause players');
  assert.ok(script.includes('marquees[mq].stop()'), 'stop marquee');
});

check('clearAdaptationJs removes media hold listeners', () => {
  const undo = clearAdaptationJs();
  assert.ok(undo.includes('removeEventListener(\'play\', player.__naviHold)'));
  assert.ok(undo.includes('delete player.__naviHold'));
});

check('the ribbon carries a close button the reader can actually hit', () => {
  const script = buildAdaptationScript({}, { fontScale: 1 });
  assert.ok(script.includes('data-navi-ribbon-close'), 'close button');
  assert.ok(script.includes("close.setAttribute('aria-label'"), 'labelled for screen readers');
  assert.ok(script.includes('width:44px!important;height:44px!important'), 'target size');
  // The ribbon itself stays transparent to taps so it never eats a link under
  // it — the button is the one child that takes them back.
  assert.ok(script.includes('pointer-events:auto!important'), 'button takes taps');
});

check('THE DISMISSAL STICKS: no ribbon, and no band of empty page either', () => {
  const script = buildAdaptationScript({}, { fontScale: 1 });
  // The SPA re-hide pass and every A+ / A- re-injection call ensureRibbon.
  assert.ok(script.includes('if (window.__naviRibbonDismissed) return;'), 'ensureRibbon guard');
  assert.ok(script.includes('if (!ribbonOff) setImportant('), 'inline clearance guard');
  // Clearance lives in the permanent stylesheet as !important, so removing the
  // inline value alone would leave 2.75rem of nothing above the article.
  assert.ok(
    script.includes("'html:not([data-navi-ribbon-off]) body, '"),
    'stylesheet clearance is scoped to a ribbon that exists'
  );
  const backgroundRule = script.includes(
    "'body, #__next, #root, #app { background: ' + bg + ' !important; '"
  );
  assert.ok(backgroundRule, 'background rule still stands on its own');
  assert.ok(
    !/#app \{ background[^}]*padding-top/.test(script),
    'clearance must not ride along with the background rule'
  );
});

check('Retablir takes the dismissal marker but not the reader decision', () => {
  const undo = clearAdaptationJs();
  assert.ok(undo.includes("removeAttribute('data-navi-ribbon-off')"), 'marker cleared');
  // Kept on purpose: this undo runs before every A+ / A- re-injection, and the
  // re-injection re-stamps the marker from the flag.
  assert.ok(!/__naviRibbonDismissed\s*=/.test(undo), 'the flag survives the undo');
  assert.ok(!/delete\s+window\.__naviRibbonDismissed/.test(undo), 'the flag is not deleted');
});

check('faint pass handles leaf wrappers and fnac footer', () => {
  const script = buildAdaptationScript({}, { fontScale: 1 });
  assert.ok(script.includes('nodeVisibleText'), 'leaf text helper');
  assert.ok(script.includes('naviBgIsDark'), 'dark surface detection');
  assert.ok(script.includes('#FnacFooter'), 'fnac footer selector');
  assert.ok(script.includes('footer[role="contentinfo"]'), 'contentinfo footer');
  assert.ok(script.includes("setImportant(footer, 'background', bg)"), 'dark footer → cream');
});

check('siteRules drive carousel, faint, and footer inject', () => {
  const script = buildAdaptationScript(
    {
      siteRules: {
        carouselTracks: ['.site-carousel'],
        footerDark: '#FnacFooter',
        faintSelectors: ['address'],
      },
    },
    { fontScale: 1 }
  );
  assert.ok(script.includes('.site-carousel'));
  assert.ok(script.includes('repaintFaintNode'));
});

check('linearise is opt-in: an unmeasured profile keeps the page layout', () => {
  // Most first runs have no measurement at all. Restructuring every page for
  // them would be the default doing the most damage.
  const neutral = buildAdaptationScript({}, {}, {});
  assert.ok(/"linearize":false/.test(neutral), 'linearize must default to false');
  const zoomer = buildAdaptationScript({}, {}, { linearize: true });
  assert.ok(/"linearize":true/.test(zoomer));
});

check('focus is off unless the profile asks for it', () => {
  assert.ok(/"focusMode":"none"/.test(buildAdaptationScript({}, {}, {})));
  assert.ok(
    /"focusMode":"sentence"/.test(
      buildAdaptationScript({}, {}, { focusMode: 'sentence' })
    )
  );
});

check("stronger profile raises scale above the floor", () => {
  const { css, message } = runInFakeDom(
    buildAdaptationScript({}, {
      fontScale: 1.45,
      minTouchTarget: 56,
      contrast: 'high',
      reduceMotion: true,
    })
  );
  assert.ok(css.includes('145%'), 'font scale');
  assert.ok(css.includes('#FFFFFF') || css.includes('#000000'), 'high-contrast colours');
  assert.ok(css.includes('animation: none'), 'reduceMotion wired');
  assert.ok(message.applied > 0, 'cssom + style applied');
  assert.strictEqual(message.readingMode, true);
  assert.strictEqual(message.contrast, 'high');
  assert.strictEqual(message.reduceMotion, true);
});

check('highContrast token uses white/black reading colours', () => {
  const { css, message } = runInFakeDom(
    buildAdaptationScript({}, { fontScale: 1, highContrast: true })
  );
  assert.ok(css.includes('#FFFFFF'), 'high-contrast background');
  assert.ok(css.includes('#000000'), 'high-contrast text');
  // Contrast and typeface are separate requests. Asking for high contrast is
  // not asking to have the typeface changed as well.
  assert.strictEqual(message.contrast, 'high');
});

check('payload carries known clutter for SPA re-hide', () => {
  const script = buildAdaptationScript({ elementsToHideSelectors: ['#didomi-host'] }, {});
  assert.ok(script.includes('knownClutter'), 'knownClutter in inject payload');
  assert.ok(script.includes('MutationObserver'), 'SPA observer installed');
  assert.ok(script.includes('spa_rehide') || script.includes('spaRehide'), 'rehide log');
});

check('resolveReadingSettings floors + always motion-off + speak opt-in', () => {
  const r = resolveReadingSettings({ fontScale: 1 }, {});
  assert.strictEqual(r.fontScale, READING_FLOOR_SCALE);
  assert.strictEqual(r.reduceMotion, true, 'Adapter kills animations');
  assert.strictEqual(r.speak, false, 'speak is opt-in');
  assert.strictEqual(resolveReadingSettings({ fontScale: 1 }, { speak: true }).speak, true);
  assert.ok(countAdaptationRules({}, { fontScale: 1 }) >= 6);
});

check('readingMode false opts out of the floor', () => {
  const { css } = runInFakeDom(
    buildAdaptationScript({}, { fontScale: 1, readingMode: false })
  );
  assert.ok(!css.includes('#F7F3E9'), css);
  assert.ok(!css.includes(`${Math.round(READING_FLOOR_SCALE * 100)}%`), css);
});

check('neutral Adapter inject disables animations in CSS', () => {
  const { css, message } = runInFakeDom(
    buildAdaptationScript({}, { fontScale: 1 })
  );
  assert.ok(css.includes('animation: none'), 'reduceMotion CSS');
  assert.strictEqual(message.reduceMotion, true);
});

// --- the undo ----------------------------------------------------------------
//
// The two checks below feed `cssOverrides` because it is the easiest way to put
// a known rule in the style node and watch what happens to it. THE SERVER NO
// LONGER SENDS ANY: `page_adapter._safe_css` returns "" whatever the model
// proposes — filtering `@import` / `expression(` / `javascript:` covered
// fetching and executing but never covered a SELECTOR, and `* { display: none }`
// passed that filter. These stay because they test the style-node mechanics,
// which every other rule depends on; they do not describe a live code path.

check('everything lives in one style node, so the undo is exact', () => {
  const { style } = runInFakeDom(
    buildAdaptationScript({ cssOverrides: 'p{line-height:1.7}' }, { fontScale: 1.2 })
  );
  assert.strictEqual(style.id, ADAPTATION_STYLE_ID);
  assert.ok(style.textContent.includes('line-height'));
});

check('clearing removes that node and restores data-navi-prev', () => {
  const style = { id: ADAPTATION_STYLE_ID, textContent: 'x', parentNode: null };
  let removedFrom = null;
  style.parentNode = {
    removeChild: (el) => {
      removedFrom = el;
    },
  };
  const inline = { color: '#ff0000' };
  const marked = {
    _attrs: { 'data-navi-adapted': '1', 'data-navi-prev': JSON.stringify({ color: '' }) },
    style: {
      setProperty(prop, value) {
        inline[prop] = value;
      },
      removeProperty(prop) {
        delete inline[prop];
      },
      getPropertyValue(prop) {
        return inline[prop] || '';
      },
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(marked._attrs, k) ? marked._attrs[k] : null;
    },
    removeAttribute(k) {
      delete marked._attrs[k];
    },
    setAttribute(k, v) {
      marked._attrs[k] = String(v);
    },
  };
  let clearedMessage = null;
  const doc = {
    getElementById: (id) => (id === ADAPTATION_STYLE_ID ? style : null),
    querySelectorAll: () => [marked],
  };
  const sandbox = {
    document: doc,
    clearTimeout: () => {},
    window: {
      document: doc,
      ReactNativeWebView: {
        postMessage: (m) => {
          clearedMessage = JSON.parse(m);
        },
      },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(clearAdaptationJs(), sandbox);
  assert.strictEqual(removedFrom, style);
  assert.strictEqual(marked.getAttribute('data-navi-prev'), null);
  assert.strictEqual(marked.getAttribute('data-navi-adapted'), null);
  assert.ok(!Object.prototype.hasOwnProperty.call(inline, 'color'), 'restored by remove');
  assert.strictEqual(clearedMessage.cleared, true);
  assert.ok(typeof clearedMessage.restored === 'number');
});

check('re-adapting reuses the node instead of stacking styles', () => {
  const style = { id: ADAPTATION_STYLE_ID, textContent: 'old rules', parentNode: null };
  const { css } = runInFakeDom(
    buildAdaptationScript({ cssOverrides: 'p{color:red}' }, {}),
    { existingStyle: style }
  );
  assert.ok(!css.includes('old rules'), 'previous adaptation must be replaced, not appended');
});

// --- it reports back ---------------------------------------------------------

check('the page reports what was applied', () => {
  const { css, message } = runInFakeDom(
    buildAdaptationScript({ elementsToHideSelectors: ['nav', 'aside'] }, { fontScale: 1.2 })
  );
  assert.strictEqual(message.channel, 'navi-adaptation');
  assert.ok(message.applied > 0);
  assert.strictEqual(message.readingMode, true);
  assert.ok(css.includes('nav') && css.includes('aside'), 'hides in style tag');
});

check('garbage never throws and never injects invalidly', () => {
  for (const bad of [null, undefined, {}, { elementsToHideSelectors: 'nav' }, { cssOverrides: 42 }]) {
    const script = buildAdaptationScript(bad, {});
    new vm.Script(script);
    const { css } = runInFakeDom(script);
    assert.strictEqual(typeof css, 'string');
    // Reading floor still applies on empty adaptation.
    assert.ok(css.includes('#F7F3E9'));
  }
});

// --- the focus that turned the page white ------------------------------------
//
// WHAT WAS REPORTED: press Adapter on a Wikipedia article, the summary appears,
// and the page is blank.
//
// `installFocus` dims EVERY block to 0.35 and lifts one. The SPA re-hide
// MutationObserver was calling it on every DOM change, so on a page that mutates
//
//   * the paragraph the reader had tapped went dark again, and if the first
//     block is off-screen everything visible sat at 35% opacity — which on a
//     light background reads as an empty page;
//   * a new document click listener was added each time, without bound.

check('THE WHITE PAGE: focus installs once, not once per mutation', () => {
  const script = buildAdaptationScript({}, {}, { focusMode: 'sentence' });

  // The guard, and the fact that the observer no longer reaches for it.
  assert.ok(script.includes('__naviFocusInstalled'), 'the install is guarded');
  // BOUNDS CHECKED, because a first version sliced from  back to
  //  — which sits EARLIER in the file — so the slice was empty and
  // both assertions below passed against nothing at all.
  const from = script.indexOf('function rehideClutter');
  const to = script.indexOf('function mutationLooksRelevant');
  assert.ok(from > 0 && to > from, 'the SPA re-hide function was not located');
  const rehide = script.slice(from, to);
  assert.ok(!/installFocus\(\)/.test(rehide), 'the SPA observer must not re-focus');
  assert.ok(!/linearise\(\)/.test(rehide), 'nor re-lay-out the page');
});

check('the layout and focus passes still run — once, in the main pass', () => {
  // Removing them from the observer must not remove them altogether: that would
  // trade a blank page for a feature that silently does nothing.
  const script = buildAdaptationScript({}, {}, { focusMode: 'sentence' });
  assert.strictEqual((script.match(/^\s*installFocus\(\);\s*$/gm) || []).length, 1);
  assert.strictEqual((script.match(/^\s*linearise\(\);\s*$/gm) || []).length, 1);
});

check('one click listener, not one per pass', () => {
  const { listeners } = runInFakeDom(
    buildAdaptationScript({}, {}, { focusMode: 'sentence' })
  );
  const clicks = listeners.filter((l) => l.type === 'click');
  assert.ok(clicks.length <= 1, `${clicks.length} click listeners installed`);
});

check('Retablir clears the guard so a second Adapter still focuses', () => {
  // Without this the flag survives the undo and the next adaptation would leave
  // the reader with no focus at all, and nothing on screen to explain why.
  assert.ok(clearAdaptationJs().includes('__naviFocusInstalled'));
});

check('a profile that asked for no focus installs nothing at all', () => {
  const { listeners } = runInFakeDom(
    buildAdaptationScript({}, {}, { focusMode: 'none' })
  );
  assert.strictEqual(listeners.filter((l) => l.type === 'click').length, 0);
});

// --- the safety net measures the text, not the box ---------------------------

check('THE SILENT HOLE: reading area is summed over text blocks', () => {
  // Summing the ROOTS' rects made a blank page score ~1: a <main> whose
  // paragraphs are all display:none keeps its rectangle. See adaptationScore
  // check for the arithmetic; this pins that the page sends the right rects.
  const script = buildAdaptationScript({}, { fontScale: 1 });
  assert.ok(script.includes('var AREA_SEL'), 'a block selector exists');
  assert.ok(
    script.includes('querySelectorAll(AREA_SEL)'),
    'readingArea queries the text blocks inside the roots'
  );
  assert.ok(
    !/roots\[i\]\.getClientRects\(\)/.test(script),
    'the roots own rect must no longer be what is measured'
  );
  assert.ok(
    /getComputedStyle\(nodes\[b\]\)\.position/.test(script) &&
      script.includes("pos === 'fixed'") &&
      script.includes("pos === 'sticky'"),
    'fixed/sticky blocks are excluded from keptRatio baseline'
  );
  assert.ok(script.includes('isChromeHide'), 'chrome hides skip auto-undo');
  assert.ok(script.includes('readingArea(safeHides)'), 'baseline excludes intentional hides');
});


// --- the two locks that let fnac.com go white -------------------------------
//
// The emptiness net reads `keptRatio < 0.45 && <candidates>.length`, and during
// an agent session BOTH halves were dead:
//
//   1. the candidate list held only the model's selectors, and
//      `buildClutterOnlyScript` passes the built-in list as both `hides` and
//      `knownClutter` — so the filter excluded all of it and the list was empty;
//   2. `readingArea` measured inside main/article, and the Fnac homepage has
//      neither, so `keptRatio` was null and the check was skipped outright.
//
// The log said it in one line: `page_ack {"hidden":4,"keptRatio":null}`, then
// four empty snapshots and a user pressing Stop. These assert the source, which
// is all a check can do without a DOM — the runtime behaviour needs a device.

check('the undo pool is no longer restricted to the model’s picks', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../../components/webview/naviAdaptationScripts.js'),
    'utf8'
  );
  // The guard must key on the full pool, not on modelApplied — and must fire
  // when keptRatio is null (BOFiP beige) as well as when it is low.
  assert.ok(
    /mustUndoBlank/.test(source) &&
      /keptRatio\s*===\s*null/.test(source) &&
      /modelApplied\.length\s*>\s*0/.test(source) &&
      /hidden\s*>\s*0/.test(source),
    'emptiness guard must treat keptRatio null as blank only when model hid nodes'
  );
  assert.ok(
    /var undoCandidates = modelApplied\.concat\(everyHide\)/.test(source),
    'built-in hides must be undoable too, after the model’s'
  );
  assert.ok(
    /isStructuralShell|structuralShell/.test(source),
    'Drupal/DSFR page shells must be refused at inject time'
  );
});

check('the model’s picks are still sacrificed FIRST', () => {
  // Order is the priority of what to give up: the least trustworthy hides go
  // before the deterministic ones, so a page that only needed one rollback
  // keeps its declutter.
  const source = fs.readFileSync(
    path.join(__dirname, '../../components/webview/naviAdaptationScripts.js'),
    'utf8'
  );
  const concat = source.indexOf('modelApplied.concat(everyHide)');
  assert.ok(concat > -1);
  assert.ok(
    source.indexOf('everyHide.concat(modelApplied)') === -1,
    'built-ins must not be rolled back before the model’s guesses'
  );
});

check('a page with no main/article can still be measured', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../../components/webview/naviAdaptationScripts.js'),
    'utf8'
  );
  assert.ok(
    /if \(!roots\.length && document\.body\) roots = \[document\.body\];/.test(source),
    'readingArea gives up on exactly the page shape most likely to go blank'
  );
});

check('the injected script still parses with both changes in it', () => {
  // The guard that caught this three times: a backtick in a comment inside the
  // template literal truncates the whole program.
  const script = buildAdaptationScript(
    { elementsToHideSelectors: ['.promo'], layout: {} },
    { reduceMotion: true },
    {}
  );
  assert.doesNotThrow(() => new (require('vm').Script)(`(function(){${script}})`));
});

console.log(`\n${checks} checks passed.`);
