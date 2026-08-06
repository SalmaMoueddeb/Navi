/**
 * NAVI — what a step is charged to, and when the loop may take another one.
 *
 * THE RUN THIS EXISTS FOR. « Ouvre Wikipedia et cherche "Rome wars", puis ouvre
 * le premier lien ». At step 6 of 6 the agent clicked, the page did not move,
 * and `suggestRecovery` chose `use_vision` — the right call. The loop then
 * re-checked `_steps < stepBudget`, found 6 < 6 false, and ended on `budget`.
 * The recovery was decided and thrown away, and the user was told Navi had run
 * out of steps.
 *
 * TWO COUNTERS, BECAUSE THEY ANSWER DIFFERENT QUESTIONS.
 *
 *   goalSteps      work in service of the user's goal. This is what the budget
 *                  bounds, because the budget's job is to say "you have had
 *                  long enough at this task".
 *   recoverySteps  re-plans forced by an action that achieved nothing. Billing
 *                  these to the same ceiling both overstates how much was done
 *                  and leaves nothing to pay for the fix.
 *
 * THE ORDERING INVARIANT, which is the part that is easy to get wrong: a step is
 * charged only AFTER `evaluateActionResult` has run. Before that, nobody knows
 * whether the page moved, so nobody knows which counter it belongs to. The old
 * code incremented on the line after `_performAction` — before the answer
 * existed — which is why an arithmetic patch on the loop condition could not
 * have fixed this on its own.
 *
 * WHY THE RESERVE IS NOT JUST A BIGGER BUDGET. A bigger budget lets a run that
 * is working normally take more steps, which is not the problem. The reserve is
 * only spendable while a recovery is outstanding, and `chargeKind` retires that
 * claim the moment something actually moves — so a healthy run never touches it.
 */

const { RECOVERY_RESERVE } = require('./estimateStepBudget');

/**
 * Which counter this action belongs to.
 *
 * Takes the `postEval` from `evaluateActionResult` rather than the raw result:
 * `ok` only says the call ran, and a click that lands on an overlay reports
 * `ok` while changing nothing. `recovery.needsStrategy` is the honest signal —
 * it is set exactly when the action achieved nothing measurable.
 *
 * @param {{recovery?: {needsStrategy?: boolean}}|null|undefined} postEval
 * @returns {'goal'|'recovery'}
 */
function chargeKind(postEval) {
  return postEval && postEval.recovery && postEval.recovery.needsStrategy
    ? 'recovery'
    : 'goal';
}

/**
 * Apply a charge. Pure: returns the next counter state, never mutates.
 *
 * @param {{goalSteps:number, recoverySteps:number, recoveryPending:boolean}} state
 * @param {'goal'|'recovery'} kind
 */
function charge(state, kind) {
  const goalSteps = Number(state?.goalSteps) || 0;
  const recoverySteps = Number(state?.recoverySteps) || 0;

  if (kind === 'recovery') {
    return {
      goalSteps,
      recoverySteps: recoverySteps + 1,
      recoveryPending: true,
    };
  }

  return {
    goalSteps: goalSteps + 1,
    recoverySteps,
    // Real movement retires the claim on the reserve.
    recoveryPending: false,
  };
}

/**
 * May the loop take another pass?
 *
 * @param {{goalSteps:number, recoverySteps:number, recoveryPending:boolean, stepBudget:number}} state
 * @param {{reserve?:number}} [opts]
 */
function canTakeAnotherStep(state, { reserve = RECOVERY_RESERVE } = {}) {
  const goalSteps = Number(state?.goalSteps) || 0;
  const recoverySteps = Number(state?.recoverySteps) || 0;
  const stepBudget = Number(state?.stepBudget) || 0;

  // THE HARD CAP, AND WHY IT IS FIRST.
  //
  // The first version of this function asked `goalSteps < stepBudget` and
  // nothing else, which is unbounded whenever the goal never advances: on
  // boulanger.com every action was a no-op, `goalSteps` stayed at 0, `0 < 8`
  // stayed true, and the reserve was never consulted at all —
  //
  //   loop_end {"goalSteps":0,"recoverySteps":7,"budget":8}   reserve was 2
  //
  // Making recovery free against the goal budget removed the only bound on a
  // page where nothing works, which is the one thing a budget is FOR. Total
  // work is what has to be capped; the split only decides how the allowance is
  // shared, never whether there is one.
  if (goalSteps + recoverySteps >= stepBudget + reserve) return false;

  if (goalSteps < stepBudget) return true;

  // The goal budget is spent. One more chance, but only to act on a recovery
  // that has already been decided — never to start something new.
  return !!state?.recoveryPending && recoverySteps < reserve;
}

/**
 * Did the run genuinely exhaust its allowance for the goal?
 *
 * `_steps >= stepBudget` would say yes for a run that finished the goal but
 * spent two recovery steps on the way — reporting "limite atteinte" to a user
 * whose task actually completed.
 */
function hitBudget(state) {
  return (Number(state?.goalSteps) || 0) >= (Number(state?.stepBudget) || 0);
}

module.exports = {
  chargeKind,
  charge,
  canTakeAnotherStep,
  hitBudget,
  RECOVERY_RESERVE,
};
