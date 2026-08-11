/**
 * NAVI — an imperative follow-up ("clique sur le premier lien") must not be
 * authorised as a typeable value the way a real answer would be.
 *
 * THE BUG. `continueWithUserInput` used to call
 * `this._authorizeUserValue(trimmed)` unconditionally — the same call used
 * to let a genuine answer ("des baskets Nike") become something the planner
 * may type. An imperative instruction has no value in it to authorise, and
 * once authorised, the whole sentence became eligible to be typed anywhere
 * `checkAction`'s provenance guard allows an authorised value — which is how
 * "clique sur le premier lien" ended up as a literal query string.
 *
 * `NaviBrowserAgent.js` is a large stateful class not instantiable under
 * plain node (see mayNavigateEarly.check.js, getPageContext.check.js for the
 * same situation) — source-text assertions, same convention.
 *
 * Run: node services/__manual__/continueWithUserInputImperative.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../NaviBrowserAgent.js'), 'utf8');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('detectImperativeCommand is imported', () => {
  assert.ok(source.includes("from '@/services/calculations/imperativeCommand'"));
  assert.ok(source.includes('detectImperativeCommand'));
});

function continueWithUserInputBody() {
  const start = source.indexOf('continueWithUserInput(text) {');
  assert.ok(start > 0, 'continueWithUserInput not found');
  const end = source.indexOf('\n  /** Re-enter the loop', start);
  assert.ok(end > start, 'could not bound continueWithUserInput');
  return source.slice(start, end);
}

check('authorizeUserValue for the whole sentence is gated on detectImperativeCommand', () => {
  const body = continueWithUserInputBody();
  const idx = body.indexOf('if (!detectImperativeCommand(trimmed)) {');
  assert.ok(idx > 0, 'the gating condition was not found');
  const guarded = body.slice(idx, idx + 150);
  assert.ok(guarded.includes('this._authorizeUserValue(trimmed);'));
});

check('_pendingUserInput is still set regardless — only authorisation is withheld', () => {
  const body = continueWithUserInputBody();
  const pendingIdx = body.indexOf('this._pendingUserInput = trimmed;');
  const gateIdx = body.indexOf('if (!detectImperativeCommand(trimmed)) {');
  assert.ok(pendingIdx > 0 && gateIdx > 0);
  assert.ok(
    pendingIdx < gateIdx,
    'pendingUserInput must be set unconditionally, before the imperative gate'
  );
});

check('a detected brand is still authorised separately, even inside an imperative sentence', () => {
  // "clique sur le produit Beko" -> detectBrandFilterIntent already extracts
  // "Beko" earlier in the function and authorises it on its own — this gate
  // must not touch that call.
  const body = continueWithUserInputBody();
  assert.ok(body.includes('this._authorizeUserValue(brand);'));
});

console.log(`\n${checks} checks passed`);
