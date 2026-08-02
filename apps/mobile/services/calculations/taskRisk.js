/**
 * NAVI — does this task need the user to say yes before Navi acts?
 *
 * WHY THE DEVICE RECOMPUTES THIS INSTEAD OF BEING TOLD. The tier decides whether
 * software acts on someone's behalf without asking. A tier that arrived over the
 * wire is a tier a modified client — or a confused server — can lower, and the
 * whole point of `agentGuards.js` is that the device does not ask permission to
 * refuse. Same reasoning, same shape: a short table, duplicated on purpose, with
 * drift visible in review.
 *
 * WHY IT IS NOT IN agentGuards.js. That file is the refusal boundary: may this
 * happen at all. This one answers a softer question: should we ask first. Mixing
 * them invites someone to later make `admitTask` depend on risk, at which point a
 * high-risk task becomes an inadmissible one and the agent stops being able to
 * walk a booking flow — which is the thing it exists to do.
 *
 * MIRRORS backends/Agent5/task_risk.py. The two tables have to change together;
 * `services/__manual__/taskRisk.check.js` asserts they still agree, and
 * `backends/tests/test_agent5_confirmation.py` asserts every known task type is
 * graded on the Python side.
 */

const LOW = 'low';
const HIGH = 'high';

// Reading, searching and comparing. Nothing here spends money, books a slot, or
// writes anything the user would have to undo — so stopping to ask buys no
// safety and costs a turn.
const LOW_RISK_TASKS = new Set([
  'search_general',
  'search_professional',
  'check_brand_reviews',
]);

// Buys, books, or orders. The agent may still WALK these flows — `checkAction`
// stops it at the pay button — but starting one is the user's decision.
//
// `book_appointment` is here despite costing nothing: an appointment is a
// commitment to be somewhere, and an unwanted one has to be cancelled by hand.
const HIGH_RISK_TASKS = new Set([
  'buy_train_ticket',
  'buy_plane_ticket',
  'buy_backpack',
  'buy_product',
  'book_hotel',
  'order_food',
  'book_appointment',
]);

/**
 * The tier for a classification. Unknown means HIGH.
 *
 * Failing closed is the point: a task type nobody has graded is one nobody has
 * thought about, and the safe reading of "I don't know" is "ask". An ungraded
 * type therefore becomes slightly more annoying, never more dangerous.
 *
 * `direct_navigation` is LOW whatever the task type says — "va sur med.tn" is an
 * instruction to open a page, and asking whether to open the page the user just
 * named is confirmation for its own sake.
 */
function riskFor(taskDescription, intentType = null) {
  if (intentType === 'direct_navigation') return LOW;
  if (LOW_RISK_TASKS.has(taskDescription)) return LOW;
  return HIGH;
}

/** True when the user must say yes before Navi acts. */
function needsConfirmation(taskDescription, intentType = null) {
  return riskFor(taskDescription, intentType) === HIGH;
}

/**
 * The tier for a raw Agent 5 output, as it arrives from `/api/v1/chat`.
 *
 * Reads the snake_case wire shape so callers never have to remember which
 * spelling they are holding.
 */
function riskForClassification(agent5Output) {
  if (!agent5Output || typeof agent5Output !== 'object') return HIGH;
  return riskFor(agent5Output.task_description, agent5Output.intent_type);
}

module.exports = {
  riskFor,
  needsConfirmation,
  riskForClassification,
  LOW,
  HIGH,
  LOW_RISK_TASKS,
  HIGH_RISK_TASKS,
};
