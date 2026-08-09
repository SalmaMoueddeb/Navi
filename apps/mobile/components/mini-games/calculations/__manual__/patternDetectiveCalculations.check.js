const assert = require('assert');
const {
  pointInPolygon,
  distToSegment,
  nearestEdgeDistance,
  computePatternDetectiveMetrics,
} = require('../patternDetectiveCalculations');

const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
assert.strictEqual(pointInPolygon(5, 5, square), true);
assert.strictEqual(pointInPolygon(50, 50, square), false);
assert.ok(distToSegment(5, 0, 0, 0, 10, 0) < 0.01);
assert.ok(nearestEdgeDistance(5, 1, square) < 1.01);

const metrics = computePatternDetectiveMetrics(
  [
    { shape: 'triangle', findTime: 3, misses: 0, found: true, decoyHits: 0 },
    { shape: 'parallelogram', findTime: 5, misses: 2, found: true, decoyHits: 2 },
    { shape: 'star', findTime: 6, misses: 1, found: true, decoyHits: 0 },
    { shape: 'pentagon', findTime: 14, misses: 0, found: false, decoyHits: 0 },
  ],
  4
);
assert.strictEqual(metrics.roundsCompleted, 4);
assert.strictEqual(metrics.foundRatio, 0.75);
assert.strictEqual(metrics.missesCount, 3);
assert.strictEqual(metrics.decoyHitCount, 2);
assert.ok(Math.abs(metrics.avgTimeToFind - (3 + 5 + 6) / 3) < 0.001);
assert.strictEqual(metrics.perRoundSamples[1].decoyHit, true);
assert.strictEqual('decoyHit' in metrics.perRoundSamples[0], false, 'rounds with no decoy hit must omit the key');
assert.ok(metrics.detailProcessingAffinity >= 0 && metrics.detailProcessingAffinity <= 1);

console.log('patternDetectiveCalculations.check.js: OK');
