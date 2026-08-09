/**
 * Hand-tremor detection from a short accelerometer + gyroscope burst.
 *
 * WHY THIS IS NOT JUST computeSteadinessMetrics(accelerometer):
 *
 * The band-pass detector in tiltLabyrinthCalculations is calibrated in DEGREES
 * of tilt (TREMOR_AMPLITUDE_THRESHOLD is 0.35 degrees RMS). Two mistakes are
 * easy to make when reusing it on raw sensor output, and both silently produce
 * a detector that can never fire:
 *
 *   1. Wrong unit. Accelerometer output is in g (tremor residual ~0.01 g) and
 *      gyroscope output in rad/s. Neither clears a 0.35-DEGREE threshold. So
 *      the accelerometer is converted with accelerationToDegrees, and the
 *      gyroscope's angular RATE is converted to an equivalent angle amplitude
 *      before the same threshold is applied.
 *   2. Wrong projection. Tremor is mostly an orientation wobble: the magnitude
 *      of the acceleration vector stays at ~1 g while its DIRECTION oscillates.
 *      Taking |a| therefore cancels the signal, and rectifies what is left
 *      (a non-negative series has no sign structure), which roughly doubles the
 *      zero-crossing frequency estimate on top. Signed per-axis channels only.
 *
 * A held phone is separated from a phone lying on a vibrating surface by the
 * mean gravity direction, and from walking/vehicle motion by how much slow
 * (sub-band) movement had to be detrended away. Both gates reject the window
 * outright rather than scaling a suspect reading down.
 */

const {
  computeSteadinessMetrics,
  TREMOR_MIN_HZ,
  TREMOR_MAX_HZ,
  TREMOR_AMPLITUDE_THRESHOLD,
} = require('../../components/mini-games/calculations/tiltLabyrinthCalculations');
const { accelerationToDegrees } = require('../../components/mini-games/calculations/tiltControl');

// The rate the reused detector is calibrated and tested at. 14Hz needs more
// than the ~2.1 samples/cycle that a 30Hz burst would give.
const SAMPLE_RATE_HZ = 62.5;
const SENSOR_INTERVAL_MS = 16;

// A phone flat on a table reads gravity almost entirely on one axis; a phone
// being held sits at a noticeable tilt. 15 degrees off flat is the cutoff.
const MIN_HOLD_TILT_RATIO = Math.sin((15 * Math.PI) / 180);
// A still hold feels ~1g. Outside this the burst caught real translation.
const MIN_GRAVITY_G = 0.85;
const MAX_GRAVITY_G = 1.15;
// Gait is 1.5-2.5Hz and sits below the tremor band, so it survives as slow
// motion that the detrend removed. A lot of it means walking, not holding.
const MAX_GROSS_MOTION_DEG = 3;

// Amplitude range mapped onto the 0..1 index. The upper bound is set from real
// captured onboarding data (a tremorAmplitude of 8.458 degrees was recorded),
// so 6 degrees is "as bad as this index needs to distinguish".
const INDEX_MIN_DEG = TREMOR_AMPLITUDE_THRESHOLD;
const INDEX_MAX_DEG = 6;

// Two sensors agree when they see the same frequency AND their band-passed
// residuals actually track each other.
const FREQUENCY_MATCH_HZ = 2;
const MIN_CORRELATION = 0.5;

const CONFIDENCE_CONFIRMED_BASE = 0.6;
const CONFIDENCE_ACCEL_ONLY = 0.45;
const CONFIDENCE_DISAGREEING = 0.25;

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function round(value, places) {
  const factor = Math.pow(10, places);
  return Math.round(value * factor) / factor;
}

function mean(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function rms(values) {
  return values.length ? Math.sqrt(mean(values.map((v) => v * v))) : 0;
}

function inBand(frequencyHz) {
  return frequencyHz >= TREMOR_MIN_HZ && frequencyHz <= TREMOR_MAX_HZ;
}

/**
 * Resample two independently-delivered sensor streams onto one shared time grid.
 *
 * Accelerometer and gyroscope arrive on separate listeners, so their samples
 * interleave unpredictably and pairing them by arrival order would smear the
 * phase relationship that the correlation test depends on. Both measurements
 * carry a `timestamp` (in seconds), so nearest-neighbour resampling onto a
 * fixed grid keeps them genuinely aligned.
 *
 * The gyroscope is optional: a device without one still yields an accelerometer
 * grid, and the caller reports reduced confidence rather than no reading.
 */
function alignBurst(accelSamples, gyroSamples, rateHz = SAMPLE_RATE_HZ) {
  const accel = Array.isArray(accelSamples) ? accelSamples.filter(isUsableSample) : [];
  const gyro = Array.isArray(gyroSamples) ? gyroSamples.filter(isUsableSample) : [];
  if (accel.length < 16 || !rateHz) return null;

  const hasGyro = gyro.length >= 16;
  const start = hasGyro ? Math.max(accel[0].timestamp, gyro[0].timestamp) : accel[0].timestamp;
  const finish = hasGyro
    ? Math.min(accel[accel.length - 1].timestamp, gyro[gyro.length - 1].timestamp)
    : accel[accel.length - 1].timestamp;

  const step = 1 / rateHz;
  const count = Math.floor((finish - start) / step) + 1;
  if (count < 16) return null;

  const accelDeg = { x: [], y: [] };
  const gyroDegPerSec = hasGyro ? { x: [], y: [], z: [] } : null;
  const rawAccel = { x: [], y: [], z: [] };

  for (let i = 0; i < count; i++) {
    const t = start + i * step;

    const a = nearestSample(accel, t);
    rawAccel.x.push(a.x);
    rawAccel.y.push(a.y);
    rawAccel.z.push(a.z);
    accelDeg.x.push(accelerationToDegrees(a.x));
    accelDeg.y.push(accelerationToDegrees(a.y));

    if (hasGyro) {
      const g = nearestSample(gyro, t);
      gyroDegPerSec.x.push((g.x * 180) / Math.PI);
      gyroDegPerSec.y.push((g.y * 180) / Math.PI);
      gyroDegPerSec.z.push((g.z * 180) / Math.PI);
    }
  }

  return {
    rateHz,
    count,
    durationSeconds: count / rateHz,
    accelDeg,
    gyroDegPerSec,
    meanAccel: { x: mean(rawAccel.x), y: mean(rawAccel.y), z: mean(rawAccel.z) },
  };
}

function isUsableSample(sample) {
  return (
    sample &&
    Number.isFinite(sample.x) &&
    Number.isFinite(sample.y) &&
    Number.isFinite(sample.z) &&
    Number.isFinite(sample.timestamp)
  );
}

function nearestSample(samples, t) {
  let best = samples[0];
  let bestGap = Math.abs(best.timestamp - t);
  for (let i = 1; i < samples.length; i++) {
    const gap = Math.abs(samples[i].timestamp - t);
    if (gap < bestGap) {
      best = samples[i];
      bestGap = gap;
    }
  }
  return best;
}

/**
 * Is the device being held, rather than resting on a surface that is vibrating?
 *
 * This is the cheap physical discriminator the whole design leans on: a phone
 * lying flat has its gravity vector almost entirely on one axis, while a phone
 * in a hand is tilted. A washing machine can shake a resting phone hard enough
 * to look like tremor on the accelerometer, but it cannot tilt it.
 */
function isHeldInHand(meanAccel) {
  if (!meanAccel) return { held: false, reason: 'noReading' };
  const { x, y, z } = meanAccel;
  const magnitude = Math.sqrt(x * x + y * y + z * z);
  if (!(magnitude >= MIN_GRAVITY_G && magnitude <= MAX_GRAVITY_G)) {
    return { held: false, reason: 'grossAcceleration', magnitude };
  }
  const tiltRatio = Math.sqrt(x * x + y * y) / magnitude;
  if (tiltRatio < MIN_HOLD_TILT_RATIO) {
    return { held: false, reason: 'restingFlat', tiltRatio };
  }
  return { held: true, tiltRatio, magnitude };
}

/**
 * How much slow movement the detrend had to strip out, in degrees RMS.
 *
 * `samples - residual` is exactly the low-frequency component the band-pass
 * discarded, so its size says whether the burst was captured during walking or
 * a moving vehicle. Cheap, and it needs no extra sensor or dependency.
 */
function grossMotionDeg(samples, residual) {
  if (!Array.isArray(samples) || !Array.isArray(residual) || samples.length !== residual.length) {
    return 0;
  }
  const slow = samples.map((value, i) => value - residual[i]);
  const centre = mean(slow);
  return rms(slow.map((v) => v - centre));
}

/**
 * Peak absolute normalised cross-correlation between two series, searched over
 * lags up to `maxLag` samples.
 *
 * Comparing two zero-crossing frequency estimates is not a correlation test:
 * that statistic is noise-biased upward, so two unrelated noisy signals land
 * within a couple of Hz of each other routinely. Correlating the band-passed
 * residuals directly is what actually establishes "the same oscillation shows
 * up in both sensors".
 */
function peakCorrelation(a, b, maxLag) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length < 16 || b.length < 16) return 0;
  const lag = Math.max(1, Math.min(Math.floor(maxLag) || 1, Math.floor(Math.min(a.length, b.length) / 4)));
  let peak = 0;
  for (let shift = -lag; shift <= lag; shift++) {
    const correlation = Math.abs(correlationAtLag(a, b, shift));
    if (correlation > peak) peak = correlation;
  }
  return peak;
}

function correlationAtLag(a, b, shift) {
  const from = Math.max(0, -shift);
  const to = Math.min(a.length, b.length - shift);
  if (to - from < 8) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = from; i < to; i++) {
    const va = a[i];
    const vb = b[i + shift];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA <= 0 || normB <= 0) return 0;
  return dot / Math.sqrt(normA * normB);
}

/**
 * Score every candidate axis, keep the strongest in-band one, and report the
 * largest amount of slow motion seen on any axis.
 *
 * Tremor does not align itself with the device axes, so scoring a single axis
 * (or a magnitude) would under-report whichever direction the wrist happened to
 * oscillate in. The gross-motion figure is collected here, across all axes and
 * independently of whether anything in-band was found, because a window taken
 * while walking must be rejected as unmeasurable rather than reported as calm.
 */
function scoreChannels(channels, rateHz, toAmplitudeDeg) {
  let best = null;
  let maxGrossMotionDeg = 0;

  Object.keys(channels).forEach((axis) => {
    const samples = channels[axis];
    const metrics = computeSteadinessMetrics(samples, rateHz);
    if (!metrics.residual) return;

    const gross = grossMotionDeg(samples, metrics.residual);
    if (gross > maxGrossMotionDeg) maxGrossMotionDeg = gross;

    if (!inBand(metrics.tremorFrequencyHz)) return;
    const amplitudeDeg = toAmplitudeDeg(metrics);
    if (!Number.isFinite(amplitudeDeg) || amplitudeDeg <= 0) return;
    if (!best || amplitudeDeg > best.amplitudeDeg) {
      best = { axis, amplitudeDeg, frequencyHz: metrics.tremorFrequencyHz, metrics, samples };
    }
  });

  return { best, maxGrossMotionDeg };
}

/**
 * Turn one aligned burst into a 0..1 tremor index.
 *
 * Returns null when the window did not qualify as a measurement at all (not
 * held, or too much gross motion) — a measurement that did not happen is never
 * reported as a negative result. A window that qualified but showed no in-band
 * oscillation returns an index of 0, which is a real finding.
 */
function computeDeviceTremorIndex(burst) {
  if (!burst || !burst.accelDeg) {
    return { rejected: true, rejectReason: 'noBurst' };
  }
  const rateHz = burst.rateHz || SAMPLE_RATE_HZ;

  const hold = isHeldInHand(burst.meanAccel);
  if (!hold.held) {
    return { rejected: true, rejectReason: hold.reason || 'notHeld' };
  }

  const sensors = burst.gyroDegPerSec ? ['accelerometer', 'gyroscope'] : ['accelerometer'];
  const scored = scoreChannels(burst.accelDeg, rateHz, (m) => m.tremorAmplitude);
  const gross = scored.maxGrossMotionDeg;

  // Unconditional: too much slow movement means walking or a vehicle, and the
  // window cannot support any claim about the hand — including a calm one.
  if (gross > MAX_GROSS_MOTION_DEG) {
    return { rejected: true, rejectReason: 'grossMotion', grossMotionDeg: round(gross, 3) };
  }

  const accel = scored.best;
  if (!accel) {
    // Qualified window, nothing oscillating in the band: a genuine "steady".
    return {
      index: 0,
      confidence: burst.gyroDegPerSec ? CONFIDENCE_CONFIRMED_BASE : CONFIDENCE_ACCEL_ONLY,
      frequencyHz: 0,
      amplitudeDeg: 0,
      agreement: null,
      correlation: 0,
      grossMotionDeg: round(gross, 3),
      axes: {},
      sensors,
    };
  }

  // A rate signal oscillating at f with angle amplitude A peaks at 2*pi*f*A,
  // so dividing by 2*pi*f puts the gyroscope back into degrees and makes the
  // shared 0.35-degree threshold meaningful for it too.
  const gyro = burst.gyroDegPerSec
    ? scoreChannels(burst.gyroDegPerSec, rateHz, (m) =>
        m.tremorFrequencyHz > 0 ? m.tremorAmplitude / (2 * Math.PI * m.tremorFrequencyHz) : 0
      ).best
    : null;

  let amplitudeDeg = accel.amplitudeDeg;
  let confidence = CONFIDENCE_ACCEL_ONLY;
  let agreement = null;
  let correlation = 0;

  if (gyro) {
    const frequenciesMatch = Math.abs(gyro.frequencyHz - accel.frequencyHz) <= FREQUENCY_MATCH_HZ;
    const halfPeriodSamples = accel.frequencyHz > 0 ? rateHz / (2 * accel.frequencyHz) : rateHz / 4;
    correlation = peakCorrelation(accel.metrics.residual, gyro.metrics.residual, halfPeriodSamples);
    agreement = frequenciesMatch && correlation >= MIN_CORRELATION;

    if (agreement) {
      amplitudeDeg = (accel.amplitudeDeg + gyro.amplitudeDeg) / 2;
      confidence = Math.min(1, CONFIDENCE_CONFIRMED_BASE + 0.4 * correlation);
    } else {
      // The accelerometer saw something the wrist rotation does not corroborate.
      // Report it, but weakly — do not silently upgrade it to tremor.
      confidence = CONFIDENCE_DISAGREEING;
    }
  }

  const index =
    amplitudeDeg >= INDEX_MIN_DEG
      ? clamp01((amplitudeDeg - INDEX_MIN_DEG) / (INDEX_MAX_DEG - INDEX_MIN_DEG))
      : 0;

  return {
    index: round(index, 3),
    confidence: round(confidence, 3),
    frequencyHz: round(accel.frequencyHz, 1),
    amplitudeDeg: round(amplitudeDeg, 3),
    agreement,
    correlation: round(correlation, 3),
    grossMotionDeg: round(gross, 3),
    axes: { accelerometer: accel.axis, gyroscope: gyro ? gyro.axis : null },
    sensors,
  };
}

module.exports = {
  alignBurst,
  isHeldInHand,
  grossMotionDeg,
  peakCorrelation,
  computeDeviceTremorIndex,
  SAMPLE_RATE_HZ,
  SENSOR_INTERVAL_MS,
  INDEX_MIN_DEG,
  INDEX_MAX_DEG,
  MAX_GROSS_MOTION_DEG,
  MIN_CORRELATION,
  FREQUENCY_MATCH_HZ,
};
