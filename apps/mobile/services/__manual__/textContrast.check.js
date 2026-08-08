/**
 * NAVI — the faint text on fnac.com, and the colours that must survive it.
 *
 * The screenshot that prompted this shows an adapted page whose store addresses
 * are still light grey on cream: "Aéroport de Bordeaux / Hall B zone publique /
 * Avenue René Cassin 33700 Merignac". The adapter was matching class names, and
 * those elements are not called muted, grey or secondary.
 *
 * Run: node services/__manual__/textContrast.check.js
 */

const assert = require('assert');
const {
  parseCssColor,
  contrastRatio,
  needsInkOverride,
  effectiveBackground,
  pickInk,
  TEXT_CONTRAST_JS,
  MIN_CONTRAST,
} = require('../calculations/textContrast');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

console.log('textContrast');

// The reading background the adapter paints under everything.
const CREAM = 'rgb(250, 245, 233)';

// --- reading the colours ----------------------------------------------------

check('getComputedStyle shapes parse', () => {
  assert.deepStrictEqual(parseCssColor('rgb(17, 17, 17)'), { r: 17, g: 17, b: 17, a: 1 });
  assert.deepStrictEqual(parseCssColor('rgba(0, 0, 0, 0.45)'), { r: 0, g: 0, b: 0, a: 0.45 });
  // Modern space-separated syntax.
  assert.deepStrictEqual(parseCssColor('rgb(0 0 0 / 50%)'), { r: 0, g: 0, b: 0, a: 0.5 });
});

check('hex parses, both lengths', () => {
  assert.deepStrictEqual(parseCssColor('#000'), { r: 0, g: 0, b: 0, a: 1 });
  assert.deepStrictEqual(parseCssColor('#FAF5E9'), { r: 250, g: 245, b: 233, a: 1 });
});

check('what cannot be read yields null, never a guess', () => {
  assert.strictEqual(parseCssColor('transparent'), null);
  assert.strictEqual(parseCssColor('currentColor'), null);
  assert.strictEqual(parseCssColor(''), null);
  assert.strictEqual(parseCssColor(null), null);
  assert.strictEqual(parseCssColor(undefined), null);
});

// --- the ratio itself -------------------------------------------------------

check('black on white is the maximum, white on white the minimum', () => {
  assert.ok(Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 0.01);
  assert.ok(Math.abs(contrastRatio('#ffffff', '#ffffff') - 1) < 0.01);
});

check('the ratio is symmetric', () => {
  const a = contrastRatio('#333333', CREAM);
  const b = contrastRatio(CREAM, '#333333');
  assert.ok(Math.abs(a - b) < 0.001);
});

check('translucent black is flattened, not scored as black', () => {
  // THE CASE THAT MATTERS. Grey-looking body copy is very often black at low
  // opacity. Unflattened it scores as pure black — a perfect ratio for text the
  // eye can barely read.
  const opaque = contrastRatio('rgb(0, 0, 0)', CREAM);
  const faint = contrastRatio('rgba(0, 0, 0, 0.3)', CREAM);
  assert.ok(opaque > 15, 'opaque black is high contrast');
  assert.ok(faint < opaque, 'the translucent one must score lower');
  assert.ok(faint < MIN_CONTRAST, 'and must fail the bar');
});

// --- the decision -----------------------------------------------------------

check('the fnac address grey is repainted', () => {
  // Roughly what those three address lines compute to.
  assert.strictEqual(needsInkOverride('rgb(150, 150, 150)', CREAM), true);
  assert.strictEqual(needsInkOverride('rgb(170, 170, 170)', CREAM), true);
  assert.strictEqual(needsInkOverride('rgba(0, 0, 0, 0.35)', CREAM), true);
});

check('ordinary body ink is left exactly as it is', () => {
  assert.strictEqual(needsInkOverride('rgb(17, 17, 17)', CREAM), false);
  assert.strictEqual(needsInkOverride('#333333', CREAM), false);
});

check('meaningful colour that passes the bar is not flattened', () => {
  // THE REASON THIS IS MEASURED AND NOT A SWEEP. On the same store card, "Ouvre"
  // is orange and the link is teal; both carry meaning and both are readable.
  // A blanket recolour would erase the distinction the page is making.
  assert.strictEqual(needsInkOverride('rgb(150, 60, 0)', CREAM), false, 'dark orange');
  assert.strictEqual(needsInkOverride('rgb(11, 79, 108)', CREAM), false, 'link teal');
});

check('a colour that cannot be read is left alone', () => {
  // Not evidence of a problem. Repainting on a guess is how a page loses the
  // colours that were doing work.
  assert.strictEqual(needsInkOverride('currentColor', CREAM), false);
  assert.strictEqual(needsInkOverride('rgb(150,150,150)', 'not-a-colour'), false);
});

check('it works against a dark reading background too', () => {
  const DARK = 'rgb(18, 18, 18)';
  assert.strictEqual(needsInkOverride('rgb(90, 90, 90)', DARK), true, 'faint on dark');
  assert.strictEqual(needsInkOverride('rgb(245, 240, 230)', DARK), false, 'cream on dark');
});

check('the threshold is WCAG AA and is overridable', () => {
  assert.strictEqual(MIN_CONTRAST, 4.5);
  // A caller that wants only the truly unreadable can raise the bar downward.
  assert.strictEqual(needsInkOverride('rgb(120, 120, 120)', CREAM, 2), false);
  assert.strictEqual(needsInkOverride('rgb(120, 120, 120)', CREAM, 4.5), true);
});

// --- the background the element is ACTUALLY on ------------------------------
//
// THE FNAC FOOTER. The adaptation paints the reading cream onto html, body and
// the reading columns — and nothing else. A section that sets its own
// background, like that black footer, keeps it. So the page is a patchwork, and
// every check above was being asked the wrong question: "is this text readable
// on cream" when the text is sitting on black.

/** Stands in for `getComputedStyle(n).backgroundColor`, which node has no DOM for. */
const read = (n) => n.bg;

check('a transparent element inherits its parents background', () => {
  const footerLink = { bg: 'rgba(0, 0, 0, 0)', parent: { bg: 'rgb(0, 0, 0)', parent: null } };
  assert.strictEqual(
    effectiveBackground(footerLink, { read, fallback: CREAM }),
    'rgb(0, 0, 0)'
  );
});

check('it walks past several transparent ancestors', () => {
  const deep = {
    bg: 'transparent',
    parent: { bg: 'rgba(0,0,0,0)', parent: { bg: 'rgb(0, 0, 0)', parent: null } },
  };
  assert.strictEqual(effectiveBackground(deep, { read, fallback: CREAM }), 'rgb(0, 0, 0)');
});

check('an element with its own background stops the walk immediately', () => {
  const card = { bg: 'rgb(255, 255, 255)', parent: { bg: 'rgb(0, 0, 0)', parent: null } };
  assert.strictEqual(
    effectiveBackground(card, { read, fallback: CREAM }),
    'rgb(255, 255, 255)'
  );
});

check('a faint tint is not the background — keep walking', () => {
  // A 6% overlay does not decide what the eye sees; the black underneath does.
  const tinted = {
    bg: 'rgba(255, 255, 255, 0.06)',
    parent: { bg: 'rgb(0, 0, 0)', parent: null },
  };
  assert.strictEqual(effectiveBackground(tinted, { read, fallback: CREAM }), 'rgb(0, 0, 0)');
});

check('reaching the top with nothing opaque falls back to the reading colour', () => {
  const orphan = { bg: 'transparent', parent: null };
  assert.strictEqual(effectiveBackground(orphan, { read, fallback: CREAM }), CREAM);
});

check('a cycle or a very deep tree cannot hang the walk', () => {
  // It runs inside a loop over up to 1500 nodes; one infinite walk freezes the
  // page mid-adaptation with the site half-restyled.
  const loop = { bg: 'transparent' };
  loop.parent = loop;
  assert.strictEqual(effectiveBackground(loop, { read, fallback: CREAM }), CREAM);
});

check('a DOM node uses parentElement, which is what the page actually has', () => {
  const node = { bg: 'transparent', parentElement: { bg: 'rgb(0, 0, 0)', parentElement: null } };
  assert.strictEqual(effectiveBackground(node, { read, fallback: CREAM }), 'rgb(0, 0, 0)');
});

// --- which ink to use on it -------------------------------------------------

const DARK_INK = 'rgb(28, 25, 20)';
const LIGHT_INK = 'rgb(250, 245, 233)';

check('BLACK BACKGROUND MEANS LIGHT TEXT', () => {
  // The whole point, in the user's own words.
  assert.strictEqual(pickInk('rgb(0, 0, 0)', DARK_INK, LIGHT_INK), LIGHT_INK);
  assert.strictEqual(pickInk('rgb(18, 18, 18)', DARK_INK, LIGHT_INK), LIGHT_INK);
});

check('the cream reading surface keeps the dark ink', () => {
  assert.strictEqual(pickInk(CREAM, DARK_INK, LIGHT_INK), DARK_INK);
  assert.strictEqual(pickInk('rgb(255, 255, 255)', DARK_INK, LIGHT_INK), DARK_INK);
});

check('a mid grey gets whichever ink actually reads better', () => {
  const chosen = pickInk('rgb(120, 120, 120)', DARK_INK, LIGHT_INK);
  const ratio = contrastRatio(chosen, 'rgb(120, 120, 120)');
  const other = chosen === DARK_INK ? LIGHT_INK : DARK_INK;
  assert.ok(ratio >= contrastRatio(other, 'rgb(120, 120, 120)'));
});

check('an unreadable background leaves the default ink alone', () => {
  // No evidence is not a reason to repaint.
  assert.strictEqual(pickInk('currentColor', DARK_INK, LIGHT_INK), DARK_INK);
  assert.strictEqual(pickInk(null, DARK_INK, LIGHT_INK), DARK_INK);
});

// --- the two together, on the case from the screenshot ----------------------

check('THE SCREENSHOT: a dark-blue footer link on black is repainted light', () => {
  // What the footer actually showed: a link that passes on cream and is
  // invisible on black. Measured against cream it was left alone — the bug.
  const link = 'rgb(11, 79, 108)';
  assert.strictEqual(needsInkOverride(link, CREAM), false, 'passes on cream, as before');
  assert.strictEqual(needsInkOverride(link, 'rgb(0, 0, 0)'), true, 'fails on the real background');
  assert.strictEqual(pickInk('rgb(0, 0, 0)', DARK_INK, LIGHT_INK), LIGHT_INK);
});

// --- the code that actually ships -------------------------------------------
//
// Everything above tests the module. The WebView runs a STRING, and a string
// that drifted from the module would leave every check green while the page
// kept its grey text. So evaluate the injected source and put it through the
// same cases.
//
// ON `new Function` HERE. It is the assertion, not an implementation choice:
// the claim being checked is "this string is valid, self-contained JavaScript
// that behaves like the module", and only executing it can establish that.
// What goes in is `TEXT_CONTRAST_JS` — a module constant built at import time
// from our own `Function.prototype.toString()`. No caller supplies it, no page
// content reaches it, and this file runs under `node` on a developer's machine,
// never on a device. The rule it looks like it is breaking — never interpolate
// untrusted input into a function body — is not in play, and nothing here
// should be copied into a path where a value could come from outside.

check('the injected source is syntactically valid and self-contained', () => {
  const api = new Function(
    `${TEXT_CONTRAST_JS}; return { naviNeedsInk: naviNeedsInk, naviPickInk: naviPickInk, naviBackgroundFor: naviBackgroundFor };`
  )();
  assert.strictEqual(typeof api.naviNeedsInk, 'function');
  assert.strictEqual(typeof api.naviPickInk, 'function', 'pickInk must reach the page');
  assert.strictEqual(typeof api.naviBackgroundFor, 'function', 'the walk must reach the page');
});

check('the injected naviPickInk agrees with the module', () => {
  const naviPickInk = new Function(`${TEXT_CONTRAST_JS}; return naviPickInk;`)();
  for (const background of ['rgb(0, 0, 0)', CREAM, 'rgb(120, 120, 120)', 'currentColor']) {
    assert.strictEqual(
      naviPickInk(background, DARK_INK, LIGHT_INK),
      pickInk(background, DARK_INK, LIGHT_INK),
      background
    );
  }
});

check('naviBackgroundFor falls back rather than throwing without a window', () => {
  // It closes over `window.getComputedStyle`, which does not exist here. The
  // page has it; this asserts the guard, not the DOM.
  const naviBackgroundFor = new Function(`${TEXT_CONTRAST_JS}; return naviBackgroundFor;`)();
  assert.strictEqual(naviBackgroundFor({ parentElement: null }, CREAM), CREAM);
});

check('the injected naviNeedsInk agrees with the module, case for case', () => {
  const naviNeedsInk = new Function(`${TEXT_CONTRAST_JS}; return naviNeedsInk;`)();
  const cases = [
    ['rgb(150, 150, 150)', CREAM],
    ['rgb(170, 170, 170)', CREAM],
    ['rgba(0, 0, 0, 0.35)', CREAM],
    ['rgb(17, 17, 17)', CREAM],
    ['rgb(150, 60, 0)', CREAM],
    ['rgb(11, 79, 108)', CREAM],
    ['currentColor', CREAM],
    ['rgb(90, 90, 90)', 'rgb(18, 18, 18)'],
  ];
  for (const [color, background] of cases) {
    assert.strictEqual(
      naviNeedsInk(color, background),
      needsInkOverride(color, background),
      `${color} on ${background}`
    );
  }
});

check('the injected version never throws, whatever it is handed', () => {
  const naviNeedsInk = new Function(`${TEXT_CONTRAST_JS}; return naviNeedsInk;`)();
  // It runs inside a loop over up to 1500 live DOM nodes; one exception there
  // would abandon the rest of the page mid-adaptation.
  for (const bad of [null, undefined, '', {}, [], 42, 'rgb(', 'inherit']) {
    assert.strictEqual(typeof naviNeedsInk(bad, CREAM), 'boolean', String(bad));
    assert.strictEqual(typeof naviNeedsInk(CREAM, bad), 'boolean', String(bad));
  }
});

console.log(`\n${checks} checks passed`);
