const FIND_TIME_REFERENCE = 2;
const DECOY_PENALTY = 0.05;

function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    const denom = (yj - yi) || 1e-9;
    const intersect = ((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / denom + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy || 1e-9;
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx, cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function nearestEdgeDistance(x, y, poly) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    best = Math.min(best, distToSegment(x, y, a.x, a.y, b.x, b.y));
  }
  return best;
}

function average(values) {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function computePatternDetectiveMetrics(perRoundSamples, totalRounds) {
  const found = perRoundSamples.filter((r) => r.found);
  const avgTimeToFind = found.length ? average(found.map((r) => r.findTime)) : null;
  const foundRatio = totalRounds > 0 ? found.length / totalRounds : 0;
  const missesCount = perRoundSamples.reduce((s, r) => s + r.misses, 0);
  const decoyHitCount = perRoundSamples.reduce((s, r) => s + (r.decoyHits || 0), 0);
  const speedScore = avgTimeToFind ? clamp(1 / avgTimeToFind / (1 / FIND_TIME_REFERENCE), 0, 1) : 0;
  const detailProcessingAffinity = clamp(0.6 * speedScore + 0.4 * foundRatio - decoyHitCount * DECOY_PENALTY, 0, 1);

  const cleanedSamples = perRoundSamples.map(({ shape, findTime, misses, found: f, decoyHits }) => ({
    shape,
    findTime,
    misses,
    found: f,
    ...(decoyHits > 0 ? { decoyHit: true } : {}),
  }));

  return {
    detailProcessingAffinity,
    avgTimeToFind,
    foundRatio,
    missesCount,
    decoyHitCount,
    roundsCompleted: perRoundSamples.length,
    perRoundSamples: cleanedSamples,
  };
}

module.exports = { pointInPolygon, distToSegment, nearestEdgeDistance, computePatternDetectiveMetrics, FIND_TIME_REFERENCE, DECOY_PENALTY };
