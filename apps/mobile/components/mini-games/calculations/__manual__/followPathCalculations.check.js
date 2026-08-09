const assert = require('assert');
const { sampleGuidePath, nearestDistance, computeFollowPathMetrics } = require('../followPathCalculations');

const samples = sampleGuidePath(200);
assert.strictEqual(samples.length, 201);
// Endpoints must match the mockup's guide path start/finish.
assert.ok(Math.abs(samples[0].x - 20) < 0.01 && Math.abs(samples[0].y - 65) < 0.01);
assert.ok(Math.abs(samples[samples.length - 1].x - 258) < 0.01 && Math.abs(samples[samples.length - 1].y - 275) < 0.01);

const d = nearestDistance({ x: 20, y: 65 }, samples);
assert.ok(d < 0.01, 'distance from a point on the path should be ~0');

const precise = computeFollowPathMetrics({
  deviations: [2, 3, 2, 3, 2, 3, 2, 3, 2, 3, 2, 3],
  angleDeltas: [0.01, 0.02, 0.01, 0.02],
  correctionsCount: 1,
});
assert.ok(precise.dragPrecision > 0.9, 'low deviation should give high dragPrecision');
assert.ok(precise.movementSmoothness > 0.9, 'low angle jitter should give high smoothness');
assert.strictEqual(precise.deviationSamples.length, 12);
assert.strictEqual(precise.correctionsCount, 1);

const jittery = computeFollowPathMetrics({
  deviations: [1, 8, 1, 9, 1, 8, 1, 9, 1, 8],
  angleDeltas: [3, 3, 3, 3],
  correctionsCount: 8,
});
assert.strictEqual(jittery.tremorDetected, true, 'alternating small deviations should flag tremor');

console.log('followPathCalculations.check.js: OK');
