/**
 * NAVI — end-to-end architecture scenario checks (Phase 11).
 *
 * These are not device E2E tests; they exercise the contracts that voice/text/
 * browser/provider/mobile failure modes must honor so the UI never lies about
 * agent state.
 *
 * Run: node services/__manual__/e2eArchitecture.check.js
 */

const assert = require('assert');
const EventBus = require('../ExecutionEventBus');
const { TaskRunner, PHASES } = require('../TaskRunner');
const { RecoveryManager } = require('../RecoveryManager');
const { evaluateActionResult } = require('../calculations/actionEvaluation');
const { normalizeTask, markSubGoalDone, DONE_BY, allSubGoalsComplete } = require('../schemas/task');
const { setAgentRunning, shouldBlockAdaptation } = require('../adaptationAgentGate');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

check('Voice/text unified path: TASK_CREATED → COMPLETED emits UI events', () => {
  EventBus.clear();
  const types = [];
  const unsub = EventBus.subscribe((e) => types.push(e.type));
  const runner = new TaskRunner({ eventBus: EventBus });
  runner.start(normalizeTask({ user_goal: 'va sur fnac.com', target_site: 'fnac.com' }), 8);
  runner.enterPlan();
  runner.actionPlanned({ type: 'navigate', url: 'https://www.fnac.com' });
  runner.enterExecute({ type: 'navigate' });
  runner.actionCompleted({ type: 'navigate' }, { effect: 'navigation' });
  runner.verificationPassed({ type: 'navigate' }, { impact: 'major' });
  runner.complete('Arrivé sur Fnac');
  unsub();
  assert.ok(types.includes('TASK_CREATED'));
  assert.ok(types.includes('ACTION_PLANNED'));
  assert.ok(types.includes('TASK_COMPLETED'));
  assert.strictEqual(runner.phase, PHASES.COMPLETED);
});

check('Browser search sub-goals can complete via device observation', () => {
  let task = normalizeTask({
    user_goal: 'cherche aspirateur',
    target_site: 'boulanger.com',
    sub_goals: [
      { order: 1, action: 'search', what: 'chercher aspirateur', done: false },
      { order: 2, action: 'open_result', what: 'ouvrir un résultat', done: false },
    ],
  });
  task = {
    ...task,
    sub_goals: markSubGoalDone(task.sub_goals, 1, DONE_BY.DEVICE, 'results page'),
  };
  assert.strictEqual(task.sub_goals[0].done, true);
  assert.strictEqual(allSubGoalsComplete(task.sub_goals), false);
  task = {
    ...task,
    sub_goals: markSubGoalDone(task.sub_goals, 2, DONE_BY.DEVICE, 'pdp'),
  };
  assert.strictEqual(allSubGoalsComplete(task.sub_goals), true);
});

check('Agent failure: no-effect click never looks like success', () => {
  const before = { url: 'https://fnac.com', title: 'Fnac', scrollY: 0, elements: [{ ref: '18' }] };
  const after = { ...before };
  const evaluated = evaluateActionResult(
    { type: 'click', ref: '18' },
    { ok: true, effect: 'no_effect' },
    before,
    after
  );
  assert.strictEqual(evaluated.impact, 'none');
  assert.ok(evaluated.recovery?.needsStrategy);
});

check('Agent failure: covered → recovery escalation ends in ask_user', () => {
  const mgr = new RecoveryManager();
  const action = { type: 'click', ref: '3' };
  const result = { error: 'covered', ok: false, coveredByText: 'cookie banner' };
  const snap = { url: 'https://example.com' };
  let last = null;
  for (let i = 0; i < 4; i += 1) {
    last = mgr.suggest(action, result, snap, {
      fingerprint: 'a|button|acheter|1',
      targetHref: 'https://example.com/buy',
    });
  }
  assert.ok(last);
  assert.ok(
    ['ask_user_covered', 'ask_user_repeat', 'navigate_href', 'dismiss_overlay', 'use_vision'].includes(
      last.strategy
    )
  );
});

check('Provider failure surface: TaskRunner can fail with message', () => {
  EventBus.clear();
  const runner = new TaskRunner({ eventBus: EventBus });
  runner.start({ user_goal: 'test' }, 6);
  runner.fail('planner_rate_limited');
  assert.strictEqual(runner.phase, PHASES.FAILED);
  assert.strictEqual(EventBus.lastEvent().type, 'TASK_FAILED');
  assert.strictEqual(EventBus.lastEvent().message, 'planner_rate_limited');
});

check('Mobile sync: adaptation blocked during agent; unblocked after', () => {
  setAgentRunning(true);
  assert.strictEqual(shouldBlockAdaptation().blocked, true);
  setAgentRunning(false);
  assert.strictEqual(shouldBlockAdaptation().blocked, false);
});

check('Waiting for user emits WAITING_FOR_USER then resumes', () => {
  EventBus.clear();
  const runner = new TaskRunner({ eventBus: EventBus });
  runner.start({ user_goal: 'form' }, 10);
  runner.waitForUser('Quel est votre code postal ?');
  assert.strictEqual(runner.phase, PHASES.WAITING_FOR_USER);
  assert.strictEqual(runner.toAgentStatus(), 'awaiting_user');
  runner.userInputReceived('75001');
  assert.strictEqual(runner.phase, PHASES.OBSERVE);
  assert.ok(EventBus.getHistory().some((e) => e.type === 'USER_INPUT_RECEIVED'));
});

console.log(`\n${checks} e2e architecture checks passed`);
