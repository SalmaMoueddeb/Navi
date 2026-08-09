/**
 * NAVI — a recovery decided on the last step must actually run.
 *
 * THE RUN THIS IS WRITTEN AGAINST (session ik21xh):
 *
 *   seq 29  plan      click ref=2 "Lancer la recherche pour 'Rome wars'"
 *   seq 31  act       ok
 *   seq 32  recovery  impact=none reason=silent_action strategy=use_vision
 *   seq 33  status    budget, steps=6
 *
 * Six steps of a six-step budget. The click achieved nothing, `suggestRecovery`
 * correctly chose `use_vision`, the loop set `_forceVisionNextPlan = true` and
 * `continue`d — and `while (_steps < stepBudget)` was already false. The agent
 * worked out how to unstick itself and then stopped instead.
 *
 * The last case below is that exact sequence. It fails against the old
 * single-counter rule and passes against the split.
 *
 * Run: node services/__manual__/stepAccounting.check.js
 */

const assert = require('assert');
const {
  chargeKind,
  charge,
  canTakeAnotherStep,
  hitBudget,
  RECOVERY_RESERVE,
} = require('../calculations/stepAccounting');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const fresh = (stepBudget) => ({
  goalSteps: 0,
  recoverySteps: 0,
  recoveryPending: false,
  stepBudget,
});

/** Apply one evaluated action, the way `_runLoop` does. */
function step(state, postEval) {
  return { ...state, ...charge(state, chargeKind(postEval)) };
}

const MOVED = { impact: 'major', recovery: null };
const SILENT = { impact: 'none', recovery: { needsStrategy: true, reason: 'silent_action' } };

// --- classification --------------------------------------------------------

check('an action that moved the page is goal work', () => {
  assert.strictEqual(chargeKind(MOVED), 'goal');
});

check('an action needing a recovery strategy is recovery work', () => {
  assert.strictEqual(chargeKind(SILENT), 'recovery');
});

check('a missing postEval is treated as goal work, not free', () => {
  // Defensive: an unknown outcome must still cost the budget, or a bug upstream
  // would turn into an unbounded loop.
  assert.strictEqual(chargeKind(null), 'goal');
  assert.strictEqual(chargeKind(undefined), 'goal');
  assert.strictEqual(chargeKind({}), 'goal');
});

// --- the reserve is not a bigger budget ------------------------------------

check('a healthy run never touches the reserve', () => {
  let state = fresh(6);
  for (let i = 0; i < 6; i += 1) state = step(state, MOVED);
  assert.strictEqual(state.goalSteps, 6);
  assert.strictEqual(state.recoverySteps, 0);
  assert.strictEqual(state.recoveryPending, false);
  assert.strictEqual(canTakeAnotherStep(state), false, 'budget spent, no claim on the reserve');
  assert.strictEqual(hitBudget(state), true);
});

check('recovery steps are not charged to the goal budget', () => {
  let state = fresh(6);
  state = step(state, SILENT);
  assert.strictEqual(state.goalSteps, 0, 'a no-op is not progress toward the goal');
  assert.strictEqual(state.recoverySteps, 1);
});

check('real movement retires the claim on the reserve', () => {
  let state = fresh(6);
  state = step(state, SILENT);
  assert.strictEqual(state.recoveryPending, true);
  state = step(state, MOVED);
  assert.strictEqual(state.recoveryPending, false, 'the page moved — nothing to recover from');
  assert.strictEqual(canTakeAnotherStep({ ...state, goalSteps: 6 }), false);
});

check('THE cpxwwp CASE: a page where nothing works is still bounded', () => {
  // boulanger.com. Every action returned ok-but-changed-nothing ("covered",
  // "silent_action", "Illegal invocation"), so `goalSteps` never left 0 — and
  // the first version of `canTakeAnotherStep` asked only `goalSteps <
  // stepBudget`, which is `0 < 8`, forever:
  //
  //   loop_end {"goalSteps":0,"recoverySteps":7,"budget":8}   reserve was 2
  //
  // Seven recoveries against a reserve of two. Charging no-ops to a separate
  // counter must not make them free.
  let state = fresh(8);
  let passes = 0;
  while (canTakeAnotherStep(state) && passes < 100) {
    state = step(state, SILENT);
    passes += 1;
  }

  assert.strictEqual(state.goalSteps, 0, 'nothing ever advanced the goal');
  assert.ok(passes < 100, 'the loop must terminate on its own');
  assert.strictEqual(
    state.goalSteps + state.recoverySteps,
    state.stepBudget + RECOVERY_RESERVE,
    'total work is capped at budget + reserve'
  );
});

check('a healthy run still stops at the goal budget, not at the cap', () => {
  // The cap must not quietly hand a working run extra steps.
  let state = fresh(8);
  let passes = 0;
  while (canTakeAnotherStep(state) && passes < 100) {
    state = step(state, MOVED);
    passes += 1;
  }
  assert.strictEqual(state.goalSteps, 8, 'exactly the budget, no more');
  assert.strictEqual(state.recoverySteps, 0);
});

check('the reserve is bounded — two recoveries, then hand back', () => {
  let state = { ...fresh(2), goalSteps: 2 };
  assert.strictEqual(canTakeAnotherStep(state), false, 'no outstanding recovery yet');
  for (let i = 0; i < RECOVERY_RESERVE; i += 1) {
    state = step(state, SILENT);
    assert.strictEqual(state.recoveryPending, true);
  }
  assert.strictEqual(state.recoverySteps, RECOVERY_RESERVE);
  assert.strictEqual(
    canTakeAnotherStep(state),
    false,
    'a page that will not move after two recoveries belongs to the user'
  );
});

// --- the regression --------------------------------------------------------

check('THE ik21xh CASE: use_vision on the last step gets to run', () => {
  // Five actions that moved the page, then the sixth click that did nothing —
  // the shape of the Wikipedia run, with the budget of 6 it was given.
  let state = fresh(6);
  for (let i = 0; i < 5; i += 1) state = step(state, MOVED);
  assert.strictEqual(state.goalSteps, 5);

  // seq 31: the click ran ok. seq 32: it changed nothing → use_vision.
  state = step(state, SILENT);

  assert.strictEqual(state.goalSteps, 5, 'the no-op click did not advance the goal');
  assert.strictEqual(state.recoverySteps, 1);
  assert.strictEqual(
    canTakeAnotherStep(state),
    true,
    'the loop MUST go round again so _forceVisionNextPlan is actually used'
  );
  assert.strictEqual(
    hitBudget(state),
    false,
    'this run did not exhaust its goal budget and must not report `budget`'
  );

  // The old rule, for contrast: one counter, gated on the total.
  const oldSteps = state.goalSteps + state.recoverySteps; // 6
  assert.strictEqual(oldSteps >= state.stepBudget, true, 'which is why it used to stop here');
});

check('a run that recovers then finishes does not report budget', () => {
  let state = fresh(6);
  for (let i = 0; i < 4; i += 1) state = step(state, MOVED);
  state = step(state, SILENT); // stuck once
  state = step(state, MOVED); // vision unstuck it
  assert.strictEqual(state.goalSteps, 5);
  assert.strictEqual(hitBudget(state), false);
  assert.strictEqual(canTakeAnotherStep(state), true, 'still a goal step in hand');
});

console.log(`\n${checks} checks passed.`);
