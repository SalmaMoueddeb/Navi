/**
 * NAVI — the deterministic pass must catch real banners and nothing else.
 *
 * WHAT THESE FIXTURES ARE. The ids and classes below are the vendors' public
 * integration contracts — `#didomi-host`, `#tarteaucitronRoot`,
 * `#onetrust-consent-sdk` — which is exactly why one selector works across
 * thousands of sites. They are written from those contracts, not scraped from
 * live pages, and that is the honest limit of this file: it proves the rules
 * match the containers these products document, not that a given site in 2026
 * still uses them.
 *
 * The stronger version of this test captures the real DOM from the device on
 * the sites in the plan's verification list and pastes it here. Until then,
 * this catches the regression that actually happens — someone edits the list
 * and breaks the anchoring — and the live sites remain a manual check.
 *
 * THE HALF THAT MATTERS MOST IS THE FALSE POSITIVES. A rule that hides one real
 * banner and one real address field is worse than no rule: the user cannot tell
 * which part of the page Navi ate, and the failure looks like the site is
 * broken. Every "must NOT match" below is a field or a date that a French page
 * genuinely contains.
 *
 * Run: node services/__manual__/pageClutter.check.js
 */

const assert = require('assert');
const {
  deterministicClutter,
  knownClutterSelectors,
  isKnownClutter,
  isOversizedOverlay,
  CONSENT_SELECTORS,
  AD_SELECTORS,
  STICKY_PROMO_SELECTORS,
  OVERSIZE_STICKY_PCT,
} = require('../calculations/pageClutter');
const { undoableSelectors } = require('../calculations/adaptationScore');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

/**
 * A matcher for the selector shapes this list actually uses.
 *
 * Written out rather than pulled in, because the point is to test OUR
 * anchoring: `[id^="ad-"]` must not reach `adresse`, and a library that is
 * merely correct about CSS would hide whether we anchored it.
 */
function matches(selector, el) {
  const id = el.id || '';
  const classes = el.classes || [];
  const tag = (el.tag || 'div').toLowerCase();
  const attrs = el.attrs || {};

  // tag.class  (e.g. ins.adsbygoogle)
  let m = selector.match(/^([a-z]+)\.([\w-]+)$/i);
  if (m) return tag === m[1].toLowerCase() && classes.includes(m[2]);

  m = selector.match(/^#([\w-]+)$/);
  if (m) return id === m[1];

  m = selector.match(/^\.([\w-]+)$/);
  if (m) return classes.includes(m[1]);

  // [attr^="v"] / [attr*="v"] / [attr]
  m = selector.match(/^\[([\w-]+)(\^|\*)?=?"?([^"\]]*)"?\]$/);
  if (m) {
    const [, name, op, value] = m;
    const actual = name === 'id' ? id : name === 'class' ? classes.join(' ') : attrs[name];
    if (actual == null) return false;
    if (!value) return true; // [data-ad-slot]
    if (op === '^') return String(actual).startsWith(value);
    if (op === '*') return String(actual).includes(value);
    return String(actual) === value;
  }

  return false;
}

const matchedBy = (el) => knownClutterSelectors().filter((s) => matches(s, el));

// --- the banners these users actually meet -----------------------------------

check('Didomi — the container it documents', () => {
  // <div id="didomi-host"> wraps the whole notice; #didomi-popup is the modal.
  assert.ok(matchedBy({ tag: 'div', id: 'didomi-host' }).length > 0);
  assert.ok(matchedBy({ tag: 'div', id: 'didomi-popup' }).length > 0);
});

check('Tarteaucitron — root and the big alert', () => {
  assert.ok(matchedBy({ tag: 'div', id: 'tarteaucitronRoot' }).length > 0);
  assert.ok(matchedBy({ tag: 'div', id: 'tarteaucitronAlertBig' }).length > 0);
});

check('Axeptio — overlay id is prefixed, so it is matched by prefix', () => {
  // Axeptio suffixes the overlay id per integration.
  assert.ok(matchedBy({ tag: 'div', id: 'axeptio_overlay_main' }).length > 0);
  assert.ok(matchedBy({ tag: 'div', classes: ['axeptio_mount'] }).length > 0);
});

check('OneTrust, AppConsent, Quantcast, Usercentrics', () => {
  for (const el of [
    { tag: 'div', id: 'onetrust-consent-sdk' },
    { tag: 'div', id: 'onetrust-banner-sdk' },
    { tag: 'div', id: 'appconsent' },
    { tag: 'div', classes: ['sfbx-appconsent'] },
    { tag: 'div', classes: ['qc-cmp2-container'] },
    { tag: 'div', id: 'usercentrics-root' },
    { tag: 'div', id: 'cmpbox' },
  ]) {
    assert.ok(matchedBy(el).length > 0, JSON.stringify(el));
  }
});

check('Google ad tags and the French publisher conventions', () => {
  for (const el of [
    { tag: 'ins', classes: ['adsbygoogle'] },
    { tag: 'div', id: 'ad-slot-top' },
    { tag: 'div', id: 'ads-header' },
    { tag: 'div', classes: ['pub-leaderboard'] },
    { tag: 'div', attrs: { 'data-ad-slot': '1234' } },
  ]) {
    assert.ok(matchedBy(el).length > 0, JSON.stringify(el));
  }
});

// --- THE HALF THAT MATTERS MOST ---------------------------------------------

check('a real address field is not an advert', () => {
  // `[id^="ad-"]` is anchored with a hyphen precisely so `adresse` survives.
  // Unanchored, this rule would eat the address on every French checkout form.
  for (const el of [
    { tag: 'input', id: 'adresse' },
    { tag: 'div', id: 'adresse-livraison' },
    { tag: 'label', id: 'address' },
    { tag: 'div', classes: ['adresse-postale'] },
  ]) {
    assert.deepStrictEqual(matchedBy(el), [], JSON.stringify(el));
  }
});

check('Fnac sticky promo overlays are known clutter', () => {
  assert.ok(matchedBy({ tag: 'div', classes: ['f-sticky__promo'] }).length > 0);
  assert.ok(matchedBy({ tag: 'div', classes: ['f-skipLinks'] }).length > 0);
});

check('a publication date is not a "pub-" advert', () => {
  // `.pub-date` and `.publication` are ordinary on a French news site.
  for (const el of [
    { tag: 'time', classes: ['publication-date'] },
    { tag: 'span', classes: ['published'] },
    { tag: 'div', classes: ['public-notice'] },
  ]) {
    assert.deepStrictEqual(matchedBy(el), [], JSON.stringify(el));
  }
});

check("the site's own dialogs are left alone", () => {
  // Only newsletter/interstitial/paywall wording is targeted — a bare "modal"
  // rule would close a dialog the user opened on purpose.
  for (const el of [
    { tag: 'div', classes: ['modal'] },
    { tag: 'div', classes: ['modal-dialog'] },
    { tag: 'div', id: 'modal-livraison' },
    { tag: 'div', classes: ['product-modal'] },
  ]) {
    assert.deepStrictEqual(matchedBy(el), [], JSON.stringify(el));
  }
});

check('content is never in the list at all', () => {
  // The rules name vendor widgets. Nothing in them can reach an article.
  for (const selector of knownClutterSelectors()) {
    assert.ok(
      !/^(body|html|main|article|section|div|p|h[1-6]|form|input)$/i.test(selector),
      `bare content selector in the list: ${selector}`
    );
  }
});

// --- the measured half -------------------------------------------------------

check('a banner covering a fifth of the screen is an overlay', () => {
  assert.strictEqual(
    isOversizedOverlay({ position: 'fixed', areaPct: 38, selector: '#x' }),
    true
  );
});

check('a 60px header on an 800px screen is a header, and stays', () => {
  // 7.5% — the case the threshold exists to protect. Removing the header takes
  // the site's navigation with it.
  assert.strictEqual(
    isOversizedOverlay({ position: 'sticky', areaPct: 7.5, selector: 'header' }),
    false
  );
});

check('the threshold is the boundary, not a suggestion', () => {
  assert.strictEqual(isOversizedOverlay({ position: 'fixed', areaPct: OVERSIZE_STICKY_PCT }), true);
  assert.strictEqual(
    isOversizedOverlay({ position: 'fixed', areaPct: OVERSIZE_STICKY_PCT - 0.1 }),
    false
  );
});

check('a landmark is never removed for being large', () => {
  // A fixed element can be exactly what the user came for: a map, a player, a
  // form in a drawer. `role` and landmarks are how a page says so.
  assert.strictEqual(
    isOversizedOverlay({ position: 'fixed', areaPct: 80, isLandmark: true }),
    false
  );
  for (const role of ['main', 'article', 'form', 'search']) {
    assert.strictEqual(isOversizedOverlay({ position: 'fixed', areaPct: 80, role }), false, role);
  }
});

check('an ordinary block is not an overlay however big', () => {
  // A long article is 300% of the viewport and is the entire point of the page.
  assert.strictEqual(isOversizedOverlay({ position: 'static', areaPct: 300 }), false);
});

// --- the whole pass ----------------------------------------------------------

check('the pass combines known vendors with measured overlays', () => {
  const { selectors, reasons } = deterministicClutter([
    { selector: '#didomi-host', position: 'fixed', areaPct: 40 },
    { selector: '.promo-sticky', position: 'sticky', areaPct: 22 },
    { selector: 'header.site', position: 'sticky', areaPct: 6 },
    { selector: 'main', position: 'static', areaPct: 200 },
  ]);

  assert.ok(selectors.includes('#didomi-host'));
  assert.strictEqual(reasons['#didomi-host'], 'known_vendor', 'known wins over measured');
  assert.ok(selectors.includes('.promo-sticky'));
  assert.ok(reasons['.promo-sticky'].startsWith('oversized_sticky'));
  assert.ok(!selectors.includes('header.site'), 'small header kept');
  assert.ok(!selectors.includes('main'), 'content kept');
});

check('empty map emits zero hides — no fake adaptation', () => {
  const { selectors } = deterministicClutter([]);
  assert.deepStrictEqual(selectors, []);
});

check('known vendor only when present on the map', () => {
  const { selectors, reasons } = deterministicClutter([
    { selector: '#tarteaucitronRoot', position: 'fixed', areaPct: 30 },
    { selector: '#axeptio_overlay_main', position: 'fixed', areaPct: 20 },
    { selector: 'aside.sidebar', position: 'static', areaPct: 15 },
  ]);
  assert.ok(selectors.includes('#tarteaucitronRoot'));
  assert.ok(selectors.includes('#axeptio_overlay_main') || selectors.some((s) => s.includes('axeptio')));
  assert.ok(!selectors.includes('aside.sidebar'));
  assert.strictEqual(reasons['#tarteaucitronRoot'], 'known_vendor');
});

check('every selector carries why it was chosen', () => {
  const { selectors, reasons } = deterministicClutter([
    { selector: '#didomi-host', position: 'fixed', areaPct: 40 },
  ]);
  for (const selector of selectors) {
    assert.ok(reasons[selector], selector);
  }
});

check('isKnownClutter lets the model skip what is already handled', () => {
  assert.strictEqual(isKnownClutter('#didomi-host'), true);
  assert.strictEqual(isKnownClutter('.article-body'), false);
  assert.strictEqual(isKnownClutter(''), false);
  assert.strictEqual(isKnownClutter(null), false);
});

check('garbage never throws and never hides anything', () => {
  for (const bad of [null, undefined, 'nope', 42, [null], [{}], [{ selector: '' }]]) {
    const out = deterministicClutter(bad);
    assert.ok(Array.isArray(out.selectors));
    assert.strictEqual(out.selectors.length, 0);
  }
  for (const bad of [null, undefined, 42, {}, { position: 'fixed' }]) {
    assert.strictEqual(isOversizedOverlay(bad), false);
  }
});

check('Fnac sticky promo is known clutter', () => {
  assert.ok(STICKY_PROMO_SELECTORS.includes('.f-sticky__promo'));
  assert.strictEqual(isKnownClutter('.f-sticky__promo'), true);
  const { selectors } = deterministicClutter([
    { selector: '.f-sticky__promo', position: 'fixed', areaPct: 105 },
  ]);
  assert.ok(selectors.includes('.f-sticky__promo'));
});

check('sticky promo hides are never auto-undoable', () => {
  const known = knownClutterSelectors();
  const undoable = undoableSelectors(
    ['.f-sticky__promo', '.sidebar-promo'],
    known
  );
  assert.ok(!undoable.includes('.f-sticky__promo'));
  assert.deepStrictEqual(undoable, ['.sidebar-promo']);
});

console.log(`\n${checks} checks passed.`);
console.log(
  `(${CONSENT_SELECTORS.length} consent, ${AD_SELECTORS.length} ad, ${STICKY_PROMO_SELECTORS.length} sticky promo selectors)`
);
