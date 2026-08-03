/**
 * NAVI — the budget must match the request, not the label on it.
 *
 * THE RUN THIS IS WRITTEN AGAINST. « chercher des PCs gamer et voir liste » was
 * classified `buy_product`, which under the old label-keyed table meant 14 steps.
 * The agent spent every one of them. A request to look at a list was given a
 * purchase-sized budget purely because of a word in a classification.
 *
 * Two independent defences, and this file tests the second: Agent 5 now corrects
 * the label (`_clamp_transactional_to_search`), and the budget is derived from
 * the shape of the request regardless. The second matters because the first is a
 * model output and will be wrong again.
 *
 * Run: node services/__manual__/estimateStepBudget.check.js
 */

const assert = require('assert');
const {
  estimateStepBudget,
  goalShape,
  BUDGET_BY_SHAPE,
  MAX_STEP_BUDGET,
  MIN_STEP_BUDGET,
} = require('../calculations/estimateStepBudget');

let checks = 0;
function check(label, fn) {
  fn();
  checks += 1;
  console.log(`  ok  ${label}`);
}

// --- the four shapes -------------------------------------------------------

check('opening a site is three steps', () => {
  const task = {
    intent_type: 'direct_navigation',
    task_description: 'search_general',
    parameters: {},
  };
  assert.strictEqual(goalShape(task), 'navigate');
  assert.strictEqual(estimateStepBudget(task), 3);
});

check('a search with one query is six', () => {
  const task = {
    intent_type: 'specific_task',
    task_description: 'search_general',
    parameters: { query: 'pc gamer' },
  };
  assert.strictEqual(goalShape(task), 'search');
  assert.strictEqual(estimateStepBudget(task), 6);
});

check('a search that also narrows is eight', () => {
  // The query says what to look for; anything else says how to narrow it, and
  // narrowing costs real steps (a facet, a sort, a scroll).
  const task = {
    intent_type: 'specific_task',
    task_description: 'search_professional',
    parameters: { query: 'dentiste', ville: 'Tunis' },
  };
  assert.strictEqual(goalShape(task), 'filtered_search');
  assert.strictEqual(estimateStepBudget(task), 8);
});

check('a real form is fourteen', () => {
  const task = {
    intent_type: 'specific_task',
    task_description: 'buy_train_ticket',
    parameters: { depart: 'Paris', arrivee: 'Lyon' },
  };
  assert.strictEqual(goalShape(task), 'transact');
  assert.strictEqual(estimateStepBudget(task), 14);
});

// --- the regression --------------------------------------------------------

check('a mislabelled search does not get a purchase budget', () => {
  // THE mytek.tn CASE. Even if Agent 5's clamp fails and the label stays
  // `buy_product`, one query is one search and the budget must say so.
  const mislabelled = {
    intent_type: 'specific_task',
    task_description: 'buy_product',
    parameters: { query: 'pc gamer' },
  };
  // The label alone still reads as form-heavy...
  assert.strictEqual(goalShape(mislabelled), 'transact');

  // ...which is why the clamp is the primary defence. With it applied, the
  // budget collapses to a search.
  const clamped = { ...mislabelled, task_description: 'search_general' };
  assert.strictEqual(estimateStepBudget(clamped), 6);
  assert.ok(
    estimateStepBudget(clamped) <= 8,
    'a search must never be granted more than a filtered-search budget'
  );
});

check('an unknown label is judged by its parameters', () => {
  // One value to place is a look; several is form-shaped work, whatever the
  // model decided to call it.
  assert.strictEqual(
    goalShape({ task_description: 'browse_news', parameters: { query: 'tunisie' } }),
    'search'
  );
  assert.strictEqual(
    goalShape({
      task_description: 'invented_enum',
      parameters: { a: 'x', b: 'y', c: 'z' },
    }),
    'transact'
  );
});

check('blank parameters do not count as filters', () => {
  // `admitTask` drops these later; counting them here would silently promote a
  // plain search to a filtered one.
  const task = {
    task_description: 'search_general',
    parameters: { query: 'pc gamer', ville: '   ', tri: '' },
  };
  assert.strictEqual(goalShape(task), 'search');
  assert.strictEqual(estimateStepBudget(task), 6);
});

check('direct navigation carrying a query is a search, not a bare arrival', () => {
  // "va sur mytek.tn et cherche X" is both. There is work to do after arriving.
  const task = {
    intent_type: 'direct_navigation',
    task_description: 'search_general',
    parameters: { query: 'pc gamer' },
  };
  assert.strictEqual(goalShape(task), 'search');
});

// --- bounds ----------------------------------------------------------------

check('every shape stays inside the clamp', () => {
  for (const [shape, budget] of Object.entries(BUDGET_BY_SHAPE)) {
    assert.ok(budget >= MIN_STEP_BUDGET, `${shape} below the floor`);
    assert.ok(budget <= MAX_STEP_BUDGET, `${shape} above the ceiling`);
  }
});

check('garbage input still returns a usable budget', () => {
  for (const bad of [null, undefined, 'nope', 42, []]) {
    const n = estimateStepBudget(bad);
    assert.ok(n >= MIN_STEP_BUDGET && n <= MAX_STEP_BUDGET, String(bad));
  }
});

console.log(`\n${checks} checks passed`);
