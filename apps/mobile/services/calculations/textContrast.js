/**
 * NAVI — which text on a page is too faint to read, measured rather than guessed.
 *
 * WHAT WAS WRONG WITH GUESSING. The adapter recoloured text by matching class
 * names — `[class*="muted"]`, `[class*="grey"]`, `[class*="secondary"]`. On
 * fnac.com the store addresses stayed grey through the whole adaptation, because
 * their class is not called any of those things and part of the colour arrives
 * inline. A list of names can only ever catch the sites someone has already
 * looked at, and the user is on the ones nobody has.
 *
 * WHAT REPLACES IT. The contrast ratio the text actually has against the
 * background it actually sits on. That is the same quantity WCAG is written in,
 * it needs no knowledge of the site, and it cannot be defeated by a class name.
 *
 * SCOPED TO FAINT TEXT ON PURPOSE. Recolouring every element would flatten the
 * page: the orange "Ouvre" on a store card, the red on an error, the green on a
 * confirmation all carry meaning, and they pass the ratio comfortably. Only what
 * fails it is touched, which is the text that was unreadable anyway.
 *
 * PURE, so `services/__manual__/textContrast.check.js` can exercise it without a
 * WebView — the injected script calls these through the payload.
 */

/** WCAG AA for body text. Below this, text is not reliably readable. */
const MIN_CONTRAST = 4.5;

/**
 * A CSS colour as `{r, g, b, a}`, or null when it cannot be read.
 *
 * Handles what `getComputedStyle` actually returns — always `rgb()` or
 * `rgba()` in every engine this runs in — plus hex, because the same function
 * reads palette values that are written as hex.
 */
function parseCssColor(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase();
  if (!text || text === 'transparent') return null;

  const rgb = text.match(
    /^rgba?\(\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*[, ]\s*([\d.]+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/
  );
  if (rgb) {
    let alpha = 1;
    if (rgb[4] != null) {
      alpha = rgb[4].endsWith('%') ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
    }
    return {
      r: Math.min(255, Math.max(0, parseFloat(rgb[1]))),
      g: Math.min(255, Math.max(0, parseFloat(rgb[2]))),
      b: Math.min(255, Math.max(0, parseFloat(rgb[3]))),
      a: Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1,
    };
  }

  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const digits = hex[1];
    const full =
      digits.length === 3
        ? digits.split('').map((c) => c + c).join('')
        : digits;
    return {
      r: parseInt(full.slice(0, 2), 16),
      g: parseInt(full.slice(2, 4), 16),
      b: parseInt(full.slice(4, 6), 16),
      a: 1,
    };
  }

  return null;
}

/** WCAG relative luminance. */
function relativeLuminance({ r, g, b }) {
  const channel = (value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/**
 * Flatten a translucent foreground onto its background.
 *
 * Grey-looking text is very often black at 45% opacity rather than a grey
 * colour, and comparing the unflattened value would score it as pure black —
 * perfect contrast, when what the eye gets is faint.
 */
function flatten(foreground, background) {
  if (foreground.a >= 1) return foreground;
  const mix = (f, b) => f * foreground.a + b * (1 - foreground.a);
  return {
    r: mix(foreground.r, background.r),
    g: mix(foreground.g, background.g),
    b: mix(foreground.b, background.b),
    a: 1,
  };
}

/** Contrast ratio between two CSS colours, or null when either is unreadable. */
function contrastRatio(foregroundCss, backgroundCss) {
  const background = parseCssColor(backgroundCss);
  const rawForeground = parseCssColor(foregroundCss);
  if (!background || !rawForeground) return null;

  const foreground = flatten(rawForeground, background);
  const lighter = Math.max(relativeLuminance(foreground), relativeLuminance(background));
  const darker = Math.min(relativeLuminance(foreground), relativeLuminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Should this text be repainted in the reading ink?
 *
 * Returns false when the answer cannot be established — an unparseable colour
 * is not evidence of a problem, and repainting on a guess is how the meaningful
 * colours on a page get flattened.
 *
 * @param {string} colorCss       computed `color` of the element
 * @param {string} backgroundCss  the reading background it now sits on
 * @param {number} [minContrast]
 */
function needsInkOverride(colorCss, backgroundCss, minContrast = MIN_CONTRAST) {
  const ratio = contrastRatio(colorCss, backgroundCss);
  if (ratio == null) return false;
  return ratio < minContrast;
}

/**
 * Below this, a background is a tint rather than a surface.
 *
 * A 6% white overlay on black does not decide what the eye sees; the black
 * underneath does. Compositing every layer properly would be more correct and
 * much more code, and the difference only shows on translucency between 0.5 and
 * 1 — where the two answers agree anyway.
 */
const OPAQUE_ENOUGH = 0.5;

/** How far up to walk before giving up. Guards against a cyclic parent chain. */
const MAX_ANCESTOR_WALK = 24;

/**
 * The background this element is REALLY sitting on.
 *
 * THE FNAC FOOTER IS WHY THIS EXISTS. The adaptation paints the reading cream
 * onto `html`, `body` and the reading columns, and nothing else — so a section
 * that sets its own background keeps it, and the page ends up a patchwork. The
 * faint-text pass was asking "is this readable on cream" about links sitting on
 * black, which they passed, and which is why they stayed unreadable.
 *
 * `read` is injected rather than called directly so this is testable without a
 * DOM; the page passes `getComputedStyle(n).backgroundColor`.
 *
 * @param {object} el
 * @param {object} io
 * @param {Function} io.read      (node) => css background of that node
 * @param {string}   io.fallback  when nothing opaque is found
 */
function effectiveBackground(el, { read, fallback } = {}) {
  if (!el || typeof read !== 'function') return fallback;

  let node = el;
  let steps = 0;
  while (node && steps < MAX_ANCESTOR_WALK) {
    let value = null;
    try {
      value = read(node);
    } catch {
      value = null;
    }
    const parsed = parseCssColor(value);
    if (parsed && parsed.a >= OPAQUE_ENOUGH) return value;

    const next = node.parentElement || node.parent || null;
    // A node that is its own parent would spin here forever, and this runs
    // inside a loop over up to 1500 elements — one hang leaves the site half
    // restyled with no way back.
    if (next === node) break;
    node = next;
    steps += 1;
  }
  return fallback;
}

/**
 * Whichever of two inks can actually be read on this background.
 *
 * This is the answer to "when the background is black the text should be
 * light": the ink is chosen by measurement, not fixed to the reading surface
 * the adaptation intended to paint.
 *
 * Falls back to `darkInk` when the background cannot be read — no evidence is
 * not a reason to repaint.
 */
function pickInk(backgroundCss, darkInk, lightInk) {
  const dark = contrastRatio(darkInk, backgroundCss);
  const light = contrastRatio(lightInk, backgroundCss);
  if (dark == null && light == null) return darkInk;
  if (dark == null) return lightInk;
  if (light == null) return darkInk;
  return light > dark ? lightInk : darkInk;
}

/**
 * The same functions, as source, for injection into the WebView.
 *
 * BUILT FROM THE FUNCTIONS THEMSELVES rather than written out a second time.
 * A hand-copied duplicate inside the injected string is code that no check
 * runs: the tests would keep passing while the page kept its faint text. This
 * way the thing that ships is literally the thing that was tested.
 *
 * `naviNeedsInk` is the only name the injected script calls.
 */
const TEXT_CONTRAST_JS = [
  parseCssColor.toString(),
  relativeLuminance.toString(),
  flatten.toString(),
  contrastRatio.toString(),
  `var MIN_CONTRAST = ${MIN_CONTRAST};`,
  `var OPAQUE_ENOUGH = ${OPAQUE_ENOUGH};`,
  `var MAX_ANCESTOR_WALK = ${MAX_ANCESTOR_WALK};`,
  needsInkOverride.toString(),
  effectiveBackground.toString(),
  pickInk.toString(),
  'function naviNeedsInk(colorCss, backgroundCss) {',
  '  try { return needsInkOverride(colorCss, backgroundCss, MIN_CONTRAST); }',
  '  catch (e) { return false; }',
  '}',
  // The background an element is really on. `fallback` is the reading surface
  // the adaptation painted, which is the right answer for everything that did
  // not override it.
  'function naviBackgroundFor(node, fallback) {',
  '  try {',
  '    return effectiveBackground(node, {',
  '      read: function (n) { return window.getComputedStyle(n).backgroundColor; },',
  '      fallback: fallback',
  '    });',
  '  } catch (e) { return fallback; }',
  '}',
  'function naviPickInk(backgroundCss, darkInk, lightInk) {',
  '  try { return pickInk(backgroundCss, darkInk, lightInk); }',
  '  catch (e) { return darkInk; }',
  '}',
].join('\n');

module.exports = {
  parseCssColor,
  relativeLuminance,
  contrastRatio,
  needsInkOverride,
  effectiveBackground,
  pickInk,
  TEXT_CONTRAST_JS,
  MIN_CONTRAST,
  OPAQUE_ENOUGH,
};
