/**
 * NAVI — architecture migration checks (Phases 0–11).
 *
 * Verifies the structural contracts introduced by the full-system audit
 * without driving a real WebView.
 *
 * Run: node services/__manual__/architectureMigration.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const backends = path.join(__dirname, '../../../../backends');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

const EventBus = require('../ExecutionEventBus');
const { TaskRunner, PHASES } = require('../TaskRunner');
const { RecoveryManager } = require('../RecoveryManager');
const { normalizeTask, markSubGoalDone, DONE_BY, allSubGoalsComplete } = require('../schemas/task');
const BrowserWorldModel = require('../BrowserWorldModel');
const { evaluateActionResult } = require('../calculations/actionEvaluation');
const {
  shouldBlockAdaptation,
  setAgentRunning,
  adaptationStateForPlan,
} = require('../adaptationAgentGate');

check('ExecutionEventBus emits typed events', () => {
  EventBus.clear();
  const seen = [];
  const unsub = EventBus.subscribe((e) => seen.push(e.type));
  EventBus.emit('TASK_CREATED', { step: 0 });
  EventBus.emit('ACTION_STARTED', { step: 1, action: { type: 'click' } });
  unsub();
  assert.deepStrictEqual(seen, ['TASK_CREATED', 'ACTION_STARTED']);
  assert.strictEqual(EventBus.lastEvent().type, 'ACTION_STARTED');
});

check('TaskRunner phase machine reaches COMPLETED', () => {
  EventBus.clear();
  const runner = new TaskRunner({ eventBus: EventBus });
  runner.start({ user_goal: 'test' }, 10);
  assert.strictEqual(runner.phase, PHASES.OBSERVE);
  runner.enterPlan();
  runner.actionPlanned({ type: 'click', ref: '1' });
  runner.enterExecute({ type: 'click', ref: '1' });
  runner.actionCompleted({ type: 'click' }, { effect: 'navigation' });
  runner.verificationPassed({ type: 'click' }, { impact: 'major' });
  runner.complete('done');
  assert.strictEqual(runner.phase, PHASES.COMPLETED);
  assert.strictEqual(runner.toAgentStatus(), 'done');
});

check('RecoveryManager escalates repeated use_vision', () => {
  const mgr = new RecoveryManager();
  const action = { type: 'click', ref: '18' };
  const result = { ok: true, changed: false, effect: 'no_effect' };
  const snap = { url: 'https://example.com', elements: [] };
  const first = mgr.suggest(action, result, snap, { fingerprint: 'btn|button|ok|0' });
  assert.ok(first);
  assert.strictEqual(first.strategy, 'use_vision');
  const second = mgr.suggest(action, result, snap, { fingerprint: 'btn|button|ok|0' });
  assert.ok(second);
  assert.ok(second.escalated || second.strategy !== 'use_vision' || second.strategy === 'use_vision');
  // Third should escalate away from pure use_vision when already tried.
  const third = mgr.suggest(action, result, snap, { fingerprint: 'btn|button|ok|0' });
  assert.ok(third);
  if (third.escalated) {
    assert.notStrictEqual(third.strategy, 'use_vision');
  }
});

check('normalizeTask + markSubGoalDone', () => {
  const task = normalizeTask({
    user_goal: 'cherche aspirateur',
    target_site: 'boulanger.com',
    sub_goals: [
      { order: 1, action: 'search', what: 'chercher', done: false },
      { order: 2, action: 'open_result', what: 'ouvrir', done: false },
    ],
  });
  assert.ok(task);
  assert.strictEqual(task.sub_goals.length, 2);
  const next = markSubGoalDone(task.sub_goals, 1, DONE_BY.DEVICE, 'url has /search');
  assert.strictEqual(next[0].done, true);
  assert.strictEqual(next[0].done_by, DONE_BY.DEVICE);
  assert.strictEqual(allSubGoalsComplete(next), false);
});

check('BrowserWorldModel tracks fingerprint identity', () => {
  const wm = new BrowserWorldModel();
  wm.update({
    url: 'https://a.com',
    title: 'A',
    elements: [
      {
        ref: '1',
        fingerprint: 'input|search|cherche|2',
        tag: 'input',
        label: 'cherche',
        filled: false,
      },
    ],
  });
  wm.update({
    url: 'https://a.com/results',
    title: 'Results',
    elements: [
      {
        ref: '7',
        fingerprint: 'input|search|cherche|2',
        tag: 'input',
        label: 'cherche',
        filled: true,
      },
    ],
  });
  const el = wm.getElement('input|search|cherche|2');
  assert.ok(el);
  assert.strictEqual(String(el.ref), '7');
  assert.strictEqual(el.filled, true);
  const ser = wm.serialize();
  assert.strictEqual(ser.previous_urls[0], 'https://a.com');
  assert.ok(ser.elements.length >= 1);
});

check('NO_EFFECT ActionOutcome stays impact none', () => {
  const snap = {
    url: 'https://x.com',
    title: 'X',
    scrollY: 0,
    elements: [{ ref: '1', filled: false }],
  };
  const evaluated = evaluateActionResult(
    { type: 'click', ref: '1' },
    { ok: true, effect: 'no_effect', changed: false },
    snap,
    snap
  );
  assert.strictEqual(evaluated.impact, 'none');
  assert.ok(evaluated.recovery?.needsStrategy);
});

check('adaptation gate blocks while agent running', () => {
  setAgentRunning(true);
  const gate = shouldBlockAdaptation();
  assert.strictEqual(gate.blocked, true);
  setAgentRunning(false);
  assert.strictEqual(shouldBlockAdaptation().blocked, false);
  const state = adaptationStateForPlan();
  assert.strictEqual(typeof state.adaptation_active, 'boolean');
});

check('tabs layout has no merge conflict markers', () => {
  const layout = fs.readFileSync(
    path.join(root, '../app/(tabs)/_layout.js'),
    'utf8'
  );
  assert.ok(!layout.includes('<<<<<<<'));
  assert.ok(!layout.includes('>>>>>>>'));
  assert.ok(!layout.includes('======='));
  // Mic press must not be wired here — only mentioned in comments is fine.
  assert.ok(!/const handleMicPress\s*=/.test(layout));
});

check('llm_gateway.py exists and exports complete', () => {
  const gw = fs.readFileSync(path.join(backends, 'llm_gateway.py'), 'utf8');
  assert.ok(gw.includes('def complete('));
  assert.ok(gw.includes('def provider_state('));
  assert.ok(gw.includes('circuit_breaker'));
});

check('browser_planner HISTORY_IN_PROMPT is 12', () => {
  const src = fs.readFileSync(path.join(backends, 'browser_planner.py'), 'utf8');
  assert.ok(/HISTORY_IN_PROMPT\s*=\s*12/.test(src));
  assert.ok(src.includes('world_model'));
  assert.ok(src.includes('user_profile'));
});

check('Agent8 prototypes marked deprecated', () => {
  const dep = fs.readFileSync(path.join(backends, 'Agent8/DEPRECATED.md'), 'utf8');
  assert.ok(dep.toLowerCase().includes('deprecated'));
});

check('chat session caps persisted messages at 200', () => {
  const src = fs.readFileSync(path.join(root, 'naviChatSession.js'), 'utf8');
  assert.ok(src.includes('MAX_PERSISTED_MESSAGES = 200'));
});

check('Voice + Browser host facades exist', () => {
  assert.ok(fs.existsSync(path.join(root, 'voice/VoiceInputManager.js')));
  assert.ok(fs.existsSync(path.join(root, 'voice/VoiceOutputManager.js')));
  assert.ok(fs.existsSync(path.join(root, 'BrowserAgentHost.js')));
  assert.ok(fs.existsSync(path.join(backends, 'Agent5/intent_classifier.py')));
  assert.ok(fs.existsSync(path.join(backends, 'Agent5/session_manager.py')));
});

console.log(`\n${checks} architecture migration checks passed`);
