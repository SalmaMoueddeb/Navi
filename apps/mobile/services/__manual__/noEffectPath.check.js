/**
 * NAVI — integration check for the "click → ok but NO EFFECT" bug path.
 *
 * THE BUG: A click dispatches synthetic events, the page ignores them (overlay,
 * SPA handler bound differently, shadow-DOM listener), and the in-page executor
 * reports `ok: true` with `changed: undefined` — because `changed` is only set
 * to `true` when the URL changed or the element disconnected. A click that did
 * nothing functionally still reports `ok: true`.
 *
 * WHAT THIS CHECK VERIFIES: the verification layer (evaluateActionResult) must
 * catch this case by comparing before/after snapshots and returning
 * `impact: 'none'` with `recovery.needsStrategy: true`.
 *
 * The critical invariant: `NO_EFFECT` must NOT become `SUCCESS`. The planner
 * must see this as a failure and try something else.
 *
 * Run: node services/__manual__/noEffectPath.check.js
 */

const assert = require('assert');
const { evaluateActionResult, detectChanges } = require('../calculations/actionEvaluation');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const snap = (over = {}) => ({
  url: 'https://example.com',
  title: 'Example',
  scrollY: 0,
  elements: [{ ref: '1', tag: 'button', label: 'Submit', inViewport: true }],
  ...over,
});

// --- The NO_EFFECT bug path ------------------------------------------------

check('click with ok:true, changed:undefined, same page → impact:none + recovery', () => {
  // This IS the bug scenario: executor dispatched click, nothing happened.
  // changed is undefined (not explicitly false) because the URL didn't change
  // and the element is still connected.
  const evaluated = evaluateActionResult(
    { type: 'click', ref: '1' },
    { ok: true }, // changed is undefined — the gap
    snap(),
    snap() // after = same page
  );
  assert.strictEqual(evaluated.impact, 'none');
  assert.strictEqual(evaluated.recovery.needsStrategy, true);
  assert.strictEqual(evaluated.recovery.reason, 'silent_action');
});

check('ActionOutcome effect=no_effect cannot become SUCCESS', () => {
  // Explicit contract: executor classified no_effect; verifier must not
  // promote it to a successful impact.
  const evaluated = evaluateActionResult(
    { type: 'click', ref: '1' },
    { ok: true, effect: 'no_effect', changed: false },
    snap(),
    snap()
  );
  assert.strictEqual(evaluated.impact, 'none');
  assert.ok(evaluated.recovery?.needsStrategy);
  assert.notStrictEqual(evaluated.impact, 'major');
  assert.notStrictEqual(evaluated.impact, 'significant');
});

check('type with ok:true, changed:false, same page → impact:none + recovery', () => {
  // Framework reverted the value. The executor knows (changed: false).
  const evaluated = evaluateActionResult(
    { type: 'type', ref: '1', text: 'test' },
    { ok: true, changed: false },
    snap(),
    snap()
  );
  assert.strictEqual(evaluated.impact, 'none');
  assert.strictEqual(evaluated.recovery.needsStrategy, true);
});

check('click with ok:true, changed:false, page DID change → NOT no_effect', () => {
  // SPA: click dispatched, framework re-rendered, URL changed but element still
  // connected. The executor says changed:false, but the page clearly moved.
  // This must NOT be treated as no_effect.
  const after = snap({
    url: 'https://example.com/results',
    elements: Array.from({ length: 30 }, (_, i) => ({ ref: String(i) })),
  });
  const evaluated = evaluateActionResult(
    { type: 'click', ref: '1' },
    { ok: true, changed: false },
    snap(),
    after
  );
  assert.strictEqual(evaluated.impact, 'major');
  assert.strictEqual(evaluated.recovery, null);
});

check('click that navigated (URL changed) is always major, even with changed:undefined', () => {
  const after = snap({ url: 'https://example.com/other' });
  const evaluated = evaluateActionResult(
    { type: 'click', ref: '1' },
    { ok: true },
    snap(),
    after
  );
  assert.strictEqual(evaluated.impact, 'major');
  assert.strictEqual(evaluated.recovery, null);
});

check('click that filled a field is minor, not no_effect', () => {
  const before = snap({ elements: [{ ref: '1', filled: false }] });
  const after = snap({ elements: [{ ref: '1', filled: true }] });
  const evaluated = evaluateActionResult(
    { type: 'click', ref: '1' },
    { ok: true },
    before,
    after
  );
  assert.strictEqual(evaluated.impact, 'minor');
  assert.strictEqual(evaluated.recovery, null);
});

check('scroll with ok:true, small scroll delta → minor, not no_effect', () => {
  const before = snap({ scrollY: 0 });
  const after = snap({ scrollY: 500 });
  const evaluated = evaluateActionResult(
    { type: 'scroll', direction: 'down' },
    { ok: true, changed: true },
    before,
    after
  );
  assert.strictEqual(evaluated.impact, 'minor');
});

check('a failed action (ok:false) always needs recovery, regardless of page state', () => {
  const evaluated = evaluateActionResult(
    { type: 'click', ref: '1' },
    { ok: false, error: 'covered' },
    snap(),
    snap()
  );
  assert.strictEqual(evaluated.impact, 'none');
  assert.strictEqual(evaluated.recovery.needsStrategy, true);
  assert.strictEqual(evaluated.recovery.reason, 'covered');
});

check('detectChanges returns only re-stamp-proof fields', () => {
  const before = snap({ url: 'https://a.com', title: 'A', scrollY: 0 });
  const after = snap({ url: 'https://b.com', title: 'B', scrollY: 200 });
  const changes = detectChanges(before, after);
  assert.strictEqual(changes.url, true);
  assert.strictEqual(changes.title, true);
  assert.strictEqual(changes.scrolled, 200);
  // elementDelta compares COUNTS, not identities
  assert.strictEqual(changes.elementDelta, 0);
});

console.log(`\n${checks} checks passed`);
