/**
 * How many agent steps a request is allowed before the loop stops.
 *
 * WHY IT IS DERIVED FROM THE GOAL SHAPE AND NOT THE TASK LABEL. It used to key
 * straight off `task_description`, so `buy_product` meant 14 steps whatever the
 * user actually said. « chercher des PCs gamer et voir liste » — a request to
 * look at a list — was classified `buy_product` and granted a purchase-sized
 * budget, and the agent spent all fourteen steps on it.
 *
 * `Agent5._clamp_transactional_to_search` now corrects that classification, and
 * this is the second line of defence: even when the label is wrong, the budget
 * follows what the request LOOKS LIKE — one query is one search, however it was
 * labelled. Two independent layers, because a classification is a model output
 * and will be wrong again.
 *
 * WHAT A BUDGET IS AND IS NOT. A ceiling, not a plan. The planner finishes early
 * with `done`, and most searches take three steps. The number matters because it
 * bounds how long a BROKEN run can waste the user's time — which is the only
 * thing it did in the run that prompted this.
 */

/** Absolute ceiling — keep in sync with `STEP_BUDGET` in NaviBrowserAgent. */
const MAX_STEP_BUDGET = 16;
const MIN_STEP_BUDGET = 3;

/**
 * Extra passes the loop may take while a recovery is outstanding.
 *
 * SEPARATE FROM THE BUDGET ON PURPOSE. An action that achieved nothing is not
 * progress toward the goal, so billing it to `stepBudget` both overstates how
 * much was done and — the bug this fixes — leaves nothing to pay for the
 * recovery it just triggered. `use_vision` decided on the last step used to be
 * discarded by the loop condition before it could run.
 *
 * Two, not more: the reserve is for getting unstuck once or twice, and a page
 * that will not move after two recoveries is one the user should be handed back.
 */
const RECOVERY_RESERVE = 2;

/**
 * Steps per goal shape.
 *
 *   navigate         open a site and stop. Arriving is the whole request.
 *   search           type a query, submit, read the results.
 *   filtered_search  the above, plus narrowing — a facet, a sort, a scroll.
 *   transact         a real form: several fields, each its own step, then the
 *                    handover before anything irreversible.
 */
const BUDGET_BY_SHAPE = {
  navigate: 3,
  search: 6,
  filtered_search: 8,
  transact: 14,
};

/**
 * Steps per sub-goal, when Agent 5 broke the request into steps.
 *
 * SMALLER THAN `BUDGET_BY_SHAPE` FOR THE SAME WORD, and that is deliberate:
 * these are summed. A whole request that is one search gets 6; a `search` that
 * is one of three named steps gets 4, because the navigate before it and the
 * open_result after it are being paid for separately.
 */
const BUDGET_BY_SUB_GOAL = {
  navigate: 2,
  search: 4,
  filter: 2,
  sort: 2,
  open_result: 2,
  fill: 3,
  read: 1,
};

/** What Agent 5 is allowed to put in `sub_goals[].action`. */
const SUB_GOAL_ACTIONS = Object.keys(BUDGET_BY_SUB_GOAL);

/**
 * The sub-goals of a request, if it has any that we can use.
 *
 * Returns [] rather than throwing for anything malformed: this whole field is
 * optional, an older Agent 5 does not send it, and a request with a broken
 * `sub_goals` must fall through to the shape heuristic rather than fail.
 */
function usableSubGoals(agent5Output) {
  const raw = agent5Output && agent5Output.sub_goals;
  if (!Array.isArray(raw) || raw.length === 0) return [];
  return raw
    .filter(
      (entry) =>
        entry &&
        typeof entry === 'object' &&
        SUB_GOAL_ACTIONS.includes(String(entry.action))
    )
    .slice(0, MAX_STEP_BUDGET);
}

/** Tasks whose whole purpose is to look at something. */
const SEARCH_TASKS = new Set([
  'search_general',
  'search_professional',
  'check_brand_reviews',
]);

/** Tasks that fill a real form before handing over. */
const FORM_HEAVY = new Set([
  'buy_train_ticket',
  'buy_plane_ticket',
  'book_hotel',
  'book_appointment',
  'order_food',
  'buy_product',
  'buy_backpack',
]);

/** Parameters that describe the SEARCH rather than narrowing it. */
const QUERY_KEYS = new Set(['query', 'q', 'terme', 'recherche']);

function typeableParams(agent5Output) {
  const params = (agent5Output && agent5Output.parameters) || {};
  return Object.entries(params).filter(
    ([, value]) => typeof value === 'string' && value.trim()
  );
}

/** Free-text that still means "search something", even under direct_navigation. */
const SEARCH_VERB_IN_GOAL_RE =
  /\b(cherche(?:r)?|recherche(?:r)?|trouve(?:r)?|search|look\s+for|find)\b/i;

const FILTER_IN_GOAL_RE =
  /\b(filtre(?:r)?|trier?|selon\s+le\s+prix|prix\s+croissant|moins\s+cher)\b/i;

/**
 * What kind of thing is being asked for?
 *
 * Exported because it is worth logging next to the budget: "budget 14" is not
 * reviewable on its own, "transact -> 14" is.
 */
function goalShape(agent5Output) {
  if (!agent5Output || typeof agent5Output !== 'object') return 'search';

  // A request Agent 5 broke into steps describes itself, and no heuristic over
  // the task label can beat that. Reported as `multi` so the log says why the
  // budget is what it is — `estimateStepBudget` sums the parts.
  if (usableSubGoals(agent5Output).length > 1) return 'multi';

  const task = agent5Output.task_description;
  const params = typeableParams(agent5Output);
  const filters = params.filter(([key]) => !QUERY_KEYS.has(String(key).toLowerCase()));

  // Nothing to do but arrive. Checked first: an explicit "va sur X" outranks
  // whatever task label was attached to it.
  //
  // BUT A SUB-GOAL OUTRANKS THE INTENT IN TURN, and that omission is what made
  // « va sur le site web Fnac.com ET CHERCHER un PC gamer » open the shop and
  // stop. `direct_navigation` was right about the first half of the sentence;
  // the step list is the request describing itself, and it said `search`.
  // `NaviBrowserAgent` acts on this verdict directly — 'navigate' means open
  // the site and report success — so getting it wrong is not a budget being a
  // little off, it is a task silently not performed.
  //
  // One sub-goal only: two or more already returned 'multi' above.
  //
  // FILET: when Agent 5 also dropped sub_goals / query, the user's own words
  // still carry « chercher » — never early-exit navigate in that case.
  const goals = usableSubGoals(agent5Output);
  const onlyArriving = goals.length === 0 || goals[0].action === 'navigate';
  const goalText = String(agent5Output.user_goal || '');
  const goalImpliesSearch =
    SEARCH_VERB_IN_GOAL_RE.test(goalText) ||
    goals.some((g) => g.action === 'search' || g.action === 'filter' || g.action === 'sort');
  if (
    agent5Output.intent_type === 'direct_navigation' &&
    params.length === 0 &&
    onlyArriving
  ) {
    if (goalImpliesSearch) {
      return FILTER_IN_GOAL_RE.test(goalText) ||
        goals.some((g) => g.action === 'filter' || g.action === 'sort')
        ? 'filtered_search'
        : 'search';
    }
    return 'navigate';
  }

  if (SEARCH_TASKS.has(task)) {
    return filters.length > 0 ? 'filtered_search' : 'search';
  }

  if (FORM_HEAVY.has(task)) return 'transact';

  // An unrecognised label. Judge it by its parameters: several values to place
  // is form-shaped work whatever it is called, one or none is a look.
  return params.length >= 2 ? 'transact' : 'search';
}

/**
 * @param {object|null|undefined} agent5Output
 * @returns {number} integer in [MIN_STEP_BUDGET, MAX_STEP_BUDGET]
 */
function estimateStepBudget(agent5Output) {
  // MULTI-GOAL REQUESTS ARE SUMMED, NOT COLLAPSED.
  //
  // « Ouvre Wikipedia et cherche "Rome wars", puis ouvre le premier lien » was
  // classified `search_general`, which meant one search — 6 steps — for three
  // pieces of work. The agent spent all six re-running the search and was cut
  // off before it could open anything. Paying for each named step is the fix.
  const subGoals = usableSubGoals(agent5Output);
  if (subGoals.length > 1) {
    const summed = subGoals.reduce(
      (total, entry) => total + (BUDGET_BY_SUB_GOAL[String(entry.action)] || 2),
      0
    );
    return Math.min(MAX_STEP_BUDGET, Math.max(MIN_STEP_BUDGET, summed));
  }

  const budget = BUDGET_BY_SHAPE[goalShape(agent5Output)] ?? BUDGET_BY_SHAPE.search;
  return Math.min(MAX_STEP_BUDGET, Math.max(MIN_STEP_BUDGET, budget));
}

/** Free-text follow-ups that look like a search / browse goal. */
const SEARCH_INSTRUCTION_RE =
  /cherche|trouv|montre|voir|liste|affich|recherche|h[oô]tel|pc\b|ordinateur|dentiste|m[eé]decin/i;

/** Free-text follow-ups that look like a booking / purchase goal. */
const TRANSACT_INSTRUCTION_RE =
  /ach[eè]te|commande|r[eé]serve|book|panier|billet|paiement/i;

/**
 * Budget for a resumed run: never inherit a bare `navigate` (3) ceiling when the
 * user just asked for a real search or booking.
 *
 * @param {string} instruction
 * @param {object|null|undefined} agent5Output
 * @returns {number}
 */
function estimateStepBudgetFromInstruction(instruction, agent5Output) {
  const floor = estimateStepBudget(agent5Output);
  const text = String(instruction || '');
  let shapeBudget = floor;
  if (TRANSACT_INSTRUCTION_RE.test(text)) {
    shapeBudget = BUDGET_BY_SHAPE.transact;
  } else if (SEARCH_INSTRUCTION_RE.test(text)) {
    shapeBudget = BUDGET_BY_SHAPE.search;
  }
  return Math.min(MAX_STEP_BUDGET, Math.max(floor, shapeBudget, MIN_STEP_BUDGET));
}

module.exports = {
  estimateStepBudget,
  estimateStepBudgetFromInstruction,
  goalShape,
  usableSubGoals,
  BUDGET_BY_SHAPE,
  BUDGET_BY_SUB_GOAL,
  SUB_GOAL_ACTIONS,
  MAX_STEP_BUDGET,
  MIN_STEP_BUDGET,
  RECOVERY_RESERVE,
};
