const assert = require('assert');
const { computeReadingChallengeMetrics } = require('../readingChallengeCalculations');

const comfortable = computeReadingChallengeMetrics([
  { readTime: 3, hesitation: 1, correct: true, wordCount: 10 },
  { readTime: 6, hesitation: 1.5, correct: true, wordCount: 20 },
  { readTime: 9, hesitation: 1, correct: true, wordCount: 30 },
]);
assert.strictEqual(comfortable.accuracy, 1);
assert.strictEqual(comfortable.roundsCompleted, 3);
assert.ok(comfortable.readingComfortScore > 0.8, 'fast accurate reading should score high comfort');

const strained = computeReadingChallengeMetrics([
  { readTime: 20, hesitation: 8, correct: false, wordCount: 10 },
  { readTime: 25, hesitation: 9, correct: false, wordCount: 20 },
]);
assert.strictEqual(strained.accuracy, 0);
assert.ok(strained.readingComfortScore < comfortable.readingComfortScore);
assert.ok(strained.readingComfortScore >= 0 && strained.readingComfortScore <= 1);

console.log('readingChallengeCalculations.check.js: OK');
