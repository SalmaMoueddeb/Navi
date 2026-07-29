const assert = require('assert');
const { computeTiltLabyrinthMetrics, computeSteadinessMetrics } = require('../tiltLabyrinthCalculations');

// 10 frames, all on-path, stable velocity -> perfect score, no drift, no fatigue.
const steadyFrames = Array.from({ length: 10 }, (_, i) => ({ t: i * 0.5, ballX: 100, target: 100, velocity: 0, offPath: false }));
const steady = computeTiltLabyrinthMetrics(steadyFrames, 5);
assert.strictEqual(steady.onPathRatio, 1);
assert.strictEqual(steady.correctionFrequency, 0);
assert.strictEqual(steady.velocityVariance, 0);
assert.strictEqual(steady.performanceDriftOverTime, 0);
assert.strictEqual(steady.fatigueFlag, false);

// Off-path for the whole second half -> negative drift -> fatigue flag.
const driftingFrames = [
  ...Array.from({ length: 5 }, (_, i) => ({ t: i * 0.5, ballX: 100, target: 100, velocity: 0, offPath: false })),
  ...Array.from({ length: 5 }, (_, i) => ({ t: (i + 5) * 0.5, ballX: 200, target: 100, velocity: -1, offPath: true })),
];
const drifting = computeTiltLabyrinthMetrics(driftingFrames, 5);
assert.strictEqual(drifting.performanceDriftOverTime, -1);
assert.strictEqual(drifting.fatigueFlag, true);

// A single off-path episode that corrects immediately: reaction latency should be ~0, one correction.
const correctingFrames = [
  { t: 0, ballX: 100, target: 100, velocity: 0, offPath: false },
  { t: 0.1, ballX: 140, target: 100, velocity: -2, offPath: true }, // needs negative velocity to correct
  { t: 0.2, ballX: 100, target: 100, velocity: 0, offPath: false },
];
const correcting = computeTiltLabyrinthMetrics(correctingFrames, 0.2);
assert.ok(correcting.correctionFrequency > 0);
assert.ok(correcting.reactionLatency >= 0);

// --- steadiness / hand tremble ------------------------------------------------
const RATE = 62.5;
function signal(seconds, fn) {
  const n = Math.round(seconds * RATE);
  return Array.from({ length: n }, (_, i) => fn(i / RATE));
}

// Perfectly still hand -> nothing to report.
const still = computeSteadinessMetrics(signal(3, () => 12), RATE);
assert.strictEqual(still.tremorDetected, false);
assert.strictEqual(still.tremorAmplitude, 0);

// 8 Hz, 1 degree oscillation on top of a held angle -> detected, frequency recovered.
const shaky = computeSteadinessMetrics(signal(3, (t) => 12 + Math.sin(2 * Math.PI * 8 * t)), RATE);
assert.strictEqual(shaky.tremorDetected, true, '8Hz 1deg oscillation must be detected');
assert.ok(Math.abs(shaky.tremorFrequencyHz - 8) < 1.5, `frequency should be ~8Hz, got ${shaky.tremorFrequencyHz}`);
assert.ok(shaky.tremorAmplitude > 0.35, 'amplitude should clear the threshold');

// Slow posture drift is NOT tremble - detrending must remove it.
const leaning = computeSteadinessMetrics(signal(3, (t) => 12 + 6 * t), RATE);
assert.strictEqual(leaning.tremorDetected, false, 'a slow lean must not count as tremble');

// A deliberate slow wave (0.5 Hz, large) is movement, not tremble.
const swaying = computeSteadinessMetrics(signal(3, (t) => 12 + 10 * Math.sin(2 * Math.PI * 0.5 * t)), RATE);
assert.strictEqual(swaying.tremorDetected, false, 'slow deliberate sway must not count as tremble');

// Tiny sensor noise is below the amplitude threshold.
const noisy = computeSteadinessMetrics(signal(3, (t) => 12 + 0.05 * Math.sin(2 * Math.PI * 9 * t)), RATE);
assert.strictEqual(noisy.tremorDetected, false, 'sub-threshold noise must not trip detection');

// Too few samples -> safe zeros, never a fabricated reading.
const tooShort = computeSteadinessMetrics([1, 2, 3], RATE);
assert.deepStrictEqual(tooShort, { tremorDetected: false, tremorAmplitude: 0, tremorFrequencyHz: 0 });

console.log('tiltLabyrinthCalculations.check.js: OK');
