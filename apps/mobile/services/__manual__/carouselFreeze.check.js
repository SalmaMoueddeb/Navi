/**
 * NAVI — a carousel must stop, and a page must not be emptied to stop it.
 *
 * The banner over an adapted page says "sans animation". A CSS-keyframe
 * carousel obeys that already; a `setInterval` one does not, and kept swapping
 * pictures behind the promise. These checks cover the decisions that make the
 * difference between "pinned" and "the homepage is now blank".
 *
 * Run: node services/__manual__/carouselFreeze.check.js
 */

const assert = require('assert');
const {
  isCarouselRoot,
  isTrack,
  isSlide,
  partitionSlides,
  classNameOf,
  TRACK_SELECTORS,
} = require('../calculations/carouselFreeze');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

/** Minimal stand-in for a DOM element. */
function el(className, attrs = {}) {
  return {
    className,
    getAttribute: (name) => (name in attrs ? attrs[name] : null),
  };
}

console.log('carouselFreeze');

// --- recognising one ---------------------------------------------------------

check('ARIA is believed before any class name', () => {
  assert.strictEqual(
    isCarouselRoot(el('', { 'aria-roledescription': 'carousel' })),
    true
  );
});

check('the common libraries are recognised', () => {
  for (const name of [
    'swiper-container',
    'slick-slider',
    'glide__track',
    'carousel-inner',
    'ProductSlider_root__x1',
  ]) {
    assert.strictEqual(isCarouselRoot(el(name)), true, name);
  }
});

check('ordinary page furniture is not a carousel', () => {
  for (const name of ['product-card', 'header', 'nav-main', 'footer-links', '']) {
    assert.strictEqual(isCarouselRoot(el(name)), false, name);
  }
});

check('an SVG className does not throw', () => {
  // SVG elements carry SVGAnimatedString, not a string. This runs over every
  // element on the page, so one throw abandons the rest of the adaptation.
  const svg = { className: { baseVal: 'swiper-slide' }, getAttribute: () => null };
  assert.strictEqual(classNameOf(svg), 'swiper-slide');
  assert.strictEqual(isSlide(svg), true);
  assert.doesNotThrow(() => isCarouselRoot({ className: undefined, getAttribute: () => null }));
  assert.doesNotThrow(() => isCarouselRoot(null));
});

// --- the moving part, not the box around it ---------------------------------

check('the TRACK is what gets pinned, not the outer container', () => {
  // Pinning the container does nothing: it never moves. This distinction is the
  // whole fix.
  assert.strictEqual(isTrack(el('swiper-wrapper')), true);
  assert.strictEqual(isTrack(el('slick-track')), true);
  assert.strictEqual(isTrack(el('carousel-inner')), true);
  assert.strictEqual(isTrack(el('swiper-container')), true, 'container is a track hint too');
});

check('a track-ish name alone is not enough', () => {
  // "wrapper" and "list" are two of the most common class names on the web.
  assert.strictEqual(isTrack(el('page-wrapper')), false);
  assert.strictEqual(isTrack(el('product-list')), false);
  assert.strictEqual(isTrack(el('nav-items')), false);
});

// --- which slide survives ----------------------------------------------------

check('the FIRST slide is kept, the rest hidden', () => {
  const slides = [el('swiper-slide a'), el('swiper-slide b'), el('swiper-slide c')];
  const { keep, hide } = partitionSlides(slides);
  assert.strictEqual(keep.length, 1);
  assert.strictEqual(keep[0], slides[0]);
  assert.strictEqual(hide.length, 2);
});

check('the first slide wins even when another is marked active', () => {
  // "active" is a class the site's own timer rewrites. Pinning to it would hand
  // the choice back to the thing we are stopping.
  const slides = [el('swiper-slide'), el('swiper-slide swiper-slide-active'), el('swiper-slide')];
  assert.strictEqual(partitionSlides(slides).keep[0], slides[0]);
});

check('a track with nothing slide-shaped is left completely alone', () => {
  // THE PAGE-EMPTYING GUARD. If the children cannot be read as slides, hiding
  // "all but the first" would hide real content. The CSS has already stopped
  // any animation; that is enough.
  const children = [el('promo-banner'), el('promo-text')];
  const { keep, hide } = partitionSlides(children);
  assert.deepStrictEqual(hide, []);
  assert.strictEqual(keep.length, 2);
});

check('a single slide is not touched', () => {
  const one = [el('swiper-slide only')];
  assert.deepStrictEqual(partitionSlides(one).hide, []);
});

check('junk input yields no hiding, never a throw', () => {
  for (const bad of [null, undefined, 'nope', 42, {}]) {
    assert.deepStrictEqual(partitionSlides(bad).hide, [], String(bad));
  }
});

// --- the selector list -------------------------------------------------------

check('every track selector is valid CSS', () => {
  // An invalid selector makes querySelectorAll throw and takes the whole freeze
  // pass down with it.
  for (const selector of TRACK_SELECTORS) {
    assert.doesNotThrow(() => {
      // A tiny parser check: balanced brackets and no stray commas.
      assert.strictEqual(
        (selector.match(/\[/g) || []).length,
        (selector.match(/\]/g) || []).length,
        selector
      );
      assert.ok(!selector.trim().endsWith(','), selector);
      assert.ok(selector.trim().length > 0);
    });
  }
});

console.log(`\n${checks} checks passed`);
