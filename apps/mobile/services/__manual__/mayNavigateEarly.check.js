/**
 * NAVI — `_performAction`'s URL-change watcher must actually watch the click
 * that will change the URL.
 *
 * THE BUG. `findApplyFilterButton`'s heuristic click carries
 * why: 'Afficher les résultats filtrés' — a real navigation (Boulanger
 * reloads the results with the new facet in the query string) that took a
 * few hundred ms to land. `mayNavigateEarly` used to gate on a keyword regex
 * over `action.why`, and "afficher" was not on the list — so the watcher
 * never started, the click was reported `no_effect`, and `_goalSteps` never
 * counted a brand filter that had, in fact, already succeeded. Widening the
 * list once (previous turn) only fixed THAT phrasing; the next button with
 * different wording, in any language, would miss it the same way.
 *
 * THE FIX TESTED HERE. `mayNavigateEarly` no longer reads `action.why` at
 * all — every `click`/`submit`/`navigate` action is watched, unconditionally.
 * The watcher is a no-op cost when nothing navigates (the interval simply
 * never fires before the normal result arrives), so there is no keyword list
 * left to fall behind a new site's vocabulary.
 *
 * `_performAction` is a private method on a large stateful class with no
 * other unit coverage in this suite (confirmed: no existing check file
 * touches it) — source-text assertions, same convention as
 * naviAgentScripts.check.js uses for the same reason.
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

function mayNavigateEarlyStatement() {
  const start = source.indexOf('const mayNavigateEarly =');
  assert.ok(start > 0, 'mayNavigateEarly not found');
  const end = source.indexOf(';', start);
  assert.ok(end > start, 'unterminated mayNavigateEarly statement');
  return source.slice(start, end + 1);
}

check('mayNavigateEarly no longer reads action.why — no keyword list to fall behind', () => {
  const statement = mayNavigateEarlyStatement();
  assert.ok(
    !/action\.why/.test(statement),
    'a why-text gate reintroduces exactly the bug this file exists to keep fixed'
  );
});

check('every click, submit and navigate action is covered unconditionally', () => {
  const statement = mayNavigateEarlyStatement();
  for (const type of ["'navigate'", "'submit'", "'click'"]) {
    assert.ok(statement.includes(type), `${type} missing from mayNavigateEarly`);
  }
  // No `if` branches left inside the statement — a single boolean expression,
  // not a per-type special case that could omit the next action type.
  assert.ok(!/\bif\s*\(/.test(statement), 'must be one unconditional expression, not branches');
});

check('the action itself is still null-checked', () => {
  const statement = mayNavigateEarlyStatement();
  assert.ok(/!!action|action\s*&&|action\s*\?/.test(statement));
});

console.log(`\n${checks} checks passed`);
