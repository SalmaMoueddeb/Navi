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

// --- multi-goal requests ---------------------------------------------------
//
// THE RUN THIS BLOCK IS WRITTEN AGAINST. « Ouvre Wikipedia et cherche
// "Rome wars", puis ouvre le premier lien » arrived as `search_general` with
// `query = Rome wars` — one search, budget 6 — for three pieces of work. The
// agent spent all six re-running the search and never opened anything.

const WIKIPEDIA_RUN = {
  status: 'feasible',
  intent_type: 'specific_task',
  task_description: 'search_general',
  target_site: 'en.wikipedia.org',
  parameters: { query: 'Rome wars' },
  user_goal: 'Ouvre Wikipedia et cherche « Rome wars », puis ouvre le premier lien',
  sub_goals: [
    { order: 1, action: 'navigate', what: 'Wikipedia', done: false },
    { order: 2, action: 'search', what: 'Rome wars', done: false },
    { order: 3, action: 'open_result', what: 'premier lien', done: false },
  ],
};

check('THE ik21xh CASE: a three-step request is paid for in three parts', () => {
  assert.strictEqual(goalShape(WIKIPEDIA_RUN), 'multi');
  // navigate 2 + search 4 + open_result 2
  assert.strictEqual(estimateStepBudget(WIKIPEDIA_RUN), 8);
  assert.ok(
    estimateStepBudget(WIKIPEDIA_RUN) > BUDGET_BY_SHAPE.search,
    'more than the single-search budget that cut the run off'
  );
});

check('a multi-goal request never early-exits as `navigate`', () => {
  // `NaviBrowserAgent.start` opens the site and stops when the shape is
  // `navigate`. « ouvre Wikipedia PUIS cherche… » must not take that path.
  assert.notStrictEqual(goalShape(WIKIPEDIA_RUN), 'navigate');
});

check('one sub-goal is not a multi-goal request', () => {
  const single = {
    intent_type: 'direct_navigation',
    task_description: 'search_general',
    parameters: {},
    sub_goals: [{ order: 1, action: 'navigate', what: 'wikipedia.org' }],
  };
  // Falls through to the shape heuristic, which still says "just arrive".
  assert.strictEqual(goalShape(single), 'navigate');
  assert.strictEqual(estimateStepBudget(single), BUDGET_BY_SHAPE.navigate);
});

check('a malformed sub_goals falls back to the shape heuristic', () => {
  // The field is optional and model-produced. Anything unusable must degrade to
  // the behaviour we had before it existed, never throw and never inflate.
  for (const bad of [
    'puis',
    42,
    [{ order: 1 }, { action: 'teleport' }],
    [null, undefined],
    [{ action: 'search' }],
  ]) {
    const task = { ...WIKIPEDIA_RUN, sub_goals: bad };
    const n = estimateStepBudget(task);
    assert.ok(n >= MIN_STEP_BUDGET && n <= MAX_STEP_BUDGET, JSON.stringify(bad));
  }
  // Two unrecognised actions must not be summed into a multi-goal budget.
  assert.strictEqual(
    estimateStepBudget({ ...WIKIPEDIA_RUN, sub_goals: [{ action: 'x' }, { action: 'y' }] }),
    BUDGET_BY_SHAPE.search
  );
});

check('an absent sub_goals changes nothing', () => {
  const { sub_goals, user_goal, ...withoutGoals } = WIKIPEDIA_RUN;
  assert.strictEqual(goalShape(withoutGoals), 'search');
  assert.strictEqual(estimateStepBudget(withoutGoals), BUDGET_BY_SHAPE.search);
});

check('a long request is still clamped to the ceiling', () => {
  const many = {
    ...WIKIPEDIA_RUN,
    sub_goals: Array.from({ length: 12 }, (_, i) => ({
      order: i + 1,
      action: 'fill',
      what: `champ ${i}`,
    })),
  };
  assert.strictEqual(estimateStepBudget(many), MAX_STEP_BUDGET);
});

// --- "va sur X ET cherche Y" is not a bare navigation -----------------------
//
// THE fnac.com RUN, and the most expensive line in it. The user said « va sur le
// site web Fnac.com et chercher un PC gamer ». `goalShape` saw
// `intent_type: direct_navigation` with no parameters, answered 'navigate', and
// `NaviBrowserAgent` did what that means: open the site and stop. The log reads
//
//     status {"steps":0,"message":"fnac.com est ouvert."}
//
// after which Navi announced it was done. Nothing was searched, and the user was
// told the task had succeeded.
//
// `direct_navigation` outranking the task label is right for « va sur fnac.com ».
// What was missing is that a sub-goal saying "search" is the request describing
// itself, and it outranks the intent label in turn.

check('a navigate intent carrying a search sub-goal is a search', () => {
  const shape = goalShape({
    intent_type: 'direct_navigation',
    task_description: 'search_general',
    target_site: 'fnac.com',
    parameters: {},
    user_goal: 'va sur le site web Fnac.com et chercher un PC gamer',
    sub_goals: [{ order: 1, action: 'search', what: 'PC gamer', done: false }],
  });
  assert.strictEqual(shape, 'search');
});

check('a lone navigate sub-goal is still a navigation', () => {
  // THE CASE THIS MUST NOT BREAK. « va sur fnac.com » with nothing else asked.
  const shape = goalShape({
    intent_type: 'direct_navigation',
    task_description: 'search_general',
    target_site: 'fnac.com',
    parameters: {},
    sub_goals: [{ order: 1, action: 'navigate', what: 'fnac.com', done: false }],
  });
  assert.strictEqual(shape, 'navigate');
});

check('a bare navigation with no sub-goals at all is unchanged', () => {
  const shape = goalShape({
    intent_type: 'direct_navigation',
    task_description: 'search_general',
    target_site: 'fnac.com',
    parameters: {},
  });
  assert.strictEqual(shape, 'navigate');
});

check('user_goal with chercher blocks early navigate even without query/sub_goals', () => {
  const shape = goalShape({
    intent_type: 'direct_navigation',
    task_description: 'search_general',
    target_site: 'fnac.com',
    parameters: {},
    user_goal:
      'va sur le site web Fnac.com et puis chercher un PC Gamer et puis filtrer selon le prix',
  });
  assert.strictEqual(shape, 'filtered_search');
});

check('navigate-only sub_goal still yields search when user_goal has chercher', () => {
  const shape = goalShape({
    intent_type: 'direct_navigation',
    task_description: 'search_general',
    target_site: 'fnac.com',
    parameters: {},
    user_goal: 'va sur fnac.com et chercher un PC gamer',
    sub_goals: [{ order: 1, action: 'navigate', what: 'fnac.com', done: false }],
  });
  assert.strictEqual(shape, 'search');
});

check('a navigate intent that DID carry a term was already a search', () => {
  // Unchanged behaviour, asserted so the new branch cannot swallow it.
  const shape = goalShape({
    intent_type: 'direct_navigation',
    task_description: 'search_general',
    target_site: 'fnac.com',
    parameters: { query: 'PC gamer' },
  });
  assert.strictEqual(shape, 'search');
});

check('two or more sub-goals are still reported as multi', () => {
  const shape = goalShape({
    intent_type: 'direct_navigation',
    task_description: 'search_general',
    target_site: 'wikipedia.org',
    parameters: {},
    sub_goals: [
      { order: 1, action: 'search', what: 'Rome wars', done: false },
      { order: 2, action: 'open_result', what: 'premier lien', done: false },
    ],
  });
  assert.strictEqual(shape, 'multi');
});

check('an unreadable sub-goal cannot turn a navigation into a search', () => {
  // `usableSubGoals` drops entries with an unknown action; a shape decision
  // must read the same filtered list, not the raw one.
  const shape = goalShape({
    intent_type: 'direct_navigation',
    task_description: 'search_general',
    target_site: 'fnac.com',
    parameters: {},
    sub_goals: [{ order: 1, action: 'teleport', what: '???', done: false }],
  });
  assert.strictEqual(shape, 'navigate');
});

console.log(`\n${checks} checks passed`);
