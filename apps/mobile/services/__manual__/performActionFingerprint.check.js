/**
 * NAVI — a ref that resolves is not proof it is the element the plan chose.
 *
 * THE BOULANGER MARQUE MIS-CLICK. `findFilterButton` correctly scored the
 * real « Filtrer » button as ref 13 from the freshly-observed elements array.
 * By the time the device dispatched the click, `data-navi-ref="13"` on the
 * live DOM resolved to a breadcrumb « Accueil » link instead — some other
 * snapshot request (Agent 6's background analysis is the usual one) had
 * called `stamp()` again in between, and `stamp()` wipes and reassigns every
 * ref in the document, positionally, with no regard for what a caller
 * elsewhere already decided ref 13 meant. The click landed on the wrong
 * element, silently, because "the ref resolved" was the only thing anyone
 * checked.
 *
 * `_performAction` now attaches the fingerprint of whatever ref N pointed to
 * in `_lastSnapshot` — the elements array the action was actually planned
 * against — and `naviAgentScripts.js::act()` refuses to proceed if the SAME
 * ref's live fingerprint has since changed (see naviAgentScripts.check.js for
 * that half). This file checks the device-side half: that the attachment
 * happens, and that it does NOT happen from the wrong snapshot generation for
 * a just-revived ref (`_reviveRef`'s retry), which would re-introduce the
 * exact bug this exists to close — just at one remove.
 *
 * Run: node services/__manual__/performActionFingerprint.check.js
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

function performActionBody() {
  const start = source.indexOf('_performAction(action) {');
  assert.ok(start > 0, '_performAction not found');
  // Bounded by the next method at the same two-space indent, rather than a
  // fixed character count — a fixed count silently stops covering the whole
  // method the moment an earlier edit grows it, which is exactly what broke
  // this check once already (the mayNavigateEarly comment pushed the
  // fingerprint code past a hardcoded 4000).
  const next = source.indexOf('\n  async _waitIfPaused()', start);
  assert.ok(next > start, 'expected _waitIfPaused right after _performAction');
  return source.slice(start, next);
}

check('the fingerprint of the ref in _lastSnapshot is attached before dispatch', () => {
  const body = performActionBody();
  assert.ok(body.includes('this._lastSnapshot?.elements'));
  assert.ok(body.includes('expectedFingerprint: planned.fingerprint'));
  assert.ok(body.includes('performActionJs(requestId, dispatched)'));
});

check('an action that already carries expectedFingerprint is not overwritten', () => {
  const body = performActionBody();
  assert.ok(
    /if \(action\?\.ref != null && !action\.expectedFingerprint\)/.test(body),
    '_lastSnapshot lookup must be skipped when the caller already set expectedFingerprint'
  );
});

check('the ref-revival retry passes the world-model-confirmed fingerprint directly', () => {
  // THE REGRESSION THIS GUARDS AGAINST. `_reviveRef` fetches its OWN fresh
  // snapshot and does not update `_lastSnapshot` — if the retry below relied
  // on the generic `_lastSnapshot` lookup, it would compare the just-revived
  // (correct) ref against whatever UNRELATED element happened to hold that
  // ref number in the STALE `_lastSnapshot`, and could wrongly refuse a
  // revival that was actually fine.
  const idx = source.indexOf('const revived = await this._reviveRef(action);');
  assert.ok(idx > 0);
  const block = source.slice(idx, idx + 600);
  assert.ok(
    /_performAction\(\{[\s\S]*?ref:\s*revived\.ref,[\s\S]*?expectedFingerprint:\s*revived\.fingerprint,?[\s\S]*?\}\)/.test(
      block
    ),
    'the revival retry must set expectedFingerprint: revived.fingerprint explicitly'
  );
});

check('a ref-less action is never blocked on a fingerprint it cannot have', () => {
  const body = performActionBody();
  assert.ok(
    /if \(action\?\.ref != null/.test(body),
    'the fingerprint lookup must be gated on the action actually having a ref'
  );
});

console.log(`\n${checks} checks passed`);
