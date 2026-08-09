const assert = require('assert');
const { buildDigest, clampLines, MAX_LINES } = require('../calculations/resultDigest');

function check(name, fn) {
  try {
    fn();
    console.log(`ok ${name}`);
  } catch (error) {
    console.error(`FAIL ${name}`, error.message);
    process.exitCode = 1;
  }
}

check('clampLines respects max', () => {
  const out = clampLines('a\nb\nc\nd\ne\nf\ng\nh', 7);
  assert.strictEqual(out.split('\n').length, 7);
});

check('buildDigest prefers page summary', () => {
  const digest = buildDigest({
    pageSummary: 'Line1\nLine2',
    resultItems: [{ title: 'Other' }],
  });
  assert.ok(digest.includes('Line1'));
});

check('buildDigest uses result items', () => {
  const digest = buildDigest({
    resultItems: [{ title: 'Rome wars', snippet: 'history' }],
  });
  assert.ok(digest.includes('Rome wars'));
});

console.log('resultDigest.check done');
