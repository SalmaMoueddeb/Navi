const FATIGUE_DRIFT_THRESHOLD = -0.15;

// Involuntary hand oscillation sits in a fast band; deliberate steering and
// posture drift are much slower, so a band check separates the two.
const TREMOR_MIN_HZ = 3;
const TREMOR_MAX_HZ = 14;
const TREMOR_AMPLITUDE_THRESHOLD = 0.35; // degrees RMS
const DETREND_WINDOW_SECONDS = 0.25;

function average(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

/**
 * Measures involuntary hand oscillation from tilt readings taken while the user
 * is deliberately holding the device still.
 *
 * A centred moving average is subtracted first, so slow posture drift is removed
 * and only the fast residual oscillation is scored. Amplitude comes from the RMS
 * of that residual; frequency from its zero-crossing rate.
 *
 * Also returns the detrended `residual` series it scored, so callers can run
 * further tests on the same band-passed signal (correlating two sensors against
 * each other, or measuring how much slow motion was removed) without
 * recomputing the detrend. The too-short guard below deliberately omits it: a
 * measurement that never happened has no residual to report.
 *
 * @param {number[]} samples tilt angle readings in degrees
 * @param {number} sampleRateHz rate the samples were captured at
 */
function computeSteadinessMetrics(samples, sampleRateHz) {
  if (!Array.isArray(samples) || samples.length < 16 || !sampleRateHz) {
    return { tremorDetected: false, tremorAmplitude: 0, tremorFrequencyHz: 0 };
  }

  const window = Math.max(3, Math.round(sampleRateHz * DETREND_WINDOW_SECONDS));
  const half = Math.floor(window / 2);
  const residual = samples.map((value, i) => {
    const from = Math.max(0, i - half);
    const to = Math.min(samples.length, i + half + 1);
    let sum = 0;
    for (let j = from; j < to; j++) sum += samples[j];
    return value - sum / (to - from);
  });

  const tremorAmplitude = Math.sqrt(average(residual.map((v) => v * v)));

  let crossings = 0;
  for (let i = 1; i < residual.length; i++) {
    const a = residual[i - 1];
    const b = residual[i];
    if ((a < 0 && b >= 0) || (a > 0 && b <= 0)) crossings++;
  }
  const durationSeconds = residual.length / sampleRateHz;
  const tremorFrequencyHz = durationSeconds > 0 ? crossings / 2 / durationSeconds : 0;

  const tremorDetected =
    tremorAmplitude >= TREMOR_AMPLITUDE_THRESHOLD &&
    tremorFrequencyHz >= TREMOR_MIN_HZ &&
    tremorFrequencyHz <= TREMOR_MAX_HZ;

  return {
    tremorDetected,
    tremorAmplitude: Math.round(tremorAmplitude * 1000) / 1000,
    tremorFrequencyHz: Math.round(tremorFrequencyHz * 10) / 10,
    residual,
  };
}

function computeTiltLabyrinthMetrics(frames, durationSeconds) {
  const total = frames.length;
  if (total === 0) {
    return { onPathRatio: 0, correctionFrequency: 0, reactionLatency: 0, velocityVariance: 0, performanceDriftOverTime: 0, fatigueFlag: false };
  }

  const onPathFrames = frames.filter((f) => !f.offPath).length;
  const onPathRatio = onPathFrames / total;

  let corrections = 0;
  for (let i = 1; i < total; i++) {
    if (frames[i - 1].offPath && !frames[i].offPath) corrections++;
  }
  const correctionFrequency = durationSeconds > 0 ? corrections / durationSeconds : 0;

  const latencies = [];
  let i = 0;
  while (i < total) {
    if (frames[i].offPath) {
      const onset = frames[i];
      const neededSign = Math.sign(onset.target - onset.ballX);
      let j = i;
      while (j < total && frames[j].offPath) {
        if (neededSign !== 0 && Math.sign(frames[j].velocity) === neededSign) {
          latencies.push(frames[j].t - onset.t);
          break;
        }
        j++;
      }
      i = j + 1;
    } else {
      i++;
    }
  }
  const reactionLatency = average(latencies);

  const velocities = frames.map((f) => f.velocity);
  const meanVelocity = average(velocities);
  const velocityVariance = average(velocities.map((v) => (v - meanVelocity) ** 2));

  const mid = Math.floor(total / 2);
  const ratioOf = (arr) => (arr.length ? arr.filter((f) => !f.offPath).length / arr.length : 0);
  const performanceDriftOverTime = ratioOf(frames.slice(mid)) - ratioOf(frames.slice(0, mid));
  const fatigueFlag = performanceDriftOverTime < FATIGUE_DRIFT_THRESHOLD;

  return { onPathRatio, correctionFrequency, reactionLatency, velocityVariance, performanceDriftOverTime, fatigueFlag };
}

module.exports = {
  computeTiltLabyrinthMetrics,
  computeSteadinessMetrics,
  FATIGUE_DRIFT_THRESHOLD,
  TREMOR_MIN_HZ,
  TREMOR_MAX_HZ,
  TREMOR_AMPLITUDE_THRESHOLD,
};
