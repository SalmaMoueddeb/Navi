/**
 * Per-window reduction of raw interaction events into difficulty signals,
 * split along the three axes an adaptation can actually act on:
 *
 *   motor     — can the user hit what they aim at, and is the hand steady?
 *   visual    — can the user see it without magnifying?
 *   cognitive — can the user find and follow it?
 *
 * A single blended "struggle" number cannot answer "which help do I turn on",
 * which is why these stay separate all the way to the stored sample.
 *
 * Distribution figures are `null`, not 0, when the window contained nothing to
 * measure. A window where the user only read is normal, and reporting "tap
 * jitter: 0" for it would be a fabricated measurement.
 */

// The WebView's injected script and NaviProfilingService already emit their own
// wire names. They are mapped here explicitly rather than assumed to match, so
// renaming either side is a one-line change in one place.
const WIRE_TO_SIGNAL = {
  tapMiss: 'tapMiss',
  rapidDoubleTap: 'rapidRetap',
  scrollHesitation: 'scrollHesitation',
  tap: 'tap',
  zoom: 'zoom',
  scroll: 'scroll',
  navigation: 'navigation',
  voice: 'voice',
  pageLoad: 'pageLoad',
  firstInteraction: 'firstInteraction',
};

// Events that prove the user was actually interacting, used for the
// zero-interaction guard in scoring.
const INTERACTION_TYPES = ['tap', 'tapMiss', 'rapidRetap', 'scroll', 'zoom', 'scrollHesitation'];

// Above this scale the content counts as magnified rather than incidentally
// nudged, for the sustained-zoom measure.
const ZOOM_ACTIVE_SCALE = 1.1;

function mapWireType(wireType) {
  return WIRE_TO_SIGNAL[wireType] || null;
}

function round(value, places) {
  if (!Number.isFinite(value)) return null;
  const factor = Math.pow(10, places);
  return Math.round(value * factor) / factor;
}

function ratePerMinute(count, activeMs) {
  if (!(activeMs > 0)) return 0;
  return round(count / (activeMs / 60000), 3);
}

/**
 * Linear-interpolated percentile. Returns null for an empty sample rather than
 * a misleading zero.
 */
function percentile(values, p) {
  const numbers = (values || []).filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!numbers.length) return null;
  if (numbers.length === 1) return numbers[0];
  const position = (numbers.length - 1) * p;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return numbers[lower];
  return numbers[lower] + (numbers[upper] - numbers[lower]) * (position - lower);
}

function ofType(events, type) {
  return (events || []).filter((e) => e && e.type === type);
}

function countType(events, type) {
  return ofType(events, type).length;
}

/**
 * Motor signals.
 *
 * `tapJitterP90Px` is the star here: finger displacement between touch-down and
 * touch-up. It measures hand steadiness from the touch stream alone, so unlike
 * the accelerometer path it is immune to the phone-on-a-table, in-a-vehicle and
 * walking confounds entirely.
 */
function computeMotorSignals(events, activeMs) {
  const taps = ofType(events, 'tap');
  const misTaps = countType(events, 'tapMiss');
  return {
    misTapRate: ratePerMinute(misTaps, activeMs),
    rapidRetapRate: ratePerMinute(countType(events, 'rapidRetap'), activeMs),
    tapJitterP90Px: round(percentile(taps.map((t) => t.jitterPx), 0.9), 2),
    tapDurationP50Ms: round(percentile(taps.map((t) => t.durationMs), 0.5), 0),
    hitOffsetP90Norm: round(percentile(taps.map((t) => t.hitOffsetNorm), 0.9), 3),
    targetSizePxP10: round(percentile(taps.map((t) => t.targetSizePx), 0.1), 0),
    tapCount: taps.length,
    misTapCount: misTaps,
  };
}

/**
 * Visual signals.
 *
 * Zoom is a step function over time, not a series of instants: a user who
 * magnifies once and reads for a minute is telling us far more than one who
 * pinches ten times while poking at an image. So scale is time-weighted, and
 * `sustainedZoomRatio` reports how much of the window was spent magnified.
 */
function computeVisualSignals(events, { activeMs, windowStart, windowEnd }) {
  const zooms = ofType(events, 'zoom')
    .filter((z) => Number.isFinite(z.scale) && Number.isFinite(z.t))
    .sort((a, b) => a.t - b.t);
  const taps = ofType(events, 'tap');

  const span = Number.isFinite(windowStart) && Number.isFinite(windowEnd) ? windowEnd - windowStart : 0;
  let weightedScale = null;
  let magnifiedMs = null;

  if (span > 0) {
    // Pages start unzoomed, so the stretch before the first event counts as 1.
    let cursor = windowStart;
    let scale = 1;
    let accumulated = 0;
    let magnified = 0;

    zooms.forEach((z) => {
      const until = Math.min(Math.max(z.t, windowStart), windowEnd);
      const held = until - cursor;
      if (held > 0) {
        accumulated += scale * held;
        if (scale > ZOOM_ACTIVE_SCALE) magnified += held;
      }
      cursor = until;
      scale = z.scale;
    });

    const tail = windowEnd - cursor;
    if (tail > 0) {
      accumulated += scale * tail;
      if (scale > ZOOM_ACTIVE_SCALE) magnified += tail;
    }

    weightedScale = accumulated / span;
    magnifiedMs = magnified;
  }

  return {
    zoomRate: ratePerMinute(zooms.length, activeMs),
    meanScaleTimeWeighted: round(weightedScale, 3),
    maxScale: zooms.length ? round(Math.max(...zooms.map((z) => z.scale)), 3) : null,
    sustainedZoomRatio: span > 0 ? round(magnifiedMs / span, 3) : null,
    tappedFontSizePxP10: round(percentile(taps.map((t) => t.fontSizePx), 0.1), 1),
  };
}

/**
 * Cognitive signals.
 *
 * `scrollBacktrackRate` counts scroll-direction reversals: going back up to
 * re-read is a far more specific difficulty signal than the existing fixed
 * 800-5000ms pause heuristic, which also fires on a user who simply stopped to
 * read something interesting.
 */
function computeCognitiveSignals(events, activeMs) {
  const scrolls = ofType(events, 'scroll').filter((s) => Number.isFinite(s.dy) && s.dy !== 0);
  let reversals = 0;
  for (let i = 1; i < scrolls.length; i++) {
    if (Math.sign(scrolls[i].dy) !== Math.sign(scrolls[i - 1].dy)) reversals++;
  }

  const navigations = ofType(events, 'navigation');
  const seen = new Set();
  let revisits = 0;
  navigations.forEach((n) => {
    const key = n.screen || n.url || 'unknown';
    if (seen.has(key)) revisits++;
    else seen.add(key);
  });

  const firstInteractions = ofType(events, 'firstInteraction')
    .map((e) => e.sinceLoadMs)
    .filter((v) => Number.isFinite(v));

  return {
    scrollBacktrackRate: ratePerMinute(reversals, activeMs),
    hesitationRate: ratePerMinute(countType(events, 'scrollHesitation'), activeMs),
    timeToFirstInteractionMs: firstInteractions.length
      ? round(firstInteractions.reduce((a, b) => a + b, 0) / firstInteractions.length, 0)
      : null,
    navChurnRate: ratePerMinute(revisits, activeMs),
    voiceFallbackRate: ratePerMinute(countType(events, 'voice'), activeMs),
  };
}

function countInteractions(events) {
  return (events || []).filter((e) => e && INTERACTION_TYPES.includes(e.type)).length;
}

/**
 * One window's worth of events becomes one set of signals.
 *
 * `activeMs` must be foreground-active time, not wall clock, and must only
 * count time on instrumented surfaces — otherwise every rate here is silently
 * diluted by time the user spent somewhere we were not listening.
 */
function summariseWindow({ events, activeMs, windowStart, windowEnd }) {
  const list = Array.isArray(events) ? events : [];
  return {
    motor: computeMotorSignals(list, activeMs),
    visual: computeVisualSignals(list, { activeMs, windowStart, windowEnd }),
    cognitive: computeCognitiveSignals(list, activeMs),
    interactionCount: countInteractions(list),
  };
}

module.exports = {
  mapWireType,
  percentile,
  ratePerMinute,
  computeMotorSignals,
  computeVisualSignals,
  computeCognitiveSignals,
  countInteractions,
  summariseWindow,
  WIRE_TO_SIGNAL,
  INTERACTION_TYPES,
  ZOOM_ACTIVE_SCALE,
};
