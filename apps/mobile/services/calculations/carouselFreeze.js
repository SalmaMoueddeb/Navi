/**
 * NAVI — stopping a carousel, which CSS alone cannot do.
 *
 * WHAT THE STYLESHEET ALREADY HANDLES. The adaptation writes
 * `animation: none; transition: none` across the page, and that is enough for a
 * carousel built out of CSS keyframes: it stops dead.
 *
 * WHAT IT CANNOT TOUCH. Most real carousels are a `setInterval` that moves a
 * track by changing `transform` every few seconds. Killing `transition` only
 * removes the *slide*; the picture still swaps, now as an abrupt jump — which is
 * arguably worse for a reader who is trying to hold their place. There is no
 * safe way to reach into a site's timers from injected CSS, and overriding
 * `window.setInterval` wholesale would break the page's own behaviour.
 *
 * SO THE TRACK IS PINNED INSTEAD. Neutralise the transform, show the first
 * slide, hide the rest. The timer keeps firing into a track that cannot move,
 * and the reader sees one stable image. This is the chosen behaviour: no motion
 * at all, at the cost of the other slides being unreachable while adapted —
 * `clearAdaptationJs` puts them back.
 *
 * PURE, so `services/__manual__/carouselFreeze.check.js` can exercise the
 * decisions without a DOM. Only the element walking lives in the injected
 * script, which is the same split `pageClutter` uses.
 */

/**
 * What a carousel calls itself.
 *
 * ARIA first — `aria-roledescription="carousel"` is the one signal that is a
 * declaration rather than a guess. The class fragments after it are the four
 * libraries that cover most French retail sites (Swiper, Slick, Glide, and the
 * generic "carousel"/"slider" naming Bootstrap popularised).
 */
const TRACK_SELECTORS = [
  '[aria-roledescription="carousel"]',
  '[class*="carousel"]',
  '[class*="Carousel"]',
  '[class*="slider"]',
  '[class*="Slider"]',
  '[class*="swiper"]',
  '[class*="slick"]',
  '[class*="glide"]',
  '[class*="splide"]',
  '[class*="embla"]',
  '[class*="keen"]',
  '[class*="owl"]',
  '[class*="slideshow"]',
  '[class*="hero"]',
  '[class*="banner"]',
  '[class*="rotator"]',
  '[class*="f-visual"]',
  '[class*="f-home"]',
  '[data-carousel]',
];

/** Pagination dots and arrows, inert once the track is pinned. */
const CONTROL_SELECTORS = [
  '[class*="swiper-pagination"]',
  '[class*="swiper-button"]',
  '[class*="slick-dots"]',
  '[class*="slick-arrow"]',
  '[class*="carousel-control"]',
  '[class*="carousel-indicators"]',
  '[class*="glide__bullets"]',
  '[class*="glide__arrow"]',
];

/**
 * Names that mean "this is the moving track", not merely "this is near one".
 *
 * A carousel is usually three nested elements — an outer container, a track, and
 * the slides. Pinning the container does nothing (it never moves); pinning the
 * track is the whole fix. These fragments are what the track is called.
 */
const TRACK_HINTS = ['track', 'wrapper', 'inner', 'slides', 'list', 'items', 'container'];

/** Names that mean "this is one slide". */
const SLIDE_HINTS = ['slide', 'item', 'cell', 'panel', 'tile', 'visual', 'banner', 'picture', 'card'];

function classNameOf(element) {
  if (!element) return '';
  const raw = element.className;
  // SVG elements carry an SVGAnimatedString rather than a string, and calling
  // `.toLowerCase()` on that throws — inside a loop over the whole page.
  if (typeof raw === 'string') return raw.toLowerCase();
  if (raw && typeof raw.baseVal === 'string') return raw.baseVal.toLowerCase();
  return '';
}

/** Does this element name itself a carousel? */
function isCarouselRoot(element) {
  if (!element) return false;
  const name = classNameOf(element);
  if (element.getAttribute && element.getAttribute('aria-roledescription') === 'carousel') {
    return true;
  }
  if (element.getAttribute && element.getAttribute('data-carousel') != null) return true;
  return /carousel|slider|swiper|slick|glide|splide|embla|keen|owl|slideshow|hero|banner|rotator|f-visual|f-home/.test(name);
}

/**
 * Is this the element that actually moves?
 *
 * Requires BOTH a carousel-ish name and a track-ish one, because "carousel" on
 * its own is the outer container on most of these libraries.
 */
function isTrack(element) {
  if (!isCarouselRoot(element)) return false;
  const name = classNameOf(element);
  return TRACK_HINTS.some((hint) => name.includes(hint));
}

/** Is this one slide within a track? */
function isSlide(element) {
  const name = classNameOf(element);
  if (!name) return false;
  return SLIDE_HINTS.some((hint) => name.includes(hint));
}

/**
 * Which children to keep and which to hide.
 *
 * Keeps the FIRST slide, not the currently-active one: "active" is a class the
 * site's own timer rewrites, so pinning to it would hand the choice straight
 * back to the thing being stopped.
 *
 * @param {Array} children
 * @returns {{keep: Array, hide: Array}}
 */
function partitionSlides(children) {
  const list = Array.isArray(children) ? children : [];
  const slides = list.filter(isSlide);
  // Nothing recognisable as a slide: hide nothing. A carousel we cannot read is
  // safer left alone than emptied — the CSS has already stopped its animation.
  if (slides.length < 2) return { keep: list, hide: [] };
  return { keep: [slides[0]], hide: slides.slice(1) };
}

module.exports = {
  TRACK_SELECTORS,
  CONTROL_SELECTORS,
  TRACK_HINTS,
  SLIDE_HINTS,
  classNameOf,
  isCarouselRoot,
  isTrack,
  isSlide,
  partitionSlides,
  CAROUSEL_FREEZE_JS: `
    var TRACK_HINTS = ${JSON.stringify(TRACK_HINTS)};
    var SLIDE_HINTS = ${JSON.stringify(SLIDE_HINTS)};
    ${classNameOf.toString()}
    ${isCarouselRoot.toString()}
    ${isTrack.toString()}
    ${isSlide.toString()}
    ${partitionSlides.toString()}
  `,
};
