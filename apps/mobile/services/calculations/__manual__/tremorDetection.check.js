const assert = require('assert');
const {
  alignBurst,
  isHeldInHand,
  peakCorrelation,
  computeDeviceTremorIndex,
  SAMPLE_RATE_HZ,
} = require('../tremorDetection');
const { computeSteadinessMetrics } = require('../../../components/mini-games/calculations/tiltLabyrinthCalculations');

const RATE = SAMPLE_RATE_HZ;
const DURATION_S = 3;
const DEG = Math.PI / 180;

// Deterministic pseudo-noise so a failure is always reproducible.
function makeNoise(seed) {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648 - 0.5;
  };
}

/**
 * Synthesise an aligned accelerometer + gyroscope burst.
 *
 * The device is modelled as tilted by (baseXDeg, baseYDeg) with the Y tilt
 * oscillating. z is chosen so the vector is exactly 1g, which is what a hand
 * holding a phone still actually produces.
 */
function buildBurst(options) {
  const {
    tremorDeg = 0,
    tremorHz = 8,
    slowDeg = 0,
    slowHz = 2,
    baseXDeg = 25,
    baseYDeg = 20,
    withGyro = true,
    gyroHz = null,
    gyroDeg = null,
    noiseDeg = 0.02,
    seed = 7,
  } = options || {};

  const noise = makeNoise(seed);
  const accel = [];
  const gyro = [];
  const count = Math.round(DURATION_S * RATE);

  for (let i = 0; i < count; i++) {
    const t = i / RATE;
    const wobbleDeg = tremorDeg * Math.sin(2 * Math.PI * tremorHz * t);
    const swayDeg = slowDeg * Math.sin(2 * Math.PI * slowHz * t);

    const xDeg = baseXDeg + noiseDeg * noise();
    const yDeg = baseYDeg + wobbleDeg + swayDeg + noiseDeg * noise();
    const x = Math.sin(xDeg * DEG);
    const y = Math.sin(yDeg * DEG);
    const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
    accel.push({ x, y, z, timestamp: t });

    if (withGyro) {
      // Angular rate is the derivative of the tilt angle. A real wrist tremor
      // produces exactly this, which is why the two sensors correlate.
      const rateHz = gyroHz === null ? tremorHz : gyroHz;
      const amplitude = gyroDeg === null ? tremorDeg : gyroDeg;
      const tremorRateDeg = amplitude * 2 * Math.PI * rateHz * Math.cos(2 * Math.PI * rateHz * t);
      const swayRateDeg = slowDeg * 2 * Math.PI * slowHz * Math.cos(2 * Math.PI * slowHz * t);
      gyro.push({
        x: (tremorRateDeg + swayRateDeg) * DEG,
        y: noiseDeg * noise() * DEG,
        z: noiseDeg * noise() * DEG,
        timestamp: t,
      });
    }
  }

  return alignBurst(accel, withGyro ? gyro : [], RATE);
}

// --- alignment -----------------------------------------------------------------

const aligned = buildBurst({ tremorDeg: 3 });
assert.ok(aligned, 'a 3s burst must align');
assert.ok(aligned.count >= 16, 'aligned grid must be long enough to score');
assert.ok(aligned.gyroDegPerSec, 'gyroscope channels must survive alignment');
assert.strictEqual(alignBurst([], [], RATE), null, 'no samples means no burst');
assert.strictEqual(
  computeDeviceTremorIndex(null).rejected,
  true,
  'no burst means rejected reading'
);

const accelOnlyBurst = buildBurst({ tremorDeg: 3, withGyro: false });
assert.strictEqual(accelOnlyBurst.gyroDegPerSec, null, 'a missing gyroscope leaves null channels');

// --- the in-hand gate ----------------------------------------------------------

assert.strictEqual(isHeldInHand({ x: 0.01, y: 0.02, z: 0.999 }).reason, 'restingFlat');
assert.strictEqual(isHeldInHand({ x: 1.4, y: 0.9, z: 0.8 }).reason, 'grossAcceleration');
assert.strictEqual(isHeldInHand({ x: 0.42, y: 0.34, z: 0.84 }).held, true);
assert.strictEqual(isHeldInHand(null).held, false);

// A phone lying flat on a buzzing surface must produce no reading at all, even
// though the accelerometer is oscillating hard in the tremor band.
const onTable = buildBurst({ tremorDeg: 3, baseXDeg: 0.5, baseYDeg: 1 });
assert.strictEqual(
  computeDeviceTremorIndex(onTable).rejected,
  true,
  'a flat vibrating phone is not a hand'
);

// --- the gait gate -------------------------------------------------------------

// Walking while scrolling: the phone IS held, so the gravity gate passes. Only
// the amount of slow motion gives it away.
const walking = computeDeviceTremorIndex(buildBurst({ tremorDeg: 1, slowDeg: 10, slowHz: 2 }));
assert.strictEqual(
  walking.rejected,
  true,
  'a window taken while walking is unmeasurable, not calm'
);
assert.strictEqual(walking.rejectReason, 'grossMotion');

// --- correlation ---------------------------------------------------------------

const wave = Array.from({ length: 128 }, (_, i) => Math.sin((2 * Math.PI * 8 * i) / RATE));
const quarterLate = Array.from({ length: 128 }, (_, i) => Math.cos((2 * Math.PI * 8 * i) / RATE));
const unrelated = Array.from({ length: 128 }, (_, i) => Math.sin((2 * Math.PI * 3 * i) / RATE));
assert.ok(peakCorrelation(wave, wave, 4) > 0.99, 'a series correlates with itself');
assert.ok(
  peakCorrelation(wave, quarterLate, 4) > 0.9,
  'a quarter-period phase offset is found by the lag search, which is exactly the accel/gyro relationship'
);
assert.ok(peakCorrelation(wave, unrelated, 4) < 0.7, 'different frequencies do not correlate strongly');

// --- confirmed tremor ----------------------------------------------------------

const confirmed = computeDeviceTremorIndex(buildBurst({ tremorDeg: 3, tremorHz: 8 }));
assert.ok(confirmed && !confirmed.rejected, 'a held hand with 8Hz oscillation must produce a reading');
assert.ok(confirmed.index > 0.2, `index should be well above zero, got ${confirmed.index}`);
assert.ok(Math.abs(confirmed.frequencyHz - 8) < 2, `frequency should be ~8Hz, got ${confirmed.frequencyHz}`);
assert.strictEqual(confirmed.agreement, true, 'accelerometer and gyroscope must agree here');
assert.ok(confirmed.confidence > 0.6, `confirmed tremor should be confident, got ${confirmed.confidence}`);
assert.strictEqual(confirmed.axes.accelerometer, 'y', 'the oscillating axis must be the one scored');
assert.deepStrictEqual(confirmed.sensors, ['accelerometer', 'gyroscope']);
assert.ok(confirmed.grossMotionDeg < 3, 'a still hold has little slow motion');

// --- accelerometer only --------------------------------------------------------

const accelOnly = computeDeviceTremorIndex(buildBurst({ tremorDeg: 3, withGyro: false }));
assert.ok(accelOnly && !accelOnly.rejected, 'a device without a gyroscope still reports');
assert.ok(accelOnly.index > 0.2, 'the index survives without the gyroscope');
assert.strictEqual(accelOnly.agreement, null, 'there is nothing to agree with');
assert.ok(accelOnly.confidence < confirmed.confidence, 'but it is less confident than a confirmed reading');
assert.deepStrictEqual(accelOnly.sensors, ['accelerometer']);

// --- disagreeing sensors -------------------------------------------------------

// The accelerometer oscillates at 8Hz while the gyroscope sees 13Hz: whatever
// this is, it is not a wrist rotating at 8Hz.
const disagreeing = computeDeviceTremorIndex(buildBurst({ tremorDeg: 3, tremorHz: 8, gyroHz: 13, gyroDeg: 3 }));
assert.ok(disagreeing && !disagreeing.rejected, 'the reading is still reported');
assert.strictEqual(disagreeing.agreement, false, 'but not as agreement');
assert.ok(disagreeing.confidence < 0.3, `confidence must drop, got ${disagreeing.confidence}`);

// --- a genuinely steady hand ---------------------------------------------------

const steady = computeDeviceTremorIndex(buildBurst({ tremorDeg: 0 }));
assert.ok(steady && !steady.rejected, 'a qualified window always reports, even when calm');
assert.strictEqual(steady.index, 0, 'no oscillation means an index of exactly zero');

// --- regression: the bug this module exists to fix -----------------------------

// The first design ran the accelerometer's VECTOR MAGNITUDE through the
// degree-calibrated detector. A pure orientation wobble keeps |a| at ~1g, so the
// signal is cancelled, and 1g-scale numbers can never clear a 0.35-DEGREE
// threshold anyway. This asserts that approach stays dead, so nobody restores it.
const jitter = makeNoise(11);
const magnitudeSeries = [];
const gSeries = [];
for (let i = 0; i < Math.round(DURATION_S * RATE); i++) {
  const t = i / RATE;
  const yDeg = 20 + 3 * Math.sin(2 * Math.PI * 8 * t);
  const x = Math.sin(25 * DEG);
  const y = Math.sin(yDeg * DEG);
  const z = Math.sqrt(Math.max(0, 1 - x * x - y * y)) + 0.01 * jitter();
  magnitudeSeries.push(Math.sqrt(x * x + y * y + z * z));
  gSeries.push(y);
}
const viaMagnitude = computeSteadinessMetrics(magnitudeSeries, RATE);
assert.strictEqual(viaMagnitude.tremorDetected, false, 'magnitude input must not fire — it never could');
assert.ok(viaMagnitude.tremorAmplitude < 0.35, 'magnitude residual is orders of magnitude below the degree threshold');

const viaRawG = computeSteadinessMetrics(gSeries, RATE);
assert.strictEqual(viaRawG.tremorDetected, false, 'raw g on a single axis must not fire either');
assert.ok(viaRawG.tremorAmplitude < 0.35, 'g-scale numbers cannot clear a degree-scale threshold');

// ...whereas the same physical motion, converted to degrees, is detected.
assert.ok(confirmed.index > 0, 'the same tremor IS found once the signal is in degrees');

console.log('tremorDetection.check.js: OK');
