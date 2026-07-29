const assert = require('assert');
const {
  mapWireType,
  percentile,
  ratePerMinute,
  computeMotorSignals,
  computeVisualSignals,
  computeCognitiveSignals,
  countInteractions,
  summariseWindow,
} = require('../userStateSignals');

const MINUTE = 60000;

// --- wire name mapping ---------------------------------------------------------

// The names the existing injected script and NaviProfilingService actually emit.
assert.strictEqual(mapWireType('tapMiss'), 'tapMiss');
assert.strictEqual(mapWireType('rapidDoubleTap'), 'rapidRetap', 'the wire name differs from the signal name');
assert.strictEqual(mapWireType('scrollHesitation'), 'scrollHesitation');
assert.strictEqual(mapWireType('somethingElse'), null, 'unknown wire types are dropped, not guessed');

// --- helpers -------------------------------------------------------------------

assert.strictEqual(percentile([], 0.5), null, 'an empty sample has no percentile');
assert.strictEqual(percentile([5], 0.9), 5);
assert.strictEqual(percentile([0, 10], 0.5), 5, 'percentiles interpolate');
assert.strictEqual(percentile([1, 2, 3, 4], 0.5), 2.5);

assert.strictEqual(ratePerMinute(6, 2 * MINUTE), 3, 'rates are per minute of active time');
assert.strictEqual(ratePerMinute(5, 0), 0, 'a zero window never divides by zero');

// --- motor ---------------------------------------------------------------------

const motorEvents = [
  { type: 'tap', jitterPx: 1, durationMs: 90, hitOffsetNorm: 0.1, targetSizePx: 60 },
  { type: 'tap', jitterPx: 4, durationMs: 130, hitOffsetNorm: 0.4, targetSizePx: 24 },
  { type: 'tap', jitterPx: 9, durationMs: 300, hitOffsetNorm: 0.8, targetSizePx: 18 },
  { type: 'tapMiss' },
  { type: 'tapMiss' },
  { type: 'rapidRetap' },
];
const motor = computeMotorSignals(motorEvents, 2 * MINUTE);
assert.strictEqual(motor.misTapRate, 1, '2 mis-taps over 2 minutes is 1/min');
assert.strictEqual(motor.rapidRetapRate, 0.5);
assert.strictEqual(motor.tapCount, 3);
assert.ok(motor.tapJitterP90Px > 4, `p90 jitter should sit near the worst tap, got ${motor.tapJitterP90Px}`);
assert.strictEqual(motor.tapDurationP50Ms, 130, 'median duration');
assert.ok(motor.targetSizePxP10 <= 24, 'p10 target size reflects the smallest targets aimed at');

// A read-only window measures nothing rather than reporting perfect steadiness.
const noTaps = computeMotorSignals([], 2 * MINUTE);
assert.strictEqual(noTaps.misTapRate, 0);
assert.strictEqual(noTaps.tapJitterP90Px, null, 'no taps means no jitter measurement, not zero jitter');
assert.strictEqual(noTaps.tapDurationP50Ms, null);
assert.strictEqual(noTaps.targetSizePxP10, null);

// --- visual --------------------------------------------------------------------

const windowStart = 1000;
const windowEnd = windowStart + 2 * MINUTE;

// Zooms to 2x at the one-minute mark and stays there: half the window magnified.
const sustained = computeVisualSignals(
  [{ type: 'zoom', scale: 2, t: windowStart + MINUTE }],
  { activeMs: 2 * MINUTE, windowStart, windowEnd }
);
assert.strictEqual(sustained.zoomRate, 0.5);
assert.strictEqual(sustained.maxScale, 2);
assert.strictEqual(sustained.sustainedZoomRatio, 0.5, 'half the window was spent magnified');
assert.strictEqual(sustained.meanScaleTimeWeighted, 1.5, 'time-weighted mean of 1x then 2x');

// Same number of zoom events, but transient: pinches in and straight back out.
const transient = computeVisualSignals(
  [
    { type: 'zoom', scale: 2, t: windowStart + 1000 },
    { type: 'zoom', scale: 1, t: windowStart + 2000 },
  ],
  { activeMs: 2 * MINUTE, windowStart, windowEnd }
);
assert.ok(
  transient.sustainedZoomRatio < 0.05,
  'a transient pinch is not sustained magnification, which is the actionable distinction'
);
assert.ok(transient.meanScaleTimeWeighted < 1.05);

const noZoom = computeVisualSignals([], { activeMs: MINUTE, windowStart, windowEnd });
assert.strictEqual(noZoom.zoomRate, 0);
assert.strictEqual(noZoom.maxScale, null, 'no zoom events means no max scale to report');
assert.strictEqual(noZoom.meanScaleTimeWeighted, 1, 'an untouched viewport sits at 1x for the whole window');

// --- cognitive -----------------------------------------------------------------

const cognitive = computeCognitiveSignals(
  [
    { type: 'scroll', dy: 100 },
    { type: 'scroll', dy: 120 },
    { type: 'scroll', dy: -80 },
    { type: 'scroll', dy: 90 },
    { type: 'scrollHesitation', pauseMs: 1200 },
    { type: 'navigation', screen: 'browser' },
    { type: 'navigation', screen: 'ocr' },
    { type: 'navigation', screen: 'browser' },
    { type: 'voice' },
    { type: 'firstInteraction', sinceLoadMs: 2000 },
    { type: 'firstInteraction', sinceLoadMs: 4000 },
  ],
  MINUTE
);
assert.strictEqual(cognitive.scrollBacktrackRate, 2, 'two direction reversals in one minute');
assert.strictEqual(cognitive.hesitationRate, 1);
assert.strictEqual(cognitive.navChurnRate, 1, 'returning to browser is one revisit');
assert.strictEqual(cognitive.voiceFallbackRate, 1);
assert.strictEqual(cognitive.timeToFirstInteractionMs, 3000, 'mean time to first interaction');

const quiet = computeCognitiveSignals([], MINUTE);
assert.strictEqual(quiet.scrollBacktrackRate, 0);
assert.strictEqual(quiet.timeToFirstInteractionMs, null, 'never interacted means no latency to report');

// --- whole window --------------------------------------------------------------

const summary = summariseWindow({
  events: motorEvents,
  activeMs: 2 * MINUTE,
  windowStart,
  windowEnd,
});
assert.ok(summary.motor && summary.visual && summary.cognitive, 'all three axes are always present');
assert.strictEqual(summary.interactionCount, 6, 'taps, mis-taps and re-taps all count as interaction');

const readOnly = summariseWindow({ events: [], activeMs: 2 * MINUTE, windowStart, windowEnd });
assert.strictEqual(readOnly.interactionCount, 0, 'a reading-only window is a legitimate zero');

assert.strictEqual(countInteractions([{ type: 'navigation' }, { type: 'voice' }]), 0, 'navigation alone is not interaction');

console.log('userStateSignals.check.js: OK');
