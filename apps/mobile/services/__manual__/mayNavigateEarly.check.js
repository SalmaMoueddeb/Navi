/**
 * NAVI — `_performAction`'s URL-change watcher must actually watch the click
 * that will change the URL.
 *
 * THE BUG. `findApplyFilterButton`'s heuristic click carries
 * why: 'Afficher les résultats filtrés' — a real navigation (Boulanger
 * reloads the results with the new facet in the query string) that took a
 * few hundred ms to land. `mayNavigateEarly`'s keyword regex did not
 * recognise "afficher" as navigation-shaped, so the watcher never started,
 * the click was reported `no_effect`, and `_goalSteps` never counted a
 * brand filter that had, in fact, already succeeded.
 *
 * `_performAction` is a private method on a large stateful class with no
 * other unit coverage in this suite (confirmed: no existing check file
 * touches it) — this extracts the live regex straight out of the source, the
 * same technique `injectedSyntax.check.js` uses elsewhere, so the test runs
 * against the actual pattern rather than a hand-copied twin that could drift.
 *
 * Run: node services/__manual__/mayNavigateEarly.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.join(__dirname, '../NaviBrowserAgent.js'),
  'utf8'
);

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

function extractNavigateRegex() {
  const idx = source.indexOf('const mayNavigateEarly = (() => {');
  assert.ok(idx > 0, 'mayNavigateEarly not found');
  const block = source.slice(idx, idx + 1200);
  const match = block.match(/\/([^/]+)\/i\.test\(\s*why\s*\)/);
  assert.ok(match, 'could not find the why-matching regex literal');
  return new RegExp(match[1], 'i');
}

check('the apply-filter click text is recognised as possibly navigating', () => {
  const re = extractNavigateRegex();
  assert.ok(re.test('Afficher les résultats filtrés'));
});

check('other plausible apply/submit phrasings are recognised too', () => {
  const re = extractNavigateRegex();
  for (const why of ['Valider le filtre', 'Voir les résultats', 'Appliquer les filtres']) {
    assert.ok(re.test(why), why);
  }
});

check('an in-panel selection that does not navigate is correctly left unwatched', () => {
  const re = extractNavigateRegex();
  // Picking a facet checkbox or a sort radio acts WITHIN the current page —
  // no URL change follows, so the watcher must not be primed here either (it
  // would just wait out its own timeout for nothing).
  for (const why of ['Choisir la marque « BEKO »', 'Choisir Prix croissant']) {
    assert.ok(!re.test(why), why);
  }
});

console.log(`\n${checks} checks passed`);
