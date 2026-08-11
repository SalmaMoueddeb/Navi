/**
 * NAVI — a cheap second look before paying for a `use_vision` recovery.
 *
 * THE LOG. Three clicks in one real youtube.com session each genuinely
 * worked — a search submit, a result link, a search submit again — and each
 * was reported `effect: "no_effect"` by the in-page executor because the
 * site's own response had not landed by the time verification looked. Each
 * one paid for a full `use_vision` recovery (screenshot + LLM round trip +
 * a step off the 2-step recovery reserve) that the very next step's routine
 * observe proved unnecessary — the URL had already moved. 4 of 8 budgeted
 * steps went to recovery for a task that needed 1 step of real progress.
 *
 * `NaviBrowserAgent.js` is a large stateful class not instantiable under
 * plain node (see mayNavigateEarly.check.js, getPageContext.check.js for the
 * same situation) — source-text assertions, same convention.
 *
 * Run: node services/__manual__/secondLookRecovery.check.js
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

function afterSnapshotBlock() {
  const start = source.indexOf('let afterSnapshot = await this._snapshotWhenReady');
  assert.ok(start > 0, 'afterSnapshot capture not found (or still declared const)');
  const end = source.indexOf('if (postEval.recovery?.needsStrategy) {', start);
  assert.ok(end > start, 'could not bound the block up to the recovery dispatch');
  return source.slice(start, end);
}

check('afterSnapshot and postEval are reassignable (let, not const)', () => {
  assert.ok(source.includes('let afterSnapshot = await this._snapshotWhenReady'));
  assert.ok(source.includes('let postEval = evaluateActionResult('));
});

check('the second look only fires when the executor itself claimed no_effect', () => {
  const block = afterSnapshotBlock();
  assert.ok(
    /if \(postEval\.recovery\?\.needsStrategy && result\?\.effect === 'no_effect'\) \{/.test(
      block
    ),
    block
  );
});

check('it waits, re-snapshots, and re-evaluates against the SAME before/action/result', () => {
  const block = afterSnapshotBlock();
  const idx = block.indexOf("result?.effect === 'no_effect') {");
  assert.ok(idx > 0);
  const inner = block.slice(idx, idx + 600);
  assert.ok(inner.includes('await sleep(SECOND_LOOK_DELAY_MS)'));
  assert.ok(inner.includes("this._snapshotWhenReady('elements', { quiet: true })"));
  assert.ok(inner.includes('evaluateActionResult(action, result, snapshot, secondLook)'));
});

check('a recovered second look replaces BOTH afterSnapshot and postEval', () => {
  // Replacing only one would leave `_updateGoalProgress` or the recovery
  // dispatch reading a stale value — the whole point is that everything
  // downstream sees a single, corrected verdict.
  const block = afterSnapshotBlock();
  assert.ok(block.includes('afterSnapshot = secondLook;'));
  assert.ok(block.includes('postEval = secondEval;'));
});

check('a genuine failure (covered, stale_ref) never triggers the second look', () => {
  // Scoped to `result.effect === 'no_effect'` specifically — a `covered` or
  // `stale_ref` failure has no `effect` field at all (it never got far
  // enough to classify one), so this condition is false for them by
  // construction. This check guards that the condition stays that specific
  // rather than being loosened to "any recovery" later.
  const block = afterSnapshotBlock();
  const conditionLine = block
    .split('\n')
    .find((l) => l.includes('postEval.recovery?.needsStrategy &&'));
  assert.ok(conditionLine, 'condition line not found');
  assert.ok(conditionLine.includes("result?.effect === 'no_effect'"), conditionLine);
});

check('SECOND_LOOK_DELAY_MS is a real constant, not a magic number inline', () => {
  assert.ok(/const SECOND_LOOK_DELAY_MS = \d+;/.test(source));
});

console.log(`\n${checks} checks passed`);
