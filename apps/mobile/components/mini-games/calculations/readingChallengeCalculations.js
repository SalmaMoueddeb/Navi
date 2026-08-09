const REFERENCE_WPM = 200;
const HESITATION_CEILING = 6;
const READ_DEVIATION_CEILING = 1.0;

function average(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function computeReadingChallengeMetrics(perRoundSamples) {
  const avgReadTime = average(perRoundSamples.map((r) => r.readTime));
  const avgHesitation = average(perRoundSamples.map((r) => r.hesitation));
  const accuracy = perRoundSamples.filter((r) => r.correct).length / perRoundSamples.length;

  const avgReadTimeDeviation = average(
    perRoundSamples.map((r) => {
      const expected = (r.wordCount / REFERENCE_WPM) * 60;
      return expected > 0 ? Math.abs(r.readTime - expected) / expected : 0;
    })
  );

  const normHesitation = clamp(avgHesitation / HESITATION_CEILING, 0, 1);
  const normReadDeviation = clamp(avgReadTimeDeviation / READ_DEVIATION_CEILING, 0, 1);
  const readingComfortScore = clamp(0.5 * accuracy + 0.3 * (1 - normHesitation) + 0.2 * (1 - normReadDeviation), 0, 1);

  return { readingComfortScore, avgReadTime, avgHesitation, accuracy, roundsCompleted: perRoundSamples.length, perRoundSamples };
}

module.exports = { computeReadingChallengeMetrics, REFERENCE_WPM, HESITATION_CEILING, READ_DEVIATION_CEILING };
