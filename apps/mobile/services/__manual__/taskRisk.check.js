/**
 * NAVI — the confirmation tier, and its parity with the server.
 *
 * WHAT GOES WRONG IF THIS DRIFTS. The device and Agent 5 both grade a task, and
 * they must reach the same verdict. If the server thinks `order_food` is
 * read-only and the device thinks it engages, the user is asked to confirm
 * something already underway; if it drifts the other way, Navi orders dinner
 * without asking. Neither is a crash, so nothing else would catch it.
 *
 * The parity check reads the Python source directly rather than mirroring a
 * hand-copied list, because a hand-copied list is exactly the thing that drifts.
 *
 * Run: node services/__manual__/taskRisk.check.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  riskFor,
  needsConfirmation,
  riskForClassification,
  LOW,
  HIGH,
  LOW_RISK_TASKS,
  HIGH_RISK_TASKS,
} = require('../calculations/taskRisk');

const { KNOWN_TASK_TYPES } = require('../calculations/agentGuards');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

/** The frozenset bodies out of task_risk.py, as a Set of task names. */
function pythonSet(source, name) {
  const match = new RegExp(`${name}\\s*=\\s*frozenset\\(\\{([^}]*)\\}\\)`, 'm').exec(source);
  assert.ok(match, `could not find ${name} in task_risk.py`);
  const names = match[1].match(/"([a-z_]+)"/g) || [];
  return new Set(names.map((quoted) => quoted.replace(/"/g, '')));
}

function sorted(set) {
  return Array.from(set).sort();
}

// ── The table's own rules ──────────────────────────────────────────────────

check('read-only tasks are low risk', () => {
  for (const task of LOW_RISK_TASKS) {
    assert.strictEqual(riskFor(task, 'specific_task'), LOW, task);
    assert.strictEqual(needsConfirmation(task, 'specific_task'), false, task);
  }
});

check('tasks that buy, book or order are high risk', () => {
  for (const task of HIGH_RISK_TASKS) {
    assert.strictEqual(riskFor(task, 'specific_task'), HIGH, task);
    assert.strictEqual(needsConfirmation(task, 'specific_task'), true, task);
  }
});

check('an unknown task type fails closed', () => {
  // The safe reading of "nobody has graded this" is "ask".
  assert.strictEqual(riskFor('wire_my_savings_somewhere', 'specific_task'), HIGH);
  assert.strictEqual(riskFor(null, 'specific_task'), HIGH);
  assert.strictEqual(riskFor(undefined, 'specific_task'), HIGH);
  assert.strictEqual(riskFor('', 'specific_task'), HIGH);
});

check('direct navigation is low whatever the task type says', () => {
  // Asking "shall I open the page you just asked me to open?" is friction with
  // no safety in it.
  assert.strictEqual(riskFor('buy_train_ticket', 'direct_navigation'), LOW);
  assert.strictEqual(riskFor('search_general', 'direct_navigation'), LOW);
});

check('the tiers do not overlap', () => {
  for (const task of LOW_RISK_TASKS) {
    assert.ok(!HIGH_RISK_TASKS.has(task), `${task} is in both tiers`);
  }
});

check('a raw Agent 5 output can be graded directly', () => {
  assert.strictEqual(
    riskForClassification({ task_description: 'search_general', intent_type: 'specific_task' }),
    LOW
  );
  assert.strictEqual(
    riskForClassification({ task_description: 'book_hotel', intent_type: 'specific_task' }),
    HIGH
  );
  // A malformed payload must not read as safe.
  assert.strictEqual(riskForClassification(null), HIGH);
  assert.strictEqual(riskForClassification({}), HIGH);
});

// ── Parity with the guards ─────────────────────────────────────────────────

check('every task the guards admit has a tier', () => {
  const graded = new Set([...LOW_RISK_TASKS, ...HIGH_RISK_TASKS]);
  const ungraded = Array.from(KNOWN_TASK_TYPES).filter((task) => !graded.has(task));
  assert.deepStrictEqual(ungraded, [], `task types with no tier: ${ungraded.join(', ')}`);
});

check('no tier names a task the guards do not know', () => {
  const graded = [...LOW_RISK_TASKS, ...HIGH_RISK_TASKS];
  const unknown = graded.filter((task) => !KNOWN_TASK_TYPES.has(task));
  assert.deepStrictEqual(unknown, [], `tiers for unknown tasks: ${unknown.join(', ')}`);
});

// ── Parity with the server ─────────────────────────────────────────────────

check('the tiers match backends/Agent5/task_risk.py exactly', () => {
  const pythonPath = path.join(
    __dirname, '..', '..', '..', '..', 'backends', 'Agent5', 'task_risk.py'
  );

  // A missing backend checkout must fail this check, not skip it. A parity
  // assertion that quietly does nothing is worse than no assertion.
  assert.ok(fs.existsSync(pythonPath), `task_risk.py not found at ${pythonPath}`);
  const source = fs.readFileSync(pythonPath, 'utf8');

  assert.deepStrictEqual(
    sorted(pythonSet(source, 'LOW_RISK_TASKS')),
    sorted(LOW_RISK_TASKS),
    'LOW_RISK_TASKS drifted between Python and JS'
  );
  assert.deepStrictEqual(
    sorted(pythonSet(source, 'HIGH_RISK_TASKS')),
    sorted(HIGH_RISK_TASKS),
    'HIGH_RISK_TASKS drifted between Python and JS'
  );
});

console.log(`\n${checks} checks passed.`);
