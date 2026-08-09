/**
 * NAVI — overlapPairs mid-adapt must not trigger clear+reinject.
 *
 * Run: node services/__manual__/adaptReinjectGuard.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const browserSrc = fs.readFileSync(
  path.join(__dirname, '../../components/BrowserScreen.js'),
  'utf8'
);

check('isAdaptingRef gates overlapPairs during adapt pipeline', () => {
  assert.ok(browserSrc.includes('isAdaptingRef'), 'ref exists');
  assert.ok(browserSrc.includes('pendingOverlapPairsRef'), 'pending ref exists');
  assert.ok(
    /if \(isAdaptingRef\.current\)[\s\S]*pendingOverlapPairsRef\.current = payload\.overlapPairs/.test(
      browserSrc
    ),
    'defer overlap while adapting'
  );
});

check('pending overlap applied once in handleAdaptPage finally', () => {
  assert.ok(
    /pendingOverlapPairsRef\.current[\s\S]*setAdaptOverlapPairs\(pendingOverlap\)/.test(
      browserSrc
    ),
    'flush pending overlap after pipeline'
  );
  assert.ok(
    browserSrc.includes('isAdaptingRef.current = false'),
    'clear adapting ref in finally'
  );
});

check('presentation logs effectiveFontScale from resolveReadingSettings', () => {
  assert.ok(browserSrc.includes('effectiveFontScale'), 'log field');
  assert.ok(
    browserSrc.includes('resolveReadingSettings(adaptTokens, presentation)'),
    'resolved scale'
  );
});

check('readingPresentation uses readingFloorFromProfile', () => {
  assert.ok(browserSrc.includes('readingFloorFromProfile'), 'floor import');
  assert.ok(
    /Math\.max\(\s*floor,\s*base\.fontScale/.test(browserSrc),
    'presentation scale respects floor'
  );
});

console.log(`\n${checks} checks passed.`);
