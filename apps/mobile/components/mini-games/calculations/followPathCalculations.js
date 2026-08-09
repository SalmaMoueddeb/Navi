// Same two cubic-Bezier segments as the mockup's guide path:
// M 20 65 C 100 65, 60 160, 130 155 C 220 150, 190 260, 258 275
const SEGMENT_1 = { p0: { x: 20, y: 65 }, p1: { x: 100, y: 65 }, p2: { x: 60, y: 160 }, p3: { x: 130, y: 155 } };
const SEGMENT_2 = { p0: { x: 130, y: 155 }, p1: { x: 220, y: 150 }, p2: { x: 190, y: 260 }, p3: { x: 258, y: 275 } };

const MAX_TOLERATED_DEVIATION = 40;
const SMOOTHNESS_K = 0.4;

function cubicBezierPoint(seg, t) {
  const mt = 1 - t;
  const x = mt * mt * mt * seg.p0.x + 3 * mt * mt * t * seg.p1.x + 3 * mt * t * t * seg.p2.x + t * t * t * seg.p3.x;
  const y = mt * mt * mt * seg.p0.y + 3 * mt * mt * t * seg.p1.y + 3 * mt * t * t * seg.p2.y + t * t * t * seg.p3.y;
  return { x, y };
}

function sampleGuidePath(sampleCount = 200) {
  const points = [];
  const half = Math.floor(sampleCount / 2);
  for (let i = 0; i <= half; i++) points.push(cubicBezierPoint(SEGMENT_1, i / half));
  for (let i = 1; i <= sampleCount - half; i++) points.push(cubicBezierPoint(SEGMENT_2, i / (sampleCount - half)));
  return points;
}

function nearestDistance(point, samplePoints) {
  let best = Infinity;
  for (const p of samplePoints) {
    const d = Math.hypot(p.x - point.x, p.y - point.y);
    if (d < best) best = d;
  }
  return best;
}

function average(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function subsample(values, count) {
  if (values.length <= count) return values.slice();
  const result = [];
  for (let i = 0; i < count; i++) {
    const idx = Math.floor((i / (count - 1)) * (values.length - 1));
    result.push(values[idx]);
  }
  return result;
}

function detectTremor(deviations) {
  if (deviations.length < 6) return false;
  let directionChanges = 0;
  for (let i = 2; i < deviations.length; i++) {
    const prevDelta = deviations[i - 1] - deviations[i - 2];
    const currDelta = deviations[i] - deviations[i - 1];
    if (prevDelta !== 0 && currDelta !== 0 && Math.sign(prevDelta) !== Math.sign(currDelta)) {
      directionChanges++;
    }
  }
  const changeRatio = directionChanges / deviations.length;
  const mean = average(deviations);
  const variance = average(deviations.map((d) => (d - mean) ** 2));
  const stdDev = Math.sqrt(variance);
  return changeRatio > 0.5 && stdDev < 6 && mean < 15;
}

function computeFollowPathMetrics({ deviations, angleDeltas, correctionsCount }) {
  const avgDeviation = average(deviations);
  const dragPrecision = clamp(1 - avgDeviation / MAX_TOLERATED_DEVIATION, 0, 1);
  const avgAngleDelta = average(angleDeltas);
  const movementSmoothness = clamp(1 - avgAngleDelta * SMOOTHNESS_K, 0, 1);
  const tremorDetected = detectTremor(deviations);
  const deviationSamples = subsample(deviations, 12);
  return { dragPrecision, movementSmoothness, tremorDetected, deviationSamples, correctionsCount };
}

module.exports = { sampleGuidePath, nearestDistance, computeFollowPathMetrics, MAX_TOLERATED_DEVIATION, SMOOTHNESS_K };
