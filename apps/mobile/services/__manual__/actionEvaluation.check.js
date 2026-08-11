/**
 * NAVI — judging an action before and after, and one rule that must never bend.
 *
 * THE RULE: **refs are never compared across snapshots.** `stamp()` strips every
 * `data-navi-ref` and renumbers from 1 on each pass, so ref 7 before and ref 7
 * after are almost certainly different elements. Comparing them yields a
 * confident, meaningless answer — the worst kind, because nothing downstream can
 * tell it apart from a real one.
 *
 * The other half is `impact`. `ok` only means the call ran: a click absorbed by
 * a cookie overlay reports `ok` and changes nothing, and the loop reads that as
 * progress. These assertions are what make "it worked" and "it did something"
 * two different answers.
 *
 * Run: node services/__manual__/actionEvaluation.check.js
 */

const assert = require('assert');
const {
  evaluateActionQuality,
  evaluateActionResult,
  detectChanges,
  extractResultCount,
} = require('../calculations/actionEvaluation');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const snap = (over = {}) => ({
  url: 'https://mytek.tn',
  title: 'Mytek',
  scrollY: 0,
  elements: [{ ref: '7', tag: 'input', label: 'Rechercher', inViewport: true }],
  ...over,
});

// --- the rule about refs ---------------------------------------------------

check('identical refs across snapshots are NOT read as the same element', () => {
  // Both snapshots have a ref 7, and they are different elements. Nothing in
  // the result may claim otherwise.
  const before = snap({ elements: [{ ref: '7', label: 'Rechercher' }] });
  const after = snap({ elements: [{ ref: '7', label: 'Filtrer' }] });

  const changes = detectChanges(before, after);
  assert.deepStrictEqual(Object.keys(changes).sort(), [
    'elementDelta', 'errors', 'filledDelta', 'resultCountChanged', 'scrolled', 'title', 'url',
  ]);
  assert.strictEqual(changes.elementDelta, 0, 'counts are comparable; identities are not');
});

check('only re-stamp-proof facts are compared', () => {
  const changes = detectChanges(
    snap({ url: 'https://a.tn', scrollY: 0, title: 'A' }),
    snap({ url: 'https://b.tn', scrollY: 400, title: 'B' })
  );
  assert.strictEqual(changes.url, true);
  assert.strictEqual(changes.title, true);
  assert.strictEqual(changes.scrolled, 400);
});

check('a missing snapshot yields a neutral diff rather than throwing', () => {
  for (const [a, b] of [[null, snap()], [snap(), null], [null, null]]) {
    const changes = detectChanges(a, b);
    assert.strictEqual(changes.url, false);
    assert.strictEqual(changes.scrolled, 0);
  }
});

// --- impact ----------------------------------------------------------------

check('a navigation is major', () => {
  const evaluated = evaluateActionResult(
    { type: 'click', ref: '8' },
    { ok: true },
    snap(),
    snap({ url: 'https://mytek.tn/results' })
  );
  assert.strictEqual(evaluated.impact, 'major');
  assert.strictEqual(evaluated.recovery, null);
});

check('a page that rearranged itself is significant', () => {
  const after = snap({ elements: Array.from({ length: 20 }, (_, i) => ({ ref: String(i) })) });
  assert.strictEqual(
    evaluateActionResult({ type: 'click' }, { ok: true }, snap(), after).impact,
    'significant'
  );
});

check('a filled field is minor progress, not nothing', () => {
  const before = snap({ elements: [{ ref: '7', filled: false }] });
  const after = snap({ elements: [{ ref: '7', filled: true }] });
  assert.strictEqual(
    evaluateActionResult({ type: 'type' }, { ok: true }, before, after).impact,
    'minor'
  );
});

check('ok with nothing changed is the case that needs a strategy', () => {
  // A click absorbed by an overlay. THE failure this file exists to catch.
  const evaluated = evaluateActionResult({ type: 'click' }, { ok: true }, snap(), snap());
  assert.strictEqual(evaluated.impact, 'none');
  assert.strictEqual(evaluated.recovery.needsStrategy, true);
  assert.strictEqual(evaluated.recovery.reason, 'silent_action');
});

check('the executor saying changed:false overrides a hopeful diff for type', () => {
  // The page renders a spinner, so the element count moved — but the typed text
  // was reverted by the framework and the executor knows it.
  const after = snap({ elements: Array.from({ length: 30 }, (_, i) => ({ ref: String(i) })) });
  const evaluated = evaluateActionResult(
    { type: 'type', ref: '7', text: 'pc gamer' },
    { ok: true, changed: false },
    snap(),
    after
  );
  assert.strictEqual(evaluated.impact, 'none');
});

check('a click with changed:false but a heavy DOM refill counts as progress', () => {
  const after = snap({ elements: Array.from({ length: 40 }, (_, i) => ({ ref: String(i) })) });
  const evaluated = evaluateActionResult(
    { type: 'click', ref: '5', why: 'Lancer la recherche' },
    { ok: true, changed: false },
    snap(),
    after
  );
  assert.strictEqual(evaluated.impact, 'significant');
  assert.strictEqual(evaluated.recovery, null);
});

check('a failed action always needs a strategy', () => {
  const evaluated = evaluateActionResult({ type: 'click' }, { ok: false, error: 'covered' }, snap(), snap());
  assert.strictEqual(evaluated.impact, 'none');
  assert.strictEqual(evaluated.recovery.reason, 'covered');
});

// --- quality ---------------------------------------------------------------

check('a clean action on a visible element scores high', () => {
  const evaluated = evaluateActionQuality(
    { type: 'click', ref: '7', confidence: 0.95 },
    { snapshot: snap(), history: [] }
  );
  assert.strictEqual(evaluated.quality, 'high');
  assert.strictEqual(evaluated.shouldAsk, false);
});

check('a ref that is not on the page scores zero', () => {
  const evaluated = evaluateActionQuality(
    { type: 'click', ref: '999' },
    { snapshot: snap(), history: [] }
  );
  assert.strictEqual(evaluated.score, 0);
  assert.ok(evaluated.warnings.includes('ref_not_in_snapshot'));
});

check('repetition compounds, so a loop scores itself down fast', () => {
  const action = { type: 'type', ref: '7', text: 'pc gamer' };
  const once = evaluateActionQuality(action, { snapshot: snap(), history: [action] });
  const twice = evaluateActionQuality(action, {
    snapshot: snap(),
    history: [action, action],
  });
  assert.ok(twice.score < once.score, 'the second repeat must score lower than the first');
  assert.ok(once.warnings.includes('repeated_action'));
});

check('the planner’s confidence can only lower the score, never raise it', () => {
  // A model claiming 1.0 does not get to overrule an off-screen, disabled target.
  const target = { ref: '7', inViewport: false, disabled: true };
  const evaluated = evaluateActionQuality(
    { type: 'click', ref: '7', confidence: 1.0 },
    { snapshot: snap({ elements: [target] }), history: [] }
  );
  assert.ok(evaluated.score < 0.5, `expected a low score, got ${evaluated.score}`);
});

check('a loading page lowers the score without condemning the action', () => {
  const evaluated = evaluateActionQuality(
    { type: 'click', ref: '7', confidence: 1 },
    { snapshot: snap({ semantic: { isLoading: true } }), history: [] }
  );
  assert.ok(evaluated.score < 1 && evaluated.score > 0.5);
  assert.ok(evaluated.warnings.includes('page_loading'));
});

check('page errors are surfaced as a warning, not a penalty', () => {
  const evaluated = evaluateActionQuality(
    { type: 'click', ref: '7', confidence: 1 },
    { snapshot: snap({ semantic: { errors: ['Champ obligatoire'] } }), history: [] }
  );
  assert.ok(evaluated.warnings.includes('page_shows_errors'));
  assert.strictEqual(evaluated.score, 1, 'the page being unhappy is not the action being wrong');
});

check('an absent confidence is treated as no opinion, not as zero', () => {
  // The planner defaults it to 0.7 server-side; a client-side action without one
  // must not be scored as if the model despaired.
  const evaluated = evaluateActionQuality({ type: 'click', ref: '7' }, { snapshot: snap() });
  assert.strictEqual(evaluated.score, 1);
});

check('garbage input never throws', () => {
  for (const bad of [null, undefined, {}, { ref: '7' }]) {
    const evaluated = evaluateActionQuality(bad, { snapshot: snap() });
    assert.ok(evaluated && typeof evaluated.score === 'number', JSON.stringify(bad));
  }
});

// --- "the page changed" is not "we got closer" ------------------------------
//
// THE LINE IN THE fnac LOG THAT MADE TWO WRONG CLICKS LOOK LIKE A SUCCESS:
//
//     effect: "no_effect",  changed: false,  impact: "major"
//
// The executor had already classified the click as having done nothing. The
// snapshot diff then saw a different URL and overruled it, because `changes.url`
// was tested first and won outright. Both wrong clicks — "Trouver mon magasin"
// instead of the search box, and a product card instead of the sort control —
// were billed as goal progress. Four of six budget steps went on a detour, the
// sub-goals were marked done, and Navi announced « j'ai terminé ce que vous avez
// demandé » from the store locator.
//
// A navigation the action did not cause is still a navigation. It is just not
// this action's achievement, and it must not be scored as one.

const clicked = { type: 'click', ref: '8' };

check('THE REGRESSION: no_effect with a URL change is not major progress', () => {
  const before = snap({ url: 'https://www.fnac.com/' });
  const after = snap({ url: 'https://www.fnac.com/localiser-magasin-fnac/w-4' });

  const evaluated = evaluateActionResult(
    clicked,
    { ok: true, changed: false, effect: 'no_effect' },
    before,
    after
  );

  assert.notStrictEqual(evaluated.impact, 'major', 'a silent click cannot be major');
});

check('and it still asks for a recovery strategy', () => {
  // The agent has to know the click missed, or it plans its next step as though
  // the last one worked.
  const evaluated = evaluateActionResult(
    clicked,
    { ok: true, changed: false, effect: 'no_effect' },
    snap({ url: 'https://www.fnac.com/' }),
    snap({ url: 'https://www.fnac.com/localiser-magasin-fnac/w-4' })
  );
  assert.ok(evaluated.recovery?.needsStrategy, JSON.stringify(evaluated));
});

check('a real navigation is still major', () => {
  // The case this must not break: the executor saw the click work.
  const evaluated = evaluateActionResult(
    clicked,
    { ok: true, changed: true, effect: 'navigation' },
    snap({ url: 'https://www.fnac.com/' }),
    snap({ url: 'https://www.fnac.com/SearchResult/ResultList.aspx?Search=PC+gamer' })
  );
  assert.strictEqual(evaluated.impact, 'major');
  assert.strictEqual(evaluated.recovery, null);
});

check('a URL change with no executor verdict at all is still major', () => {
  // Older snapshots carry no `effect`. Absence of an opinion is not a verdict
  // of "nothing happened", and treating it as one would flatten every action
  // taken before the ActionOutcome contract existed.
  const evaluated = evaluateActionResult(
    clicked,
    { ok: true, changed: true },
    snap({ url: 'https://a.test/' }),
    snap({ url: 'https://a.test/results' })
  );
  assert.strictEqual(evaluated.impact, 'major');
});

check('no_effect with nothing moving at all stays none', () => {
  // The pre-existing path, unchanged.
  const evaluated = evaluateActionResult(
    clicked,
    { ok: true, changed: false, effect: 'no_effect' },
    snap(),
    snap()
  );
  assert.strictEqual(evaluated.impact, 'none');
  assert.strictEqual(evaluated.recovery.reason, 'silent_action');
});

// --- a facet click that only moves the result counter ----------------------
//
// THE BOULANGER LOG. Navi finds BEKO (5) and clicks it. The click really
// works — the "Afficher les N résultats" button goes from 796 to 5 — but
// nothing `detectChanges` knew how to compare moved: same URL, same element
// count, no field got filled. `no_effect` won by default, exactly the shape
// of bug `THE REGRESSION` above already covers for a URL change; this is the
// same failure for a facet click that filters in place instead of navigating.

function resultsSnap(count, over = {}) {
  return snap({
    elements: [
      { ref: '1', tag: 'input', label: 'Rechercher' },
      { ref: '77', tag: 'bl-button', label: `Afficher les ${count} résultats` },
    ],
    ...over,
  });
}

check('extractResultCount reads the counter out of an element label', () => {
  assert.strictEqual(extractResultCount(resultsSnap(796)), 796);
  assert.strictEqual(extractResultCount(resultsSnap(5)), 5);
});

check('extractResultCount handles English and a thousands separator', () => {
  assert.strictEqual(extractResultCount(snap({ elements: [{ label: '1 234 results' }] })), 1234);
  assert.strictEqual(extractResultCount(snap({ elements: [{ label: '12 produits' }] })), 12);
});

check('extractResultCount is null when no element carries a count', () => {
  assert.strictEqual(extractResultCount(snap()), null);
});

check('detectChanges flags a moved result counter', () => {
  const changes = detectChanges(resultsSnap(796), resultsSnap(5));
  assert.strictEqual(changes.resultCountChanged, true);
  assert.strictEqual(changes.url, false);
  assert.strictEqual(changes.elementDelta, 0);
});

check('detectChanges does not flag an unchanged counter', () => {
  const changes = detectChanges(resultsSnap(796), resultsSnap(796));
  assert.strictEqual(changes.resultCountChanged, false);
});

check('two pages with no counter at all are not a "change"', () => {
  // Two unknowns are not a diff — a page with no listing must not look like
  // one whose count silently vanished.
  const changes = detectChanges(snap(), snap());
  assert.strictEqual(changes.resultCountChanged, false);
});

check('THE BOULANGER REGRESSION: no_effect with a moved counter is not none', () => {
  const evaluated = evaluateActionResult(
    { type: 'click', ref: '58', why: 'Choisir la marque « BEKO »' },
    { ok: true, changed: false, effect: 'no_effect' },
    resultsSnap(796),
    resultsSnap(5)
  );
  assert.notStrictEqual(evaluated.impact, 'none', 'a filter click that changed the results is not nothing');
  assert.strictEqual(evaluated.impact, 'significant');
});

check('THE APPLY-BUTTON CASE: no_effect with a moved counter still asks for a recovery pass', () => {
  // Matches the URL-change case above: `significant`, not `none` — but the
  // executor's own "no_effect" verdict still routes through a recovery pass
  // rather than being trusted outright. The NEXT plan sees the real page.
  const evaluated = evaluateActionResult(
    { type: 'click', ref: '93', why: 'Afficher les résultats filtrés' },
    { ok: true, changed: false, effect: 'no_effect' },
    resultsSnap(796),
    resultsSnap(5)
  );
  assert.strictEqual(evaluated.impact, 'significant');
  assert.ok(evaluated.recovery?.needsStrategy);
});

check('a genuinely unchanged counter with no_effect still stays none', () => {
  // The pre-existing path, unchanged: a counter that never moved is exactly
  // what "no_effect" and "nothing happened" both already agree on.
  const evaluated = evaluateActionResult(
    { type: 'click', ref: '58' },
    { ok: true, changed: false, effect: 'no_effect' },
    resultsSnap(796),
    resultsSnap(796)
  );
  assert.strictEqual(evaluated.impact, 'none');
});

console.log(`\n${checks} checks passed`);
