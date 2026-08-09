/**
 * NAVI — did the adaptation keep the article, and what may be rolled back?
 *
 * WHAT THE PAGE ALREADY REPORTED. `applied`, `hidden`, `cssom`, `styleTag` —
 * four counters saying the script RAN. None of them can say the thing the user
 * came for is still on screen, which is the only failure that matters: a page a
 * bit cluttered is usable, a blank one is indistinguishable from a crash.
 *
 * THE TWO WAYS A NAIVE SCORE GETS THIS WRONG, and why the measurement is the
 * reading roots rather than the viewport:
 *
 *   1. hiding a consent wall legitimately removes a huge slice of the viewport
 *      — that is the feature working, and a viewport score would call it a
 *      failure and undo it;
 *   2. a sticky header released from the flow changes the total with no content
 *      moving at all.
 *
 * Run: node services/__manual__/adaptationScore.check.js
 */

const assert = require('assert');
const {
  MIN_KEPT_RATIO,
  scoreAdaptation,
  undoableSelectors,
  visibleArea,
  hidesAfterAutoUndo,
  countsTowardReadingArea,
  readingFlowArea,
} = require('../calculations/adaptationScore');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const rect = (w, h) => ({ width: w, height: h });

// --- the failure that matters -------------------------------------------------

check('THE BLANK PAGE: the article gone is caught', () => {
  const out = scoreAdaptation([rect(360, 2000)], [rect(360, 0)]);
  assert.strictEqual(out.lostContent, true);
  assert.strictEqual(out.ratio, 0);
});

check('an adaptation that keeps the article is left alone', () => {
  // Larger text and spacing make the column TALLER, not shorter.
  const out = scoreAdaptation([rect(360, 2000)], [rect(340, 2600)]);
  assert.strictEqual(out.lostContent, false);
});

check('the threshold is a real drop, not a rounding difference', () => {
  // Reflowing at a bigger font legitimately moves the area by a few percent.
  const small = scoreAdaptation([rect(100, 100)], [rect(100, 92)]);
  assert.strictEqual(small.lostContent, false, '8% is reflow, not loss');

  const half = scoreAdaptation([rect(100, 100)], [rect(100, 45)]);
  assert.strictEqual(half.lostContent, true, 'more than half the article is gone');

  assert.ok(MIN_KEPT_RATIO > 0.5 && MIN_KEPT_RATIO < 0.8, 'threshold stays sane');
});

// --- the false positives the reading-root scope avoids -------------------------

check('THE CONSENT WALL: removing it is not content loss', () => {
  // The banner is not inside the reading roots, so hiding it does not move this
  // number at all. Scoring the viewport instead would read the feature working
  // as the feature failing, and undo it.
  const before = [rect(360, 1800)];
  const after = [rect(360, 1800)];
  assert.strictEqual(scoreAdaptation(before, after).lostContent, false);
});

check('an element hidden by the page reports a zero-size rect, not a gap', () => {
  // getClientRects() gives 0×0 for display:none, which is exactly the signal.
  assert.strictEqual(visibleArea([rect(360, 0), rect(0, 500)]), 0);
  assert.strictEqual(visibleArea([rect(10, 10), rect(0, 0), rect(5, 4)]), 120);
});

check('NO ROOT, NO VERDICT: a page with nothing to lose is never undone', () => {
  // Pure navigation, an app shell, a redirect. Calling that "content lost"
  // would roll back good adaptations on every such page.
  const out = scoreAdaptation([], []);
  assert.strictEqual(out.ratio, null);
  assert.strictEqual(out.lostContent, false);
});

check('a root that was already invisible does not become a verdict', () => {
  const out = scoreAdaptation([rect(0, 0)], [rect(0, 0)]);
  assert.strictEqual(out.lostContent, false);
});

// --- what may be rolled back --------------------------------------------------

check('THE DETERMINISTIC PASS IS NEVER UNDONE', () => {
  // knownClutter is the maintained Didomi / Tarteaucitron / Axeptio list, and
  // it is the whole reason Adapter works with no network and no quota. Rolling
  // it back to protect the page would undo the feature to protect it.
  const undoable = undoableSelectors(
    ['#didomi-host', '.sidebar-promo'],
    ['#didomi-host', '#tarteaucitronRoot']
  );
  assert.deepStrictEqual(undoable, ['.sidebar-promo']);
});

check('a selector both passes asked for stays hidden', () => {
  // The deterministic pass is the reason it is hidden; the model merely agreed.
  assert.deepStrictEqual(
    undoableSelectors(['#onetrust-consent-sdk'], ['#onetrust-consent-sdk']),
    []
  );
});

check('with no deterministic list, every model hide is undoable', () => {
  assert.deepStrictEqual(
    undoableSelectors(['aside', 'footer'], []),
    ['aside', 'footer']
  );
});

check('blank and malformed selectors are dropped rather than undone', () => {
  assert.deepStrictEqual(undoableSelectors(['  ', null, 'nav', 42], []), ['nav', '42']);
});

check('auto-undone selectors are excluded from permanent hides', () => {
  const out = hidesAfterAutoUndo(['.bad', '.good', '.bad2'], ['.bad', '.bad2']);
  assert.deepStrictEqual(out, ['.good']);
});

check('no auto-undo keeps all hides', () => {
  assert.deepStrictEqual(hidesAfterAutoUndo(['a', 'b'], []), ['a', 'b']);
});

// --- garbage ------------------------------------------------------------------

check('garbage never throws and never claims content was lost', () => {
  for (const bad of [null, undefined, 'nope', 42, {}]) {
    const out = scoreAdaptation(bad, bad);
    assert.strictEqual(out.lostContent, false, JSON.stringify(bad));
    assert.strictEqual(typeof out.before, 'number');
  }
  assert.deepStrictEqual(undoableSelectors(null, null), []);
  assert.strictEqual(visibleArea('nope'), 0);
});

check('a rect with NaN dimensions counts as nothing, not as NaN area', () => {
  // One NaN would poison the sum and make every comparison false, silently
  // disabling the whole safety net.
  const out = scoreAdaptation([rect(100, 100)], [rect(NaN, 50), rect(100, 90)]);
  assert.ok(Number.isFinite(out.after));
  assert.strictEqual(out.lostContent, false);
});

const {
  countOverlapPairs,
  suggestReaderFromSignals,
  OVERLAP_SUGGEST_THRESHOLD,
} = require('../calculations/adaptationScore');

check('overlapping text pairs are counted for Reader suggestion', () => {
  const pairs = countOverlapPairs([
    { x: 0, y: 0, width: 100, height: 40 },
    { x: 10, y: 10, width: 100, height: 40 },
    { x: 200, y: 200, width: 50, height: 20 },
  ]);
  assert.strictEqual(pairs, 1);
});

check('suggestReader fires on overlap or lost content, never alone on mild reflow', () => {
  assert.strictEqual(
    suggestReaderFromSignals({ overlapPairs: OVERLAP_SUGGEST_THRESHOLD, keptRatio: 1 }).suggestReader,
    true
  );
  assert.strictEqual(
    suggestReaderFromSignals({ overlapPairs: 0, keptRatio: 0.5 }).suggestReader,
    true
  );
  assert.strictEqual(
    suggestReaderFromSignals({ overlapPairs: 1, keptRatio: 0.95 }).suggestReader,
    false
  );
});


// --- what the PAGE must hand this function ----------------------------------
//
// THE HOLE THAT LET A BLANK PAGE THROUGH. The injected script used to pass the
// reading ROOTS' own rects. A <main> whose paragraphs are all display:none keeps
// its rectangle — its padding, a margin, one surviving sibling are enough — so a
// page that had gone white scored keptRatio ~1, `lostContent` was false, nothing
// was rolled back, and the reader was left looking at nothing. On exactly the
// case this whole mechanism exists to catch.
//
// The rects must be the TEXT BLOCKS inside the roots. These checks pin that
// contract from the outside, because the function cannot tell what it was given.

check('THE BLANK PAGE THAT SCORED PERFECT: container rects hide the loss', () => {
  // One container, unchanged, with every paragraph inside it hidden.
  const containerBefore = [rect(360, 2000)];
  const containerAfter = [rect(360, 2000)];
  assert.strictEqual(
    scoreAdaptation(containerBefore, containerAfter).lostContent,
    false,
    'measuring the box cannot see the text go — this is the old behaviour'
  );

  // The same page, measured the way the script does now.
  const textBefore = [rect(340, 400), rect(340, 380), rect(340, 420)];
  const textAfter = [rect(340, 0), rect(340, 0), rect(340, 0)];
  assert.strictEqual(
    scoreAdaptation(textBefore, textAfter).lostContent,
    true,
    'measuring the paragraphs catches it'
  );
});

check('losing most of the article is caught, not only all of it', () => {
  // A hide that takes the body but leaves the title would have read as fine.
  const before = [rect(340, 60), rect(340, 900), rect(340, 800)];
  const after = [rect(340, 60), rect(340, 0), rect(340, 0)];
  assert.strictEqual(scoreAdaptation(before, after).lostContent, true);
});

check('text growing under a bigger font is not a loss', () => {
  // The adaptation makes blocks TALLER. A ratio above 1 must never trip.
  const before = [rect(340, 400), rect(340, 380)];
  const after = [rect(320, 520), rect(320, 500)];
  const out = scoreAdaptation(before, after);
  assert.ok(out.ratio > 1);
  assert.strictEqual(out.lostContent, false);
});

check('one paragraph hidden out of ten is a choice, not a failure', () => {
  // Removing a promo line inside the column is the feature working.
  const before = Array.from({ length: 10 }, () => rect(340, 200));
  const after = before.map((r, i) => (i === 3 ? rect(340, 0) : r));
  assert.strictEqual(scoreAdaptation(before, after).lostContent, false);
});

check('fixed text inside a reading root does not inflate keptRatio baseline', () => {
  const flow = [
    { width: 340, height: 400, position: 'static' },
    { width: 340, height: 380, position: 'static' },
  ];
  const withStickyPromo = [
    ...flow,
    { width: 360, height: 800, position: 'fixed' },
  ];
  assert.strictEqual(readingFlowArea(withStickyPromo), readingFlowArea(flow));
  assert.ok(countsTowardReadingArea('fixed') === false);
  assert.ok(countsTowardReadingArea('sticky') === false);
  assert.ok(countsTowardReadingArea('static') === true);

  const before = readingFlowArea(withStickyPromo);
  const after = readingFlowArea(flow);
  const ratio = after / before;
  assert.ok(ratio >= MIN_KEPT_RATIO, 'hiding fixed overlay must not look like content loss');
});

console.log(`\n${checks} checks passed.`);
