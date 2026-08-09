/**
 * NAVI — « Adapter » was dead after the first agent task.
 *
 * WHAT WAS REPORTED. "there is some Adapter button but it cannot be clicked and
 * the adaptation in general does not work". The log said the rest:
 *
 *   [navi-agent] user_manual_intervention  reason: stop
 *   [navi-agent] status  {"status":"stopped", ...}
 *   [navi-agent] loop_end {"status":"stopped", "steps":0}
 *   ... and no [navi-adapt] tap, ever, and no POST /api/v1/web/adapt
 *
 * `handleAdaptPage` logs BEFORE it checks anything, so the absence of that line
 * proved the press never arrived — the button was `disabled`, not refusing.
 *
 * THE CAUSE. `disabled={isAdapting || !!agentState}`, where `agentState` comes
 * from `NaviBrowserAgent`'s `state` getter — which builds and returns an object
 * unconditionally. It is never null. Nothing clears it on a terminal status;
 * only two user gestures do. So the test read "an agent has run at some point",
 * and one stopped task disabled Adapter for the rest of the session.
 *
 * Run: node services/__manual__/agentBusy.check.js
 */

const assert = require('assert');
const {
  agentIsBusy,
  BUSY_STATUSES,
  FINISHED_STATUSES,
} = require('../calculations/agentBusy');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

/** The shape BrowserScreen actually receives, trimmed to what matters here. */
function stateWith(status) {
  return {
    status,
    message: 'Arrêté. La page est à vous.',
    steps: 0,
    hadProgress: false,
    subGoals: null,
    goalProgress: null,
  };
}

// --- the reported bug --------------------------------------------------------

check('THE BUG: a stopped agent does not keep Adapter disabled', () => {
  assert.strictEqual(agentIsBusy(stateWith('stopped')), false);
});

check('nor does any other way a run can end', () => {
  for (const status of ['done', 'budget', 'stuck', 'error', 'blocked', 'refused']) {
    assert.strictEqual(agentIsBusy(stateWith(status)), false, status);
  }
});

check('an agent that never started is not busy', () => {
  assert.strictEqual(agentIsBusy(null), false);
  assert.strictEqual(agentIsBusy(undefined), false);
  assert.strictEqual(agentIsBusy(stateWith('idle')), false);
});

// --- but the guard still has to do its job ----------------------------------

check('THE REASON THE GUARD EXISTS: a running agent still blocks Adapter', () => {
  // DOM_CLEANER_SCRIPT and the adaptation both hide "non-essential" elements,
  // including the consent wall the agent has to be able to click. Adapting
  // mid-run breaks the page the agent is working on.
  assert.strictEqual(agentIsBusy(stateWith('running')), true);
});

check('an agent parked on a question still owns the page', () => {
  // The loop is suspended, not finished: it resumes on the page as it is.
  assert.strictEqual(agentIsBusy(stateWith('awaiting_user')), true);
  assert.strictEqual(agentIsBusy(stateWith('paused')), true);
});

// --- the direction each mistake fails in -------------------------------------

check('an unrecognised status is treated as busy', () => {
  // Two possible mistakes, and only one is recoverable by the user: a button
  // that refuses says why, while adapting under a live agent silently breaks
  // the run. A status added later lands on the safe side by default.
  for (const status of ['negotiating', 'ANY_NEW_STATUS', 'RUNNING']) {
    assert.strictEqual(agentIsBusy(stateWith(status)), true, status);
  }
});

check('the two lists do not overlap and cover every real status', () => {
  const overlap = BUSY_STATUSES.filter((s) => FINISHED_STATUSES.includes(s));
  assert.deepStrictEqual(overlap, [], 'a status cannot be both');
  // Every status NaviBrowserAgent can set, from `_setStatus` call sites plus
  // the initial value.
  const REAL = [
    'idle', 'running', 'awaiting_user', 'paused',
    'done', 'stuck', 'budget', 'blocked', 'error', 'refused', 'stopped',
  ];
  for (const status of REAL) {
    assert.ok(
      BUSY_STATUSES.includes(status) || FINISHED_STATUSES.includes(status),
      `${status} is unclassified — it would default to busy and disable Adapter`
    );
  }
});

// --- garbage -----------------------------------------------------------------

check('a state object without a status is not busy', () => {
  // A malformed state must not be able to disable the button permanently,
  // which is the failure mode this whole file is about.
  assert.strictEqual(agentIsBusy({}), false);
  assert.strictEqual(agentIsBusy({ status: null }), false);
  assert.strictEqual(agentIsBusy({ status: 42 }), false);
});

check('garbage never throws', () => {
  for (const bad of [0, '', 'running', [], true, NaN]) {
    assert.strictEqual(typeof agentIsBusy(bad), 'boolean', JSON.stringify(bad));
  }
  // A bare string is not a state object, whatever it says.
  assert.strictEqual(agentIsBusy('running'), false);
});

console.log(`\n${checks} checks passed.`);
